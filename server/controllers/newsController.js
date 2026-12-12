import { getPrisma } from '../config/db.js';
import { analyzeNews } from '../services/aiService.js';
import {
  validateAndNormalizeUrl,
  assertNotPrivateHost,
  fetchHtml,
  extractArticleText,
  extractArticleMetadata,
} from '../services/urlExtractService.js';
import { checkMultipleClaims, analyzeCredibility } from '../services/factCheckService.js';
import {
  analyzeUrlForComparison,
  buildComparisonSummary,
} from '../services/sourceCompareService.js';
import {
  extractClaims,
  formatTimestampInIST,
} from '../services/claimExtractorService.js';
import { extractTextFromScreenshot } from '../services/ocrService.js';
import { runVerificationPipeline } from '../services/verificationPipelineService.js';
import { EVIDENCE_OUTCOMES } from '../services/abstentionGateService.js';
import { categorizeSource } from '../services/sourceCategorizerService.js';
import { indexEvidenceDocuments } from '../services/evidenceIndexService.js';

function parsePositiveIntId(id, label = 'id') {
  const numericId = typeof id === 'number' ? id : Number(id);
  if (
    (typeof id !== 'number' && (typeof id !== 'string' || !/^\d+$/.test(id))) ||
    !Number.isSafeInteger(numericId) ||
    numericId <= 0
  ) {
    const error = new Error(`${label} is invalid.`);
    error.statusCode = 400;
    throw error;
  }

  return numericId;
}

function validateText(text) {
  if (typeof text !== 'string' || !text.trim()) {
    const error = new Error('Text is required for analysis.');
    error.statusCode = 400;
    throw error;
  }
}

function deriveEvidenceStance(rating) {
  const normalized = (rating || '').toLowerCase();
  if (normalized.includes('false') || normalized.includes('incorrect')) {
    return 'contradicting';
  }
  if (normalized.includes('misleading') || normalized.includes('partial')) {
    return 'misleading';
  }
  if (normalized.includes('true') || normalized.includes('correct')) {
    return 'supporting';
  }
  return 'neutral';
}

function parseOptionalDate(value) {
  if (!value) return null;
  const parsed = new Date(value);
  return Number.isNaN(parsed.getTime()) ? null : parsed;
}

function buildEvidenceByClaim(factChecks) {
  const evidenceMap = new Map();

  for (const item of factChecks) {
    if (!item?.claim || !item?.factCheck?.found || !Array.isArray(item.factCheck.claims)) {
      continue;
    }

    const evidenceItems = item.factCheck.claims.map((review) => ({
      sourceName: review.reviewer || 'Unknown',
      sourceUrl: review.url || null,
      rating: review.claimReview || null,
      stance: deriveEvidenceStance(review.claimReview),
      publishedAt: parseOptionalDate(review.publishedDate),
      metadata: {
        publishedDateRaw: review.publishedDate || null,
        rawRating: review.claimReview || null,
      },
    }));

    if (evidenceItems.length > 0) {
      evidenceMap.set(item.claim, evidenceItems);
    }
  }

  return evidenceMap;
}

function buildLegacyClaimRecords(claims, evidenceMap) {
  if (!Array.isArray(claims) || claims.length === 0) {
    return [];
  }

  const records = [];
  for (const claim of claims) {
    const claimText =
      typeof claim.claim_text === 'string'
        ? claim.claim_text
        : typeof claim.claim === 'string'
          ? claim.claim
          : '';
    const explanation =
      typeof claim.explanation === 'string' && claim.explanation.trim()
        ? claim.explanation.trim()
        : null;
    const verdict = typeof claim.verdict === 'string' ? claim.verdict : null;
    const claimConfidence =
      typeof claim.confidence === 'number' && !Number.isNaN(claim.confidence)
        ? claim.confidence
        : null;

    if (!claimText || !verdict || claimConfidence === null) continue;

    const evidenceItems = evidenceMap.get(claimText) || [];

    records.push({
      claimText,
      explanation,
      verdict,
      confidence: claimConfidence,
      metadata: {
        evidenceCount: evidenceItems.length,
      },
      evidence: evidenceItems.length > 0 ? { create: evidenceItems } : undefined,
    });
  }
  return records;
}

