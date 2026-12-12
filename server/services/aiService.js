import { aiAnalysisResponseSchema } from '../validation/schemas.js';
import { generateStructuredJson } from './llmClient.js';

function getCurrentDateContext() {
  const now = new Date();
  return `${now.toLocaleDateString('en-US', {
    weekday: 'long',
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })} at ${now.toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  })} UTC`;
}

function buildLegacyAnalysisSystemPrompt() {
  return `You are a professional AI fact-checker and media analysis engine with real-time context awareness.

**IMPORTANT - Current Date and Time: ${getCurrentDateContext()}**

Your tasks for each article:
1. Determine whether the article is Fake or Real based on factual consistency and credibility signals.
2. Estimate an overall confidence score from 0 to 100.
3. Detect propaganda patterns (e.g., one-sided framing, scapegoating, repetition, loaded language).
4. Detect emotional manipulation and classify the dominant emotional tone
   (Fear / Anger / Neutral / Optimistic or similar).
5. Classify political/ideological bias:
   - Left-Leaning
   - Right-Leaning
   - Neutral
6. Provide a bias intensity score between 0 and 1 (0 = no bias, 1 = extremely biased).
7. Extract 3-5 factual claims with verdicts and confidence scores.
8. Perform sentence-level risk analysis across the article, classifying each notable sentence as:
   - SAFE
   - MISLEADING
   - HIGH_RISK
9. Detect propaganda patterns and emotional manipulation cues when risk is MISLEADING or HIGH_RISK.

You MUST respond with STRICT, VALID JSON ONLY in this exact structure (no comments, no extra text):
{
  "overall_result": "Fake" or "Real",
  "overall_confidence": number between 0 and 100,
  "explanation": "short natural-language explanation of the decision",
  "bias": {
    "type": "Left-Leaning" or "Right-Leaning" or "Neutral",
    "score": number between 0 and 1,
    "emotional_tone": "Fear" or "Anger" or "Neutral" or "Optimistic" or similar single-word label
  },
  "claims": [
    {
      "claim_text": "Claim text here",
      "verdict": "True" or "False" or "Misleading",
      "confidence": number between 0 and 100,
      "explanation": "short rationale for the verdict"
    }
  ],
  "sentence_analysis": [
    {
      "sentence_text": "Sentence from the article",
      "risk_level": "SAFE" or "MISLEADING" or "HIGH_RISK"
    }
  ]
}`;
}

function normalizeResult(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized === 'fake') return 'Fake';
  if (normalized === 'real') return 'Real';
  return null;
}

function normalizeBiasType(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  if (normalized.includes('left')) return 'Left-Leaning';
  if (normalized.includes('right')) return 'Right-Leaning';
  if (normalized.includes('neutral')) return 'Neutral';
  return null;
}

function normalizeRiskLevel(value) {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toUpperCase().replace(/[\s-]+/g, '_');
  if (normalized === 'SAFE' || normalized === 'MISLEADING' || normalized === 'HIGH_RISK') {
    return normalized;
  }
  return null;
}

export function validateAnalysisResponse(payload) {
  if (!payload || typeof payload !== 'object') {
    const error = new Error('AI response is malformed.');
    error.statusCode = 502;
    throw error;
  }

  const overallResultRaw = payload.overall_result ?? payload.result;
  const overallResult = normalizeResult(overallResultRaw);

  const overallConfidenceRaw =
    typeof payload.overall_confidence !== 'undefined'
      ? payload.overall_confidence
      : payload.confidence;
  const overallConfidence = Number(overallConfidenceRaw);

  const explanation =
    typeof payload.explanation === 'string' ? payload.explanation.trim() : '';

  const biasPayload = payload.bias && typeof payload.bias === 'object' ? payload.bias : {};
  const biasType = normalizeBiasType(biasPayload.type);
  const biasScore =
    typeof biasPayload.score === 'number' && !Number.isNaN(biasPayload.score)
      ? Math.min(Math.max(biasPayload.score, 0), 1)
      : null;
  const emotionalTone =
    typeof biasPayload.emotional_tone === 'string' && biasPayload.emotional_tone.trim()
      ? biasPayload.emotional_tone.trim()
      : null;

  const claims = Array.isArray(payload.claims)
    ? payload.claims
        .map((claim) => {
          const claimText =
            typeof claim?.claim_text === 'string'
              ? claim.claim_text.trim()
              : typeof claim?.claim === 'string'
                ? claim.claim.trim()
                : '';
          const verdict = typeof claim?.verdict === 'string' ? claim.verdict.trim() : '';
          const confidenceRaw = Number(claim?.confidence);
          const confidence = Number.isNaN(confidenceRaw) ? null : Math.round(confidenceRaw);
          const claimExplanation =
            typeof claim?.explanation === 'string' ? claim.explanation.trim() : '';

          if (!claimText || !verdict || confidence === null) return null;

          return {
            claim_text: claimText,
            verdict,
            confidence: Math.min(Math.max(confidence, 0), 100),
            explanation: claimExplanation,
          };
        })
        .filter(Boolean)
    : [];

  const sentenceAnalysis = Array.isArray(payload.sentence_analysis)
    ? payload.sentence_analysis
        .map((item) => {
          const sentenceText =
            typeof item?.sentence_text === 'string' ? item.sentence_text.trim() : '';
          const riskLevel = normalizeRiskLevel(item?.risk_level);
          if (!sentenceText || !riskLevel) return null;
          return { sentence_text: sentenceText, risk_level: riskLevel };
        })
        .filter(Boolean)
    : [];

  const parsed = aiAnalysisResponseSchema.safeParse({
    overall_result: overallResult,
    overall_confidence: Number.isNaN(overallConfidence)
      ? -1
      : Math.round(Math.min(Math.max(overallConfidence, 0), 100)),
    explanation,
    bias: {
      type: biasType,
      score: biasScore,
      emotional_tone: emotionalTone,
    },
    claims,
    sentence_analysis: sentenceAnalysis,
  });

  if (!parsed.success) {
    const error = new Error(
      `AI response is missing or has invalid fields: ${parsed.error.issues[0]?.message || 'invalid schema'}`
    );
    error.statusCode = 502;
    throw error;
  }

  return parsed.data;
}

export async function analyzeNews(text) {
  const json = await generateStructuredJson({
    systemPrompt: buildLegacyAnalysisSystemPrompt(),
    userPrompt: `Article to analyze:\n\n${text}`,
    temperature: 0.2,
    maxTokens: 2200,
    operationLabel: 'Analyze News',
  });

  return validateAnalysisResponse(json);
}
