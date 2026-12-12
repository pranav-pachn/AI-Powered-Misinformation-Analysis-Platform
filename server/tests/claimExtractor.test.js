import test from 'node:test';
import assert from 'node:assert/strict';

import {
  extractClaims,
  parseAndNormalizeClaimExtraction,
  resolveRelativeDateFromText,
  detectLanguageHeuristic,
  normalizeIsoDateOrNull,
} from '../services/claimExtractorService.js';
import { extractJson } from '../services/llmClient.js';
import { extractClaimsRequestSchema } from '../validation/schemas.js';

const SAMPLE_TIMESTAMP = '2026-12-10T10:00:00+05:30';

test('extractClaims handles English claims with entities and explicit reference period', async () => {
  const mockLlm = async () => ({
    input_language: 'en',
    claims: [
      {
        claim_id: 'c_01',
        original_text: 'India recorded 7.2% GDP growth in FY 2024-25 according to RBI.',
        normalized_english: 'India recorded 7.2% GDP growth in FY 2024-25 according to the RBI.',
        language: 'en',
        entities: ['India', 'RBI', '7.2%'],
        input_timestamp: SAMPLE_TIMESTAMP,
        claim_date: null,
        event_date: null,
        reference_period: 'FY 2024-25',
        location: 'India',
        is_verifiable: true,
        non_verifiable_reason: null,
      },
    ],
  });

  const result = await extractClaims({
    text: 'India recorded 7.2% GDP growth in FY 2024-25 according to RBI.',
    inputTimestamp: SAMPLE_TIMESTAMP,
    llmGenerate: mockLlm,
  });

  assert.equal(result.input_language, 'en');
  assert.equal(result.has_verifiable_claims, true);
  assert.equal(result.claims.length, 1);
  assert.equal(result.claims[0].claim_id, 'c_01');
  assert.equal(result.claims[0].reference_period, 'FY 2024-25');
  assert.equal(result.claims[0].claim_date, null);
  assert.equal(result.claims[0].event_date, null);
  assert.deepEqual(result.claims[0].entities, ['India', 'RBI', '7.2%']);
});

test('extractClaims handles Hindi (Devanagari) claims and normalizes to English', async () => {
  const mockLlm = async () => ({
    input_language: 'Hindi',
    claims: [
      {
        claim_id: '1',
        original_text: 'कल से आरबीआई ने 500 रुपये के नोट बंद कर दिए हैं।',
        normalized_english: 'The RBI discontinued 500 rupee currency notes starting yesterday.',
        language: 'Hindi',
        entities: ['RBI', '500 rupee notes'],
        input_timestamp: SAMPLE_TIMESTAMP,
        claim_date: null,
        event_date: null,
        reference_period: null,
        location: 'India',
        is_verifiable: true,
      },
    ],
  });

  const result = await extractClaims({
    text: 'कल से आरबीआई ने 500 रुपये के नोट बंद कर दिए हैं।',
    inputTimestamp: SAMPLE_TIMESTAMP,
    llmGenerate: mockLlm,
  });

  assert.equal(result.input_language, 'hi');
  assert.equal(result.claims[0].language, 'hi');
  assert.equal(result.claims[0].claim_date, '2026-12-09');
  assert.equal(result.claims[0].location, 'India');
});

test('extractClaims handles Hinglish claims and resolves relative date "kal"', async () => {
  const mockLlm = async () => ({
    input_language: 'hinglish',
    claims: [
      {
        claim_id: 'c_01',
        original_text: 'Kal se RBI ne ₹500 ke notes band kar diye hain',
        normalized_english: 'The RBI discontinued ₹500 currency notes starting yesterday.',
        language: 'hinglish',
        entities: ['RBI', '₹500 currency notes'],
        input_timestamp: SAMPLE_TIMESTAMP,
        claim_date: null,
        event_date: null,
        reference_period: null,
        location: 'India',
        is_verifiable: true,
      },
    ],
  });

  const result = await extractClaims({
    text: 'Kal se RBI ne ₹500 ke notes band kar diye hain',
    inputTimestamp: SAMPLE_TIMESTAMP,
    llmGenerate: mockLlm,
  });

  assert.equal(result.input_language, 'hinglish');
  assert.equal(result.claims[0].language, 'hinglish');
  assert.equal(result.claims[0].claim_date, '2026-12-09');
  assert.equal(result.claims[0].event_date, null);
  assert.equal(result.claims[0].input_timestamp, SAMPLE_TIMESTAMP);
});

