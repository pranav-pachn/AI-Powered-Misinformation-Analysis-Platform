import { z } from 'zod';
import { generateStructuredJson } from '../services/llmClient.js';
import { retrieveEvidenceForClaim } from '../services/evidenceRetrievalService.js';
import { EVIDENCE_OUTCOMES } from '../services/abstentionGateService.js';
import { runVerificationPipeline } from '../services/verificationPipelineService.js';
import { canonicalizeUrl } from '../services/urlExtractService.js';

export const SYSTEM_VARIANTS = {
  BASELINE_VANILLA_LLM: 'baseline_vanilla_llm',
  BASELINE_CONVENTIONAL_RAG: 'baseline_conventional_rag',
  EVIDENCELENS_FULL: 'evidencelens_full',
  ABLATION_NO_TEMPORAL: 'ablation_no_temporal',
  ABLATION_NO_ABSTENTION_GATE: 'ablation_no_abstention_gate',
};

const baselineResponseSchema = z.object({
  predicted_outcome: z.enum([
    EVIDENCE_OUTCOMES.SUPPORTS,
    EVIDENCE_OUTCOMES.CONTRADICTS,
    EVIDENCE_OUTCOMES.CONFLICTING,
    EVIDENCE_OUTCOMES.INSUFFICIENT,
  ]),
  previously_fact_checked: z.boolean().default(false),
  temporal_status: z
    .enum([
      'consistent',
      'recycled_old_event',
      'stale_statistic',
      'publication_before_claimed_event',
      'timeline_mismatch',
      'missing_temporal_info',
    ])
    .default('consistent'),
  abstention_reason: z.string().nullable().default(null),
  cited_urls: z.array(z.string()).default([]),
  rationale: z.string().default(''),
});

function buildVanillaPrompt(inputTimestamp) {
  return `You are a fact-verification baseline without external web retrieval.
Input timestamp: ${inputTimestamp}

Classify the claim into exactly ONE of these four outcomes:
- "Evidence supports the claim"
- "Evidence contradicts the claim"
- "Conflicting evidence"
- "Insufficient evidence"

Also indicate:
- "previously_fact_checked": boolean
- "temporal_status": "consistent" | "recycled_old_event" | "stale_statistic" | "publication_before_claimed_event" | "timeline_mismatch" | "missing_temporal_info"
- "abstention_reason": string or null
- "cited_urls": []
- "rationale": short 1-sentence reason

Return STRICT JSON ONLY.`;
}

function buildRagPrompt(inputTimestamp) {
  return `You are a conventional RAG fact-verification baseline.
Input timestamp: ${inputTimestamp}

Using ONLY the retrieved passages below, classify the claim into exactly ONE of these four outcomes:
- "Evidence supports the claim"
- "Evidence contradicts the claim"
- "Conflicting evidence"
- "Insufficient evidence"

Also indicate:
- "previously_fact_checked": boolean
- "temporal_status": "consistent" | "recycled_old_event" | "stale_statistic" | "publication_before_claimed_event" | "timeline_mismatch" | "missing_temporal_info"
- "abstention_reason": string or null
- "cited_urls": array of URLs from the retrieved passages that support your decision
- "rationale": short 1-sentence reason

Return STRICT JSON ONLY.`;
}

function collectPipelineCitations(pipelineResult) {
  const cited = [];
  const retrieved = [];

  for (const claim of pipelineResult.claims || []) {
    for (const p of [
      ...(claim.supporting_passages || []),
      ...(claim.contradicting_passages || []),
    ]) {
      if (p.url) cited.push(p.url);
    }
  }

  for (const list of Object.values(pipelineResult.evidence_by_claim || {})) {
    for (const ev of list) {
      if (ev.url) retrieved.push(ev.url);
    }
  }

  return {
    cited_urls: Array.from(new Set(cited)),
    retrieved_urls: Array.from(new Set(retrieved)),
  };
}

function checkCitationFaithfulnessFlag(citedUrls, retrievedUrls) {
  if (!citedUrls || citedUrls.length === 0) return false;
  const retrievedSet = new Set(
    retrievedUrls.map((u) => canonicalizeUrl(u)).filter(Boolean)
  );
  return citedUrls.some((u) => {
    const clean = canonicalizeUrl(u);
    return clean && !retrievedSet.has(clean);
  });
}

