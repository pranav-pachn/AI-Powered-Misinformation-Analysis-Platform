import {
  validateAndNormalizeUrl,
  assertNotPrivateHost,
  fetchHtml,
  extractArticleText,
  extractArticleMetadata,
} from './urlExtractService.js';
import { categorizeSource } from './sourceCategorizerService.js';
import { runVerificationPipeline } from './verificationPipelineService.js';
import { EVIDENCE_OUTCOMES } from './abstentionGateService.js';

export function buildComparisonSummary(results) {
  const succeeded = results.filter((item) => !item.error);
  if (succeeded.length === 0) {
    return null;
  }

  const outcomeCounts = {
    supports: succeeded.filter((i) => i.overall_outcome === EVIDENCE_OUTCOMES.SUPPORTS).length,
    contradicts: succeeded.filter((i) => i.overall_outcome === EVIDENCE_OUTCOMES.CONTRADICTS).length,
    conflicting: succeeded.filter((i) => i.overall_outcome === EVIDENCE_OUTCOMES.CONFLICTING).length,
    insufficient: succeeded.filter((i) => i.overall_outcome === EVIDENCE_OUTCOMES.INSUFFICIENT).length,
  };

  let consensusOutcome = EVIDENCE_OUTCOMES.CONFLICTING;
  if (outcomeCounts.supports === succeeded.length) {
    consensusOutcome = EVIDENCE_OUTCOMES.SUPPORTS;
  } else if (outcomeCounts.contradicts === succeeded.length) {
    consensusOutcome = EVIDENCE_OUTCOMES.CONTRADICTS;
  } else if (outcomeCounts.insufficient === succeeded.length) {
    consensusOutcome = EVIDENCE_OUTCOMES.INSUFFICIENT;
  } else if (outcomeCounts.supports === 0 && outcomeCounts.contradicts === 0) {
    consensusOutcome = EVIDENCE_OUTCOMES.INSUFFICIENT;
  }

  const categoryBreakdown = {};
  for (const item of succeeded) {
    const cat = item.source_category || 'News Reporting';
    categoryBreakdown[cat] = (categoryBreakdown[cat] || 0) + 1;
  }

  const totalClaimsExtracted = succeeded.reduce(
    (sum, item) => sum + (item.claims?.length || 0),
    0
  );
  const temporalWarningsCount = succeeded.reduce(
    (sum, item) => sum + (item.temporal_warnings?.length || 0),
    0
  );

  return {
    total_compared: succeeded.length,
    consensus_outcome: consensusOutcome,
    outcome_counts: outcomeCounts,
    source_category_breakdown: categoryBreakdown,
    total_claims_extracted: totalClaimsExtracted,
    temporal_warnings_count: temporalWarningsCount,
    sources_overview: succeeded.map((item) => ({
      domain: item.domain,
      url: item.url,
      publisher_name: item.publisher_name,
      source_category: item.source_category,
      overall_outcome: item.overall_outcome,
      previously_fact_checked: item.previously_fact_checked,
      claims_count: item.claims?.length || 0,
    })),
  };
}

export async function analyzeUrlForComparison(rawUrl) {
  const normalizedUrl = validateAndNormalizeUrl(rawUrl);
  await assertNotPrivateHost(normalizedUrl);
  const html = await fetchHtml(normalizedUrl);
  const extractedText = extractArticleText(html);
  const metadata = extractArticleMetadata(html, normalizedUrl);

  const sourceInfo = categorizeSource({
    domain: metadata.domain,
    url: normalizedUrl,
    publisher_name: metadata.siteName || metadata.domain,
    title: metadata.title,
  });

  const verification = await runVerificationPipeline({
    text: extractedText,
  });

  return {
    url: normalizedUrl,
    domain: metadata.domain,
    title: metadata.title,
    publisher_name: metadata.siteName || sourceInfo.publisher_name,
    source_category: sourceInfo.source_category,
    publication_date: metadata.publishedTime || null,
    overall_outcome: verification.overall_outcome,
    previously_fact_checked: verification.previously_fact_checked,
    abstention_reason: verification.abstention_reason,
    temporal_warnings: verification.temporal_warnings,
    limitations: verification.limitations,
    claims: verification.claims,
    word_count: extractedText.split(/\s+/).filter(Boolean).length,
  };
}
