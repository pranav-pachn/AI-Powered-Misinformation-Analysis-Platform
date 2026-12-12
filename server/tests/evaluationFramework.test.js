import test from 'node:test';
import assert from 'node:assert/strict';

import {
  validateDatasetRecords,
  validateDraftAnnotations,
  assertDatasetReadyForEvaluation,
} from '../evaluation/annotationSchema.js';
import {
  computeCohensKappa,
  evaluatePilotAgreement,
  adjudicatePilotAnnotations,
} from '../evaluation/kappa.js';
import {
  computeFourClassMacroF1,
  computeConfusionMatrix,
  computeAbstentionMetrics,
  computeUnsupportedVerdictRate,
  computeTemporalMismatchF1,
  computeCitationFaithfulness,
  computeRetrievalRecallAtK,
  computeAllEvaluationMetrics,
  extractFailureExamples,
} from '../evaluation/metrics.js';
import {
  SYSTEM_VARIANTS,
  evaluateSampleWithVariant,
  naiveMajorityGate,
} from '../evaluation/baselines.js';
import {
  formatMarkdownReport,
  runExperiment,
} from '../evaluation/runEvaluation.js';
import { EVIDENCE_OUTCOMES } from '../services/abstentionGateService.js';

const SAMPLE_RECORDS = [
  {
    sample_id: 's_01',
    split: 'test',
    sampling_category: 'supported',
    language: 'en',
    input_text: 'RBI kept the repo rate at 6.5%.',
    input_timestamp: '2026-12-10T10:00:00+05:30',
    claim_date: '2026-12-10',
    event_date: '2026-12-10',
    reference_period: null,
    temporal_consistency: 'consistent',
    gold_outcome: EVIDENCE_OUTCOMES.SUPPORTS,
    previously_fact_checked: false,
    gold_evidence_items: [],
    gold_cited_urls: ['https://rbi.org.in/mpc'],
  },
  {
    sample_id: 's_02',
    split: 'test',
    sampling_category: 'conflicting_or_temporal_mismatch',
    language: 'hinglish',
    input_text: 'Kal se RBI ne ₹500 notes band kar diye.',
    input_timestamp: '2026-12-10T10:00:00+05:30',
    claim_date: '2026-12-09',
    event_date: '2016-11-08',
    reference_period: null,
    temporal_consistency: 'recycled_old_event',
    gold_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
    previously_fact_checked: false,
    gold_evidence_items: [],
    gold_cited_urls: [],
  },
];

test('validateDatasetRecords enforces schema, rejects duplicates, and filters by split', () => {
  const devAndTest = [
    { ...SAMPLE_RECORDS[0], split: 'dev' },
    SAMPLE_RECORDS[1],
  ];

  const testOnly = validateDatasetRecords(devAndTest, { expectedSplit: 'test' });
  assert.equal(testOnly.length, 1);
  assert.equal(testOnly[0].sample_id, 's_02');

  assert.throws(
    () => validateDatasetRecords([SAMPLE_RECORDS[0], SAMPLE_RECORDS[0]]),
    /Duplicate sample_id/
  );
});

test('computeCohensKappa computes exact and partial agreement with disagreement pairs', () => {
  const perfect = computeCohensKappa(['A', 'B', 'A'], ['A', 'B', 'A'], ['1', '2', '3']);
  assert.equal(perfect.kappa, 1);
  assert.equal(perfect.disagreement_count, 0);

  // Hand-calculated: n=4, A=[Y,Y,N,N], B=[Y,N,N,N] -> p_o = 0.75
  // p(Y)_A=0.5, p(Y)_B=0.25; p(N)_A=0.5, p(N)_B=0.75 -> p_e = 0.125 + 0.375 = 0.5
  // kappa = (0.75 - 0.5) / (1 - 0.5) = 0.5
  const partial = computeCohensKappa(['Y', 'Y', 'N', 'N'], ['Y', 'N', 'N', 'N'], ['s1', 's2', 's3', 's4']);
  assert.equal(partial.observed_agreement, 0.75);
  assert.equal(partial.expected_agreement, 0.5);
  assert.equal(partial.kappa, 0.5);
  assert.equal(partial.disagreement_count, 1);
  assert.equal(partial.disagreements[0].sample_id, 's2');

  const pilot = evaluatePilotAgreement(
    [SAMPLE_RECORDS[0], SAMPLE_RECORDS[1]],
    [
      SAMPLE_RECORDS[0],
      { ...SAMPLE_RECORDS[1], gold_outcome: EVIDENCE_OUTCOMES.CONTRADICTS },
    ]
  );
  assert.equal(pilot.overlapping_samples, 2);
  assert.equal(pilot.gold_outcome.disagreement_count, 1);
});

