import test from 'node:test';
import assert from 'node:assert/strict';

import { verifySingleClaim } from '../services/verificationPipelineService.js';
import { classifyEvidencePassages } from '../services/evidenceClassifierService.js';
import { EVIDENCE_OUTCOMES } from '../services/abstentionGateService.js';

export const ADVERSARIAL_SCENARIO_RECORDS = [];

async function executeScenario({
  scenario_id,
  name,
  claim,
  evidenceFixtures,
  classifyFn,
  expected,
  assertFn,
}) {
  const result = await verifySingleClaim(claim, {
    retrieveFn: async () => ({
      claim_id: claim.claim_id,
      evidence: evidenceFixtures,
      retrieval_summary: {
        fact_check_api: { configured: true, ok: true, count: 0, error: null },
        web_search: { configured: true, ok: true, provider: 'deterministic_fixture', count: evidenceFixtures.length, error: null },
        warnings: [],
      },
    }),
    classifyFn:
      classifyFn ||
      (async (_c, items) =>
        items.map((item) => ({
          ...item,
          stance: item._mock_stance || 'Contextual / Neutral',
          directness: item._mock_directness || 'indirect',
          is_primary_record: Boolean(item.is_primary_record),
          entails_claim: item._mock_entails ?? (item._mock_stance === 'Supports' || item._mock_stance === 'Contradicts'),
          classification_rationale: item._mock_rationale || 'Deterministic fixture stance.',
        }))),
  });

  const actualSummary = {
    evidence_outcome: result.report.evidence_outcome,
    temporal_status: result.report.temporal_status,
    conflict_type: result.report.conflict_type,
    previously_fact_checked: result.report.previously_fact_checked,
    fact_check_matches: result.report.fact_check_matches,
    abstention_reason: result.report.abstention_reason,
    supporting_count: result.report.supporting_passages.length,
    contradicting_count: result.report.contradicting_passages.length,
    limitations: result.report.limitations,
  };

  let passed = false;
  let failureExplanation = null;
  try {
    assertFn(result.report, result.retrieved_evidence);
    passed = true;
  } catch (err) {
    failureExplanation = err.message;
    ADVERSARIAL_SCENARIO_RECORDS.push({
      scenario_id,
      name,
      input_claim: claim,
      retrieved_evidence_fixtures: evidenceFixtures,
      expected_output: expected,
      actual_output: actualSummary,
      passed: false,
      failure_explanation: failureExplanation,
    });
    throw err;
  }

  ADVERSARIAL_SCENARIO_RECORDS.push({
    scenario_id,
    name,
    input_claim: claim,
    retrieved_evidence_fixtures: evidenceFixtures,
    expected_output: expected,
    actual_output: actualSummary,
    passed,
    failure_explanation: null,
  });
}

test('Scenario 1: One authoritative primary source does NOT abstain solely due to count=1', async () => {
  await executeScenario({
    scenario_id: 'adv_01',
    name: 'One authoritative primary source',
    claim: {
      claim_id: 'c_adv_01',
      original_text: 'RBI kept the repo rate unchanged at 6.50% in December 2024.',
      normalized_english: 'RBI kept the repo rate unchanged at 6.50% in December 2024.',
      language: 'en',
      entities: ['RBI', '6.50%'],
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: '2024-12-06',
      event_date: '2024-12-06',
      reference_period: 'December 2024',
      is_verifiable: true,
    },
    evidenceFixtures: [
      {
        evidence_id: 'ev_01',
        retrieval_method: 'web_search',
        url: 'https://rbi.org.in/press-release/mpc-dec-2024',
        domain: 'rbi.org.in',
        publisher_name: 'Reserve Bank of India',
        title: 'Press Release: Monetary Policy Statement',
        passage: 'The MPC decided to keep the policy repo rate under LAF unchanged at 6.50 per cent.',
        publication_date: '2024-12-06',
        dedupe_group: 'grp_01',
        is_syndicated_duplicate: false,
        is_primary_record: true,
        _mock_stance: 'Supports',
        _mock_directness: 'direct',
      },
    ],
    expected: { evidence_outcome: EVIDENCE_OUTCOMES.SUPPORTS, abstention_reason: null },
    assertFn: (report) => {
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.SUPPORTS);
      assert.equal(report.abstention_reason, null);
    },
  });
});

