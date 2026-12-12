import test from 'node:test';
import assert from 'node:assert/strict';

import {
  EVIDENCE_OUTCOMES,
  evaluateEvidenceGate,
  validateCitations,
} from '../services/abstentionGateService.js';
import { analyzeTemporalConsistency } from '../services/temporalAnalyzerService.js';
import { detectConflicts } from '../services/conflictDetectorService.js';
import {
  runVerificationPipeline,
  aggregateOverallOutcome,
} from '../services/verificationPipelineService.js';

const CLAIM = {
  claim_id: 'c_01',
  original_text: 'Kal se RBI ne ₹500 ke notes band kar diye hain',
  normalized_english: 'The RBI discontinued ₹500 currency notes starting yesterday.',
  language: 'hinglish',
  entities: ['RBI', '₹500 currency notes'],
  input_timestamp: '2026-12-10T10:00:00+05:30',
  claim_date: '2026-12-09',
  event_date: null,
  reference_period: null,
  location: 'India',
  is_verifiable: true,
};

function evaluateClaimWithEvidence(claim, evidence) {
  const { temporal_analysis, evidence: temporallyAnalyzed } =
    analyzeTemporalConsistency(claim, evidence);
  const conflictAnalysis = detectConflicts(temporallyAnalyzed);
  return evaluateEvidenceGate({
    claim,
    evidence: temporallyAnalyzed,
    temporalAnalysis: temporal_analysis,
    conflictAnalysis,
  });
}

test('abstains with Insufficient evidence when no evidence, contextual-only, or opinion-only exists', () => {
  const emptyRes = evaluateClaimWithEvidence(CLAIM, []);
  assert.equal(emptyRes.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
  assert.ok(emptyRes.abstention_reason);

  const contextualRes = evaluateClaimWithEvidence(CLAIM, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'The Hindu',
      source_category: 'News Reporting',
      url: 'https://thehindu.com/rbi',
      publication_date: '2026-12-09',
      stance: 'Contextual / Neutral',
      directness: 'indirect',
      dedupe_group: 'grp_01',
      passage: 'RBI published routine currency circulation figures.',
    },
  ]);
  assert.equal(contextualRes.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
  assert.match(contextualRes.abstention_reason, /contextual/i);

  const opinionRes = evaluateClaimWithEvidence(CLAIM, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'Blog Author',
      source_category: 'Opinion / Commentary',
      url: 'https://author.substack.com/post',
      publication_date: '2026-12-09',
      stance: 'Supports',
      directness: 'direct',
      dedupe_group: 'grp_01',
      passage: 'In my view, RBI stopped 500 notes.',
    },
  ]);
  assert.equal(opinionRes.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
  assert.match(opinionRes.abstention_reason, /opinion/i);
});

test('two syndicated duplicate articles do NOT count as independent corroboration and trigger abstention', () => {
  const res = evaluateClaimWithEvidence(CLAIM, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'Outlet A',
      source_category: 'News Reporting',
      url: 'https://outleta.in/story',
      publication_date: '2026-12-09',
      stance: 'Supports',
      directness: 'direct',
      dedupe_group: 'grp_01',
      is_syndicated_duplicate: false,
      passage: 'Wire report states RBI halted 500 rupee notes.',
    },
    {
      evidence_id: 'ev_02',
      publisher_name: 'Outlet B',
      source_category: 'News Reporting',
      url: 'https://outletb.in/wire-copy',
      publication_date: '2026-12-09',
      stance: 'Supports',
      directness: 'direct',
      dedupe_group: 'grp_01', // same syndicated group
      is_syndicated_duplicate: true,
      passage: 'Wire report states RBI halted 500 rupee notes.',
    },
  ]);

  assert.equal(res.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
  assert.equal(res.sufficiency_signals.supporting_independent_groups, 1);
  assert.match(res.abstention_reason, /single secondary or syndicated/i);
});

test('single authoritative direct primary record is sufficient to support or contradict', () => {
  const contradicted = evaluateClaimWithEvidence(CLAIM, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'Reserve Bank of India',
      source_category: 'Govt / Official Record',
      is_primary_record: true,
      url: 'https://rbi.org.in/press-release-500',
      publication_date: '2026-12-09',
      stance: 'Contradicts',
      directness: 'direct',
      dedupe_group: 'grp_01',
      passage: 'RBI circular confirms ₹500 denomination banknotes remain legal tender.',
    },
  ]);

  assert.equal(contradicted.evidence_outcome, EVIDENCE_OUTCOMES.CONTRADICTS);
  assert.equal(contradicted.evidence_sufficiency, 'high');
  assert.equal(contradicted.abstention_reason, null);

  const supported = evaluateClaimWithEvidence(CLAIM, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'Reserve Bank of India',
      source_category: 'Govt / Official Record',
      is_primary_record: true,
      url: 'https://rbi.org.in/notification',
      publication_date: '2026-12-09',
      stance: 'Supports',
      directness: 'direct',
      dedupe_group: 'grp_01',
      passage: 'Official gazette notification discontinuing ₹500 notes.',
    },
  ]);

  assert.equal(supported.evidence_outcome, EVIDENCE_OUTCOMES.SUPPORTS);
  assert.equal(supported.evidence_sufficiency, 'high');
});

