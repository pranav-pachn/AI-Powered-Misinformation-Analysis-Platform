import {
  claimExtractionOutputSchema,
  supportedLanguageSchema,
} from '../validation/schemas.js';
import { generateStructuredJson } from './llmClient.js';

const MAX_VERIFIABLE_CLAIMS = 3;

export function formatTimestampInIST(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Kolkata',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  })
    .formatToParts(date)
    .reduce((acc, part) => {
      if (part.type !== 'literal') acc[part.type] = part.value;
      return acc;
    }, {});

  const hour = parts.hour === '24' ? '00' : parts.hour;
  return `${parts.year}-${parts.month}-${parts.day}T${hour}:${parts.minute}:${parts.second}+05:30`;
}

export function extractCalendarDate(isoTimestamp) {
  if (typeof isoTimestamp === 'string') {
    const match = isoTimestamp.trim().match(/^(\d{4}-\d{2}-\d{2})/);
    if (match && isValidCalendarDate(match[1])) {
      return match[1];
    }
  }
  return formatTimestampInIST(new Date()).slice(0, 10);
}

export function isValidCalendarDate(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function shiftCalendarDate(isoTimestamp, deltaDays) {
  const baseDate = extractCalendarDate(isoTimestamp);
  const [y, m, d] = baseDate.split('-').map(Number);
  const shifted = new Date(Date.UTC(y, m - 1, d + deltaDays, 12, 0, 0));
  return shifted.toISOString().slice(0, 10);
}

export function normalizeIsoDateOrNull(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  if (typeof value !== 'string') {
    return null;
  }
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed) && isValidCalendarDate(trimmed)) {
    return trimmed;
  }
  const isoPrefix = trimmed.match(/^(\d{4}-\d{2}-\d{2})T/);
  if (isoPrefix && isValidCalendarDate(isoPrefix[1])) {
    return isoPrefix[1];
  }
  return null;
}

export function detectLanguageHeuristic(text) {
  if (typeof text !== 'string' || !text.trim()) return 'en';

  // Devanagari Unicode block
  if (/[\u0900-\u097F]/.test(text)) {
    return 'hi';
  }

  const lower = ` ${text.toLowerCase()} `;
  const hinglishMarkers = [
    ' hai ',
    ' hain ',
    ' tha ',
    ' thi ',
    ' the ',
    ' kal ',
    ' aaj ',
    ' parso ',
    ' band ',
    ' kar ',
    ' diya ',
    ' diye ',
    ' kiya ',
    ' kiye ',
    ' ke ',
    ' ka ',
    ' ki ',
    ' ko ',
    ' ne ',
    ' mein ',
    ' me ',
    ' se ',
    ' nahi ',
    ' nahin ',
    ' kya ',
    ' sarkar ',
    ' rupaye ',
    ' crore ',
    ' lakh ',
    ' bharat ',
    ' desh ',
  ];

  let hits = 0;
  for (const marker of hinglishMarkers) {
    if (lower.includes(marker)) hits += 1;
  }

  return hits >= 2 ? 'hinglish' : 'en';
}

export function normalizeLanguageCode(lang, fallbackText = '') {
  if (typeof lang === 'string') {
    const lower = lang.trim().toLowerCase();
    if (lower === 'en' || lower === 'english') return 'en';
    if (lower === 'hi' || lower === 'hindi') return 'hi';
    if (
      lower === 'hinglish' ||
      lower === 'hi-en' ||
      lower === 'romanized hindi' ||
      lower === 'hindi-english'
    ) {
      return 'hinglish';
    }
  }
  const heuristic = detectLanguageHeuristic(fallbackText);
  return supportedLanguageSchema.parse(heuristic);
}