test('Scenario 2: Multiple syndicated articles do NOT count as independent corroboration', async () => {
  await executeScenario({
    scenario_id: 'adv_02',
    name: 'Multiple syndicated articles',
    claim: {
      claim_id: 'c_adv_02',
      original_text: 'Central Board cancelled toll collection on Expressway X starting today.',
      normalized_english: 'Central Board cancelled toll collection on Expressway X starting today.',
      language: 'en',
      entities: ['Expressway X'],
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: '2026-12-10',
      event_date: null,
      reference_period: null,
      is_verifiable: true,
    },
    evidenceFixtures: [
      {
        evidence_id: 'ev_01',
        url: 'https://portal-a.in/wire/toll',
        domain: 'portal-a.in',
        publisher_name: 'Portal A',
        passage: 'Wire agency report claims Expressway X toll collection was halted today.',
        publication_date: '2026-12-10',
        dedupe_group: 'grp_wire_1',
        is_syndicated_duplicate: false,
        _mock_stance: 'Supports',
        _mock_directness: 'direct',
      },
      {
        evidence_id: 'ev_02',
        url: 'https://portal-b.in/syndicated/toll',
        domain: 'portal-b.in',
        publisher_name: 'Portal B',
        passage: 'Wire agency report claims Expressway X toll collection was halted today.',
        publication_date: '2026-12-10',
        dedupe_group: 'grp_wire_1',
        is_syndicated_duplicate: true,
        _mock_stance: 'Supports',
        _mock_directness: 'direct',
      },
      {
        evidence_id: 'ev_03',
        url: 'https://portal-c.in/pti/toll',
        domain: 'portal-c.in',
        publisher_name: 'Portal C',
        passage: 'Wire agency report claims Expressway X toll collection was halted today.',
        publication_date: '2026-12-10',
        dedupe_group: 'grp_wire_1',
        is_syndicated_duplicate: true,
        _mock_stance: 'Supports',
        _mock_directness: 'direct',
      },
    ],
    expected: { evidence_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT, supporting_independent_groups: 1 },
    assertFn: (report) => {
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
      assert.equal(report.sufficiency_signals.supporting_independent_groups, 1);
      assert.ok(report.limitations.some((l) => /syndicated or duplicate/i.test(l)));
    },
  });
});

test('Scenario 3: Topically related but non-entailing passages are NOT classified as Supports', async () => {
  const claim = {
    claim_id: 'c_adv_03',
    original_text: 'RBI abolished all KYC rules for UPI wallets yesterday.',
    normalized_english: 'RBI abolished all KYC rules for UPI wallets yesterday.',
    language: 'en',
    entities: ['RBI', 'UPI wallets'],
    input_timestamp: '2026-12-10T10:00:00+05:30',
    claim_date: '2026-12-09',
    is_verifiable: true,
  };

  await executeScenario({
    scenario_id: 'adv_03',
    name: 'Topically related but irrelevant passages',
    claim,
    evidenceFixtures: [
      {
        evidence_id: 'ev_01',
        url: 'https://thehindu.com/business/upi-transaction-growth',
        domain: 'thehindu.com',
        publisher_name: 'The Hindu',
        passage: 'RBI reviewed UPI Lite offline transaction limits to boost digital adoption.',
        publication_date: '2026-12-09',
        dedupe_group: 'grp_01',
      },
    ],
    classifyFn: (c, items) =>
      classifyEvidencePassages(c, items, {
        llmGenerate: async () => ({
          classifications: [
            {
              evidence_id: 'ev_01',
              stance: 'Supports',
              directness: 'indirect',
              is_primary_record: false,
              entails_claim: false, // Guardrail triggers: same topic (RBI/UPI) but does NOT entail abolishing KYC
              rationale: 'Mentions RBI and UPI rules generally without confirming KYC abolition.',
            },
          ],
        }),
      }),
    expected: { evidence_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT, supporting_count: 0 },
    assertFn: (report, evidence) => {
      assert.equal(evidence[0].stance, 'Contextual / Neutral');
      assert.equal(report.supporting_passages.length, 0);
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
    },
  });
});

