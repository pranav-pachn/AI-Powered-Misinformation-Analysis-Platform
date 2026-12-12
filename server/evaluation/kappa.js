import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function round4(value) {
  if (value === null || value === undefined || Number.isNaN(value)) return null;
  return Number(value.toFixed(4));
}

function computePerClassAgreement(labelsA, labelsB) {
  const classes = Array.from(new Set([...labelsA, ...labelsB])).sort();
  const total = labelsA.length;
  const byClass = {};

  for (const cls of classes) {
    let both = 0;
    let onlyA = 0;
    let onlyB = 0;
    let neither = 0;

    for (let i = 0; i < total; i++) {
      const inA = labelsA[i] === cls;
      const inB = labelsB[i] === cls;
      if (inA && inB) both += 1;
      else if (inA) onlyA += 1;
      else if (inB) onlyB += 1;
      else neither += 1;
    }

    const supportA = both + onlyA;
    const supportB = both + onlyB;
    const positiveSpecificAgreement =
      supportA + supportB > 0 ? round4((2 * both) / (supportA + supportB)) : null;

    const pO = (both + neither) / total;
    const pE =
      (supportA / total) * (supportB / total) +
      ((total - supportA) / total) * ((total - supportB) / total);
    const classKappa = pE >= 1 ? (pO === 1 ? 1 : 0) : round4((pO - pE) / (1 - pE));

    byClass[cls] = {
      count_a: supportA,
      count_b: supportB,
      both_agreed: both,
      positive_specific_agreement: positiveSpecificAgreement,
      one_vs_rest_kappa: classKappa,
    };
  }

  return byClass;
}

export function computeCohensKappa(labelsA = [], labelsB = [], sampleIds = []) {
  if (labelsA.length !== labelsB.length) {
    throw new Error('Annotator label arrays must have equal length.');
  }

  const n = labelsA.length;
  if (n === 0) {
    return {
      total_items: 0,
      observed_agreement: 0,
      expected_agreement: 0,
      kappa: 0,
      disagreement_count: 0,
      disagreements: [],
      per_class_agreement: {},
    };
  }

  const countsA = new Map();
  const countsB = new Map();
  let agreements = 0;
  const disagreements = [];

  for (let i = 0; i < n; i++) {
    const a = String(labelsA[i]);
    const b = String(labelsB[i]);
    countsA.set(a, (countsA.get(a) || 0) + 1);
    countsB.set(b, (countsB.get(b) || 0) + 1);

    if (a === b) {
      agreements += 1;
    } else {
      disagreements.push({
        sample_id: sampleIds[i] || `item_${i + 1}`,
        annotator_a: a,
        annotator_b: b,
      });
    }
  }

  const allLabels = new Set([...countsA.keys(), ...countsB.keys()]);
  let expectedAgreement = 0;
  for (const label of allLabels) {
    expectedAgreement += ((countsA.get(label) || 0) / n) * ((countsB.get(label) || 0) / n);
  }

  const observedAgreement = agreements / n;
  let kappa = 1;
  if (1 - expectedAgreement > 0) {
    kappa = (observedAgreement - expectedAgreement) / (1 - expectedAgreement);
  } else if (observedAgreement < 1) {
    kappa = 0;
  }

  return {
    total_items: n,
    observed_agreement: round4(observedAgreement),
    expected_agreement: round4(expectedAgreement),
    kappa: round4(kappa),
    disagreement_count: disagreements.length,
    disagreements,
    per_class_agreement: computePerClassAgreement(
      labelsA.map(String),
      labelsB.map(String)
    ),
  };
}

export function evaluatePilotAgreement(annotatorARecords = [], annotatorBRecords = []) {
  const byIdB = new Map(annotatorBRecords.map((r) => [r.sample_id, r]));
  const shared = [];

  for (const rowA of annotatorARecords) {
    const rowB = byIdB.get(rowA.sample_id);
    if (rowB) shared.push({ rowA, rowB });
  }

  const ids = shared.map((s) => s.rowA.sample_id);

  const outcomeRes = computeCohensKappa(
    shared.map((s) => s.rowA.gold_outcome),
    shared.map((s) => s.rowB.gold_outcome),
    ids
  );

  const temporalRes = computeCohensKappa(
    shared.map((s) => s.rowA.temporal_consistency),
    shared.map((s) => s.rowB.temporal_consistency),
    ids
  );

  const priorFactCheckRes = computeCohensKappa(
    shared.map((s) => String(Boolean(s.rowA.previously_fact_checked))),
    shared.map((s) => String(Boolean(s.rowB.previously_fact_checked))),
    ids
  );

  // Pair-level agreement for overlapping (sample_id, evidence_id) items
  const evidencePairIds = [];
  const sourceCatA = [];
  const sourceCatB = [];
  const stanceA = [];
  const stanceB = [];

  for (const { rowA, rowB } of shared) {
    const evMapB = new Map(
      (rowB.gold_evidence_items || []).map((ev) => [ev.evidence_id, ev])
    );
    for (const evA of rowA.gold_evidence_items || []) {
      const evB = evMapB.get(evA.evidence_id);
      if (evB) {
        evidencePairIds.push(`${rowA.sample_id}:${evA.evidence_id}`);
        sourceCatA.push(evA.source_category);
        sourceCatB.push(evB.source_category);
        stanceA.push(evA.evidence_stance);
        stanceB.push(evB.evidence_stance);
      }
    }
  }

  const sourceCategoryAgreement =
    evidencePairIds.length > 0
      ? computeCohensKappa(sourceCatA, sourceCatB, evidencePairIds)
      : null;

  const evidenceStanceAgreement =
    evidencePairIds.length > 0
      ? computeCohensKappa(stanceA, stanceB, evidencePairIds)
      : null;

  return {
    overlapping_samples: shared.length,
    overlapping_evidence_pairs: evidencePairIds.length,
    target_kappa: 0.75,
    meets_outcome_target: shared.length > 0 && outcomeRes.kappa >= 0.75,
    gold_outcome: outcomeRes,
    temporal_consistency: temporalRes,
    previously_fact_checked: priorFactCheckRes,
    source_category: sourceCategoryAgreement,
    evidence_stance: evidenceStanceAgreement,
  };
}

