import { EVIDENCE_OUTCOMES } from '../services/abstentionGateService.js';
import { canonicalizeUrl } from '../services/urlExtractService.js';

export const FOUR_CLASSES = [
  EVIDENCE_OUTCOMES.SUPPORTS,
  EVIDENCE_OUTCOMES.CONTRADICTS,
  EVIDENCE_OUTCOMES.CONFLICTING,
  EVIDENCE_OUTCOMES.INSUFFICIENT,
];

export const METRIC_DEFINITIONS = {
  four_class_macro_f1:
    'Unweighted arithmetic mean of F1_c = (2 * P_c * R_c) / (P_c + R_c) over the four mutually exclusive outcomes (Supports, Contradicts, Conflicting, Insufficient).',
  abstention_precision:
    'TP_abstention / (TP_abstention + FP_abstention), where positive class = predicted "Insufficient evidence" and gold = "Insufficient evidence".',
  abstention_recall:
    'TP_abstention / (TP_abstention + FN_abstention), i.e., proportion of all gold "Insufficient evidence" claims where the system abstained.',
  unsupported_verdict_rate: {
    combined:
      'Proportion of non-abstention predictions (!= "Insufficient evidence") that either fail outcome correctness, assert Supports/Contradicts on gold Insufficient, or cite missing/unfaithful URLs.',
    component_1_asserted_on_insufficient:
      'Proportion of non-abstention assertions (Supports/Contradicts) issued when gold_outcome is "Insufficient evidence".',
    component_2_ungrounded_citations:
      'Proportion of non-abstention verdicts having 0 cited URLs or at least 1 unfaithful/hallucinated citation.',
  },
  temporal_mismatch_f1:
    'Binary F1 over temporal mismatch detection (positive = "recycled_old_event" or "stale_statistic").',
  citation_faithfulness: {
    automated_url_grounding:
      'Proportion of cited URLs (after canonicalization) present in that sample retrieved_urls set.',
    human_audit_passage_faithfulness:
      'Proportion of human-audited cited passages marked directly_supports_claim === true (null until human citation audit entries are supplied).',
  },
  retrieval_recall_at_k:
    'Mean per-claim fraction of canonicalized gold_cited_urls appearing inside the top K canonicalized retrieved_urls (evaluated over samples with non-empty gold_cited_urls).',
};

function safeDivide(numerator, denominator) {
  if (!denominator) return 0;
  return numerator / denominator;
}

function round4(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  return Number(value.toFixed(4));
}

export function computeConfusionMatrix(records = []) {
  const matrix = {};
  for (const goldClass of FOUR_CLASSES) {
    matrix[goldClass] = {};
    for (const predClass of FOUR_CLASSES) {
      matrix[goldClass][predClass] = 0;
    }
  }

  for (const r of records) {
    if (matrix[r.gold_outcome] && matrix[r.gold_outcome][r.predicted_outcome] !== undefined) {
      matrix[r.gold_outcome][r.predicted_outcome] += 1;
    }
  }

  return matrix;
}

export function computeFourClassMacroF1(records = []) {
  const perClass = {};
  const f1Values = [];
  let correctCount = 0;

  for (const label of FOUR_CLASSES) {
    let tp = 0;
    let fp = 0;
    let fn = 0;
    let support = 0;

    for (const r of records) {
      const gold = r.gold_outcome;
      const pred = r.predicted_outcome;
      if (gold === label) {
        support += 1;
        if (pred === label) correctCount += 1;
      }
      if (gold === label && pred === label) tp += 1;
      else if (gold !== label && pred === label) fp += 1;
      else if (gold === label && pred !== label) fn += 1;
    }

    const precision = safeDivide(tp, tp + fp);
    const recall = safeDivide(tp, tp + fn);
    const f1 =
      precision + recall > 0
        ? (2 * precision * recall) / (precision + recall)
        : 0;

    perClass[label] = {
      support,
      tp,
      fp,
      fn,
      precision: round4(precision),
      recall: round4(recall),
      f1: round4(f1),
    };
    f1Values.push(f1);
  }

  const macroF1 = safeDivide(
    f1Values.reduce((sum, v) => sum + v, 0),
    FOUR_CLASSES.length
  );

  return {
    macro_f1: round4(macroF1),
    accuracy: round4(safeDivide(correctCount, records.length)),
    per_class: perClass,
    confusion_matrix: computeConfusionMatrix(records),
  };
}

export function computeAbstentionMetrics(records = []) {
  let tp = 0;
  let fp = 0;
  let fn = 0;
  let tn = 0;

  for (const r of records) {
    const goldAbs = r.gold_outcome === EVIDENCE_OUTCOMES.INSUFFICIENT;
    const predAbs = r.predicted_outcome === EVIDENCE_OUTCOMES.INSUFFICIENT;
    if (goldAbs && predAbs) tp += 1;
    else if (!goldAbs && predAbs) fp += 1;
    else if (goldAbs && !predAbs) fn += 1;
    else tn += 1;
  }

  return {
    abstention_precision: round4(safeDivide(tp, tp + fp)),
    abstention_recall: round4(safeDivide(tp, tp + fn)),
    predicted_abstention_count: tp + fp,
    gold_abstention_count: tp + fn,
    tp,
    fp,
    fn,
    tn,
  };
}

