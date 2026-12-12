# EvidenceLens Architecture Decision Log (ADR)

## ADR-001: Evolution from Binary Classification to Evidence-Grounded Pipeline
- **Decision**: Replace single-pass LLM binary `Fake`/`Real` verdicts, political bias scoring, and sentence risk heuristics with an 8-stage evidence-grounded pipeline emitting four mutually exclusive outcomes (`Evidence supports the claim`, `Evidence contradicts the claim`, `Conflicting evidence`, `Insufficient evidence`), plus `previously_fact_checked` as separate metadata.
- **Retained**: Express REST API, JWT + Google OAuth (`authController.js`, `authMiddleware.js`), Cheerio URL extraction + DNS SSRF protection (`urlExtractService.js`), Prisma + Neon PostgreSQL (`db.js`), React/Vite/Tailwind/Framer Motion/React Three Fiber/Recharts frontend foundation.
- **Refactored**: `aiService.js` → `llmClient.js` (per-request timestamps, JSON response mode, Gemini primary + OpenRouter/Groq fallbacks); `factCheckService.js` (lazy env loading, `reviewDate` mapping, lexical match scoring, multilingual queries); `sourceCompareService.js` (removed arbitrary `reliabilityIndex`).
- **Retired**: `ResultCard.tsx`, `ClaimsAnalysis.tsx`, political left/right bias charts, and arbitrary numerical publisher reliability scores.

## ADR-002: Composite Rule-Based Abstention Gate (Not Yet Empirically Calibrated)
- **Decision**: Implement `abstentionGateService.js` as a multi-signal composite rule gate checking claim verifiability, independent source groups (`dedupe_group`), primary-record directness, exact Fact Check matches, temporal consistency, and factual conflict.
- **Status**: Terminology explicitly avoids claiming "calibrated abstention" until empirical calibration experiments are executed on the annotated evaluation dataset.

## ADR-003: Document-Level + Domain-Fallback Source Categorization
- **Decision**: Classify retrieved evidence at the **individual document/URL level first** (inspecting URL path markers such as `/opinion`, `/editorial`, `/press-release`, `/circular`, `/fact-check`, `.pdf`, plus title/snippet cues) before falling back to domain-level defaults (`sourceCategorizerService.js`). This avoids misclassifying opinion columns on news domains or speeches on official domains.

## ADR-004: Context-Sensitive Temporal & Factual Conflict Evaluation
- **Decision**: Distinguish event-scope sensitivity (`dynamic_point_in_time` vs `historical_or_multiyear`) rather than relying on a single fixed day threshold (`>180` days), and verify whether `Supports` and `Contradicts` passages conflict on the same factual assertion vs differing in wording, scope, or timeframe (`conflictDetectorService.js`).

## ADR-005: Persistent `EvidenceDocument` Index & Safe Production Migrations
- **Decision**: Store canonical evidence passages in `evidence_documents` linked via optional `onDelete: SetNull` from `evidence.evidence_document_id`, ensuring deleting a user's `Analysis` does not delete reusable historical evidence referenced elsewhere.
- **Operational Rule**: `prisma migrate dev` is strictly for local/dev schema creation; production deployments on Neon must run `npx prisma migrate deploy` with pre-migration backups.