test('outdated recycled supporting evidence does NOT yield Supports and triggers abstention or contradiction', () => {
  const recycledSupportOnly = evaluateClaimWithEvidence(CLAIM, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'Reserve Bank of India',
      source_category: 'Govt / Official Record',
      is_primary_record: true,
      url: 'https://rbi.org.in/2016-notice',
      publication_date: '2016-11-08',
      stance: 'Supports',
      directness: 'direct',
      dedupe_group: 'grp_01',
      passage: 'Old 2016 demonetisation notification regarding ₹500 series.',
    },
  ]);

  assert.equal(recycledSupportOnly.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
  assert.equal(recycledSupportOnly.temporal_status, 'recycled_old_event');
  assert.match(recycledSupportOnly.abstention_reason, /Temporal inconsistency/);

  const recycledWithFactCheck = evaluateClaimWithEvidence(CLAIM, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'The Hindu',
      source_category: 'News Reporting',
      url: 'https://thehindu.com/2016/rbi',
      publication_date: '2016-11-08',
      stance: 'Supports',
      directness: 'direct',
      dedupe_group: 'grp_01',
      passage: '2016 demonetisation report.',
    },
    {
      evidence_id: 'ev_02',
      publisher_name: 'Alt News',
      source_category: 'Fact-Check Org',
      url: 'https://altnews.in/rbi-recycled',
      publication_date: '2026-12-09',
      stance: 'Contradicts',
      directness: 'direct',
      dedupe_group: 'grp_02',
      fact_check_metadata: {
        reviewed_claim: 'RBI discontinued ₹500 currency notes starting yesterday',
        rating: 'False',
        match_type: 'exact',
        match_score: 0.92,
      },
      passage: 'Old 2016 video is being recycled; ₹500 notes are NOT discontinued.',
    },
  ]);

  assert.equal(recycledWithFactCheck.evidence_outcome, EVIDENCE_OUTCOMES.CONTRADICTS);
  assert.equal(recycledWithFactCheck.previously_fact_checked, true);
  assert.equal(recycledWithFactCheck.fact_check_matches.length, 1);
});

test('detects Conflicting evidence when independent same-timeframe sources disagree', () => {
  const conflict = evaluateClaimWithEvidence(CLAIM, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'Outlet A',
      source_category: 'News Reporting',
      url: 'https://outleta.in/a',
      publication_date: '2026-12-09',
      stance: 'Supports',
      directness: 'direct',
      dedupe_group: 'grp_01',
      passage: 'Sources say ₹500 notes were halted.',
    },
    {
      evidence_id: 'ev_02',
      publisher_name: 'Outlet B',
      source_category: 'News Reporting',
      url: 'https://outletb.in/b',
      publication_date: '2026-12-10',
      stance: 'Contradicts',
      directness: 'direct',
      dedupe_group: 'grp_02',
      passage: 'RBI spokesperson says ₹500 notes remain valid.',
    },
  ]);

  assert.equal(conflict.evidence_outcome, EVIDENCE_OUTCOMES.CONFLICTING);
  assert.equal(conflict.supporting_passages.length, 1);
  assert.equal(conflict.contradicting_passages.length, 1);
  assert.ok(conflict.conflict_explanation);
});

test('validateCitations removes fabricated evidence IDs not present in retrieved evidence', () => {
  const sanitized = validateCitations(
    {
      supporting_passages: [
        { evidence_id: 'ev_01', passage: 'Real' },
        { evidence_id: 'ev_999', passage: 'Hallucinated' },
      ],
      contradicting_passages: [],
      contextual_passages: [],
      fact_check_matches: [
        { evidence_id: 'ev_01', rating: 'True' },
        { evidence_id: 'ev_fake', rating: 'False' },
      ],
    },
    [
      {
        evidence_id: 'ev_01',
        url: 'https://rbi.org.in/1',
        publisher_name: 'RBI',
        source_category: 'Govt / Official Record',
        publication_date: '2026-12-09',
        passage: 'Verified official passage.',
      },
    ]
  );

  assert.equal(sanitized.supporting_passages.length, 1);
  assert.equal(sanitized.supporting_passages[0].evidence_id, 'ev_01');
  assert.equal(sanitized.supporting_passages[0].passage, 'Verified official passage.');
  assert.equal(sanitized.fact_check_matches.length, 1);
});

