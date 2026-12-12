import {
  classifyClaimTemporalScope,
  diffCalendarDays,
} from './temporalAnalyzerService.js';
import { tokenizeForMatch } from './factCheckService.js';

function summarizePassageRef(item) {
  return {
    evidence_id: item.evidence_id,
    publisher_name: item.publisher_name,
    source_category: item.source_category || null,
    url: item.url || null,
    publication_date: item.publication_date || null,
    directness: item.directness || 'indirect',
    is_independent_source: item.is_independent_source !== false,
    passage: item.passage,
    rationale: item.classification_rationale || null,
  };
}

/**
 * Context-sensitive temporal separation check:
 * - dynamic_point_in_time (e.g., elections, closures, bans): >= 2 days apart can indicate state change.
 * - annual_or_periodic_statistic: distinct reporting years / cycles (>= 180 days or explicit year mismatch).
 * - historical_event: retrospective analyses published years later on the same fixed event date are STILL a factual conflict if opposing, NOT a temporal difference.
 * - undated_general: >= 180 days without a shared anchor signals differing reporting periods.
 */
function extractMentionedYears(items) {
  const years = new Set();
  for (const item of items) {
    const matches = (item.passage || '').match(/\b(19\d{2}|20\d{2})\b/g) || [];
    for (const y of matches) years.add(y);
  }
  return years;
}

function areDatesFromDifferentReportingPeriods(itemsA, itemsB, claimScope) {
  if (claimScope === 'historical_event') {
    return false;
  }

  if (claimScope === 'annual_or_periodic_statistic') {
    const yearsA = extractMentionedYears(itemsA);
    const yearsB = extractMentionedYears(itemsB);
    if (yearsA.size > 0 && yearsB.size > 0) {
      const overlap = [...yearsA].some((y) => yearsB.has(y));
      if (!overlap) return true;
    }
  }

  const datesA = itemsA.map((i) => i.publication_date).filter(Boolean);
  const datesB = itemsB.map((i) => i.publication_date).filter(Boolean);
  if (datesA.length === 0 || datesB.length === 0) return false;

  const separationThresholdDays =
    claimScope === 'dynamic_point_in_time' ? 2 : 180;

  for (const dA of datesA) {
    for (const dB of datesB) {
      const gap = Math.abs(diffCalendarDays(dA, dB) ?? 0);
      if (gap < separationThresholdDays) return false;
    }
  }
  return true;
}

/**
 * Checks whether supporting and contradicting evidence actually share overlapping
 * factual entities/assertions (so merely different wording or unrelated subtopics
 * are not mislabeled as a factual conflict).
 */
function shareUnderlyingFactualTarget(supporting, contradicting, claim) {
  const directSupports = supporting.filter((s) => s.directness === 'direct');
  const directContradicts = contradicting.filter((c) => c.directness === 'direct');
  if (directSupports.length === 0 || directContradicts.length === 0) {
    return false;
  }

  const claimTokens = new Set(
    tokenizeForMatch(claim?.normalized_english || claim?.original_text || '')
  );
  if (claimTokens.size === 0) return true;

  const hasOverlap = (items) =>
    items.some((item) => {
      const tokens = new Set(tokenizeForMatch(item.passage));
      let hits = 0;
      for (const t of claimTokens) {
        if (tokens.has(t)) hits += 1;
      }
      return hits >= Math.min(2, claimTokens.size);
    });

  return hasOverlap(directSupports) && hasOverlap(directContradicts);
}

export function detectConflicts(classifiedEvidence = [], claim = null) {
  const supporting = classifiedEvidence.filter((e) => e.stance === 'Supports');
  const contradicting = classifiedEvidence.filter((e) => e.stance === 'Contradicts');
  const contextual = classifiedEvidence.filter(
    (e) => e.stance === 'Contextual / Neutral'
  );
  const irrelevant = classifiedEvidence.filter((e) => e.stance === 'Irrelevant');

  const supportingGroups = new Set(
    supporting.map((e) => e.dedupe_group || e.evidence_id)
  );
  const contradictingGroups = new Set(
    contradicting.map((e) => e.dedupe_group || e.evidence_id)
  );

  const claimScope = classifyClaimTemporalScope(claim);

  let conflictType = 'none';
  let hasFactualConflict = false;
  let conflictExplanation = null;

  if (supporting.length > 0 && contradicting.length > 0) {
    const differentTimePeriods = areDatesFromDifferentReportingPeriods(
      supporting,
      contradicting,
      claimScope
    );

    if (differentTimePeriods) {
      conflictType = 'temporal_difference';
      hasFactualConflict = false;
      conflictExplanation = `Retrieved sources appear to diverge because supporting items (${supporting.map((s) => s.evidence_id).join(', ')}) and contradicting items (${contradicting.map((c) => c.evidence_id).join(', ')}) correspond to different dates within a ${claimScope} context rather than contradicting the exact same point in time.`;
    } else if (claim && !shareUnderlyingFactualTarget(supporting, contradicting, claim)) {
      conflictType = 'contextual_difference';
      hasFactualConflict = false;
      conflictExplanation =
        'Retrieved passages use differing framing or indirect context without directly contradicting the same specific factual assertion.';
    } else {
      conflictType = 'factual_conflict';
      hasFactualConflict = true;
      conflictExplanation = `Independent sources conflict directly on this claim: ${supporting.map((s) => `${s.evidence_id} (${s.publisher_name})`).join(', ')} support the claim, whereas ${contradicting.map((c) => `${c.evidence_id} (${c.publisher_name})`).join(', ')} contradict it.`;
    }
  } else if (
    contextual.length > 0 &&
    supporting.length === 0 &&
    contradicting.length === 0
  ) {
    conflictType = 'contextual_difference';
    hasFactualConflict = false;
    conflictExplanation =
      'Retrieved passages provide contextual information only and neither directly confirm nor refute the specific claim.';
  }

  return {
    has_factual_conflict: hasFactualConflict,
    conflict_type: conflictType,
    claim_temporal_scope: claimScope,
    conflict_explanation: conflictExplanation,
    counts: {
      supporting: supporting.length,
      supporting_independent_groups: supportingGroups.size,
      contradicting: contradicting.length,
      contradicting_independent_groups: contradictingGroups.size,
      contextual: contextual.length,
      irrelevant: irrelevant.length,
    },
    supporting_passages: supporting.map(summarizePassageRef),
    contradicting_passages: contradicting.map(summarizePassageRef),
    contextual_passages: contextual.map(summarizePassageRef),
  };
}
