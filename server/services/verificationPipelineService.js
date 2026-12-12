import { extractClaims, formatTimestampInIST } from './claimExtractorService.js';
import { retrieveEvidenceForClaim } from './evidenceRetrievalService.js';
import { classifyEvidencePassages } from './evidenceClassifierService.js';
import { categorizeEvidenceSources } from './sourceCategorizerService.js';
import { analyzeTemporalConsistency } from './temporalAnalyzerService.js';
import { detectConflicts } from './conflictDetectorService.js';
import { EVIDENCE_OUTCOMES, evaluateEvidenceGate } from './abstentionGateService.js';

export function aggregateOverallOutcome(claimReports = []) {
  const verifiableReports = claimReports.filter((r) => r.is_verifiable);

  if (verifiableReports.length === 0) {
    return {
      overall_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
      abstention_reason:
        claimReports[0]?.abstention_reason ||
        'No verifiable factual claims were identified in the submitted content.',
    };
  }

  const outcomes = new Set(verifiableReports.map((r) => r.evidence_outcome));

  if (
    outcomes.has(EVIDENCE_OUTCOMES.CONFLICTING) ||
    (outcomes.has(EVIDENCE_OUTCOMES.SUPPORTS) &&
      outcomes.has(EVIDENCE_OUTCOMES.CONTRADICTS))
  ) {
    return {
      overall_outcome: EVIDENCE_OUTCOMES.CONFLICTING,
      abstention_reason: null,
    };
  }

  if (outcomes.has(EVIDENCE_OUTCOMES.INSUFFICIENT)) {
    const insufficientReasons = verifiableReports
      .filter((r) => r.evidence_outcome === EVIDENCE_OUTCOMES.INSUFFICIENT)
      .map((r) => `${r.claim_id}: ${r.abstention_reason}`)
      .filter(Boolean);

    return {
      overall_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
      abstention_reason:
        insufficientReasons.join(' | ') ||
        'Insufficient independent evidence for one or more claims.',
    };
  }

  if (outcomes.size === 1 && outcomes.has(EVIDENCE_OUTCOMES.SUPPORTS)) {
    return {
      overall_outcome: EVIDENCE_OUTCOMES.SUPPORTS,
      abstention_reason: null,
    };
  }

  if (outcomes.size === 1 && outcomes.has(EVIDENCE_OUTCOMES.CONTRADICTS)) {
    return {
      overall_outcome: EVIDENCE_OUTCOMES.CONTRADICTS,
      abstention_reason: null,
    };
  }

  return {
    overall_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
    abstention_reason: 'Unable to establish a unified outcome across claims.',
  };
}

export async function verifySingleClaim(
  claim,
  {
    retrieveFn = retrieveEvidenceForClaim,
    classifyFn = classifyEvidencePassages,
    categorizeFn = categorizeEvidenceSources,
    temporalFn = analyzeTemporalConsistency,
    conflictFn = detectConflicts,
    gateFn = evaluateEvidenceGate,
  } = {}
) {
  if (!claim?.is_verifiable) {
    return {
      report: gateFn({
        claim,
        evidence: [],
        temporalAnalysis: null,
        conflictAnalysis: null,
        retrievalSummary: null,
      }),
      retrieved_evidence: [],
      retrieval_summary: null,
    };
  }

  const retrieval = await retrieveFn(claim);
  const retrievedItems = retrieval.evidence || [];

  const classified =
    retrievedItems.length > 0 ? await classifyFn(claim, retrievedItems) : [];

  const categorized = categorizeFn(classified);
  const { temporal_analysis, evidence: temporallyAnalyzed } = temporalFn(
    claim,
    categorized
  );
  const conflictAnalysis = conflictFn(temporallyAnalyzed, claim);

  const report = gateFn({
    claim,
    evidence: temporallyAnalyzed,
    temporalAnalysis: temporal_analysis,
    conflictAnalysis,
    retrievalSummary: retrieval.retrieval_summary,
  });

  return {
    report,
    retrieved_evidence: temporallyAnalyzed,
    retrieval_summary: retrieval.retrieval_summary,
  };
}

export async function runVerificationPipeline({
  text,
  confirmedClaims = null,
  inputTimestamp = formatTimestampInIST(),
  extractFn = extractClaims,
  verifyClaimFn = verifySingleClaim,
  deps = {},
} = {}) {
  const extraction = confirmedClaims
    ? {
        input_language: confirmedClaims[0]?.language || 'en',
        has_verifiable_claims: confirmedClaims.some((c) => c.is_verifiable),
        claims: confirmedClaims,
      }
    : await extractFn({ text, inputTimestamp });

  const claimResults = await Promise.all(
    extraction.claims.map((claim) => verifyClaimFn(claim, deps))
  );

  const claimReports = claimResults.map((r) => r.report);
  const { overall_outcome, abstention_reason } = aggregateOverallOutcome(claimReports);

  const previouslyFactChecked = claimReports.some((r) => r.previously_fact_checked);
  const allTemporalWarnings = Array.from(
    new Set(claimReports.flatMap((r) => r.temporal_warnings || []))
  );
  const allLimitations = Array.from(
    new Set(claimReports.flatMap((r) => r.limitations || []))
  );

  return {
    input_timestamp: inputTimestamp,
    input_language: extraction.input_language,
    overall_outcome,
    previously_fact_checked: previouslyFactChecked,
    abstention_reason,
    temporal_warnings: allTemporalWarnings,
    limitations: allLimitations,
    claims: claimReports,
    evidence_by_claim: Object.fromEntries(
      claimResults.map((r) => [r.report.claim_id, r.retrieved_evidence])
    ),
    retrieval_summaries: Object.fromEntries(
      claimResults
        .filter((r) => r.retrieval_summary)
        .map((r) => [r.report.claim_id, r.retrieval_summary])
    ),
  };
}