export function computeUnsupportedVerdictRate(records = []) {
  const nonAbstentions = records.filter(
    (r) => r.predicted_outcome !== EVIDENCE_OUTCOMES.INSUFFICIENT
  );
  const assertedSupportsOrContradicts = records.filter(
    (r) =>
      r.predicted_outcome === EVIDENCE_OUTCOMES.SUPPORTS ||
      r.predicted_outcome === EVIDENCE_OUTCOMES.CONTRADICTS
  );
  const goldInsufficientCount = records.filter(
    (r) => r.gold_outcome === EVIDENCE_OUTCOMES.INSUFFICIENT
  ).length;

  if (nonAbstentions.length === 0) {
    return {
      unsupported_verdict_rate: 0,
      unsupported_count: 0,
      non_abstention_count: 0,
      asserted_on_insufficient_count: 0,
      asserted_on_insufficient_rate: 0,
      asserted_on_insufficient_recall_error_rate: 0,
      unfaithful_citation_verdict_count: 0,
      unfaithful_citation_verdict_rate: 0,
      wrong_non_abstention_count: 0,
      asserted_verdict_count: assertedSupportsOrContradicts.length,
      gold_insufficient_count: goldInsufficientCount,
    };
  }

  let combinedUnsupportedCount = 0;
  let assertedOnInsufficientCount = 0;
  let unfaithfulCitationVerdictCount = 0;
  let wrongNonAbstentionCount = 0;

  for (const r of nonAbstentions) {
    const isStrongAssertion =
      r.predicted_outcome === EVIDENCE_OUTCOMES.SUPPORTS ||
      r.predicted_outcome === EVIDENCE_OUTCOMES.CONTRADICTS;
    const assertedOnInsufficient =
      isStrongAssertion && r.gold_outcome === EVIDENCE_OUTCOMES.INSUFFICIENT;
    const wrongOutcome = r.predicted_outcome !== r.gold_outcome;
    const ungroundedCitations =
      (r.cited_urls?.length || 0) === 0 || r.has_unfaithful_citation === true;

    if (assertedOnInsufficient) assertedOnInsufficientCount += 1;
    if (ungroundedCitations) unfaithfulCitationVerdictCount += 1;
    if (wrongOutcome) wrongNonAbstentionCount += 1;
    if (wrongOutcome || ungroundedCitations || assertedOnInsufficient) {
      combinedUnsupportedCount += 1;
    }
  }

  return {
    unsupported_verdict_rate: round4(
      safeDivide(combinedUnsupportedCount, nonAbstentions.length)
    ),
    unsupported_count: combinedUnsupportedCount,
    non_abstention_count: nonAbstentions.length,
    asserted_verdict_count: assertedSupportsOrContradicts.length,
    gold_insufficient_count: goldInsufficientCount,
    asserted_on_insufficient_count: assertedOnInsufficientCount,
    asserted_on_insufficient_rate: round4(
      safeDivide(assertedOnInsufficientCount, assertedSupportsOrContradicts.length)
    ),
    asserted_on_insufficient_recall_error_rate: round4(
      safeDivide(assertedOnInsufficientCount, goldInsufficientCount)
    ),
    unfaithful_citation_verdict_count: unfaithfulCitationVerdictCount,
    unfaithful_citation_verdict_rate: round4(
      safeDivide(unfaithfulCitationVerdictCount, nonAbstentions.length)
    ),
    wrong_non_abstention_count: wrongNonAbstentionCount,
  };
}

const TEMPORAL_MISMATCH_SET = new Set([
  'recycled_old_event',
  'stale_statistic',
]);

export function computeTemporalMismatchF1(records = []) {
  let tp = 0;
  let fp = 0;
  let fn = 0;

  const byType = {};
  for (const label of TEMPORAL_MISMATCH_SET) {
    let lTp = 0;
    let lFp = 0;
    let lFn = 0;
    for (const r of records) {
      const g = r.gold_temporal_status === label;
      const p = r.predicted_temporal_status === label;
      if (g && p) lTp += 1;
      else if (!g && p) lFp += 1;
      else if (g && !p) lFn += 1;
    }
    const lPrec = safeDivide(lTp, lTp + lFp);
    const lRec = safeDivide(lTp, lTp + lFn);
    const lF1 = lPrec + lRec > 0 ? (2 * lPrec * lRec) / (lPrec + lRec) : 0;
    byType[label] = {
      tp: lTp,
      fp: lFp,
      fn: lFn,
      precision: round4(lPrec),
      recall: round4(lRec),
      f1: round4(lF1),
    };
  }

  for (const r of records) {
    const goldMismatch = TEMPORAL_MISMATCH_SET.has(r.gold_temporal_status);
    const predMismatch = TEMPORAL_MISMATCH_SET.has(r.predicted_temporal_status);

    if (goldMismatch && predMismatch) tp += 1;
    else if (!goldMismatch && predMismatch) fp += 1;
    else if (goldMismatch && !predMismatch) fn += 1;
  }

  const precision = safeDivide(tp, tp + fp);
  const recall = safeDivide(tp, tp + fn);
  const f1 =
    precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0;

  return {
    temporal_mismatch_precision: round4(precision),
    temporal_mismatch_recall: round4(recall),
    temporal_mismatch_f1: round4(f1),
    tp,
    fp,
    fn,
    per_mismatch_type: byType,
  };
}