test('runVerificationPipeline executes end-to-end across verifiable and non-verifiable claims', async () => {
  const result = await runVerificationPipeline({
    text: 'RBI kept repo rate unchanged at 6.5%. Also this policy is awesome!',
    inputTimestamp: '2026-12-10T10:00:00+05:30',
    extractFn: async () => ({
      input_language: 'en',
      has_verifiable_claims: true,
      claims: [
        {
          claim_id: 'c_01',
          original_text: 'RBI kept repo rate unchanged at 6.5%.',
          normalized_english: 'The RBI kept the repo rate unchanged at 6.5%.',
          language: 'en',
          entities: ['RBI', '6.5%'],
          input_timestamp: '2026-12-10T10:00:00+05:30',
          claim_date: '2026-12-10',
          event_date: '2026-12-10',
          reference_period: null,
          location: 'India',
          is_verifiable: true,
          non_verifiable_reason: null,
        },
        {
          claim_id: 'c_02',
          original_text: 'Also this policy is awesome!',
          normalized_english: 'This policy is awesome.',
          language: 'en',
          entities: [],
          input_timestamp: '2026-12-10T10:00:00+05:30',
          claim_date: null,
          event_date: null,
          reference_period: null,
          location: null,
          is_verifiable: false,
          non_verifiable_reason: 'opinion',
        },
      ],
    }),
    deps: {
      retrieveFn: async () => ({
        claim_id: 'c_01',
        evidence: [
          {
            evidence_id: 'ev_01',
            claim_id: 'c_01',
            retrieval_method: 'web_search',
            provider: 'tavily',
            url: 'https://rbi.org.in/mpc-dec-2026',
            canonical_url: 'https://rbi.org.in/mpc-dec-2026',
            domain: 'rbi.org.in',
            publisher_name: 'Reserve Bank of India',
            title: 'Monetary Policy Statement',
            passage: 'The MPC decided to keep the policy repo rate unchanged at 6.50 per cent.',
            passage_source: 'extracted_page',
            publication_date: '2026-12-10',
            retrieved_at: '2026-12-10T10:00:05Z',
            fact_check_metadata: null,
            dedupe_group: 'grp_01',
            is_syndicated_duplicate: false,
          },
        ],
        retrieval_summary: {
          fact_check_api: { configured: true, ok: true, count: 0, error: null },
          web_search: { configured: true, ok: true, provider: 'tavily', count: 1, error: null },
          warnings: [],
        },
      }),
      classifyFn: async (_claim, items) =>
        items.map((item) => ({
          ...item,
          stance: 'Supports',
          directness: 'direct',
          is_primary_record: true,
          entails_claim: true,
          classification_rationale: 'Official RBI statement directly confirms 6.5% repo rate.',
        })),
    },
  });

  assert.equal(result.overall_outcome, EVIDENCE_OUTCOMES.SUPPORTS);
  assert.equal(result.previously_fact_checked, false);
  assert.equal(result.claims.length, 2);
  assert.equal(result.claims[0].evidence_outcome, EVIDENCE_OUTCOMES.SUPPORTS);
  assert.equal(result.claims[1].evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
  assert.equal(result.claims[1].is_verifiable, false);
});

test('aggregateOverallOutcome resolves mixed supported + insufficient to Insufficient evidence', () => {
  const agg = aggregateOverallOutcome([
    { claim_id: 'c_01', is_verifiable: true, evidence_outcome: EVIDENCE_OUTCOMES.SUPPORTS },
    {
      claim_id: 'c_02',
      is_verifiable: true,
      evidence_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT,
      abstention_reason: 'No evidence retrieved.',
    },
  ]);
  assert.equal(agg.overall_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
  assert.match(agg.abstention_reason, /c_02/);
});

test('incomplete temporal metadata records missing_temporal_info limitation and abstains on single secondary source', () => {
  const undatedClaim = {
    claim_id: 'c_undated',
    original_text: 'District hospital opened a new trauma wing.',
    normalized_english: 'District hospital opened a new trauma wing.',
    language: 'en',
    entities: ['District hospital'],
    input_timestamp: '2026-12-10T10:00:00+05:30',
    claim_date: null,
    event_date: null,
    reference_period: null,
    is_verifiable: true,
  };

  const res = evaluateClaimWithEvidence(undatedClaim, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'Local Blog',
      source_category: 'News Reporting',
      url: 'https://localnews.example/trauma',
      publication_date: null,
      stance: 'Supports',
      directness: 'direct',
      dedupe_group: 'grp_01',
      passage: 'A trauma wing was inaugurated at the district hospital.',
    },
  ]);

  assert.equal(res.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
  assert.equal(res.temporal_status, 'missing_temporal_info');
  assert.ok(res.limitations.some((l) => /lacked explicit publication or event dates/i.test(l)));
});