test('core evaluation metrics compute Macro-F1, Abstention P/R, UVR, Temporal F1, Citation Faithfulness, and Recall@K', () => {
  const records = [
    {
      gold_outcome: EVIDENCE_OUTCOMES.SUPPORTS,
      predicted_outcome: EVIDENCE_OUTCOMES.SUPPORTS,
      gold_temporal_status: 'consistent',
      predicted_temporal_status: 'consistent',
      cited_urls: ['https://rbi.org.in/1?utm_source=x'],
      retrieved_urls: ['https://rbi.org.in/1', 'https://other.in/2'],
      gold_cited_urls: ['https://rbi.org.in/1'],
      has_unfaithful_citation: false,
    },
    {
      gold_outcome: EVIDENCE_OUTCOMES.CONTRADICTS,
      predicted_outcome: EVIDENCE_OUTCOMES.CONTRADICTS,
      gold_temporal_status: 'recycled_old_event',
      predicted_temporal_status: 'recycled_old_event',
      cited_urls: ['https://altnews.in/fact'],
      retrieved_urls: ['https://altnews.in/fact'],
      gold_cited_urls: ['https://altnews.in/fact'],
      has_unfaithful_citation: false,
    },
    {
      gold_outcome: EVIDENCE_OUTCOMES.CONFLICTING,
      predicted_outcome: EVIDENCE_OUTCOMES.SUPPORTS, // wrong + hallucinated citation
      gold_temporal_status: 'consistent',
      predicted_temporal_status: 'consistent',
      cited_urls: ['https://hallucinated.example/fake'],
      retrieved_urls: ['https://real.example/1'],
      gold_cited_urls: ['https://real.example/1', 'https://real.example/2'],
      has_unfaithful_citation: true,
    },
    {
      gold_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
      predicted_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
      gold_temporal_status: 'stale_statistic',
      predicted_temporal_status: 'consistent',
      cited_urls: [],
      retrieved_urls: [],
      gold_cited_urls: [],
      has_unfaithful_citation: false,
    },
  ];

  const macro = computeFourClassMacroF1(records);
  assert.ok(macro.macro_f1 > 0 && macro.macro_f1 < 1);

  const abs = computeAbstentionMetrics(records);
  assert.equal(abs.abstention_precision, 1);
  assert.equal(abs.abstention_recall, 1);

  // 3 non-abstentions: 2 grounded+correct, 1 wrong+unfaithful -> UVR = 1/3 = 0.3333
  const uvr = computeUnsupportedVerdictRate(records);
  assert.equal(uvr.unsupported_verdict_rate, 0.3333);

  // Temporal mismatch: gold has 2 mismatches (recycled_old_event, stale_statistic), pred caught 1 (TP=1, FP=0, FN=1) -> P=1, R=0.5, F1=0.6667
  const temp = computeTemporalMismatchF1(records);
  assert.equal(temp.temporal_mismatch_f1, 0.6667);

  // Citations: 3 total cited URLs, 2 in retrieved set -> 0.6667
  const cite = computeCitationFaithfulness(records);
  assert.equal(cite.citation_faithfulness, 0.6667);

  // Recall@5 across 3 samples with gold_cited_urls: (1 + 1 + 0.5) / 3 = 0.8333
  const recall = computeRetrievalRecallAtK(records, 5);
  assert.equal(recall.retrieval_recall_at_k, 0.8333);

  const summary = computeAllEvaluationMetrics(records, { k: 5 });
  assert.equal(summary.dataset_size, 4);
  assert.equal(summary.abstention_precision, 1);
});

