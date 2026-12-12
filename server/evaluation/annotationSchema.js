import { z } from 'zod';
import { EVIDENCE_OUTCOMES } from '../services/abstentionGateService.js';
import { SOURCE_CATEGORIES } from '../services/sourceCategorizerService.js';
import { normalizeIsoDateOrNull } from '../services/claimExtractorService.js';

export const SAMPLING_CATEGORIES = [
  'supported',
  'contradicted_or_fact_checked',
  'conflicting_or_temporal_mismatch',
  'insufficient_or_hyperlocal',
];

export const TEMPORAL_STATUS_LABELS = [
  'consistent',
  'recycled_old_event',
  'stale_statistic',
  'publication_before_claimed_event',
  'timeline_mismatch',
  'missing_temporal_info',
];

export const ADJUDICATION_STATUSES = ['pending', 'agreed', 'adjudicated'];
export const EVIDENCE_DIRECTNESS_LEVELS = ['direct', 'indirect', 'none'];
export const SUPPORTED_LANGUAGES = ['en', 'hi', 'hinglish'];

const evidenceStanceEnum = z.enum([
  'Supports',
  'Contradicts',
  'Contextual / Neutral',
  'Irrelevant',
]);

const outcomeEnum = z.enum([
  EVIDENCE_OUTCOMES.SUPPORTS,
  EVIDENCE_OUTCOMES.CONTRADICTS,
  EVIDENCE_OUTCOMES.CONFLICTING,
  EVIDENCE_OUTCOMES.INSUFFICIENT,
]);

export const annotatedEvidenceItemSchema = z.object({
  evidence_id: z.string().trim().min(1),
  claim_id: z.string().trim().min(1).optional(),
  url: z.string().trim().min(1),
  publisher_name: z.string().trim().min(1),
  source_category: z.enum(SOURCE_CATEGORIES),
  evidence_stance: evidenceStanceEnum,
  publication_date: z.string().nullable().default(null),
  event_date: z.string().nullable().optional().default(null),
  temporal_consistency: z.enum(TEMPORAL_STATUS_LABELS).optional(),
  is_independent_source: z.boolean().default(true),
  directness: z.enum(EVIDENCE_DIRECTNESS_LEVELS).default('direct'),
  passage: z.string().trim().min(1).optional(),
  annotation_notes: z.string().nullable().optional(),
});

export const strictAnnotatedEvidenceItemSchema = annotatedEvidenceItemSchema.extend({
  passage: z.string().trim().min(1, 'Retrieved passage text is required for completed evidence annotations'),
  directness: z.enum(EVIDENCE_DIRECTNESS_LEVELS),
});

export const claimRecordSchema = z.object({
  sample_id: z.string().trim().min(1),
  claim_id: z.string().trim().min(1).optional(),
  split: z.enum(['dev', 'test']),
  sampling_category: z.enum(SAMPLING_CATEGORIES),
  language: z.enum(SUPPORTED_LANGUAGES),
  topic: z.string().trim().min(1).optional(),
  input_text: z.string().trim().min(1),
  qualifiers: z.array(z.string()).default([]),
  entities: z.array(z.string()).default([]),
  numbers: z.array(z.string()).default([]),
  location: z.string().nullable().default(null),
  input_timestamp: z.string().trim().min(1),
  claim_date: z.string().nullable().default(null),
  event_date: z.string().nullable().default(null),
  reference_period: z.string().nullable().default(null),
  origin: z.string().trim().min(1).optional(),
  collection_date: z.string().trim().min(1).optional(),
});

export const datasetAnnotationSchema = z.object({
  sample_id: z.string().trim().min(1),
  claim_id: z.string().trim().min(1).optional(),
  split: z.enum(['dev', 'test']),
  sampling_category: z.enum(SAMPLING_CATEGORIES),
  language: z.enum(SUPPORTED_LANGUAGES),
  topic: z.string().trim().min(1).optional(),
  input_text: z.string().trim().min(1),
  qualifiers: z.array(z.string()).optional().default([]),
  entities: z.array(z.string()).optional().default([]),
  numbers: z.array(z.string()).optional().default([]),
  location: z.string().nullable().optional().default(null),
  origin: z.string().trim().min(1).optional(),
  collection_date: z.string().trim().min(1).optional(),
  input_timestamp: z.string().trim().min(1),
  claim_date: z.string().nullable().default(null),
  event_date: z.string().nullable().default(null),
  reference_period: z.string().nullable().default(null),
  temporal_consistency: z.enum(TEMPORAL_STATUS_LABELS).nullable(),
  gold_outcome: outcomeEnum.nullable(),
  previously_fact_checked: z.boolean().nullable(),
  gold_evidence_items: z.array(annotatedEvidenceItemSchema).default([]),
  gold_cited_urls: z.array(z.string().trim().min(1)).default([]),
  insufficiency_notes: z.string().nullable().optional(),
  annotation_notes: z.string().nullable().optional(),
  annotator_id: z.string().trim().min(1).nullable().optional(),
  annotation_timestamp: z.string().trim().min(1).nullable().optional(),
  adjudication_status: z.enum(ADJUDICATION_STATUSES).optional().default('agreed'),
});

