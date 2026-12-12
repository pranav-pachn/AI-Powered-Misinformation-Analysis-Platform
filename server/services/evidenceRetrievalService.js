import { searchFactChecks, tokenizeForMatch } from './factCheckService.js';
import { fetchGoogleNewsRss, searchWeb } from './webSearchService.js';
import { searchHistoricalEvidence } from './evidenceIndexService.js';
import { canonicalizeUrl } from './urlExtractService.js';
import { normalizeIsoDateOrNull } from './claimExtractorService.js';

export function computeTextJaccard(textA, textB) {
  const tokensA = new Set(tokenizeForMatch(textA));
  const tokensB = new Set(tokenizeForMatch(textB));
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection += 1;
  }
  const union = new Set([...tokensA, ...tokensB]).size;
  return union > 0 ? intersection / union : 0;
}

export function deduplicateAndGroupEvidence(items) {
  const seenCanonical = new Set();
  const deduped = [];

  for (const item of items) {
    const canonical = item.canonical_url || canonicalizeUrl(item.url || '');
    const key = canonical || `${item.provider}:${item.publisher_name}:${item.title || item.passage.slice(0, 60)}`;
    if (seenCanonical.has(key)) continue;
    seenCanonical.add(key);

    // Detect syndicated / repeated reporting across distinct URLs
    let dedupeGroup = null;
    let isSyndicatedDuplicate = false;

    for (let i = 0; i < deduped.length; i++) {
      const existing = deduped[i];
      const titleSim =
        item.title && existing.title
          ? computeTextJaccard(item.title, existing.title)
          : 0;
      const passageSim = computeTextJaccard(item.passage, existing.passage);

      if (titleSim >= 0.72 || passageSim >= 0.72) {
        dedupeGroup = existing.dedupe_group;
        isSyndicatedDuplicate = true;
        break;
      }
    }

    if (!dedupeGroup) {
      dedupeGroup = `grp_${String(deduped.length + 1).padStart(2, '0')}`;
    }

    deduped.push({
      ...item,
      canonical_url: canonical || null,
      dedupe_group: dedupeGroup,
      is_syndicated_duplicate: isSyndicatedDuplicate,
    });
  }

  return deduped.map((item, idx) => ({
    evidence_id: `ev_${String(idx + 1).padStart(2, '0')}`,
    ...item,
  }));
}

function normalizeFactCheckResults(factCheckRes, retrievedAt) {
  if (!factCheckRes?.found || !Array.isArray(factCheckRes.claims)) {
    return [];
  }

  return factCheckRes.claims
    .filter((fc) => fc.url || fc.reviewed_claim)
    .map((fc) => ({
      retrieval_method: 'fact_check_api',
      provider: 'google_fact_check',
      url: fc.url || null,
      canonical_url: canonicalizeUrl(fc.url || '') || null,
      domain: fc.publisher_site || null,
      publisher_name: fc.publisher_name || fc.reviewer || 'Unknown',
      title: fc.title || fc.reviewed_claim || null,
      passage: fc.reviewed_claim
        ? `Fact-checked claim: "${fc.reviewed_claim}" — Rating: ${fc.rating}`
        : `Rating: ${fc.rating}`,
      passage_source: 'claim_review',
      publication_date: normalizeIsoDateOrNull(fc.publishedDate),
      retrieved_at: retrievedAt,
      fact_check_metadata: {
        reviewed_claim: fc.reviewed_claim || null,
        claimant: fc.claimant || null,
        claim_date: normalizeIsoDateOrNull(fc.claim_date),
        rating: fc.rating || fc.claimReview,
        match_score: fc.match_score,
        match_type: fc.match_type,
      },
    }));
}

export async function retrieveEvidenceForClaim(
  claim,
  {
    includeRssSupplement = true,
    factCheckFn = searchFactChecks,
    webSearchFn = searchWeb,
    rssFn = fetchGoogleNewsRss,
    historicalFn = searchHistoricalEvidence,
  } = {}
) {
  const claimId = claim.claim_id || 'c_01';
  const englishQuery = claim.normalized_english || claim.original_text;
  const originalQuery = claim.original_text || englishQuery;
  const retrievedAt = new Date().toISOString();

  // Query English normalized claim + original Hindi/Hinglish text for Fact Check API when distinct
  const shouldQueryOriginal =
    originalQuery &&
    originalQuery.toLowerCase() !== englishQuery.toLowerCase();

  const [
    factCheckEn,
    factCheckOrig,
    webSearchRes,
    rssRes,
    historicalRes,
  ] = await Promise.all([
    factCheckFn(englishQuery),
    shouldQueryOriginal ? factCheckFn(originalQuery) : Promise.resolve(null),
    webSearchFn(englishQuery),
    includeRssSupplement
      ? rssFn(englishQuery, { language: claim.language })
      : Promise.resolve({ ok: true, provider: 'google_news_rss', results: [], error: null }),
    historicalFn(claim),
  ]);

  const combinedRaw = [
    ...normalizeFactCheckResults(factCheckEn, retrievedAt),
    ...normalizeFactCheckResults(factCheckOrig, retrievedAt),
    ...(webSearchRes?.results || []),
    ...(rssRes?.results || []),
    ...(historicalRes?.results || []),
  ];

  const evidence = deduplicateAndGroupEvidence(combinedRaw).map((item) => ({
    ...item,
    claim_id: claimId,
  }));

  const warnings = [];
  if (factCheckEn && !factCheckEn.ok && factCheckEn.error) {
    warnings.push(`Fact Check API: ${factCheckEn.error}`);
  }
  if (webSearchRes && !webSearchRes.ok && webSearchRes.error) {
    warnings.push(`Web Search: ${webSearchRes.error}`);
  }
  if (rssRes && !rssRes.ok && rssRes.error) {
    warnings.push(`RSS Supplement: ${rssRes.error}`);
  }
  if (historicalRes && !historicalRes.ok && historicalRes.error) {
    warnings.push(`Historical Index: ${historicalRes.error}`);
  }

  return {
    claim_id: claimId,
    evidence,
    retrieval_summary: {
      fact_check_api: {
        configured: Boolean(factCheckEn?.configured),
        ok: Boolean(factCheckEn?.ok),
        count:
          normalizeFactCheckResults(factCheckEn, retrievedAt).length +
          normalizeFactCheckResults(factCheckOrig, retrievedAt).length,
        error: factCheckEn?.error || null,
      },
      web_search: {
        configured: Boolean(webSearchRes?.configured),
        ok: Boolean(webSearchRes?.ok),
        provider: webSearchRes?.provider || null,
        count: webSearchRes?.results?.length || 0,
        error: webSearchRes?.error || null,
      },
      rss_supplement: {
        enabled: includeRssSupplement,
        ok: Boolean(rssRes?.ok),
        count: rssRes?.results?.length || 0,
        error: rssRes?.error || null,
      },
      historical_index: {
        ok: Boolean(historicalRes?.ok),
        count: historicalRes?.results?.length || 0,
        error: historicalRes?.error || null,
      },
      total_unique: evidence.length,
      independent_groups: new Set(evidence.map((e) => e.dedupe_group)).size,
      warnings,
    },
  };
}