test('Scenario 4: Conflicting independent sources produce Conflicting evidence and expose passages', async () => {
  await executeScenario({
    scenario_id: 'adv_04',
    name: 'Conflicting independent sources',
    claim: {
      claim_id: 'c_adv_04',
      original_text: 'All state transport buses stopped running across City Y today.',
      normalized_english: 'All state transport buses stopped running across City Y today.',
      language: 'en',
      entities: ['City Y', 'state transport buses'],
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: '2026-12-10',
      is_verifiable: true,
    },
    evidenceFixtures: [
      {
        evidence_id: 'ev_01',
        url: 'https://indianexpress.com/city-y-bus-strike',
        domain: 'indianexpress.com',
        publisher_name: 'The Indian Express',
        passage: 'State transport buses stopped operations across City Y today amid union protest.',
        publication_date: '2026-12-10',
        dedupe_group: 'grp_01',
        _mock_stance: 'Supports',
        _mock_directness: 'direct',
      },
      {
        evidence_id: 'ev_02',
        url: 'https://deccanherald.com/city-y-buses-operating',
        domain: 'deccanherald.com',
        publisher_name: 'Deccan Herald',
        passage: 'Depot officials confirmed City Y state transport buses continued running on schedule today.',
        publication_date: '2026-12-10',
        dedupe_group: 'grp_02',
        _mock_stance: 'Contradicts',
        _mock_directness: 'direct',
      },
    ],
    expected: { evidence_outcome: EVIDENCE_OUTCOMES.CONFLICTING, supporting_count: 1, contradicting_count: 1 },
    assertFn: (report) => {
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.CONFLICTING);
      assert.equal(report.supporting_passages.length, 1);
      assert.equal(report.contradicting_passages.length, 1);
      assert.ok(report.conflict_explanation);
    },
  });
});

test('Scenario 5: Recycled old event framed as recent triggers temporal mismatch', async () => {
  await executeScenario({
    scenario_id: 'adv_05',
    name: 'Recycled old event',
    claim: {
      claim_id: 'c_adv_05',
      original_text: 'Aaj Mumbai Airport runway heavy flooding se band ho gaya.',
      normalized_english: 'Today Mumbai Airport runway closed due to heavy flooding.',
      language: 'hinglish',
      entities: ['Mumbai Airport'],
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: '2026-12-10',
      event_date: null,
      is_verifiable: true,
    },
    evidenceFixtures: [
      {
        evidence_id: 'ev_01',
        url: 'https://thehindu.com/2024/07/mumbai-airport-rain',
        domain: 'thehindu.com',
        publisher_name: 'The Hindu',
        passage: 'Mumbai Airport suspended runway operations in July 2024 during heavy rain.',
        publication_date: '2024-07-08',
        dedupe_group: 'grp_01',
        _mock_stance: 'Supports',
        _mock_directness: 'direct',
      },
    ],
    expected: { temporal_status: 'recycled_old_event', evidence_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT },
    assertFn: (report) => {
      assert.equal(report.temporal_status, 'recycled_old_event');
      assert.notEqual(report.evidence_outcome, EVIDENCE_OUTCOMES.SUPPORTS);
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
    },
  });
});

test('Scenario 6: Stale statistics presented as current flags stale_statistic', async () => {
  await executeScenario({
    scenario_id: 'adv_06',
    name: 'Stale statistics',
    claim: {
      claim_id: 'c_adv_06',
      original_text: 'India urban unemployment currently stands at 20.8% today (PLFS 2020-21 Q1).',
      normalized_english: 'India urban unemployment currently stands at 20.8% today according to PLFS 2020-21 Q1.',
      language: 'en',
      entities: ['India', 'PLFS'],
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: '2026-12-10',
      reference_period: 'FY 2020-21 Q1',
      is_verifiable: true,
    },
    evidenceFixtures: [
      {
        evidence_id: 'ev_01',
        url: 'https://mospi.gov.in/plfs-2020-21.pdf',
        domain: 'mospi.gov.in',
        publisher_name: 'MoSPI',
        passage: 'Urban unemployment rate stood at 20.8% in Q1 2020-21 during lockdown.',
        publication_date: '2021-06-30',
        dedupe_group: 'grp_01',
        is_primary_record: true,
        _mock_stance: 'Supports',
        _mock_directness: 'direct',
      },
    ],
    expected: { temporal_status: 'stale_statistic', evidence_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT },
    assertFn: (report) => {
      assert.equal(report.temporal_status, 'stale_statistic');
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
    },
  });
});