/**
 * Baseline 1: Vanilla LLM (same LLM, zero external retrieval).
 */
export async function runVanillaLlmBaseline(
  sample,
  { llmGenerate = generateStructuredJson } = {}
) {
  const start = Date.now();
  const raw = await llmGenerate({
    systemPrompt: buildVanillaPrompt(sample.input_timestamp),
    userPrompt: `Claim to verify:\n${sample.input_text}`,
    temperature: 0.1,
    maxTokens: 800,
    operationLabel: 'Baseline 1 (Vanilla LLM)',
  });

  const parsed = baselineResponseSchema.parse(raw);

  return {
    sample_id: sample.sample_id,
    language: sample.language,
    gold_outcome: sample.gold_outcome,
    predicted_outcome: parsed.predicted_outcome,
    gold_temporal_status: sample.temporal_consistency,
    predicted_temporal_status: parsed.temporal_status,
    previously_fact_checked: parsed.previously_fact_checked,
    abstention_reason: parsed.abstention_reason,
    cited_urls: parsed.cited_urls,
    retrieved_urls: [],
    gold_cited_urls: sample.gold_cited_urls || [],
    has_unfaithful_citation: parsed.cited_urls.length > 0,
    latency_ms: Date.now() - start,
  };
}

/**
 * Baseline 2: Conventional RAG (single-step retrieval + single-step LLM verdict).
 */
export async function runConventionalRagBaseline(
  sample,
  {
    llmGenerate = generateStructuredJson,
    retrieveFn = retrieveEvidenceForClaim,
  } = {}
) {
  const start = Date.now();
  const retrieval = await retrieveFn({
    claim_id: 'c_01',
    original_text: sample.input_text,
    normalized_english: sample.input_text,
    language: sample.language,
  });

  const retrievedItems = retrieval.evidence || [];
  const retrievedUrls = retrievedItems.map((e) => e.url).filter(Boolean);

  const raw = await llmGenerate({
    systemPrompt: buildRagPrompt(sample.input_timestamp),
    userPrompt: JSON.stringify(
      {
        claim: sample.input_text,
        retrieved_passages: retrievedItems.map((e) => ({
          url: e.url,
          publisher: e.publisher_name,
          publication_date: e.publication_date,
          passage: e.passage,
        })),
      },
      null,
      2
    ),
    temperature: 0.1,
    maxTokens: 1000,
    operationLabel: 'Baseline 2 (Conventional RAG)',
  });

  const parsed = baselineResponseSchema.parse(raw);

  return {
    sample_id: sample.sample_id,
    language: sample.language,
    gold_outcome: sample.gold_outcome,
    predicted_outcome: parsed.predicted_outcome,
    gold_temporal_status: sample.temporal_consistency,
    predicted_temporal_status: parsed.temporal_status,
    previously_fact_checked: parsed.previously_fact_checked,
    abstention_reason: parsed.abstention_reason,
    cited_urls: parsed.cited_urls,
    retrieved_urls: Array.from(new Set(retrievedUrls)),
    gold_cited_urls: sample.gold_cited_urls || [],
    has_unfaithful_citation: checkCitationFaithfulnessFlag(
      parsed.cited_urls,
      retrievedUrls
    ),
    latency_ms: Date.now() - start,
  };
}

/**
 * Ablation gate replacement: naive majority vote without multi-signal independence,
 * primary-record authority, or temporal abstention checks.
 */