test('parseAndNormalizeClaimExtraction caps verifiable claims at 3 and preserves non-verifiable flags', () => {
  const rawPayload = {
    input_language: 'en',
    claims: [
      {
        original_text: 'Claim one happened in Delhi.',
        normalized_english: 'Claim one happened in Delhi.',
        language: 'en',
        entities: ['Delhi'],
        is_verifiable: true,
      },
      {
        original_text: 'Claim two states 100 schools opened.',
        normalized_english: 'Claim two states 100 schools opened.',
        language: 'en',
        entities: ['100 schools'],
        is_verifiable: true,
      },
      {
        original_text: 'Claim three states tax rate dropped by 2%.',
        normalized_english: 'Claim three states tax rate dropped by 2%.',
        language: 'en',
        entities: ['2%'],
        is_verifiable: true,
      },
      {
        original_text: 'Claim four should be truncated beyond max 3.',
        normalized_english: 'Claim four should be truncated beyond max 3.',
        language: 'en',
        entities: [],
        is_verifiable: true,
      },
      {
        original_text: 'This policy is terrible for everyone.',
        normalized_english: 'This policy is terrible for everyone.',
        language: 'en',
        entities: [],
        is_verifiable: false,
        non_verifiable_reason: 'opinion',
      },
    ],
  };

  const result = parseAndNormalizeClaimExtraction(rawPayload, {
    rawInput: 'multi claim input',
    inputTimestamp: SAMPLE_TIMESTAMP,
  });

  const verifiable = result.claims.filter((c) => c.is_verifiable);
  const nonVerifiable = result.claims.filter((c) => !c.is_verifiable);
  assert.equal(verifiable.length, 3);
  assert.equal(nonVerifiable.length, 1);
  assert.equal(nonVerifiable[0].non_verifiable_reason, 'opinion');
  assert.equal(result.has_verifiable_claims, true);
});

test('extractClaims marks pure non-verifiable statements (opinion, prediction, sarcasm, rhetorical) properly', async () => {
  const mockLlm = async () => ({
    input_language: 'en',
    claims: [
      {
        original_text: 'Petrol prices will definitely hit ₹200 next year!',
        normalized_english: 'Petrol prices will reach ₹200 next year.',
        language: 'en',
        entities: ['₹200'],
        is_verifiable: false,
        non_verifiable_reason: 'future_prediction',
      },
      {
        original_text: 'Isn’t this the worst traffic ever?',
        normalized_english: 'This is the worst traffic ever.',
        language: 'en',
        entities: [],
        is_verifiable: false,
        non_verifiable_reason: 'rhetorical_question',
      },
    ],
  });

  const result = await extractClaims({
    text: 'Petrol prices will definitely hit ₹200 next year! Isn’t this the worst traffic ever?',
    inputTimestamp: SAMPLE_TIMESTAMP,
    llmGenerate: mockLlm,
  });

  assert.equal(result.has_verifiable_claims, false);
  assert.equal(result.claims.length, 2);
  assert.equal(result.claims[0].is_verifiable, false);
  assert.equal(result.claims[0].non_verifiable_reason, 'future_prediction');
  assert.equal(result.claims[1].non_verifiable_reason, 'rhetorical_question');
});