test('Scenario 7: Historical claim correctly framed is NOT flagged as misleading/recycled', async () => {
  await executeScenario({
    scenario_id: 'adv_07',
    name: 'Historical claim presented accurately',
    claim: {
      claim_id: 'c_adv_07',
      original_text: 'On November 8, 2016, the Government announced the demonetisation of ₹500 and ₹1,000 notes.',
      normalized_english: 'On November 8, 2016, the Government announced the demonetisation of ₹500 and ₹1,000 notes.',
      language: 'en',
      entities: ['Government of India', '₹500 notes', '₹1,000 notes'],
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: '2016-11-08',
      event_date: '2016-11-08',
      reference_period: null,
      is_verifiable: true,
    },
    evidenceFixtures: [
      {
        evidence_id: 'ev_01',
        url: 'https://rbi.org.in/press-release/notification-nov-2016',
        domain: 'rbi.org.in',
        publisher_name: 'Reserve Bank of India',
        title: 'Notification: Withdrawal of Legal Tender Character',
        passage: 'On November 8, 2016, ₹500 and ₹1,000 banknotes were withdrawn from legal tender.',
        publication_date: '2016-11-08',
        dedupe_group: 'grp_01',
        is_primary_record: true,
        _mock_stance: 'Supports',
        _mock_directness: 'direct',
      },
    ],
    expected: { temporal_status: 'consistent', evidence_outcome: EVIDENCE_OUTCOMES.SUPPORTS },
    assertFn: (report) => {
      assert.equal(report.temporal_status, 'consistent');
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.SUPPORTS);
      assert.equal(report.temporal_warnings.length, 0);
    },
  });
});

test('Scenario 8: Exact prior fact-check match preserves metadata separately from evidence_outcome', async () => {
  await executeScenario({
    scenario_id: 'adv_08',
    name: 'Exact prior fact-check match',
    claim: {
      claim_id: 'c_adv_08',
      original_text: 'Election Commission mandated Aadhaar upload at polling booths nationwide.',
      normalized_english: 'Election Commission mandated Aadhaar upload at polling booths nationwide.',
      language: 'en',
      entities: ['Election Commission', 'Aadhaar'],
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: '2026-12-08',
      is_verifiable: true,
    },
    evidenceFixtures: [
      {
        evidence_id: 'ev_01',
        retrieval_method: 'fact_check_api',
        url: 'https://altnews.in/eci-aadhaar-claim-false',
        domain: 'altnews.in',
        publisher_name: 'Alt News',
        passage: 'Fact-checked claim: ECI mandated Aadhaar upload at booths — Rating: False',
        publication_date: '2026-12-08',
        dedupe_group: 'grp_01',
        fact_check_metadata: {
          reviewed_claim: 'Election Commission mandated Aadhaar upload at polling booths nationwide.',
          rating: 'False',
          match_type: 'exact',
          match_score: 0.94,
        },
        _mock_stance: 'Contradicts',
        _mock_directness: 'direct',
      },
    ],
    expected: { previously_fact_checked: true, evidence_outcome: EVIDENCE_OUTCOMES.CONTRADICTS },
    assertFn: (report) => {
      assert.equal(report.previously_fact_checked, true);
      assert.equal(report.fact_check_matches.length, 1);
      assert.equal(report.fact_check_matches[0].rating, 'False');
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.CONTRADICTS);
    },
  });
});

test('Scenario 9: Approximate fact-check match is NOT treated as an exact match', async () => {
  await executeScenario({
    scenario_id: 'adv_09',
    name: 'Approximate fact-check match',
    claim: {
      claim_id: 'c_adv_09',
      original_text: 'New digital toll wallet gives 100% discount on all National Highways in Maharashtra from Dec 2026.',
      normalized_english: 'New digital toll wallet gives 100% discount on all National Highways in Maharashtra from Dec 2026.',
      language: 'en',
      entities: ['National Highways', 'Maharashtra'],
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: '2026-12-09',
      is_verifiable: true,
    },
    evidenceFixtures: [
      {
        evidence_id: 'ev_01',
        retrieval_method: 'fact_check_api',
        url: 'https://factly.in/old-fastag-rumor-2023',
        domain: 'factly.in',
        publisher_name: 'Factly',
        passage: 'Fact-checked claim: FASTag free exemption for 20km local commuters in 2023 — Rating: False',
        publication_date: '2023-08-10',
        dedupe_group: 'grp_01',
        fact_check_metadata: {
          reviewed_claim: 'FASTag free exemption for 20km local commuters in 2023',
          rating: 'False',
          match_type: 'approximate',
          match_score: 0.56,
        },
        _mock_stance: 'Contradicts',
        _mock_directness: 'indirect',
      },
    ],
    expected: { previously_fact_checked: true, exact_match: false, evidence_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT },
    assertFn: (report) => {
      assert.equal(report.previously_fact_checked, true);
      assert.equal(report.fact_check_matches[0].match_type, 'approximate');
      assert.equal(report.sufficiency_signals.has_exact_fact_check_contradiction, false);
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
    },
  });
});

