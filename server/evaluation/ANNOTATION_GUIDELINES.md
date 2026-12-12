# EvidenceLens Annotation Guidelines (v1.0)

## 1. Mutually Exclusive Final Evidence Outcomes

Assign exactly **one** `gold_outcome` per sample based strictly on the retrieved/available public evidence at `input_timestamp`:

1. **`Evidence supports the claim`**
   - At least one authoritative direct primary record (`Govt / Official Record` or `Primary Doc / Research`), OR two or more independent reporting/fact-check sources directly entail the exact claim (entities, numbers, qualifiers, location, and relevant timeframe).
   - Syndicated wire copies (e.g., identical PTI/ANI text across multiple outlets) count as **one** independent source.

2. **`Evidence contradicts the claim`**
   - Authoritative direct primary documentation, an exact `Fact-Check Org` review, or two or more independent reporting sources directly refute the core factual assertion (or show the claim recycles an old event/media while presenting it as current).

3. **`Conflicting evidence`**
   - Two or more independent, non-irrelevant sources make **mutually incompatible factual assertions** about the **same event, entity, and timeframe**.
   - **Important Rule**: Do **not** label `Conflicting evidence` merely because:
     - Two articles use different wording or emphasize different background context (`Contextual / Neutral`).
     - One article reflects an earlier policy state and a later article reflects an updated state (`temporal_difference`, unless the claim asserts an unchanging present fact contradicted by current sources).
     - One source is an opinion piece disagreeing with a primary record.

4. **`Insufficient evidence`**
   - Missing retrieval coverage, hyperlocal claims with no public reporting, contextual-only passages without direct entailment, single secondary/uncorroborated news reports, opinion-only sources, or non-verifiable statements (opinions, future predictions, personal anecdotes, sarcasm, rhetorical questions).
   - Annotators must record `insufficiency_notes` explaining *why* available evidence is insufficient (do not apply a rigid two-source count when a single direct primary official record suffices).

---

## 2. Separate Metadata & Temporal Labels

- **`previously_fact_checked`** (`true | false`): Tracked independently from `gold_outcome`. A claim can be `previously_fact_checked: true` with `gold_outcome: "Evidence contradicts the claim"` (or `"Evidence supports the claim"`, or `"Conflicting evidence"` if fact-checkers disagree).
- **`temporal_consistency`**:
  - `consistent`: Claim timeframe aligns with event and evidence dates. An old historical event presented neutrally with its true date is `consistent`.
  - `recycled_old_event`: Past event/media framed as recent (`yesterday`, `kal`, `today`, `breaking`).
  - `stale_statistic`: Outdated reference period presented as current.
  - `publication_before_claimed_event`: Supporting report published before the claimed event date.
  - `timeline_mismatch`: Explicit claim date and event date conflict.
  - `missing_temporal_info`: No usable date anchors in claim or evidence.

---

## 3. Pilot Dual-Annotation & Adjudication Protocol

1. Two annotators independently label a **30-claim pilot subset** (`split: "dev"`).
2. Run `npm run eval:kappa -- annotator_a.jsonl annotator_b.jsonl` in `server/` to compute Cohen's Kappa and extract all disagreements.
3. Adjudicate all disagreements and refine guidelines before annotating the **150–200 claim final `test` set** (`split: "test"`).
4. Never include `dev` or pilot tuning examples in `test` evaluation runs.

## 5. Phase D Required Fields & Adjudication Protocol

Before any sample can enter an evaluation run (`strictAnnotation: true`), every row must complete:

- `annotator_id`, `annotation_timestamp`, `origin`, `collection_date`
- `adjudication_status`: `"agreed"` (when Annotator A and B match cleanly) or `"adjudicated"` (after resolving disagreements); `"pending"` rows are automatically rejected from evaluation runs.
- Every `gold_evidence_items` entry must include `evidence_id`, `url`, `publisher_name`, `source_category`, `evidence_stance`, `publication_date`, `is_independent_source`, `directness` (`"direct"` | `"indirect"` | `"none"`), and verbatim retrieved `passage`.

To compute two-annotator Cohen's Kappa (including per-class agreement and pair-level evidence agreement) and produce an adjudication template:

```bash
npm run eval:kappa -- evaluation/dataset/annotator_a.jsonl evaluation/dataset/annotator_b.jsonl
npm run eval:kappa -- --adjudicate evaluation/dataset/annotator_a.jsonl evaluation/dataset/annotator_b.jsonl evaluation/dataset/adjudicated.jsonl
```