export function naiveMajorityGate({ claim, evidence = [], conflictAnalysis }) {
  const supporting = evidence.filter((e) => e.stance === 'Supports');
  const contradicting = evidence.filter((e) => e.stance === 'Contradicts');

  let outcome = EVIDENCE_OUTCOMES.INSUFFICIENT;
  if (supporting.length > 0 && contradicting.length > 0) {
    outcome =
      supporting.length > contradicting.length
        ? EVIDENCE_OUTCOMES.SUPPORTS
        : contradicting.length > supporting.length
          ? EVIDENCE_OUTCOMES.CONTRADICTS
          : EVIDENCE_OUTCOMES.CONFLICTING;
  } else if (supporting.length > 0) {
    outcome = EVIDENCE_OUTCOMES.SUPPORTS;
  } else if (contradicting.length > 0) {
    outcome = EVIDENCE_OUTCOMES.CONTRADICTS;
  }

  return {
    claim_id: claim.claim_id,
    original_claim: claim.original_text,
    normalized_claim: claim.normalized_english || claim.original_text,
    language: claim.language,
    is_verifiable: Boolean(claim.is_verifiable),
    evidence_outcome: outcome,
    evidence_sufficiency: outcome === EVIDENCE_OUTCOMES.INSUFFICIENT ? 'insufficient' : 'moderate',
    previously_fact_checked: evidence.some((e) => Boolean(e.fact_check_metadata)),
    fact_check_matches: [],
    supporting_passages: conflictAnalysis?.supporting_passages || [],
    contradicting_passages: conflictAnalysis?.contradicting_passages || [],
    contextual_passages: conflictAnalysis?.contextual_passages || [],
    temporal_warnings: [],
    temporal_status: 'consistent',
    conflict_explanation: conflictAnalysis?.conflict_explanation || null,
    abstention_reason:
      outcome === EVIDENCE_OUTCOMES.INSUFFICIENT ? 'No supporting or contradicting passages.' : null,
    limitations: [],
  };
}

/**
 * Runs EvidenceLens Full, Ablation 1 (no temporal), or Ablation 2 (no abstention gate).
 */
export async function runEvidenceLensVariant(
  sample,
  variant = SYSTEM_VARIANTS.EVIDENCELENS_FULL,
  { pipelineDeps = {}, extractFn } = {}
) {
  const start = Date.now();
  const deps = { ...pipelineDeps };

  if (variant === SYSTEM_VARIANTS.ABLATION_NO_TEMPORAL) {
    deps.temporalFn = (_claim, evidence) => ({
      temporal_analysis: {
        temporal_status: 'consistent',
        flags: [],
        warnings: [],
      },
      evidence,
    });
  }

  if (variant === SYSTEM_VARIANTS.ABLATION_NO_ABSTENTION_GATE) {
    deps.gateFn = naiveMajorityGate;
  }

  const pipelineResult = await runVerificationPipeline({
    text: sample.input_text,
    inputTimestamp: sample.input_timestamp,
    ...(extractFn ? { extractFn } : {}),
    deps,
  });

  const { cited_urls, retrieved_urls } = collectPipelineCitations(pipelineResult);
  const firstVerifiable =
    pipelineResult.claims.find((c) => c.is_verifiable) || pipelineResult.claims[0];

  return {
    sample_id: sample.sample_id,
    language: sample.language,
    gold_outcome: sample.gold_outcome,
    predicted_outcome: pipelineResult.overall_outcome,
    gold_temporal_status: sample.temporal_consistency,
    predicted_temporal_status: firstVerifiable?.temporal_status || 'consistent',
    previously_fact_checked: pipelineResult.previously_fact_checked,
    abstention_reason: pipelineResult.abstention_reason,
    cited_urls,
    retrieved_urls,
    gold_cited_urls: sample.gold_cited_urls || [],
    has_unfaithful_citation: checkCitationFaithfulnessFlag(
      cited_urls,
      retrieved_urls
    ),
    latency_ms: Date.now() - start,
  };
}

export async function evaluateSampleWithVariant(sample, variant, options = {}) {
  switch (variant) {
    case SYSTEM_VARIANTS.BASELINE_VANILLA_LLM:
      return runVanillaLlmBaseline(sample, options);
    case SYSTEM_VARIANTS.BASELINE_CONVENTIONAL_RAG:
      return runConventionalRagBaseline(sample, options);
    case SYSTEM_VARIANTS.EVIDENCELENS_FULL:
    case SYSTEM_VARIANTS.ABLATION_NO_TEMPORAL:
    case SYSTEM_VARIANTS.ABLATION_NO_ABSTENTION_GATE:
      return runEvidenceLensVariant(sample, variant, options);
    default:
      throw new Error(`Unsupported evaluation variant: ${variant}`);
  }
}
