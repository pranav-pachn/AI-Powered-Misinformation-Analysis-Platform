import test from 'node:test';
import assert from 'node:assert/strict';

import { classifyEvidencePassages } from '../services/evidenceClassifierService.js';
import {
  categorizeSource,
  categorizeEvidenceSources,
  SOURCE_CATEGORIES,
} from '../services/sourceCategorizerService.js';
import { analyzeTemporalConsistency } from '../services/temporalAnalyzerService.js';
import { detectConflicts } from '../services/conflictDetectorService.js';

const BASE_CLAIM = {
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

test('classifyEvidencePassages classifies passages and downgrades non-entailing topical matches', async () => {
  const evidenceItems = [
    {
      evidence_id: 'ev_01',
      publisher_name: 'PIB Fact Check',
      domain: 'pib.gov.in',
      retrieval_method: 'web_search',
      passage: 'RBI has not discontinued ₹500 notes; all ₹500 banknotes remain legal tender.',
    },
    {
      evidence_id: 'ev_02',
      publisher_name: 'News Outlet',
      domain: 'thehindu.com',
      retrieval_method: 'web_search',
      passage: 'RBI announced digital rupee pilot updates and ATM cash logistics improvements.',
    },
  ];

  const mockLlm = async () => ({
    classifications: [
      {
        evidence_id: 'ev_01',
        stance: 'Contradicts',
        directness: 'direct',
        is_primary_record: true,
        entails_claim: true,
        rationale: 'Official PIB notice explicitly refutes the discontinuation claim.',
      },
      {
        evidence_id: 'ev_02',
        stance: 'Supports', // LLM tried to mark topical match as Supports with entails_claim: false
        directness: 'indirect',
        is_primary_record: false,
        entails_claim: false,
        rationale: 'Discusses RBI currency operations generally.',
      },
    ],
  });

  const classified = await classifyEvidencePassages(BASE_CLAIM, evidenceItems, {
    llmGenerate: mockLlm,
  });

  assert.equal(classified[0].stance, 'Contradicts');
  assert.equal(classified[0].is_primary_record, true);
  assert.equal(classified[1].stance, 'Contextual / Neutral'); // Guardrail prevented unsupported Supports
});

test('classifyEvidencePassages rejects malformed LLM output with 502', async () => {
  await assert.rejects(
    () =>
      classifyEvidencePassages(
        BASE_CLAIM,
        [{ evidence_id: 'ev_01', passage: 'Test passage.' }],
        { llmGenerate: async () => ({ invalid: true }) }
      ),
    (err) => err.statusCode === 502
  );
});

test('categorizeSource classifies into the 5 transparent categories with is_infallible=false', () => {
  const fc = categorizeSource({ domain: 'altnews.in', url: 'https://altnews.in/story' });
  assert.equal(fc.source_category, 'Fact-Check Org');
  assert.equal(fc.is_infallible, false);

  const govt = categorizeSource({ domain: 'rbi.org.in', url: 'https://rbi.org.in/press' });
  assert.equal(govt.source_category, 'Govt / Official Record');
  assert.equal(govt.is_infallible, false);

  const research = categorizeSource({ domain: 'arxiv.org', url: 'https://arxiv.org/abs/1234' });
  assert.equal(research.source_category, 'Primary Doc / Research');

  const news = categorizeSource({ domain: 'indianexpress.com', url: 'https://indianexpress.com/a' });
  assert.equal(news.source_category, 'News Reporting');

  const opinion = categorizeSource({ domain: 'substack.com', url: 'https://author.substack.com/p/post' });
  assert.equal(opinion.source_category, 'Opinion / Commentary');

  for (const cat of [fc, govt, research, news, opinion]) {
    assert.ok(SOURCE_CATEGORIES.includes(cat.source_category));
    assert.equal('credibility_score' in cat, false);
    assert.equal('political_bias' in cat, false);
  }
});

test('categorizeEvidenceSources flags duplicate domain items as non-independent', () => {
  const categorized = categorizeEvidenceSources([
    { evidence_id: 'ev_01', domain: 'thehindu.com', dedupe_group: 'grp_01', is_syndicated_duplicate: false },
    { evidence_id: 'ev_02', domain: 'thehindu.com', dedupe_group: 'grp_02', is_syndicated_duplicate: false },
  ]);
  assert.equal(categorized[0].is_independent_source, true);
  assert.equal(categorized[1].is_independent_source, false);
});

test('analyzeTemporalConsistency flags recycled old events framed as recent, but allows neutral historical claims', () => {
  const recycled = analyzeTemporalConsistency(BASE_CLAIM, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'Factly',
      publication_date: '2022-05-21',
      stance: 'Contradicts',
    },
  ]);

  assert.equal(recycled.temporal_analysis.temporal_status, 'recycled_old_event');
  assert.ok(recycled.temporal_analysis.flags.includes('recycled_old_event'));
  assert.equal(recycled.evidence[0].temporal_consistency, 'recycled_old_event');

  // Historical event presented neutrally with historical date should NOT be flagged as recycled
  const historicalClaim = {
    claim_id: 'c_02',
    original_text: 'In November 2016, the RBI withdrew ₹500 and ₹1000 banknotes.',
    normalized_english: 'In November 2016, the RBI withdrew ₹500 and ₹1000 banknotes.',
    input_timestamp: '2026-12-10T10:00:00+05:30',
    claim_date: '2016-11-08',
    event_date: '2016-11-08',
    reference_period: null,
  };

  const neutralHistory = analyzeTemporalConsistency(historicalClaim, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'RBI',
      publication_date: '2016-11-08',
      stance: 'Supports',
    },
  ]);

  assert.equal(neutralHistory.temporal_analysis.framed_as_recent, false);
  assert.equal(neutralHistory.temporal_analysis.temporal_status, 'consistent');
});

