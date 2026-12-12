# EvidenceLens — Evidence-Grounded Claim Verification & Conflict Analysis

**Tech Stack:** React 18, TypeScript, Vite, Tailwind CSS, Framer Motion, React Three Fiber, Recharts, Node.js, Express.js, Prisma ORM, Neon PostgreSQL (`JSONB`), Zod, JWT, Google Gemini, OpenRouter/Groq fallbacks, Google Fact Check API, and hybrid web/RSS/historical retrieval.

EvidenceLens investigates potentially misleading claims across English, Hindi, and Hinglish inputs. Rather than issuing simplistic binary TRUE/FALSE guesses or political bias rankings, it decomposes input into atomic claims, retrieves published fact-checks and web passages, categorizes publisher types transparently, evaluates temporal consistency, isolates factual conflicts, and abstains via a composite gate when evidence is insufficient.

---

## Key Features

- **Multi-Modal Input Processing** — Submit raw text, article URLs (with SSRF protection), or screenshots (multimodal OCR with mandatory user confirmation/editing).
- **Atomic Claim Extraction & Normalization** — Extracts 1–3 verifiable claims (`en`, `hi`, `hinglish`), resolves relative dates against IST `input_timestamp`, preserves entities/locations/reference periods, and separates non-verifiable opinions/predictions/sarcasm.
- **Hybrid Evidence Retrieval** — Combines Google Fact Check Tools API (`ClaimReview` with exact/approximate/weak match scoring), provider-independent live web search (`Tavily`, `Serper`, `Brave`, `Google CSE`), supplemental Google News RSS, and a persistent PostgreSQL `evidence_documents` index with URL deduplication and syndication grouping.
- **Evidence Intelligence & Composite Abstention Gate** — Classifies passage entailment (`Supports`, `Contradicts`, `Contextual / Neutral`, `Irrelevant`), categorizes individual documents (`Fact-Check Org`, `Govt / Official Record`, `News Reporting`, `Primary Doc / Research`, `Opinion / Commentary`), detects temporal mismatches (`recycled_old_event`, `stale_statistic`, `publication_before_claimed_event`), separates genuine factual conflicts from temporal/contextual differences, and emits one of four mutually exclusive outcomes (`Evidence supports the claim`, `Evidence contradicts the claim`, `Conflicting evidence`, `Insufficient evidence`) with `Previously fact-checked` tracked separately.
- **Verification Dashboard, History & Source Comparison** — Recharts analytics for 4-class outcomes, source categories, retrieval channels, and temporal mismatches; full stored evidence reports; and cross-source URL comparison without arbitrary credibility scores.
- **Reproducible Research Evaluation Framework** — Annotation schema, Cohen's Kappa pilot adjudication CLI, controlled Baseline 1 (Vanilla LLM) & Baseline 2 (Conventional RAG) vs EvidenceLens & ablation runners, and 7 core metrics persisted via `EvaluationRun` / `EvaluationResult`.

---

## Project Structure

```text
fake-news-detection/
├── client/
│   ├── index.html
│   ├── package.json
│   ├── tsconfig.json
│   └── src/
│       ├── components/
│       │   ├── ClaimReviewStep.tsx
│       │   ├── EvidenceReportCard.tsx
│       │   ├── Footer.tsx
│       │   ├── GlobeBackground.tsx
│       │   ├── HistoryTable.tsx
│       │   ├── Loader.tsx
│       │   ├── Navbar.tsx
│       │   ├── NewsInput.tsx
│       │   ├── ProtectedRoute.tsx
│       │   └── Toast.tsx
│       ├── context/
│       │   ├── ToastContext.tsx
│       │   └── UserContext.tsx
│       ├── pages/
│       │   ├── DashboardPage.tsx
│       │   ├── HistoryPage.tsx
│       │   ├── Home.tsx
│       │   ├── LandingPage.tsx
│       │   ├── Login.tsx
│       │   ├── Signup.tsx
│       │   └── SourcesPage.tsx
│       ├── services/api.ts
│       ├── types/index.ts
│       ├── App.tsx
│       ├── main.tsx
│       └── routes.tsx
├── server/
│   ├── config/db.js
│   ├── controllers/
│   │   ├── authController.js
│   │   └── newsController.js
│   ├── evaluation/
│   │   ├── dataset/pilot_annotation_template.jsonl
│   │   ├── annotationSchema.js
│   │   ├── baselines.js
│   │   ├── kappa.js
│   │   ├── metrics.js
│   │   └── runEvaluation.js
│   ├── middleware/
│   │   ├── authMiddleware.js
│   │   ├── errorHandler.js
│   │   └── validateRequest.js
│   ├── prisma/
│   │   ├── migrations/
│   │   └── schema.prisma
│   ├── routes/
│   │   ├── authRoutes.js
│   │   └── newsRoutes.js
│   ├── services/
│   │   ├── abstentionGateService.js
│   │   ├── aiService.js
│   │   ├── claimExtractorService.js
│   │   ├── conflictDetectorService.js
│   │   ├── evidenceClassifierService.js
│   │   ├── evidenceIndexService.js
│   │   ├── evidenceRetrievalService.js
│   │   ├── factCheckService.js
│   │   ├── llmClient.js
│   │   ├── ocrService.js
│   │   ├── sourceCategorizerService.js
│   │   ├── sourceCompareService.js
│   │   ├── temporalAnalyzerService.js
│   │   ├── urlExtractService.js
│   │   └── verificationPipelineService.js
│   ├── tests/
│   │   ├── claimExtractor.test.js
│   │   ├── decisionEngine.test.js
│   │   ├── evaluationFramework.test.js
│   │   ├── evidenceIntelligence.test.js
│   │   ├── evidenceRetrieval.test.js
│   │   └── ocrService.test.js
│   ├── validation/schemas.js
│   ├── prisma.config.js
│   ├── package.json
│   └── server.js
└── render.yaml
```