export function adjudicatePilotAnnotations(
  annotatorARecords = [],
  annotatorBRecords = [],
  adjudicationsById = {}
) {
  const byIdB = new Map(annotatorBRecords.map((r) => [r.sample_id, r]));
  const merged = [];
  const unresolvedDisagreements = [];

  for (const rowA of annotatorARecords) {
    const rowB = byIdB.get(rowA.sample_id);
    if (!rowB) {
      merged.push({ ...rowA, adjudication_status: 'pending' });
      unresolvedDisagreements.push({
        sample_id: rowA.sample_id,
        reason: 'Missing second annotator record.',
      });
      continue;
    }

    const sameOutcome = rowA.gold_outcome === rowB.gold_outcome;
    const sameTemporal = rowA.temporal_consistency === rowB.temporal_consistency;
    const sameFactCheck =
      Boolean(rowA.previously_fact_checked) === Boolean(rowB.previously_fact_checked);

    if (
      sameOutcome &&
      sameTemporal &&
      sameFactCheck &&
      rowA.gold_outcome !== null &&
      rowA.temporal_consistency !== null &&
      rowA.previously_fact_checked !== null
    ) {
      merged.push({
        ...rowA,
        annotator_id: `${rowA.annotator_id || 'ann_a'}+${rowB.annotator_id || 'ann_b'}`,
        annotation_timestamp: new Date().toISOString(),
        adjudication_status: 'agreed',
      });
      continue;
    }

    const override = adjudicationsById[rowA.sample_id];
    if (override) {
      merged.push({
        ...rowA,
        ...override,
        adjudication_status: 'adjudicated',
        annotation_timestamp: override.annotation_timestamp || new Date().toISOString(),
      });
    } else {
      merged.push({
        ...rowA,
        gold_outcome: sameOutcome ? rowA.gold_outcome : null,
        temporal_consistency: sameTemporal ? rowA.temporal_consistency : null,
        adjudication_status: 'pending',
        annotation_notes: `Disagreement: outcome=[${rowA.gold_outcome} vs ${rowB.gold_outcome}], temporal=[${rowA.temporal_consistency} vs ${rowB.temporal_consistency}]`,
      });
      unresolvedDisagreements.push({
        sample_id: rowA.sample_id,
        annotator_a: {
          gold_outcome: rowA.gold_outcome,
          temporal_consistency: rowA.temporal_consistency,
          previously_fact_checked: rowA.previously_fact_checked,
        },
        annotator_b: {
          gold_outcome: rowB.gold_outcome,
          temporal_consistency: rowB.temporal_consistency,
          previously_fact_checked: rowB.previously_fact_checked,
        },
      });
    }
  }

  return {
    total: merged.length,
    agreed_count: merged.filter((m) => m.adjudication_status === 'agreed').length,
    adjudicated_count: merged.filter((m) => m.adjudication_status === 'adjudicated').length,
    pending_count: merged.filter((m) => m.adjudication_status === 'pending').length,
    unresolved_disagreements: unresolvedDisagreements,
    records: merged,
  };
}

function loadJsonl(filePath) {
  return fs
    .readFileSync(path.resolve(filePath), 'utf8')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => JSON.parse(l));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const adjudicateIdx = args.indexOf('--adjudicate');
  const positional = args.filter((a) => !a.startsWith('--'));
  const [fileA, fileB, fileOut] = positional;

  if (!fileA || !fileB) {
    console.error(
      'Usage:\n  node evaluation/kappa.js <annotatorA.jsonl> <annotatorB.jsonl>\n  node evaluation/kappa.js --adjudicate <annotatorA.jsonl> <annotatorB.jsonl> [adjudicated_out.jsonl]'
    );
    process.exit(1);
  }

  const rowsA = loadJsonl(fileA);
  const rowsB = loadJsonl(fileB);
  const report = evaluatePilotAgreement(rowsA, rowsB);

  if (adjudicateIdx >= 0) {
    const adj = adjudicatePilotAnnotations(rowsA, rowsB);
    if (fileOut) {
      fs.writeFileSync(
        path.resolve(fileOut),
        `${adj.records.map((r) => JSON.stringify(r)).join('\n')}\n`
      );
    }
    console.log(JSON.stringify({ agreement: report, adjudication_summary: { total: adj.total, agreed_count: adj.agreed_count, pending_count: adj.pending_count, unresolved_disagreements: adj.unresolved_disagreements } }, null, 2));
  } else {
    console.log(JSON.stringify(report, null, 2));
  }
}