test('analyzeTemporalConsistency detects stale statistics and missing temporal info', () => {
  const staleStat = analyzeTemporalConsistency(
    {
      claim_id: 'c_03',
      original_text: 'India unemployment rate today is 8.1% as per FY 2021-22 data.',
      normalized_english: 'India unemployment rate today is 8.1% as per FY 2021-22 data.',
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: null,
      event_date: null,
      reference_period: 'FY 2021-22',
    },
    []
  );
  assert.equal(staleStat.temporal_analysis.temporal_status, 'stale_statistic');

  const missing = analyzeTemporalConsistency(
    {
      claim_id: 'c_04',
      original_text: 'A bridge collapsed in the district.',
      normalized_english: 'A bridge collapsed in the district.',
      input_timestamp: '2026-12-10T10:00:00+05:30',
      claim_date: null,
      event_date: null,
      reference_period: null,
    },
    [{ evidence_id: 'ev_01', publication_date: null, stance: 'Contextual / Neutral' }]
  );
  assert.equal(missing.temporal_analysis.temporal_status, 'missing_temporal_info');
});

test('detectConflicts identifies genuine factual conflicts and distinguishes temporal differences', () => {
  const conflict = detectConflicts([
    {
      evidence_id: 'ev_01',
      publisher_name: 'Outlet A',
      dedupe_group: 'grp_01',
      stance: 'Supports',
      publication_date: '2026-12-09',
      passage: 'Local officials announced the toll hike takes effect today.',
    },
    {
      evidence_id: 'ev_02',
      publisher_name: 'Outlet B',
      dedupe_group: 'grp_02',
      stance: 'Contradicts',
      publication_date: '2026-12-10',
      passage: 'Ministry clarified the toll hike order has been put on hold.',
    },
  ]);

  assert.equal(conflict.has_factual_conflict, true);
  assert.equal(conflict.conflict_type, 'factual_conflict');
  assert.equal(conflict.supporting_passages.length, 1);
  assert.equal(conflict.contradicting_passages.length, 1);

  // Different time periods (>180 days apart) should NOT be flagged as direct factual conflict
  const temporalDiff = detectConflicts([
    {
      evidence_id: 'ev_01',
      publisher_name: 'Outlet A',
      dedupe_group: 'grp_01',
      stance: 'Supports',
      publication_date: '2023-05-01',
      passage: 'Policy applied in May 2023.',
    },
    {
      evidence_id: 'ev_02',
      publisher_name: 'Outlet B',
      dedupe_group: 'grp_02',
      stance: 'Contradicts',
      publication_date: '2026-12-09',
      passage: 'Policy discontinued in Dec 2026.',
    },
  ]);

  assert.equal(temporalDiff.has_factual_conflict, false);
  assert.equal(temporalDiff.conflict_type, 'temporal_difference');
});