function buildSentenceRecords(sentenceAnalysis) {
  if (!Array.isArray(sentenceAnalysis) || sentenceAnalysis.length === 0) {
    return [];
  }

  const records = [];
  for (const item of sentenceAnalysis) {
    const sentenceText =
      typeof item.sentence_text === 'string' ? item.sentence_text : '';
    const riskLevel =
      typeof item.risk_level === 'string' ? item.risk_level : null;

    if (!sentenceText || !riskLevel) continue;

    records.push({
      sentenceText,
      riskLevel,
      metadata: item.reason ? { reason: item.reason } : undefined,
    });
  }
  return records;
}

async function resolveSourceRecord(prisma, sourceUrl, articleMetadata) {
  if (!sourceUrl) return null;

  let domain = articleMetadata?.domain || null;
  if (!domain) {
    try {
      domain = new URL(sourceUrl).hostname.toLowerCase().replace(/^www\./, '');
    } catch {
      domain = null;
    }
  }

  if (!domain) return null;

  const publisherName = articleMetadata?.siteName || null;
  const categorized = categorizeSource({
    domain,
    url: sourceUrl,
    publisher_name: publisherName || domain,
    title: articleMetadata?.title || null,
  });

  return prisma.source.upsert({
    where: { domain },
    update: {
      ...(publisherName ? { publisherName } : {}),
      sourceCategory: categorized.source_category,
      metadata: {
        lastSeenUrl: sourceUrl,
        ...(publisherName ? { siteName: publisherName } : {}),
      },
    },
    create: {
      domain,
      publisherName,
      sourceCategory: categorized.source_category,
      metadata: {
        firstSeenUrl: sourceUrl,
        ...(publisherName ? { siteName: publisherName } : {}),
      },
    },
  });
}

async function analyzeAndSaveNews({
  userId,
  content,
  sourceUrl = null,
  articleMetadata = null,
}) {
  const prisma = getPrisma();
  const aiResult = await analyzeNews(content);

  const {
    overall_result,
    overall_confidence,
    explanation,
    bias = {},
    claims = [],
    sentence_analysis = [],
  } = aiResult || {};

  if (!overall_result || typeof overall_confidence !== 'number') {
    const error = new Error('AI analysis failed to produce valid results.');
    error.statusCode = 502;
    throw error;
  }

  const biasType = typeof bias.type === 'string' ? bias.type : null;
  const biasScore =
    typeof bias.score === 'number' && !Number.isNaN(bias.score) ? bias.score : null;
  const emotionalTone =
    typeof bias.emotional_tone === 'string' ? bias.emotional_tone : null;

  let factCheckResults = {
    claims: [],
    credibilityWarning: null,
    credibilityScore: null,
    stats: null,
  };
  try {
    const factChecks = await checkMultipleClaims(claims);
    const credibility = analyzeCredibility(factChecks);
    if (credibility.warning) {
      factCheckResults.credibilityWarning = credibility.warning;
    }
    factCheckResults.credibilityScore =
      typeof credibility.credibilityScore === 'number'
        ? credibility.credibilityScore
        : null;
    factCheckResults.stats = credibility.stats || null;
    factCheckResults.claims = factChecks;
  } catch (error) {
    console.warn('Fact-check failed gracefully:', error.message);
  }

  const evidenceMap = buildEvidenceByClaim(factCheckResults.claims);
  const claimRecords = buildLegacyClaimRecords(claims, evidenceMap);
  const sentenceRecords = buildSentenceRecords(sentence_analysis);
  const sourceRecord = await resolveSourceRecord(prisma, sourceUrl, articleMetadata);

  const shouldCreateSourceAnalysis = Boolean(sourceRecord || sourceUrl || factCheckResults.stats);

  const savedAnalysis = await prisma.analysis.create({
    data: {
      userId,
      overallResult: overall_result,
      overallConfidence: overall_confidence,
      explanation: explanation || null,
      factCheckWarning: factCheckResults.credibilityWarning,
      aiMetadata: {
        claimCount: claimRecords.length,
        sentenceCount: sentenceRecords.length,
        factCheckStats: factCheckResults.stats,
        rawBias: bias,
      },
      article: {
        create: {
          title: articleMetadata?.title || null,
          content,
          sourceUrl,
          metadata: articleMetadata
            ? {
                author: articleMetadata.author || null,
                publishedTime: articleMetadata.publishedTime || null,
                siteName: articleMetadata.siteName || null,
                domain: articleMetadata.domain || null,
                wordCount: content.split(/\s+/).filter(Boolean).length,
              }
            : {
                wordCount: content.split(/\s+/).filter(Boolean).length,
              },
        },
      },
      claims: claimRecords.length > 0 ? { create: claimRecords } : undefined,
      sentenceAnalyses:
        sentenceRecords.length > 0 ? { create: sentenceRecords } : undefined,
      biasAnalysis: {
        create: {
          biasType,
          biasScore,
          emotionalTone,
          metadata: {
            rawBias: bias,
          },
        },
      },
      sourceAnalysis: shouldCreateSourceAnalysis
        ? {
            create: {
              sourceId: sourceRecord?.id || null,
              sourceUrl,
              credibilityScore: factCheckResults.credibilityScore,
              metadata: {
                domain: sourceRecord?.domain || null,
                factCheckStats: factCheckResults.stats,
              },
            },
          }
        : undefined,
      historyEntries: {
        create: {
          userId,
          action: 'CREATED',
          snapshot: {
            overallResult: overall_result,
            overallConfidence: overall_confidence,
            biasType,
            sourceUrl,
          },
        },
      },
    },
  });

  const responsePayload = {
    news_id: savedAnalysis.id,
    analysis_id: savedAnalysis.id,
    content,
    overall_result,
    overall_confidence,
    explanation: explanation || '',
    bias: {
      type: biasType,
      score: biasScore,
      emotional_tone: emotionalTone,
    },
    bias_type: biasType,
    bias_score: biasScore,
    emotional_tone: emotionalTone,
    claims,
    sentence_analysis,
    fact_check_warning: factCheckResults.credibilityWarning,
    result: overall_result,
    confidence: overall_confidence,
  };

  if (sourceUrl) {
    responsePayload.source_url = sourceUrl;
  }

  return responsePayload;
}