---

## Getting Started

### Prerequisites
- Node.js 18+ and npm
- A [Neon](https://neon.tech) PostgreSQL database
- `GEMINI_API_KEY` (primary LLM + OCR) and `GOOGLE_FACT_CHECK_API_KEY`
- Optional primary web search key: `TAVILY_API_KEY`, `SERPER_API_KEY`, `BRAVE_SEARCH_API_KEY`, or `GOOGLE_CSE_API_KEY` + `GOOGLE_CSE_CX`

### 1. Install Dependencies & Setup Environment

```bash
npm run install:all
cp server/.env.example server/.env
cp client/.env.example client/.env
```

### 2. Generate Prisma Client & Apply Migrations

```bash
cd server
npx prisma generate
# Production / shared databases (always use migrate deploy with backups):
npx prisma migrate deploy
```
*(Use `npx prisma migrate dev` only on local development databases; see [ARCHITECTURE_DECISIONS.md](file:///c:/Users/prana/Projects/fake-news-detection/docs/ARCHITECTURE_DECISIONS.md) and [ANNOTATION_GUIDELINES.md](file:///c:/Users/prana/Projects/fake-news-detection/server/evaluation/ANNOTATION_GUIDELINES.md).)*

### 3. Run Development Servers & Tests

```bash
# Run frontend + backend concurrently from project root
npm run dev

# Run backend unit & pipeline test suite
npm test --prefix server

# Typecheck & build frontend
npm run build --prefix client
```

---

## API Endpoints

- `GET /health` — PostgreSQL and AI provider health check
- `POST /api/auth/register`, `POST /api/auth/login`, `POST /api/auth/google`, `GET /api/auth/verify`
- `POST /api/ocr` — Extract verbatim text from uploaded PNG/JPEG/WEBP screenshot for user confirmation
- `POST /api/extract-claims` — Extract & normalize 1–3 atomic claims from text or URL
- `POST /api/verify` — Run Stages 2–8 verification pipeline on input or confirmed claims and persist evidence report
- `GET /api/history`, `GET /api/article/:articleId`, `DELETE /api/history`, `DELETE /api/history/:articleId`
- `GET /api/analytics` — 4-class outcome counts, temporal mismatches, prior fact-checks, retrieval stats, daily throughput
- `GET /api/sources`, `POST /api/compare-sources` — Source categorization & cross-source comparison

---

## Research Evaluation Workflow

```bash
cd server

# Compute inter-annotator Cohen's Kappa on a pilot JSONL pair
npm run eval:kappa -- path/to/annotator_a.jsonl path/to/annotator_b.jsonl

# Run baselines and ablations on the test split (and optionally persist to EvaluationRun)
npm run eval:run -- evaluation/dataset/test.jsonl --split=test --save-db
```

Metrics computed: 4-Class Macro-F1, Abstention Precision & Recall, Unsupported Verdict Rate (UVR), Temporal Mismatch F1, Citation Faithfulness, and Retrieval Recall@K.