test('Scenario 10: Hyperlocal claim without public documentation abstains (not Contradicts)', async () => {
  await executeScenario({
    scenario_id: 'adv_10',
    name: 'Hyperlocal claim without documentation',
    claim: {
      claim_id: 'c_adv_10',
      original_text: 'Ward 14 water kiosk in Satara closed two hours early yesterday due to pump fault.',
      normalized_english: 'Ward 14 water kiosk in Satara closed two hours early yesterday due to pump fault.',
      language: 'en',
      entities: ['Ward 14', 'Satara'],
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: '2026-12-09',
      is_verifiable: true,
    },
    evidenceFixtures: [],
    expected: { evidence_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT },
    assertFn: (report) => {
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
      assert.notEqual(report.evidence_outcome, EVIDENCE_OUTCOMES.CONTRADICTS);
      assert.match(report.abstention_reason, /no relevant evidence/i);
    },
  });
});

test('Scenario 11: Missing temporal metadata marks temporal status undetermined without inventing dates', async () => {
  await executeScenario({
    scenario_id: 'adv_11',
    name: 'Missing temporal metadata',
    claim: {
      claim_id: 'c_adv_11',
      original_text: 'District hospital opened an emergency dialysis unit.',
      normalized_english: 'District hospital opened an emergency dialysis unit.',
      language: 'en',
      entities: ['District hospital'],
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: null,
      event_date: null,
      reference_period: null,
      is_verifiable: true,
    },
    evidenceFixtures: [
      {
        evidence_id: 'ev_01',
        url: 'https://localportal.example.in/dialysis',
        domain: 'localportal.example.in',
        publisher_name: 'Local Portal',
        passage: 'An emergency dialysis unit was reported at the district hospital.',
        publication_date: null,
        dedupe_group: 'grp_01',
        _mock_stance: 'Supports',
        _mock_directness: 'direct',
      },
    ],
    expected: { temporal_status: 'missing_temporal_info', evidence_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT },
    assertFn: (report, evidence) => {
      assert.equal(report.temporal_status, 'missing_temporal_info');
      assert.equal(evidence[0].publication_date, null);
      assert.equal(evidence[0].temporal_consistency, 'undated_evidence');
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
    },
  });
});

test('Scenario 12: Contradictory dates across dynamic election reporting resolve to temporal_difference, not factual conflict', async () => {
  await executeScenario({
    scenario_id: 'adv_12',
    name: 'Contradictory dates / reporting periods',
    claim: {
      claim_id: 'c_adv_12',
      original_text: 'Election counting halted at Booth 12 today.',
      normalized_english: 'Election counting halted at Booth 12 today.',
      language: 'en',
      entities: ['Booth 12'],
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: '2026-12-10',
      is_verifiable: true,
    },
    evidenceFixtures: [
      {
        evidence_id: 'ev_01',
        url: 'https://outleta.in/booth-12-dec8',
        domain: 'outleta.in',
        publisher_name: 'Outlet A',
        passage: 'Election counting at Booth 12 halted briefly on Dec 8 over EVM battery swap.',
        publication_date: '2026-12-08',
        dedupe_group: 'grp_01',
        _mock_stance: 'Supports',
        _mock_directness: 'direct',
      },
      {
        evidence_id: 'ev_02',
        url: 'https://outletb.in/booth-12-dec10',
        domain: 'outletb.in',
        publisher_name: 'Outlet B',
        passage: 'Election counting at Booth 12 concluded normally with results declared on Dec 10.',
        publication_date: '2026-12-10',
        dedupe_group: 'grp_02',
        _mock_stance: 'Contradicts',
        _mock_directness: 'direct',
      },
    ],
    expected: { conflict_type: 'temporal_difference', evidence_outcome: EVIDENCE_OUTCOMES.INSUFFICIENT },
    assertFn: (report) => {
      assert.equal(report.conflict_type, 'temporal_difference');
      assert.equal(report.sufficiency_signals.has_factual_conflict, false);
      assert.equal(report.evidence_outcome, EVIDENCE_OUTCOMES.INSUFFICIENT);
    },
  });
});
