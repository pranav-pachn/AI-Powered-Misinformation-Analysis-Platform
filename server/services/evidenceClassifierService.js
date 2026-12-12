import { z } from 'zod';
import { generateStructuredJson } from './llmClient.js';

export const evidenceStanceSchema = z.enum([
  'Supports',
  'Contradicts',
  'Contextual / Neutral',
  'Irrelevant',
]);

export const evidenceDirectnessSchema = z.enum(['direct', 'indirect', 'none']);

const classifiedItemSchema = z.object({
  evidence_id: z.string().trim().min(1),
  stance: evidenceStanceSchema,
  directness: evidenceDirectnessSchema,
  is_primary_record: z.boolean(),
  entails_claim: z.boolean(),
  rationale: z.string().trim().min(1),
});

const batchClassificationSchema = z.object({
  classifications: z.array(classifiedItemSchema),
});

function buildClassificationSystemPrompt() {
  return `You are a strict passage-level entailment and evidence classification engine for EvidenceLens.

Given ONE atomic verifiable claim and a list of retrieved evidence passages, classify EACH passage independently into one of:
- "Supports": The passage's actual content directly entails or confirms the specific atomic claim (matching entities, numbers, scope, and timeframe).
- "Contradicts": The passage's actual content directly refutes, debunks, or proves false the specific atomic claim.
- "Contextual / Neutral": The passage provides relevant background, related policy details, or partial context without directly confirming or refuting the specific assertion.
- "Irrelevant": The passage is off-topic, about a different entity/event, or shares only superficial keywords.

CRITICAL RULES:
1. NEVER infer "Supports" or "Contradicts" merely from topical similarity or shared keywords.
2. Distinguish direct evidence ("direct") from indirect reporting ("indirect") or none ("none").
3. Identify whether the passage cites or is a primary record/official notice ("is_primary_record": true/false).
4. Set "entails_claim": true ONLY when stance is "Supports" or "Contradicts" on the specific claim itself (not mere context).
5. Note that Fact Check API ratings ("False", "Fake", "Misleading", "True") inside a ClaimReview passage are only relevant if the reviewed_claim actually matches the target atomic claim (pay attention to match_type).

Return STRICT JSON ONLY:
{
  "classifications": [
    {
      "evidence_id": "ev_01",
      "stance": "Supports" | "Contradicts" | "Contextual / Neutral" | "Irrelevant",
      "directness": "direct" | "indirect" | "none",
      "is_primary_record": true | false,
      "entails_claim": true | false,
      "rationale": "concise 1-sentence justification grounded in the passage"
    }
  ]
}`;
}

export function normalizeStanceLabel(value) {
  if (typeof value !== 'string') return 'Contextual / Neutral';
  const lower = value.trim().toLowerCase();
  if (lower === 'supports' || lower === 'supporting' || lower === 'support') {
    return 'Supports';
  }
  if (lower === 'contradicts' || lower === 'contradicting' || lower === 'refutes') {
    return 'Contradicts';
  }
  if (lower === 'irrelevant' || lower === 'unrelated') {
    return 'Irrelevant';
  }
  return 'Contextual / Neutral';
}

export async function classifyEvidencePassages(
  claim,
  evidenceItems,
  { llmGenerate = generateStructuredJson } = {}
) {
  if (!Array.isArray(evidenceItems) || evidenceItems.length === 0) {
    return [];
  }

  const claimPayload = {
    claim_id: claim.claim_id,
    normalized_english: claim.normalized_english || claim.original_text,
    original_text: claim.original_text,
    entities: claim.entities || [],
    claim_date: claim.claim_date || null,
    event_date: claim.event_date || null,
    reference_period: claim.reference_period || null,
    location: claim.location || null,
  };

  const passagePayload = evidenceItems.map((item) => ({
    evidence_id: item.evidence_id,
    publisher_name: item.publisher_name,
    domain: item.domain,
    retrieval_method: item.retrieval_method,
    publication_date: item.publication_date || null,
    title: item.title || null,
    passage: item.passage,
    fact_check_metadata: item.fact_check_metadata || null,
  }));

  const rawResponse = await llmGenerate({
    systemPrompt: buildClassificationSystemPrompt(),
    userPrompt: JSON.stringify(
      {
        claim: claimPayload,
        evidence_passages: passagePayload,
      },
      null,
      2
    ),
    temperature: 0,
    maxTokens: 2000,
    operationLabel: 'EvidenceLens Evidence Classification',
  });

  if (!rawResponse || !Array.isArray(rawResponse.classifications)) {
    const error = new Error('Evidence classification returned malformed output.');
    error.statusCode = 502;
    throw error;
  }

  const normalizedList = rawResponse.classifications.map((entry) => ({
    evidence_id: String(entry?.evidence_id || '').trim(),
    stance: normalizeStanceLabel(entry?.stance),
    directness: ['direct', 'indirect', 'none'].includes(entry?.directness)
      ? entry.directness
      : 'indirect',
    is_primary_record: Boolean(entry?.is_primary_record),
    entails_claim: Boolean(entry?.entails_claim),
    rationale:
      typeof entry?.rationale === 'string' && entry.rationale.trim()
        ? entry.rationale.trim()
        : 'Classified from retrieved passage content.',
  }));

  const validated = batchClassificationSchema.safeParse({
    classifications: normalizedList,
  });

  if (!validated.success) {
    const error = new Error(
      `Evidence classification failed schema validation: ${validated.error.issues[0]?.message || 'invalid schema'}`
    );
    error.statusCode = 502;
    throw error;
  }

  const byId = new Map(
    validated.data.classifications.map((item) => [item.evidence_id, item])
  );

  return evidenceItems.map((item) => {
    const classified = byId.get(item.evidence_id);
    if (!classified) {
      return {
        ...item,
        stance: 'Contextual / Neutral',
        directness: 'none',
        is_primary_record: false,
        entails_claim: false,
        classification_rationale:
          'No passage-level entailment decision returned; treated as unconfirmed context.',
      };
    }

    // Guardrail: never treat topical/weak similarity without entailment as Supports/Contradicts
    let finalStance = classified.stance;
    if (
      (finalStance === 'Supports' || finalStance === 'Contradicts') &&
      !classified.entails_claim
    ) {
      finalStance = 'Contextual / Neutral';
    }

    return {
      ...item,
      stance: finalStance,
      directness: classified.directness,
      is_primary_record: classified.is_primary_record,
      entails_claim: classified.entails_claim,
      classification_rationale: classified.rationale,
    };
  });
}
