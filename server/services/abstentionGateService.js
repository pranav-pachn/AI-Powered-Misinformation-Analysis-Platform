export const EVIDENCE_OUTCOMES = {
  SUPPORTS: 'Evidence supports the claim',
  CONTRADICTS: 'Evidence contradicts the claim',
  CONFLICTING: 'Conflicting evidence',
  INSUFFICIENT: 'Insufficient evidence',
};

const AUTHORITATIVE_PRIMARY_CATEGORIES = new Set([
  'Govt / Official Record',
  'Primary Doc / Research',
]);

function countIndependentGroups(items) {
  const groups = new Set();
  for (const item of items) {
    if (item.is_independent_source === false && item.dedupe_group) {
      groups.add(item.dedupe_group);
    } else if (item.dedupe_group) {
      groups.add(item.dedupe_group);
    } else {
      groups.add(item.evidence_id);
    }
  }
  return groups.size;
}

function hasDirectAuthoritativePrimary(items) {
  return items.some(
    (item) =>
      item.directness === 'direct' &&
      (AUTHORITATIVE_PRIMARY_CATEGORIES.has(item.source_category) ||
        item.is_primary_record === true)
  );
}

function hasExactDirectFactCheck(items) {
  return items.some(
    (item) =>
      item.source_category === 'Fact-Check Org' &&
      item.directness === 'direct' &&
      item.fact_check_metadata?.match_type === 'exact'
  );
}

function isOpinionOnly(items) {
  return (
    items.length > 0 &&
    items.every((item) => item.source_category === 'Opinion / Commentary')
  );
}

function collectPreviouslyFactCheckedStatus(evidenceItems) {
  const matches = evidenceItems
    .filter(
      (item) =>
        item.fact_check_metadata &&
        (item.fact_check_metadata.match_type === 'exact' ||
          item.fact_check_metadata.match_type === 'approximate')
    )
    .map((item) => ({
      evidence_id: item.evidence_id,
      publisher_name: item.publisher_name,
      url: item.url || null,
      rating: item.fact_check_metadata.rating || null,
      reviewed_claim: item.fact_check_metadata.reviewed_claim || null,
      match_type: item.fact_check_metadata.match_type,
      match_score: item.fact_check_metadata.match_score ?? null,
      publication_date: item.publication_date || null,
    }));

  return {
    previously_fact_checked: matches.length > 0,
    fact_check_matches: matches,
  };
}

function buildLimitations({
  retrievalSummary,
  temporalAnalysis,
  evidenceItems,
  abstentionReason,
}) {
  const limitations = [];

  if (retrievalSummary?.web_search && !retrievalSummary.web_search.configured) {
    limitations.push(
      'Primary live web search provider is not configured; retrieval relied on available Fact Check API, RSS supplement, and historical index sources.'
    );
  }

  if (Array.isArray(retrievalSummary?.warnings)) {
    for (const warning of retrievalSummary.warnings) {
      limitations.push(warning);
    }
  }

  if (
    temporalAnalysis?.flags?.includes('missing_temporal_info') ||
    evidenceItems.some((e) => !e.publication_date)
  ) {
    limitations.push(
      'Some retrieved sources or claim fields lacked explicit publication or event dates.'
    );
  }

  if (evidenceItems.some((e) => e.is_syndicated_duplicate)) {
    limitations.push(
      'Syndicated or duplicate reporting across multiple URLs was grouped as a single independent source.'
    );
  }

  if (abstentionReason) {
    limitations.push(`Abstention triggered: ${abstentionReason}`);
  }

  return Array.from(new Set(limitations));
}

export function validateCitations(report, retrievedEvidence = []) {
  const byId = new Map(retrievedEvidence.map((item) => [item.evidence_id, item]));

  const filterValidPassages = (passages = []) =>
    passages
      .filter((p) => p && byId.has(p.evidence_id))
      .map((p) => {
        const source = byId.get(p.evidence_id);
        return {
          ...p,
          url: source.url || null,
          publisher_name: source.publisher_name,
          source_category: source.source_category || p.source_category || null,
          publication_date: source.publication_date || null,
          passage: source.passage,
        };
      });

  const validatedSupporting = filterValidPassages(report.supporting_passages);
  const validatedContradicting = filterValidPassages(report.contradicting_passages);
  const validatedContextual = filterValidPassages(report.contextual_passages);

  const validFactCheckMatches = (report.fact_check_matches || []).filter(
    (m) => m && byId.has(m.evidence_id)
  );

  return {
    ...report,
    supporting_passages: validatedSupporting,
    contradicting_passages: validatedContradicting,
    contextual_passages: validatedContextual,
    fact_check_matches: validFactCheckMatches,
    previously_fact_checked: validFactCheckMatches.length > 0,
  };
}