async function ensureUserExists(prisma, userId) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  if (!user) {
    const error = new Error('User not found.');
    error.statusCode = 404;
    throw error;
  }
}

export async function verifyEvidence(req, res, next) {
  try {
    const {
      text,
      url,
      input_type,
      input_timestamp,
      confirmed_claims,
      article_metadata,
    } = req.body;

    const parsedUserId = parsePositiveIntId(req.user.userId, 'userId');
    const prisma = getPrisma();
    await ensureUserExists(prisma, parsedUserId);

    const inputTimestamp = input_timestamp || formatTimestampInIST();
    let targetText = text || '';
    let sourceUrl = url || null;
    let articleMetadata = article_metadata || null;
    let resolvedInputType = input_type || (url ? 'url' : 'text');

    if (url && !targetText) {
      const normalizedUrl = validateAndNormalizeUrl(url);
      await assertNotPrivateHost(normalizedUrl);
      const html = await fetchHtml(normalizedUrl);
      targetText = extractArticleText(html);
      articleMetadata = extractArticleMetadata(html, normalizedUrl);
      sourceUrl = normalizedUrl;
      resolvedInputType = 'url';
    }

    const pipelineResult = await runVerificationPipeline({
      text: targetText || confirmed_claims?.map((c) => c.original_text).join(' ') || '',
      confirmedClaims: confirmed_claims || null,
      inputTimestamp,
    });

    const allEvidenceItems = Object.values(pipelineResult.evidence_by_claim || {}).flat();
    const docIdByEvidenceKey = await indexEvidenceDocuments(prisma, allEvidenceItems);
    const sourceRecord = await resolveSourceRecord(prisma, sourceUrl, articleMetadata);

    const claimCreateData = pipelineResult.claims.map((claimReport) => {
      const claimEvidence = pipelineResult.evidence_by_claim?.[claimReport.claim_id] || [];
      return {
        claimKey: claimReport.claim_id,
        claimText: claimReport.normalized_claim || claimReport.original_claim,
        originalText: claimReport.original_claim,
        normalizedEnglish: claimReport.normalized_claim,
        language: claimReport.language,
        entities: claimReport.entities || [],
        isVerifiable: claimReport.is_verifiable,
        nonVerifiableReason: claimReport.non_verifiable_reason || null,
        inputTimestamp: parseOptionalDate(inputTimestamp),
        claimDate: claimReport.claim_date || null,
        eventDate: claimReport.event_date || null,
        referencePeriod: claimReport.reference_period || null,
        location: claimReport.location || null,
        evidenceOutcome: claimReport.evidence_outcome,
        evidenceSufficiency: claimReport.evidence_sufficiency,
        previouslyFactChecked: claimReport.previously_fact_checked,
        abstentionReason: claimReport.abstention_reason || null,
        temporalStatus: claimReport.temporal_status || null,
        temporalWarnings: claimReport.temporal_warnings || [],
        conflictType: claimReport.conflict_type || null,
        conflictExplanation: claimReport.conflict_explanation || null,
        limitations: claimReport.limitations || [],
        metadata: {
          sufficiencySignals: claimReport.sufficiency_signals || null,
          factCheckMatches: claimReport.fact_check_matches || [],
        },
        evidence:
          claimEvidence.length > 0
            ? {
                create: claimEvidence.map((ev) => ({
                  evidenceKey: ev.evidence_id,
                  evidenceDocumentId: docIdByEvidenceKey.get(ev.evidence_id) || null,
                  sourceName: ev.publisher_name || ev.domain || 'Unknown',
                  sourceUrl: ev.url || null,
                  title: ev.title || null,
                  passage: ev.passage,
                  passageSource: ev.passage_source || null,
                  sourceCategory: ev.source_category || null,
                  rating: ev.fact_check_metadata?.rating || null,
                  stance: ev.stance || 'Contextual / Neutral',
                  directness: ev.directness || null,
                  isPrimaryRecord: Boolean(ev.is_primary_record),
                  entailsClaim: Boolean(ev.entails_claim),
                  temporalConsistency: ev.temporal_consistency || null,
                  retrievalMethod: ev.retrieval_method || null,
                  provider: ev.provider || null,
                  dedupeGroup: ev.dedupe_group || null,
                  isIndependentSource: ev.is_independent_source !== false,
                  publishedAt: parseOptionalDate(ev.publication_date),
                  retrievedAt: parseOptionalDate(ev.retrieved_at),
                  rationale: ev.classification_rationale || null,
                  metadata: {
                    publicationDateRaw: ev.publication_date || null,
                    factCheckMetadata: ev.fact_check_metadata || null,
                    temporalFlags: ev.temporal_flags || [],
                    isSyndicatedDuplicate: Boolean(ev.is_syndicated_duplicate),
                  },
                })),
              }
            : undefined,
      };
    });

    const articleContent =
      targetText ||
      confirmed_claims?.map((c) => c.original_text).join('\n') ||
      '';

    const savedAnalysis = await prisma.analysis.create({
      data: {
        userId: parsedUserId,
        processingStatus: 'COMPLETED',
        evidenceOutcome: pipelineResult.overall_outcome,
        previouslyFactChecked: pipelineResult.previously_fact_checked,
        abstentionReason: pipelineResult.abstention_reason || null,
        inputType: resolvedInputType,
        inputLanguage: pipelineResult.input_language,
        inputTimestamp: parseOptionalDate(inputTimestamp),
        aiMetadata: {
          pipelineVersion: 'evidencelens-v1',
          temporalWarnings: pipelineResult.temporal_warnings,
          limitations: pipelineResult.limitations,
          retrievalSummaries: pipelineResult.retrieval_summaries,
        },
        article: {
          create: {
            title: articleMetadata?.title || null,
            rawInput: text || sourceUrl || articleContent,
            content: articleContent,
            sourceUrl,
            language: pipelineResult.input_language,
            author: articleMetadata?.author || null,
            publishedAt: parseOptionalDate(articleMetadata?.publishedTime),
            metadata: articleMetadata || undefined,
          },
        },
        claims: claimCreateData.length > 0 ? { create: claimCreateData } : undefined,
        sourceAnalysis:
          sourceRecord || sourceUrl
            ? {
                create: {
                  sourceId: sourceRecord?.id || null,
                  sourceUrl,
                  metadata: {
                    domain: sourceRecord?.domain || null,
                    sourceCategory: sourceRecord?.sourceCategory || null,
                  },
                },
              }
            : undefined,
        historyEntries: {
          create: {
            userId: parsedUserId,
            action: 'VERIFIED',
            snapshot: {
              overallOutcome: pipelineResult.overall_outcome,
              previouslyFactChecked: pipelineResult.previously_fact_checked,
              inputType: resolvedInputType,
              inputLanguage: pipelineResult.input_language,
              sourceUrl,
            },
          },
        },
      },
    });

    res.json({
      analysis_id: savedAnalysis.id,
      news_id: savedAnalysis.id,
      input_type: resolvedInputType,
      source_url: sourceUrl,
      article_metadata: articleMetadata,
      ...pipelineResult,
    });
  } catch (error) {
    next(error);
  }
}