test('categorizeSource prioritizes document-level URL/title cues over domain defaults', () => {
  const opEdOnNews = categorizeSource({
    domain: 'thehindu.com',
    url: 'https://www.thehindu.com/opinion/editorial/monetary-policy-view/article123.ece',
    title: 'Editorial: A cautious approach to rates',
  });
  assert.equal(opEdOnNews.source_category, 'Opinion / Commentary');
  assert.equal(opEdOnNews.classification_basis, 'document_level');

  const webQoofOnNews = categorizeSource({
    domain: 'thequint.com',
    url: 'https://www.thequint.com/news/webqoof/rbi-500-fact-check',
    title: 'Viral claim debunked',
  });
  assert.equal(webQoofOnNews.source_category, 'Fact-Check Org');
  assert.equal(webQoofOnNews.classification_basis, 'document_level');

  const speechOnOfficial = categorizeSource({
    domain: 'rbi.org.in',
    url: 'https://www.rbi.org.in/speeches/governor-address-2026',
    title: 'Governor Remarks on Fintech',
  });
  assert.equal(speechOnOfficial.source_category, 'Opinion / Commentary');

  const pressReleaseOnOfficial = categorizeSource({
    domain: 'rbi.org.in',
    url: 'https://www.rbi.org.in/press-release/notification-2026',
    title: 'Press Release: Circular on Banknotes',
  });
  assert.equal(pressReleaseOnOfficial.source_category, 'Govt / Official Record');

  const pdfReport = categorizeSource({
    domain: 'example.org',
    url: 'https://example.org/reports/annual-survey-2026.pdf',
    title: 'Annual Survey',
  });
  assert.equal(pdfReport.source_category, 'Primary Doc / Research');
});

test('detectConflicts uses dynamic event scope for 2-day shifts and ignores wording-only differences', () => {
  const dynamicClaim = {
    claim_id: 'c_dyn',
    original_text: 'Election vote counting stopped in Ward 5 today.',
    normalized_english: 'Election vote counting stopped in Ward 5 today.',
    input_timestamp: '2026-12-10T10:00:00+05:30',
    claim_date: '2026-12-10',
  };

  const shiftedDay = detectConflicts(
    [
      {
        evidence_id: 'ev_01',
        publisher_name: 'Outlet A',
        dedupe_group: 'grp_01',
        stance: 'Supports',
        directness: 'direct',
        publication_date: '2026-12-08',
        passage: 'Counting temporarily stopped in Ward 5 on Dec 8.',
      },
      {
        evidence_id: 'ev_02',
        publisher_name: 'Outlet B',
        dedupe_group: 'grp_02',
        stance: 'Contradicts',
        directness: 'direct',
        publication_date: '2026-12-10',
        passage: 'Ward 5 election counting resumed and completed on Dec 10.',
      },
    ],
    dynamicClaim
  );

  assert.equal(shiftedDay.has_factual_conflict, false);
  assert.equal(shiftedDay.conflict_type, 'temporal_difference');

  const wordingDiff = detectConflicts(
    [
      {
        evidence_id: 'ev_01',
        publisher_name: 'Outlet A',
        dedupe_group: 'grp_01',
        stance: 'Supports',
        directness: 'indirect',
        publication_date: '2026-12-10',
        passage: 'General commentary mentioning municipal administration.',
      },
      {
        evidence_id: 'ev_02',
        publisher_name: 'Outlet B',
        dedupe_group: 'grp_02',
        stance: 'Contradicts',
        directness: 'direct',
        publication_date: '2026-12-10',
        passage: 'Counting in Ward 5 continued uninterrupted.',
      },
    ],
    dynamicClaim
  );

  assert.equal(wordingDiff.has_factual_conflict, false);
  assert.equal(wordingDiff.conflict_type, 'contextual_difference');
});

test('Phase F: context-aware temporal scope handles 21-day election lag, annual stats, historical conflicts, and govt working papers', () => {
  // Election claim framed as today should flag a 21-day-old source (<180 days!) as recycled
  const electionClaim = {
    claim_id: 'c_elec',
    original_text: 'Vote counting suspended in Ward 3 today.',
    normalized_english: 'Vote counting suspended in Ward 3 today.',
    input_timestamp: '2026-12-10T10:00:00+05:30',
    claim_date: '2026-12-10',
  };
  const electionTemp = analyzeTemporalConsistency(electionClaim, [
    {
      evidence_id: 'ev_01',
      publisher_name: 'News Desk',
      publication_date: '2026-11-19',
      stance: 'Supports',
    },
  ]);
  assert.equal(electionTemp.temporal_analysis.temporal_scope, 'dynamic_point_in_time');
  assert.equal(electionTemp.temporal_analysis.temporal_status, 'recycled_old_event');

  // Official domain hosting a working paper vs PIB Fact Check document
  const rbiPaper = categorizeSource({
    domain: 'rbi.org.in',
    url: 'https://rbi.org.in/scripts/working-paper-2026.pdf',
    title: 'RBI Working Paper on Liquidity Transmission',
  });
  assert.equal(rbiPaper.source_category, 'Primary Doc / Research');
  assert.equal(rbiPaper.classification_basis, 'document_level');

  const pibFc = categorizeSource({
    domain: 'pib.gov.in',
    publisher_name: 'PIB Fact Check',
    url: 'https://pib.gov.in/PressReleasePage.aspx?PRID=12345',
    title: 'Clarification on fake scheme circular',
  });
  assert.equal(pibFc.source_category, 'Fact-Check Org');
  assert.equal(pibFc.classification_basis, 'document_level');
});