function validateDatesOnRecord(record, index) {
  const dateFields = ['claim_date', 'event_date'];
  for (const field of dateFields) {
    if (record[field] !== null && record[field] !== undefined) {
      if (!normalizeIsoDateOrNull(record[field])) {
        throw new Error(`Record ${record.sample_id} (index ${index}) has invalid ${field}: ${record[field]}`);
      }
    }
  }
  for (const ev of record.gold_evidence_items || []) {
    if (ev.publication_date !== null && ev.publication_date !== undefined) {
      if (!normalizeIsoDateOrNull(ev.publication_date)) {
        throw new Error(
          `Record ${record.sample_id} evidence ${ev.evidence_id} has invalid publication_date: ${ev.publication_date}`
        );
      }
    }
  }
}

export function validateDatasetRecords(
  records,
  { expectedSplit = null, allowPending = false, strictAnnotation = false } = {}
) {
  if (!Array.isArray(records)) {
    throw new Error('Dataset records must be an array.');
  }

  const seenIds = new Set();
  const validated = [];

  for (let i = 0; i < records.length; i++) {
    const parsed = datasetAnnotationSchema.safeParse(records[i]);
    if (!parsed.success) {
      const issue = parsed.error.issues[0];
      throw new Error(
        `Dataset record at index ${i} failed schema validation (${issue?.path?.join('.')}: ${issue?.message})`
      );
    }

    const row = parsed.data;
    if (seenIds.has(row.sample_id)) {
      throw new Error(`Duplicate sample_id in dataset: ${row.sample_id}`);
    }
    seenIds.add(row.sample_id);

    validateDatesOnRecord(row, i);

    const isPending =
      row.adjudication_status === 'pending' ||
      row.gold_outcome === null ||
      row.temporal_consistency === null ||
      row.previously_fact_checked === null;

    if (!allowPending && isPending) {
      throw new Error(
        `Incomplete annotation for ${row.sample_id}: gold_outcome, temporal_consistency, previously_fact_checked, and adjudication_status (!== "pending") are required before evaluation.`
      );
    }

    if (strictAnnotation) {
      if (!row.annotator_id || !row.annotation_timestamp) {
        throw new Error(
          `Record ${row.sample_id} is missing annotator_id or annotation_timestamp required by strict Phase D protocol.`
        );
      }
      if (!row.origin || !row.collection_date) {
        throw new Error(
          `Record ${row.sample_id} is missing origin or collection_date provenance.`
        );
      }
      if (
        row.gold_outcome !== EVIDENCE_OUTCOMES.INSUFFICIENT &&
        row.gold_evidence_items.length === 0
      ) {
        throw new Error(
          `Record ${row.sample_id} has non-abstention outcome "${row.gold_outcome}" without annotated gold_evidence_items.`
        );
      }
      for (const ev of row.gold_evidence_items) {
        const strictEv = strictAnnotatedEvidenceItemSchema.safeParse(ev);
        if (!strictEv.success) {
          throw new Error(
            `Record ${row.sample_id} evidence ${ev.evidence_id} failed strict annotation check: ${strictEv.error.issues[0]?.message}`
          );
        }
      }
    }

    if (expectedSplit && row.split !== expectedSplit) {
      continue;
    }

    validated.push(row);
  }

  return validated;
}

export function validateDraftAnnotations(records, options = {}) {
  return validateDatasetRecords(records, { ...options, allowPending: true, strictAnnotation: false });
}

export function assertDatasetReadyForEvaluation(records, options = {}) {
  const rows = validateDatasetRecords(records, {
    ...options,
    allowPending: false,
  });
  if (rows.length === 0) {
    throw new Error('No completed annotated records matched the requested evaluation split.');
  }
  return rows;
}