export function evaluateEvidenceGate({
  claim,
  evidence = [],
  temporalAnalysis,
  conflictAnalysis,
  retrievalSummary = null,
}) {
  const factCheckStatus = collectPreviouslyFactCheckedStatus(evidence);

  // 1. Non-verifiable claim -> abstain immediately
  if (!claim?.is_verifiable) {
    const abstentionReason = `Statement is not a verifiable factual claim (${claim?.non_verifiable_reason || 'non_factual'}).`;
    return validateCitations(
      {
        claim_id: claim?.claim_id || 'c_01',
        original_claim: claim?.original_text || '',
        normalized_claim: claim?.normalized_english || claim?.original_text || '',
        language: claim?.language || 'en',
        is_verifiable: false,
        evidence_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
        evidence_sufficiency: 'insufficient',
        previously_fact_checked: false,
        fact_check_matches: [],
        supporting_passages: [],
        contradicting_passages: [],
        contextual_passages: [],
        temporal_warnings: [],
        temporal_status: 'not_applicable',
        conflict_explanation: null,
        abstention_reason: abstentionReason,
        sufficiency_signals: {
          supporting_independent_groups: 0,
          contradicting_independent_groups: 0,
          has_direct_primary_support: false,
          has_direct_primary_contradiction: false,
          has_exact_fact_check_contradiction: false,
          has_factual_conflict: false,
          temporal_status: 'not_applicable',
        },
        limitations: [abstentionReason],
      },
      evidence
    );
  }

  const supporting = evidence.filter((e) => e.stance === 'Supports');
  const contradicting = evidence.filter((e) => e.stance === 'Contradicts');
  const nonOpinionSupporting = supporting.filter(
    (e) => e.source_category !== 'Opinion / Commentary'
  );
  const nonOpinionContradicting = contradicting.filter(
    (e) => e.source_category !== 'Opinion / Commentary'
  );

  const supportGroups = countIndependentGroups(nonOpinionSupporting);
  const contradictGroups = countIndependentGroups(nonOpinionContradicting);

  const directPrimarySupport = hasDirectAuthoritativePrimary(nonOpinionSupporting);
  const directPrimaryContradict = hasDirectAuthoritativePrimary(nonOpinionContradicting);
  const exactFactCheckSupport = hasExactDirectFactCheck(nonOpinionSupporting);
  const exactFactCheckContradict = hasExactDirectFactCheck(nonOpinionContradicting);

  const hasDirectSupport = nonOpinionSupporting.some((e) => e.directness === 'direct');
  const hasDirectContradict = nonOpinionContradicting.some((e) => e.directness === 'direct');

  const temporalStatus = temporalAnalysis?.temporal_status || 'consistent';
  const temporalWarnings = temporalAnalysis?.warnings || [];

  let outcome = EVIDENCE_OUTCOMES.INSUFFICIENT;
  let sufficiency = 'insufficient';
  let abstentionReason = null;

  // 2. Genuine factual conflict across independent sources
  if (conflictAnalysis?.has_factual_conflict) {
    outcome = EVIDENCE_OUTCOMES.CONFLICTING;
    sufficiency = 'conflicting';
  } else if (
    // 3. Contradiction evaluation
    nonOpinionContradicting.length > 0 &&
    nonOpinionSupporting.length === 0
  ) {
    const canContradict =
      directPrimaryContradict ||
      exactFactCheckContradict ||
      (contradictGroups >= 2 && hasDirectContradict);

    if (canContradict) {
      outcome = EVIDENCE_OUTCOMES.CONTRADICTS;
      sufficiency = directPrimaryContradict || contradictGroups >= 2 ? 'high' : 'moderate';
    } else {
      outcome = EVIDENCE_OUTCOMES.INSUFFICIENT;
      sufficiency = 'low';
      abstentionReason =
        contradictGroups === 1
          ? 'Only a single secondary or indirect contradicting source was found without independent corroboration or direct primary documentation.'
          : 'Retrieved contradicting evidence lacks direct entailment or independent corroboration.';
    }
  } else if (
    // 4. Support evaluation (must check temporal consistency and independence!)
    nonOpinionSupporting.length > 0 &&
    nonOpinionContradicting.length === 0
  ) {
    const temporalBlocksSupport =
      temporalStatus === 'recycled_old_event' ||
      temporalStatus === 'stale_statistic' ||
      temporalStatus === 'publication_before_claimed_event';

    if (temporalBlocksSupport) {
      outcome = EVIDENCE_OUTCOMES.INSUFFICIENT;
      sufficiency = 'insufficient';
      abstentionReason = `Temporal inconsistency detected (${temporalStatus}): supporting evidence does not establish the claim for its implied timeframe.`;
    } else {
      const canSupport =
        directPrimarySupport ||
        exactFactCheckSupport ||
        (supportGroups >= 2 && hasDirectSupport);

      if (canSupport) {
        outcome = EVIDENCE_OUTCOMES.SUPPORTS;
        sufficiency = directPrimarySupport || supportGroups >= 2 ? 'high' : 'moderate';
      } else {
        outcome = EVIDENCE_OUTCOMES.INSUFFICIENT;
        sufficiency = 'low';
        abstentionReason =
          supportGroups === 1
            ? 'Only a single secondary or syndicated source supports the claim; independent corroboration or an authoritative primary record is required.'
            : 'Supporting passages are indirect and cannot establish direct entailment.';
      }
    }
  } else if (
    // 5. Temporal divergence where old support vs current contradiction exist -> do NOT mark as Supports
    conflictAnalysis?.conflict_type === 'temporal_difference'
  ) {
    if (
      (temporalStatus === 'recycled_old_event' || temporalStatus === 'stale_statistic') &&
      (directPrimaryContradict || exactFactCheckContradict || (contradictGroups >= 2 && hasDirectContradict))
    ) {
      outcome = EVIDENCE_OUTCOMES.CONTRADICTS;
      sufficiency = 'moderate';
    } else {
      outcome = EVIDENCE_OUTCOMES.INSUFFICIENT;
      sufficiency = 'low';
      abstentionReason =
        'Retrieved sources reflect different time periods rather than direct agreement or contradiction on the claim timeframe.';
    }
  } else {
    // 6. No usable non-opinion supporting/contradicting evidence
    outcome = EVIDENCE_OUTCOMES.INSUFFICIENT;
    sufficiency = 'insufficient';

    if (evidence.length === 0) {
      abstentionReason = 'No relevant evidence was retrieved for this claim.';
    } else if (isOpinionOnly(supporting) || isOpinionOnly(contradicting)) {
      abstentionReason =
        'Only opinion or commentary sources were retrieved; factual verification requires primary records or independent reporting.';
    } else if ((conflictAnalysis?.counts?.contextual || 0) > 0) {
      abstentionReason =
        'Retrieved sources provide contextual background only and neither directly confirm nor refute the specific claim.';
    } else {
      abstentionReason =
        'Retrieved passages were irrelevant to the specific atomic claim.';
    }
  }

  const rawReport = {
    claim_id: claim.claim_id,
    original_claim: claim.original_text,
    normalized_claim: claim.normalized_english || claim.original_text,
    language: claim.language,
    is_verifiable: true,
    claim_date: claim.claim_date || null,
    event_date: claim.event_date || null,
    reference_period: claim.reference_period || null,
    location: claim.location || null,
    entities: claim.entities || [],
    evidence_outcome: outcome,
    evidence_sufficiency: sufficiency,
    previously_fact_checked: factCheckStatus.previously_fact_checked,
    fact_check_matches: factCheckStatus.fact_check_matches,
    supporting_passages: conflictAnalysis?.supporting_passages || [],
    contradicting_passages: conflictAnalysis?.contradicting_passages || [],
    contextual_passages: conflictAnalysis?.contextual_passages || [],
    temporal_warnings: temporalWarnings,
    temporal_status: temporalStatus,
    conflict_type: conflictAnalysis?.conflict_type || 'none',
    conflict_explanation: conflictAnalysis?.conflict_explanation || null,
    abstention_reason: abstentionReason,
    sufficiency_signals: {
      total_retrieved: evidence.length,
      supporting_independent_groups: supportGroups,
      contradicting_independent_groups: contradictGroups,
      has_direct_primary_support: directPrimarySupport,
      has_direct_primary_contradiction: directPrimaryContradict,
      has_exact_fact_check_contradiction: exactFactCheckContradict,
      has_factual_conflict: Boolean(conflictAnalysis?.has_factual_conflict),
      temporal_status: temporalStatus,
    },
    limitations: buildLimitations({
      retrievalSummary,
      temporalAnalysis,
      evidenceItems: evidence,
      abstentionReason,
    }),
  };

  return validateCitations(rawReport, evidence);
}