test('relative date resolution handles IST timestamps, parso, today, N days ago, and ignores future kal', () => {
  const earlyMorningIST = '2026-12-10T01:15:00+05:30';
  assert.equal(resolveRelativeDateFromText('Yesterday the bridge closed.', earlyMorningIST), '2026-12-09');
  assert.equal(resolveRelativeDateFromText('Parso metro band thi.', earlyMorningIST), '2026-12-08');
  assert.equal(resolveRelativeDateFromText('Aaj cabinet meeting hui.', earlyMorningIST), '2026-12-10');
  assert.equal(resolveRelativeDateFromText('3 days ago the circular issued.', earlyMorningIST), '2026-12-07');
  assert.equal(resolveRelativeDateFromText('Kal barish hogi.', earlyMorningIST), null);
});

test('missing or invalid calendar dates are never fabricated and coerce to null', () => {
  assert.equal(normalizeIsoDateOrNull(null), null);
  assert.equal(normalizeIsoDateOrNull('unknown'), null);
  assert.equal(normalizeIsoDateOrNull('2026-02-30'), null);
  assert.equal(normalizeIsoDateOrNull('2026-12-09T14:20:00Z'), '2026-12-09');
});

test('malformed LLM output throws 502 error instead of silently succeeding', () => {
  assert.throws(
    () =>
      parseAndNormalizeClaimExtraction(null, {
        rawInput: 'Test',
        inputTimestamp: SAMPLE_TIMESTAMP,
      }),
    (err) => err.statusCode === 502
  );

  assert.throws(
    () =>
      parseAndNormalizeClaimExtraction(
        { claims: [] },
        { rawInput: 'Test', inputTimestamp: SAMPLE_TIMESTAMP }
      ),
    (err) => err.statusCode === 502
  );

  assert.throws(
    () =>
      parseAndNormalizeClaimExtraction(
        { claims: [{ original_text: 'Missing fields' }] },
        { rawInput: 'Test', inputTimestamp: SAMPLE_TIMESTAMP }
      ),
    (err) => err.statusCode === 502
  );
});

test('extractJson handles fenced JSON blocks cleanly', () => {
  const fenced = '```json\n{"input_language":"en","claims":[]}\n```';
  const parsed = extractJson(fenced);
  assert.deepEqual(parsed, { input_language: 'en', claims: [] });
});

test('detectLanguageHeuristic distinguishes English, Hindi Devanagari, and Hinglish', () => {
  assert.equal(detectLanguageHeuristic('The central bank kept repo rates unchanged.'), 'en');
  assert.equal(detectLanguageHeuristic('आरबीआई ने ब्याज दरों में बदलाव नहीं किया।'), 'hi');
  assert.equal(detectLanguageHeuristic('Kal se sarkar ne naya rule lagu kar diya hai'), 'hinglish');
});

test('extractClaimsRequestSchema validates text/url requirements', () => {
  assert.equal(extractClaimsRequestSchema.safeParse({ text: 'Sample claim' }).success, true);
  assert.equal(extractClaimsRequestSchema.safeParse({ url: 'https://example.com/news' }).success, true);
  assert.equal(extractClaimsRequestSchema.safeParse({}).success, false);
  assert.equal(extractClaimsRequestSchema.safeParse({ url: 'not-a-url' }).success, false);
});

test('extractClaims preserves qualifiers (at least, approximately, according to) and causal/conditional structure', async () => {
  const mockLlm = async () => ({
    input_language: 'hinglish',
    claims: [
      {
        claim_id: 'c_01',
        original_text: 'According to local officials, agar barish rukti hai toh at least 50 trains resume hongi because tracks are clear.',
        normalized_english: 'According to local officials, if rain stops, at least 50 trains will resume because tracks are clear.',
        language: 'hinglish',
        entities: ['local officials', '50 trains'],
        claim_date: null,
        event_date: null,
        reference_period: null,
        location: null,
        is_verifiable: true,
      },
    ],
  });

  const res = await extractClaims({
    text: 'According to local officials, agar barish rukti hai toh at least 50 trains resume hongi because tracks are clear.',
    inputTimestamp: SAMPLE_TIMESTAMP,
    llmGenerate: mockLlm,
  });

  assert.match(res.claims[0].normalized_english, /According to/i);
  assert.match(res.claims[0].normalized_english, /at least 50/i);
  assert.match(res.claims[0].normalized_english, /if .* because/i);
});