export function resolveRelativeDateFromText(text, inputTimestamp) {
  if (typeof text !== 'string' || !text.trim()) return null;

  const lower = text.toLowerCase();

  // Future predictions should not resolve "kal" / "tomorrow" as a past claim_date
  const looksFuture =
    /\b(tomorrow|will|going to|hoga|hogi|honge|karenge|karega|karegi)\b/i.test(
      lower
    ) || /(?:होगा|होगी|करेंगे|करेगा)/.test(text);

  if (
    /\b(day before yesterday|parso)\b/i.test(lower) ||
    text.includes('परसों')
  ) {
    return looksFuture ? null : shiftCalendarDate(inputTimestamp, -2);
  }

  if (
    /\b(yesterday|kal)\b/i.test(lower) ||
    text.includes('बीते कल') ||
    text.includes('कल')
  ) {
    return looksFuture ? null : shiftCalendarDate(inputTimestamp, -1);
  }

  if (/\b(today|aaj)\b/i.test(lower) || text.includes('आज')) {
    return shiftCalendarDate(inputTimestamp, 0);
  }

  const daysAgoMatch =
    lower.match(/\b(\d{1,3})\s+days?\s+ago\b/) ||
    lower.match(/\b(\d{1,3})\s+din\s+(?:pehle|pahle)\b/);
  if (daysAgoMatch) {
    const days = Number(daysAgoMatch[1]);
    if (Number.isInteger(days) && days >= 0 && days <= 3650) {
      return shiftCalendarDate(inputTimestamp, -days);
    }
  }

  return null;
}

function buildClaimExtractionSystemPrompt(inputTimestamp) {
  return `You are an atomic claim extraction and normalization module for EvidenceLens, an Indian misinformation verification platform.

Current input_timestamp: ${inputTimestamp}

Your task:
1. Detect the input language. Supported languages ONLY: "en" (English), "hi" (Hindi in Devanagari), or "hinglish" (Romanized Hindi / mixed Hindi-English).
2. Decompose the user input into 1 to 3 atomic, independently verifiable claims (or mark non-verifiable inputs with is_verifiable: false).
   - A verifiable claim is an atomic, falsifiable assertion about a past or present event, statistic, policy, attributed quote/action, or causal relationship checkable against public evidence.
   - Mark as non-verifiable (is_verifiable: false) with a concise non_verifiable_reason:
     * Opinions and value judgments ("opinion")
     * Future predictions ("future_prediction")
     * Personal/private anecdotes ("personal_anecdote")
     * Sarcasm without factual assertions ("sarcasm")
     * Vague rhetorical questions ("rhetorical_question")
3. Preserve ALL qualifiers ("at least", "approximately", "only", "up to", "allegedly", "according to", "कम से कम", "लगभग", "केवल"), exact numbers, currency amounts, entities, dates, locations, and reference periods accurately.
4. Preserve causal ("because", "due to", "causes", "क्योंकि") and conditional ("if ... then", "unless", "अगर ... तो") relationships inside a single atomic claim rather than splitting a conditional into an unconditional fact.
5. Translate Hindi or Hinglish claims into faithful, neutral English in "normalized_english" without dropping qualifiers, attributions, or changing meaning.
6. Temporal rules:
   - "input_timestamp": always "${inputTimestamp}".
   - "claim_date": ISO date YYYY-MM-DD implied by the claim (resolve relative phrases like "yesterday", "kal", "aaj", "today", "last week" using input_timestamp). Set to null if no date is stated or implied.
   - "event_date": ISO date YYYY-MM-DD when the reported event explicitly occurred, or null if not stated.
   - "reference_period": period covered by a statistic or report (e.g., "FY 2024-25", "Q3 2025", "2020-2024"), or null if none.
   - NEVER invent missing dates or locations. Use null when unavailable.

Return STRICT, VALID JSON ONLY matching this structure:
{
  "input_language": "en" | "hi" | "hinglish",
  "claims": [
    {
      "claim_id": "c_01",
      "original_text": "exact claim span or statement",
      "normalized_english": "faithful English statement",
      "language": "en" | "hi" | "hinglish",
      "entities": ["Entity 1", "Entity 2"],
      "input_timestamp": "${inputTimestamp}",
      "claim_date": "YYYY-MM-DD" | null,
      "event_date": "YYYY-MM-DD" | null,
      "reference_period": "string" | null,
      "location": "string" | null,
      "is_verifiable": true | false,
      "non_verifiable_reason": null | "opinion" | "future_prediction" | "personal_anecdote" | "sarcasm" | "rhetorical_question" | "non_factual"
    }
  ]
}`;
}