export async function predictNews(req, res, next) {
  try {
    const { text } = req.body;
    validateText(text);

    const parsedUserId = parsePositiveIntId(req.user.userId, 'userId');
    const prisma = getPrisma();
    await ensureUserExists(prisma, parsedUserId);

    const payload = await analyzeAndSaveNews({
      userId: parsedUserId,
      content: text,
      sourceUrl: null,
    });

    res.json(payload);
  } catch (error) {
    next(error);
  }
}

export async function predictNewsFromUrl(req, res, next) {
  try {
    const { url } = req.body;
    const parsedUserId = parsePositiveIntId(req.user.userId, 'userId');
    const prisma = getPrisma();
    await ensureUserExists(prisma, parsedUserId);

    const normalizedUrl = validateAndNormalizeUrl(url);
    await assertNotPrivateHost(normalizedUrl);
    const html = await fetchHtml(normalizedUrl);
    const extractedText = extractArticleText(html);
    const articleMetadata = extractArticleMetadata(html, normalizedUrl);

    const payload = await analyzeAndSaveNews({
      userId: parsedUserId,
      content: extractedText,
      sourceUrl: normalizedUrl,
      articleMetadata,
    });

    res.json(payload);
  } catch (error) {
    next(error);
  }
}

export async function getHistory(req, res, next) {
  try {
    const parsedUserId = parsePositiveIntId(req.user.userId, 'userId');
    const prisma = getPrisma();

    const rows = await prisma.analysis.findMany({
      where: { userId: parsedUserId },
      include: {
        article: true,
        sourceAnalysis: {
          include: {
            source: true,
          },
        },
        _count: {
          select: { claims: true },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(
      rows.map((row) => ({
        id: row.id,
        text: row.article?.content || '',
        content: row.article?.content || '',
        title: row.article?.title || null,
        source_url: row.article?.sourceUrl || null,
        source_domain: row.sourceAnalysis?.source?.domain || null,
        source_category: row.sourceAnalysis?.source?.sourceCategory || null,
        evidence_outcome: row.evidenceOutcome || row.overallResult || EVIDENCE_OUTCOMES.INSUFFICIENT,
        previously_fact_checked: Boolean(row.previouslyFactChecked),
        abstention_reason: row.abstentionReason || null,
        input_type: row.inputType || 'text',
        input_language: row.inputLanguage || 'en',
        claims_count: row._count?.claims || 0,
        result: row.overallResult || null,
        confidence: row.overallConfidence ?? null,
        created_at: row.createdAt,
      }))
    );
  } catch (error) {
    next(error);
  }
}

export async function getArticleWithClaims(req, res, next) {
  try {
    const { articleId } = req.params;
    const parsedUserId = parsePositiveIntId(req.user.userId, 'userId');
    const parsedAnalysisId = parsePositiveIntId(articleId, 'articleId');
    const prisma = getPrisma();

    const analysis = await prisma.analysis.findFirst({
      where: { id: parsedAnalysisId, userId: parsedUserId },
      include: {
        article: true,
        sourceAnalysis: {
          include: {
            source: true,
          },
        },
        claims: {
          orderBy: { createdAt: 'asc' },
          include: {
            evidence: {
              orderBy: { createdAt: 'asc' },
            },
          },
        },
      },
    });

    if (!analysis) {
      const error = new Error('Article not found.');
      error.statusCode = 404;
      throw error;
    }

    const mappedClaims = analysis.claims.map((claim) => {
      const formatPassage = (ev) => ({
        evidence_id: ev.evidenceKey || `ev_${ev.id}`,
        publisher_name: ev.sourceName,
        source_category: ev.sourceCategory || null,
        url: ev.sourceUrl || null,
        publication_date:
          ev.metadata?.publicationDateRaw ||
          (ev.publishedAt ? ev.publishedAt.toISOString().slice(0, 10) : null),
        directness: ev.directness || 'indirect',
        is_independent_source: ev.isIndependentSource !== false,
        passage: ev.passage || ev.title || claim.claimText,
        rationale: ev.rationale || null,
        retrieval_method: ev.retrievalMethod || null,
        temporal_consistency: ev.temporalConsistency || null,
        rating: ev.rating || null,
      });

      const supporting = claim.evidence.filter((e) => e.stance === 'Supports' || e.stance === 'supporting');
      const contradicting = claim.evidence.filter((e) => e.stance === 'Contradicts' || e.stance === 'contradicting');
      const contextual = claim.evidence.filter(
        (e) =>
          e.stance !== 'Supports' &&
          e.stance !== 'supporting' &&
          e.stance !== 'Contradicts' &&
          e.stance !== 'contradicting' &&
          e.stance !== 'Irrelevant'
      );

      return {
        claim_id: claim.claimKey || `c_${claim.id}`,
        original_claim: claim.originalText || claim.claimText,
        normalized_claim: claim.normalizedEnglish || claim.claimText,
        language: claim.language || 'en',
        entities: Array.isArray(claim.entities) ? claim.entities : [],
        is_verifiable: claim.isVerifiable,
        non_verifiable_reason: claim.nonVerifiableReason || null,
        claim_date: claim.claimDate || null,
        event_date: claim.eventDate || null,
        reference_period: claim.referencePeriod || null,
        location: claim.location || null,
        evidence_outcome:
          claim.evidenceOutcome || claim.verdict || EVIDENCE_OUTCOMES.INSUFFICIENT,
        evidence_sufficiency: claim.evidenceSufficiency || 'insufficient',
        previously_fact_checked: Boolean(claim.previouslyFactChecked),
        fact_check_matches: Array.isArray(claim.metadata?.factCheckMatches)
          ? claim.metadata.factCheckMatches
          : [],
        supporting_passages: supporting.map(formatPassage),
        contradicting_passages: contradicting.map(formatPassage),
        contextual_passages: contextual.map(formatPassage),
        temporal_status: claim.temporalStatus || 'consistent',
        temporal_warnings: Array.isArray(claim.temporalWarnings)
          ? claim.temporalWarnings
          : [],
        conflict_type: claim.conflictType || 'none',
        conflict_explanation: claim.conflictExplanation || null,
        abstention_reason: claim.abstentionReason || null,
        sufficiency_signals: claim.metadata?.sufficiencySignals || null,
        limitations: Array.isArray(claim.limitations) ? claim.limitations : [],
      };
    });

    res.json({
      id: analysis.id,
      analysis_id: analysis.id,
      title: analysis.article?.title || null,
      content: analysis.article?.content || '',
      text: analysis.article?.content || '',
      source_url: analysis.article?.sourceUrl || null,
      input_type: analysis.inputType || 'text',
      input_language: analysis.inputLanguage || 'en',
      input_timestamp: analysis.inputTimestamp || analysis.createdAt,
      overall_outcome:
        analysis.evidenceOutcome ||
        analysis.overallResult ||
        EVIDENCE_OUTCOMES.INSUFFICIENT,
      previously_fact_checked: Boolean(analysis.previouslyFactChecked),
      abstention_reason: analysis.abstentionReason || null,
      temporal_warnings: Array.isArray(analysis.aiMetadata?.temporalWarnings)
        ? analysis.aiMetadata.temporalWarnings
        : [],
      limitations: Array.isArray(analysis.aiMetadata?.limitations)
        ? analysis.aiMetadata.limitations
        : [],
      source: analysis.sourceAnalysis?.source
        ? {
            domain: analysis.sourceAnalysis.source.domain,
            publisher_name: analysis.sourceAnalysis.source.publisherName,
            source_category: analysis.sourceAnalysis.source.sourceCategory,
          }
        : null,
      claims: mappedClaims,
      created_at: analysis.createdAt,
    });
  } catch (error) {
    next(error);
  }
}

export async function getAnalytics(req, res, next) {
  try {
    const parsedUserId = parsePositiveIntId(req.user.userId, 'userId');
    const prisma = getPrisma();

    const [
      totalAnalyses,
      totalClaims,
      supportsCount,
      contradictsCount,
      conflictingCount,
      insufficientCount,
      previouslyFactCheckedCount,
      temporalMismatchCount,
      retrievalByMethod,
      evidenceByCategory,
      trendRows,
    ] = await Promise.all([
      prisma.analysis.count({ where: { userId: parsedUserId } }),
      prisma.claim.count({ where: { analysis: { userId: parsedUserId } } }),
      prisma.analysis.count({
        where: { userId: parsedUserId, evidenceOutcome: EVIDENCE_OUTCOMES.SUPPORTS },
      }),
      prisma.analysis.count({
        where: { userId: parsedUserId, evidenceOutcome: EVIDENCE_OUTCOMES.CONTRADICTS },
      }),
      prisma.analysis.count({
        where: { userId: parsedUserId, evidenceOutcome: EVIDENCE_OUTCOMES.CONFLICTING },
      }),
      prisma.analysis.count({
        where: { userId: parsedUserId, evidenceOutcome: EVIDENCE_OUTCOMES.INSUFFICIENT },
      }),
      prisma.analysis.count({
        where: { userId: parsedUserId, previouslyFactChecked: true },
      }),
      prisma.claim.count({
        where: {
          analysis: { userId: parsedUserId },
          temporalStatus: {
            in: [
              'recycled_old_event',
              'stale_statistic',
              'publication_before_claimed_event',
              'timeline_mismatch',
            ],
          },
        },
      }),
      prisma.evidence.groupBy({
        by: ['retrievalMethod'],
        where: {
          claim: { analysis: { userId: parsedUserId } },
          retrievalMethod: { not: null },
        },
        _count: { _all: true },
      }),
      prisma.evidence.groupBy({
        by: ['sourceCategory'],
        where: {
          claim: { analysis: { userId: parsedUserId } },
          sourceCategory: { not: null },
        },
        _count: { _all: true },
      }),
      prisma.$queryRaw`
        SELECT TO_CHAR(created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD') AS date,
               COUNT(*)::int AS count
        FROM analyses
        WHERE user_id = ${parsedUserId}
        GROUP BY 1
        ORDER BY 1 ASC
      `,
    ]);

    const retrievalMethods = {};
    for (const row of retrievalByMethod) {
      if (row.retrievalMethod) {
        retrievalMethods[row.retrievalMethod] = row._count._all;
      }
    }

    const sourceCategories = {};
    for (const row of evidenceByCategory) {
      if (row.sourceCategory) {
        sourceCategories[row.sourceCategory] = row._count._all;
      }
    }

    const dailyTrend = trendRows.map((row) => ({
      date: row.date,
      count: Number(row.count),
    }));

    res.json({
      total_analyses: totalAnalyses,
      total_claims: totalClaims,
      outcome_counts: {
        supports: supportsCount,
        contradicts: contradictsCount,
        conflicting: conflictingCount,
        insufficient: insufficientCount,
      },
      previously_fact_checked_count: previouslyFactCheckedCount,
      temporal_mismatch_count: temporalMismatchCount,
      retrieval_stats: {
        by_method: retrievalMethods,
        by_source_category: sourceCategories,
      },
      daily_trend: dailyTrend,
    });
  } catch (error) {
    next(error);
  }
}

export async function clearHistory(req, res, next) {
  try {
    const parsedUserId = parsePositiveIntId(req.user.userId, 'userId');
    const prisma = getPrisma();

    const result = await prisma.analysis.deleteMany({
      where: { userId: parsedUserId },
    });

    res.json({
      message: 'History cleared successfully.',
      deleted_count: result.count,
    });
  } catch (error) {
    next(error);
  }
}

export async function deleteArticle(req, res, next) {
  try {
    const { articleId } = req.params;
    const parsedUserId = parsePositiveIntId(req.user.userId, 'userId');
    const parsedAnalysisId = parsePositiveIntId(articleId, 'articleId');
    const prisma = getPrisma();

    const result = await prisma.analysis.deleteMany({
      where: { id: parsedAnalysisId, userId: parsedUserId },
    });

    if (result.count === 0) {
      const error = new Error('Article not found.');
      error.statusCode = 404;
      throw error;
    }

    res.json({
      message: 'Article deleted successfully.',
      deleted_id: articleId,
    });
  } catch (error) {
    next(error);
  }
}

export async function getSourcesComparison(req, res, next) {
  try {
    const parsedUserId = parsePositiveIntId(req.user.userId, 'userId');
    const prisma = getPrisma();

    const rows = await prisma.sourceAnalysis.findMany({
      where: {
        analysis: { userId: parsedUserId },
        sourceId: { not: null },
      },
      include: {
        source: true,
        analysis: {
          include: {
            article: { select: { title: true, sourceUrl: true } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });

    const grouped = new Map();

    for (const row of rows) {
      const source = row.source;
      if (!source) continue;

      if (!grouped.has(source.domain)) {
        grouped.set(source.domain, {
          id: source.id,
          domain: source.domain,
          publisher_name: source.publisherName || source.domain,
          source_category: source.sourceCategory || 'News Reporting',
          total_articles: 0,
          outcome_breakdown: {
            supports: 0,
            contradicts: 0,
            conflicting: 0,
            insufficient: 0,
          },
          last_analyzed_at: row.createdAt,
          recent_articles: [],
        });
      }

      const entry = grouped.get(source.domain);
      entry.total_articles += 1;

      const outcome = row.analysis.evidenceOutcome;
      if (outcome === EVIDENCE_OUTCOMES.SUPPORTS) entry.outcome_breakdown.supports += 1;
      else if (outcome === EVIDENCE_OUTCOMES.CONTRADICTS) entry.outcome_breakdown.contradicts += 1;
      else if (outcome === EVIDENCE_OUTCOMES.CONFLICTING) entry.outcome_breakdown.conflicting += 1;
      else entry.outcome_breakdown.insufficient += 1;

      if (entry.recent_articles.length < 3) {
        entry.recent_articles.push({
          analysis_id: row.analysisId,
          title: row.analysis.article?.title || null,
          source_url: row.analysis.article?.sourceUrl || row.sourceUrl,
          evidence_outcome: outcome || EVIDENCE_OUTCOMES.INSUFFICIENT,
          previously_fact_checked: Boolean(row.analysis.previouslyFactChecked),
          created_at: row.createdAt,
        });
      }
    }

    res.json({ sources: Array.from(grouped.values()) });
  } catch (error) {
    next(error);
  }
}

export async function compareSources(req, res, next) {
  try {
    const { urls } = req.body;
    const prisma = getPrisma();

    const settled = await Promise.allSettled(
      urls.map((url) => analyzeUrlForComparison(url))
    );

    const results = settled.map((outcome, index) => {
      if (outcome.status === 'fulfilled') {
        return outcome.value;
      }
      return {
        url: urls[index],
        domain: null,
        error: outcome.reason?.message || 'Failed to analyze source URL.',
      };
    });

    await Promise.all(
      results
        .filter((item) => !item.error && item.domain)
        .map((item) =>
          prisma.source.upsert({
            where: { domain: item.domain },
            update: {
              ...(item.publisher_name ? { publisherName: item.publisher_name } : {}),
              sourceCategory: item.source_category || undefined,
              metadata: {
                lastComparedUrl: item.url,
              },
            },
            create: {
              domain: item.domain,
              publisherName: item.publisher_name || null,
              sourceCategory: item.source_category || 'News Reporting',
              metadata: {
                firstComparedUrl: item.url,
              },
            },
          })
        )
    );

    const comparison = buildComparisonSummary(results);
    if (!comparison || comparison.total_compared < 2) {
      const error = new Error(
        'Could not analyze at least 2 of the provided URLs for comparison.'
      );
      error.statusCode = 400;
      throw error;
    }

    res.json({
      sources: results,
      comparison,
    });
  } catch (error) {
    next(error);
  }
}

export async function extractClaimsFromInput(req, res, next) {
  try {
    const { text, url, input_timestamp } = req.body;
    const inputTimestamp = input_timestamp || formatTimestampInIST();

    let targetText = text || '';
    let inputType = 'text';
    let sourceUrl = null;
    let articleMetadata = null;

    if (url) {
      inputType = 'url';
      const normalizedUrl = validateAndNormalizeUrl(url);
      await assertNotPrivateHost(normalizedUrl);
      const html = await fetchHtml(normalizedUrl);
      targetText = extractArticleText(html);
      articleMetadata = extractArticleMetadata(html, normalizedUrl);
      sourceUrl = normalizedUrl;
    }

    const extraction = await extractClaims({
      text: targetText,
      inputTimestamp,
    });

    res.json({
      input_type: inputType,
      source_url: sourceUrl,
      article_metadata: articleMetadata,
      extracted_text: url ? targetText : undefined,
      extraction,
    });
  } catch (error) {
    next(error);
  }
}

export async function extractTextOcr(req, res, next) {
  try {
    const { imageBase64, mimeType } = req.body;
    const result = await extractTextFromScreenshot({ imageBase64, mimeType });
    res.json(result);
  } catch (error) {
    next(error);
  }
}