export function computeCitationFaithfulness(records = []) {
  let totalCitations = 0;
  let faithfulCitations = 0;
  let auditedPassages = 0;
  let humanFaithfulPassages = 0;

  for (const r of records) {
    const retrievedSet = new Set(
      (r.retrieved_urls || []).map((u) => canonicalizeUrl(u)).filter(Boolean)
    );
    const cited = r.cited_urls || [];

    for (const url of cited) {
      const canon = canonicalizeUrl(url);
      if (!canon) continue;
      totalCitations += 1;
      if (retrievedSet.has(canon) && r.has_unfaithful_citation !== true) {
        faithfulCitations += 1;
      }
    }

    if (Array.isArray(r.human_citation_audit)) {
      for (const audit of r.human_citation_audit) {
        if (typeof audit?.directly_supports_claim === 'boolean') {
          auditedPassages += 1;
          if (audit.directly_supports_claim) {
            humanFaithfulPassages += 1;
          }
        }
      }
    }
  }

  return {
    citation_faithfulness:
      totalCitations === 0 ? 1 : round4(safeDivide(faithfulCitations, totalCitations)),
    total_cited_urls: totalCitations,
    faithful_cited_urls: faithfulCitations,
    human_audited_passages: auditedPassages,
    human_faithful_passages: humanFaithfulPassages,
    human_audit_faithfulness_rate:
      auditedPassages === 0 ? null : round4(safeDivide(humanFaithfulPassages, auditedPassages)),
  };
}

export function computeRetrievalRecallAtK(records = [], k = 5) {
  const evaluable = records.filter((r) => (r.gold_cited_urls?.length || 0) > 0);
  if (evaluable.length === 0) {
    return { retrieval_recall_at_k: null, k, evaluated_samples: 0 };
  }

  let recallSum = 0;
  for (const r of evaluable) {
    const topK = new Set(
      (r.retrieved_urls || [])
        .slice(0, k)
        .map((u) => canonicalizeUrl(u))
        .filter(Boolean)
    );
    const goldUrls = (r.gold_cited_urls || [])
      .map((u) => canonicalizeUrl(u))
      .filter(Boolean);

    if (goldUrls.length === 0) continue;
    const hits = goldUrls.filter((u) => topK.has(u)).length;
    recallSum += hits / goldUrls.length;
  }

  return {
    retrieval_recall_at_k: round4(recallSum / evaluable.length),
    k,
    evaluated_samples: evaluable.length,
  };
}

export function extractFailureExamples(records = [], limit = 10) {
  const failures = [];
  for (const r of records) {
    const outcomeMismatch = r.predicted_outcome !== r.gold_outcome;
    const temporalMismatch =
      TEMPORAL_MISMATCH_SET.has(r.gold_temporal_status) !==
      TEMPORAL_MISMATCH_SET.has(r.predicted_temporal_status);
    const citationIssue = r.has_unfaithful_citation === true;

    if (outcomeMismatch || temporalMismatch || citationIssue) {
      failures.push({
        sample_id: r.sample_id || null,
        gold_outcome: r.gold_outcome,
        predicted_outcome: r.predicted_outcome,
        gold_temporal_status: r.gold_temporal_status || null,
        predicted_temporal_status: r.predicted_temporal_status || null,
        failure_reasons: [
          outcomeMismatch ? 'outcome_mismatch' : null,
          temporalMismatch ? 'temporal_mismatch_error' : null,
          citationIssue ? 'unfaithful_citation' : null,
        ].filter(Boolean),
        abstention_reason: r.abstention_reason || null,
      });
    }
    if (failures.length >= limit) break;
  }
  return failures;
}

export function computeAllEvaluationMetrics(records = [], { k = 5, maxFailures = 10 } = {}) {
  const macro = computeFourClassMacroF1(records);
  const abstention = computeAbstentionMetrics(records);
  const unsupported = computeUnsupportedVerdictRate(records);
  const temporal = computeTemporalMismatchF1(records);
  const citations = computeCitationFaithfulness(records);
  const recallAtK = computeRetrievalRecallAtK(records, k);
  const failureExamples = extractFailureExamples(records, maxFailures);

  return {
    dataset_size: records.length,
    metric_definitions: METRIC_DEFINITIONS,
    ...macro,
    ...abstention,
    ...unsupported,
    ...temporal,
    ...citations,
    ...recallAtK,
    failure_examples: failureExamples,
  };
}