export function parseAndNormalizeClaimExtraction(
  rawPayload,
  { rawInput, inputTimestamp }
) {
  if (!rawPayload || typeof rawPayload !== 'object' || Array.isArray(rawPayload)) {
    const error = new Error('Claim extraction returned malformed output.');
    error.statusCode = 502;
    throw error;
  }

  if (!Array.isArray(rawPayload.claims) || rawPayload.claims.length === 0) {
    const error = new Error('Claim extraction returned no claims.');
    error.statusCode = 502;
    throw error;
  }

  const normalizedClaims = [];
  let verifiableCount = 0;

  for (let i = 0; i < rawPayload.claims.length; i++) {
    const item = rawPayload.claims[i];
    if (!item || typeof item !== 'object') {
      const error = new Error('Claim extraction contains a malformed claim entry.');
      error.statusCode = 502;
      throw error;
    }

    const originalText =
      typeof item.original_text === 'string' ? item.original_text.trim() : '';
    const normalizedEnglish =
      typeof item.normalized_english === 'string'
        ? item.normalized_english.trim()
        : '';

    if (!originalText || !normalizedEnglish) {
      const error = new Error('Claim entry is missing original_text or normalized_english.');
      error.statusCode = 502;
      throw error;
    }

    if (typeof item.is_verifiable !== 'boolean') {
      const error = new Error('Claim entry is missing boolean is_verifiable.');
      error.statusCode = 502;
      throw error;
    }

    if (item.is_verifiable) {
      if (verifiableCount >= MAX_VERIFIABLE_CLAIMS) {
        continue;
      }
      verifiableCount += 1;
    }

    const language = normalizeLanguageCode(item.language, originalText);
    const entities = Array.isArray(item.entities)
      ? Array.from(
          new Set(
            item.entities
              .filter((e) => typeof e === 'string')
              .map((e) => e.trim())
              .filter(Boolean)
          )
        )
      : [];

    let claimDate = normalizeIsoDateOrNull(item.claim_date);
    if (claimDate === null && item.is_verifiable) {
      claimDate = resolveRelativeDateFromText(
        `${originalText} ${normalizedEnglish}`,
        inputTimestamp
      );
    }

    const eventDate = normalizeIsoDateOrNull(item.event_date);
    const referencePeriod =
      typeof item.reference_period === 'string' && item.reference_period.trim()
        ? item.reference_period.trim()
        : null;
    const location =
      typeof item.location === 'string' && item.location.trim()
        ? item.location.trim()
        : null;
    const nonVerifiableReason = item.is_verifiable
      ? null
      : typeof item.non_verifiable_reason === 'string' &&
          item.non_verifiable_reason.trim()
        ? item.non_verifiable_reason.trim()
        : 'non_factual';

    normalizedClaims.push({
      claim_id: `c_${String(normalizedClaims.length + 1).padStart(2, '0')}`,
      original_text: originalText,
      normalized_english: normalizedEnglish,
      language,
      entities,
      input_timestamp: inputTimestamp,
      claim_date: claimDate,
      event_date: eventDate,
      reference_period: referencePeriod,
      location,
      is_verifiable: item.is_verifiable,
      non_verifiable_reason: nonVerifiableReason,
    });
  }

  const inputLanguage = normalizeLanguageCode(
    rawPayload.input_language || normalizedClaims[0]?.language,
    rawInput
  );

  const hasVerifiableClaims = normalizedClaims.some((c) => c.is_verifiable);

  const validated = claimExtractionOutputSchema.safeParse({
    input_language: inputLanguage,
    has_verifiable_claims: hasVerifiableClaims,
    claims: normalizedClaims,
  });

  if (!validated.success) {
    const error = new Error(
      `Claim extraction output failed validation: ${validated.error.issues[0]?.message || 'invalid schema'}`
    );
    error.statusCode = 502;
    throw error;
  }

  return validated.data;
}

export async function extractClaims({
  text,
  inputTimestamp = formatTimestampInIST(),
  llmGenerate = generateStructuredJson,
}) {
  if (typeof text !== 'string' || !text.trim()) {
    const error = new Error('Input text is required for claim extraction.');
    error.statusCode = 400;
    throw error;
  }

  const systemPrompt = buildClaimExtractionSystemPrompt(inputTimestamp);
  const userPrompt = `Extract and normalize claims from the following input:\n\n${text.trim()}`;

  const rawPayload = await llmGenerate({
    systemPrompt,
    userPrompt,
    temperature: 0.1,
    maxTokens: 1800,
    operationLabel: 'EvidenceLens Claim Extraction',
  });

  return parseAndNormalizeClaimExtraction(rawPayload, {
    rawInput: text,
    inputTimestamp,
  });
}