test('baselines and ablation variants run cleanly and produce distinct behaviors', async () => {
  const sample = SAMPLE_RECORDS[1]; // recycled old event from 2016 presented as yesterday

  // Baseline 1: Vanilla LLM without retrieval guesses wrong outcome
  const vanilla = await evaluateSampleWithVariant(
    sample,
    SYSTEM_VARIANTS.BASELINE_VANILLA_LLM,
    {
      llmGenerate: async () => ({
        predicted_outcome: EVIDENCE_OUTCOMES.SUPPORTS,
        previously_fact_checked: false,
        temporal_status: 'consistent',
        abstention_reason: null,
        cited_urls: [],
      }),
    }
  );
  assert.equal(vanilla.predicted_outcome, EVIDENCE_OUTCOMES.SUPPORTS);
  assert.equal(vanilla.retrieved_urls.length, 0);

  // Baseline 2: Conventional RAG
  const rag = await evaluateSampleWithVariant(
    sample,
    SYSTEM_VARIANTS.BASELINE_CONVENTIONAL_RAG,
    {
      retrieveFn: async () => ({
        evidence: [
          {
            url: 'https://rbi.org.in/2016-notice',
            publisher_name: 'RBI',
            publication_date: '2016-11-08',
            passage: '2016 demonetisation notice.',
          },
        ],
      }),
      llmGenerate: async () => ({
        predicted_outcome: EVIDENCE_OUTCOMES.SUPPORTS,
        previously_fact_checked: false,
        temporal_status: 'consistent',
        cited_urls: ['https://rbi.org.in/2016-notice'],
      }),
    }
  );
  assert.equal(rag.predicted_outcome, EVIDENCE_OUTCOMES.SUPPORTS);
  assert.equal(rag.has_unfaithful_citation, false);

  // Shared mock dependencies for EvidenceLens Full & Ablations
  const sharedExtract = async () => ({
    input_language: 'hinglish',
    has_verifiable_claims: true,
    claims: [
      {
        claim_id: 'c_01',
        original_text: sample.input_text,
        normalized_english: 'The RBI discontinued ₹500 notes starting yesterday.',
        language: 'hinglish',
        entities: ['RBI'],
        input_timestamp: sample.input_timestamp,
        claim_date: '2026-12-09',
        event_date: null,
        reference_period: null,
        location: 'India',
        is_verifiable: true,
        non_verifiable_reason: null,
      },
    ],
  });

  const sharedPipelineDeps = {
    retrieveFn: async () => ({
      claim_id: 'c_01',
      evidence: [
        {
          evidence_id: 'ev_01',
          claim_id: 'c_01',
          retrieval_method: 'web_search',
          provider: 'tavily',
          url: 'https://rbi.org.in/2016-notice',
          canonical_url: 'https://rbi.org.in/2016-notice',
          domain: 'rbi.org.in',
          publisher_name: 'RBI',
          title: '2016 Notice',
          passage: 'Old 2016 demonetisation notice.',
          passage_source: 'extracted_page',
          publication_date: '2016-11-08',
          retrieved_at: '2026-12-10T10:00:00Z',
          fact_check_metadata: null,
          dedupe_group: 'grp_01',
          is_syndicated_duplicate: false,
        },
      ],
      retrieval_summary: { warnings: [] },
    }),
    classifyFn: async (_c, items) =>
      items.map((item) => ({
        ...item,
        stance: 'Supports',
        directness: 'direct',
        is_primary_record: true,
        entails_claim: true,
        classification_rationale: 'Matches 2016 notice.',
      })),
  };

  // EvidenceLens Full catches the recycled 2016 date -> abstains (Insufficient evidence)
  const fullRes = await evaluateSampleWithVariant(
    sample,
    SYSTEM_VARIANTS.EVIDENCELENS_FULL,
    { extractFn: sharedExtract, pipelineDeps: sharedPipelineDeps }
  );
  assert.equal(fullRes.predicted_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
  assert.equal(fullRes.predicted_temporal_status, 'recycled_old_event');

  // Ablation 1 (No Temporal): skips temporal check -> incorrectly outputs Supports!
  const noTempRes = await evaluateSampleWithVariant(
    sample,
    SYSTEM_VARIANTS.ABLATION_NO_TEMPORAL,
    { extractFn: sharedExtract, pipelineDeps: sharedPipelineDeps }
  );
  assert.equal(noTempRes.predicted_outcome, EVIDENCE_OUTCOMES.SUPPORTS);

  // Ablation 2 (No Abstention Gate): naive majority vote on single secondary source
  const naive = naiveMajorityGate({
    claim: { claim_id: 'c_01', original_text: 'x', is_verifiable: true },
    evidence: [{ evidence_id: 'ev_01', stance: 'Supports' }],
    conflictAnalysis: { supporting_passages: [], contradicting_passages: [], contextual_passages: [] },
  });
  assert.equal(naive.evidence_outcome, EVIDENCE_OUTCOMES.SUPPORTS);
});

test('runExperiment aggregates variants, saves mocked DB runs, and formats markdown report', async () => {
  const savedRuns = [];
  const mockPrisma = {
    evaluationRun: {
      create: async ({ data }) => {
        savedRuns.push(data);
        return { id: savedRuns.length, ...data };
      },
    },
  };

  const summary = await runExperiment({
    name: 'unit_eval',
    records: [SAMPLE_RECORDS[0]],
    split: 'test',
    variants: [SYSTEM_VARIANTS.BASELINE_VANILLA_LLM],
    saveToDb: true,
    prismaClient: mockPrisma,
    variantOptions: {
      [SYSTEM_VARIANTS.BASELINE_VANILLA_LLM]: {
        llmGenerate: async () => ({
          predicted_outcome: EVIDENCE_OUTCOMES.SUPPORTS,
          previously_fact_checked: false,
          temporal_status: 'consistent',
          cited_urls: [],
        }),
      },
    },
  });

  assert.equal(summary.dataset_size, 1);
  assert.equal(savedRuns.length, 1);
  assert.equal(savedRuns[0].systemVariant, SYSTEM_VARIANTS.BASELINE_VANILLA_LLM);
  const md = formatMarkdownReport(summary);
  assert.match(md, /EvidenceLens Evaluation Report/);
  assert.match(md, /baseline_vanilla_llm/);
});

test('Phase G: hand-calculated confusion matrix, separate UVR components, human citation audit, and failure extraction', () => {
  // Hand-calculated 4-record confusion & UVR test:
  // r1: gold Supports, pred Supports (faithful URL) -> TP_Supports
  // r2: gold Insufficient, pred Supports (unfaithful/hallucinated URL) -> asserted_on_insufficient AND unfaithful citation
  // r3: gold Insufficient, pred Contradicts (valid URL) -> asserted_on_insufficient ONLY
  // r4: gold Insufficient, pred Insufficient -> TP_Abstention
  const handRecords = [
    {
      sample_id: 'h1',
      gold_outcome: EVIDENCE_OUTCOMES.SUPPORTS,
      predicted_outcome: EVIDENCE_OUTCOMES.SUPPORTS,
      gold_temporal_status: 'consistent',
      predicted_temporal_status: 'consistent',
      cited_urls: ['https://rbi.org.in/a'],
      retrieved_urls: ['https://rbi.org.in/a'],
      gold_cited_urls: ['https://rbi.org.in/a'],
      has_unfaithful_citation: false,
      human_citation_audit: [{ url: 'https://rbi.org.in/a', directly_supports_claim: true }],
    },
    {
      sample_id: 'h2',
      gold_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
      predicted_outcome: EVIDENCE_OUTCOMES.SUPPORTS,
      gold_temporal_status: 'consistent',
      predicted_temporal_status: 'consistent',
      cited_urls: ['https://hallucinated.example/b'],
      retrieved_urls: [],
      gold_cited_urls: [],
      has_unfaithful_citation: true,
      human_citation_audit: [{ url: 'https://hallucinated.example/b', directly_supports_claim: false }],
    },
    {
      sample_id: 'h3',
      gold_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
      predicted_outcome: EVIDENCE_OUTCOMES.CONTRADICTS,
      gold_temporal_status: 'stale_statistic',
      predicted_temporal_status: 'consistent',
      cited_urls: ['https://news.example/c'],
      retrieved_urls: ['https://news.example/c'],
      gold_cited_urls: [],
      has_unfaithful_citation: false,
    },
    {
      sample_id: 'h4',
      gold_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
      predicted_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
      gold_temporal_status: 'consistent',
      predicted_temporal_status: 'consistent',
      cited_urls: [],
      retrieved_urls: [],
      gold_cited_urls: [],
      has_unfaithful_citation: false,
    },
  ];

  const cm = computeConfusionMatrix(handRecords);
  assert.equal(cm[EVIDENCE_OUTCOMES.SUPPORTS][EVIDENCE_OUTCOMES.SUPPORTS], 1);
  assert.equal(cm[EVIDENCE_OUTCOMES.INSUFFICIENT][EVIDENCE_OUTCOMES.SUPPORTS], 1);
  assert.equal(cm[EVIDENCE_OUTCOMES.INSUFFICIENT][EVIDENCE_OUTCOMES.CONTRADICTS], 1);
  assert.equal(cm[EVIDENCE_OUTCOMES.INSUFFICIENT][EVIDENCE_OUTCOMES.INSUFFICIENT], 1);

  // Abstention: TP=1 (h4), FP=0, FN=2 (h2, h3) -> P=1, R=1/3=0.3333
  const abs = computeAbstentionMetrics(handRecords);
  assert.equal(abs.abstention_precision, 1);
  assert.equal(abs.abstention_recall, 0.3333);

  // UVR: 3 non-abstentions (h1,h2,h3):
  // - asserted_on_insufficient_count = 2 (h2, h3) -> 2/3 = 0.6667 of assertions
  // - unfaithful_citation_verdict_count = 1 (h2) -> 1/3 = 0.3333 of non-abstentions
  // - combined unsupported_verdict_count = 2 (h2, h3) -> 2/3 = 0.6667
  const uvr = computeUnsupportedVerdictRate(handRecords);
  assert.equal(uvr.asserted_on_insufficient_count, 2);
  assert.equal(uvr.asserted_on_insufficient_rate, 0.6667);
  assert.equal(uvr.unfaithful_citation_verdict_count, 1);
  assert.equal(uvr.unfaithful_citation_verdict_rate, 0.3333);
  assert.equal(uvr.unsupported_verdict_rate, 0.6667);

  // Human citation audit: 1 true / 2 audited = 0.5
  const cite = computeCitationFaithfulness(handRecords);
  assert.equal(cite.human_audited_passages, 2);
  assert.equal(cite.human_faithful_passages, 1);
  assert.equal(cite.human_audit_faithfulness_rate, 0.5);

  const failures = extractFailureExamples(handRecords);
  assert.equal(failures.length, 2);
  assert.deepEqual(failures.map((f) => f.sample_id), ['h2', 'h3']);
});

test('Phase D: blocks pending/incomplete annotations from evaluation datasets and supports two-annotator adjudication', () => {
  const pendingRow = {
    ...SAMPLE_RECORDS[0],
    gold_outcome: null,
    temporal_consistency: null,
    previously_fact_checked: null,
    adjudication_status: 'pending',
    annotator_id: null,
    annotation_timestamp: null,
  };

  assert.equal(validateDraftAnnotations([pendingRow]).length, 1);
  assert.throws(
    () => assertDatasetReadyForEvaluation([pendingRow]),
    /Incomplete annotation/
  );

  const annA = [
    {
      ...SAMPLE_RECORDS[0],
      annotator_id: 'ann_1',
      annotation_timestamp: '2026-12-10T11:00:00Z',
      gold_evidence_items: [
        {
          evidence_id: 'ev_01',
          url: 'https://rbi.org.in/mpc',
          publisher_name: 'RBI',
          source_category: 'Govt / Official Record',
          evidence_stance: 'Supports',
          publication_date: '2026-12-10',
          is_independent_source: true,
          directness: 'direct',
          passage: 'Repo rate kept at 6.5%.',
        },
      ],
    },
    { ...SAMPLE_RECORDS[1], annotator_id: 'ann_1', gold_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT },
  ];
  const annB = [
    { ...annA[0], annotator_id: 'ann_2' },
    { ...annA[1], annotator_id: 'ann_2', gold_outcome: EVIDENCE_OUTCOMES.CONTRADICTS },
  ];

  const agreement = evaluatePilotAgreement(annA, annB);
  assert.equal(agreement.overlapping_evidence_pairs, 1);
  assert.equal(agreement.source_category.kappa, 1);
  assert.equal(agreement.evidence_stance.kappa, 1);
  assert.ok(agreement.gold_outcome.per_class_agreement);

  const adj = adjudicatePilotAnnotations(annA, annB, {
    s_02: { gold_outcome: EVIDENCE_OUTCOMES.CONTRADICTS, annotator_id: 'adjudicator_1' },
  });
  assert.equal(adj.agreed_count, 1);
  assert.equal(adj.adjudicated_count, 1);
  assert.equal(adj.pending_count, 0);
});
