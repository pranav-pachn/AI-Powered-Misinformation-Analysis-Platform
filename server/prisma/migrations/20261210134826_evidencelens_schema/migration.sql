-- AlterTable
ALTER TABLE "analyses" ADD COLUMN     "abstention_reason" TEXT,
ADD COLUMN     "evidence_outcome" VARCHAR(64),
ADD COLUMN     "input_language" VARCHAR(20) NOT NULL DEFAULT 'en',
ADD COLUMN     "input_timestamp" TIMESTAMP(3),
ADD COLUMN     "input_type" VARCHAR(20) NOT NULL DEFAULT 'text',
ADD COLUMN     "previously_fact_checked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "processing_status" VARCHAR(30) NOT NULL DEFAULT 'COMPLETED',
ALTER COLUMN "overall_result" DROP NOT NULL,
ALTER COLUMN "overall_result" SET DATA TYPE VARCHAR(64),
ALTER COLUMN "overall_confidence" DROP NOT NULL;

-- AlterTable
ALTER TABLE "articles" ADD COLUMN     "author" VARCHAR(255),
ADD COLUMN     "language" VARCHAR(20),
ADD COLUMN     "published_at" TIMESTAMP(3),
ADD COLUMN     "raw_input" TEXT;

-- AlterTable
ALTER TABLE "claims" ADD COLUMN     "abstention_reason" TEXT,
ADD COLUMN     "claim_date" VARCHAR(20),
ADD COLUMN     "claim_key" VARCHAR(20),
ADD COLUMN     "conflict_explanation" TEXT,
ADD COLUMN     "conflict_type" VARCHAR(40),
ADD COLUMN     "entities" JSONB,
ADD COLUMN     "event_date" VARCHAR(20),
ADD COLUMN     "evidence_outcome" VARCHAR(64),
ADD COLUMN     "evidence_sufficiency" VARCHAR(30),
ADD COLUMN     "input_timestamp" TIMESTAMP(3),
ADD COLUMN     "is_verifiable" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "language" VARCHAR(20),
ADD COLUMN     "limitations" JSONB,
ADD COLUMN     "location" VARCHAR(255),
ADD COLUMN     "non_verifiable_reason" VARCHAR(64),
ADD COLUMN     "normalized_english" TEXT,
ADD COLUMN     "original_text" TEXT,
ADD COLUMN     "previously_fact_checked" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "reference_period" VARCHAR(100),
ADD COLUMN     "temporal_status" VARCHAR(64),
ADD COLUMN     "temporal_warnings" JSONB,
ALTER COLUMN "verdict" DROP NOT NULL,
ALTER COLUMN "verdict" SET DATA TYPE VARCHAR(64),
ALTER COLUMN "confidence" DROP NOT NULL;

-- AlterTable
ALTER TABLE "evidence" ADD COLUMN     "dedupe_group" VARCHAR(40),
ADD COLUMN     "directness" VARCHAR(20),
ADD COLUMN     "entails_claim" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "event_date" VARCHAR(20),
ADD COLUMN     "evidence_document_id" INTEGER,
ADD COLUMN     "evidence_key" VARCHAR(20),
ADD COLUMN     "is_independent_source" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "is_primary_record" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "passage" TEXT,
ADD COLUMN     "passage_source" VARCHAR(40),
ADD COLUMN     "provider" VARCHAR(40),
ADD COLUMN     "rationale" TEXT,
ADD COLUMN     "retrieval_method" VARCHAR(40),
ADD COLUMN     "retrieved_at" TIMESTAMP(3),
ADD COLUMN     "source_category" VARCHAR(64),
ADD COLUMN     "temporal_consistency" VARCHAR(64),
ADD COLUMN     "title" VARCHAR(500);

-- AlterTable
ALTER TABLE "sources" ADD COLUMN     "source_category" VARCHAR(64);

-- CreateTable
CREATE TABLE "evidence_documents" (
    "id" SERIAL NOT NULL,
    "canonical_url" VARCHAR(2048),
    "url" VARCHAR(2048),
    "domain" VARCHAR(255),
    "publisher_name" VARCHAR(255),
    "source_category" VARCHAR(64),
    "title" VARCHAR(500),
    "passage" TEXT NOT NULL,
    "publication_date" VARCHAR(20),
    "retrieval_method" VARCHAR(40) NOT NULL,
    "metadata" JSONB,
    "last_retrieved_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_documents_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluation_runs" (
    "id" SERIAL NOT NULL,
    "name" VARCHAR(120) NOT NULL,
    "system_variant" VARCHAR(64) NOT NULL,
    "model_name" VARCHAR(120),
    "dataset_size" INTEGER NOT NULL,
    "metrics" JSONB,
    "config" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evaluation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evaluation_results" (
    "id" SERIAL NOT NULL,
    "run_id" INTEGER NOT NULL,
    "sample_id" VARCHAR(64) NOT NULL,
    "language" VARCHAR(20) NOT NULL,
    "gold_outcome" VARCHAR(64) NOT NULL,
    "predicted_outcome" VARCHAR(64) NOT NULL,
    "gold_temporal_status" VARCHAR(64),
    "predicted_temporal_status" VARCHAR(64),
    "previously_fact_checked" BOOLEAN NOT NULL DEFAULT false,
    "abstention_reason" TEXT,
    "latency_ms" INTEGER,
    "citation_count" INTEGER NOT NULL DEFAULT 0,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evaluation_results_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "evidence_documents_canonical_url_key" ON "evidence_documents"("canonical_url");

-- CreateIndex
CREATE INDEX "idx_evidence_documents_domain" ON "evidence_documents"("domain");

-- CreateIndex
CREATE INDEX "idx_evidence_documents_category" ON "evidence_documents"("source_category");

-- CreateIndex
CREATE INDEX "idx_eval_results_run" ON "evaluation_results"("run_id");

-- CreateIndex
CREATE INDEX "idx_analyses_evidence_outcome" ON "analyses"("evidence_outcome");

-- CreateIndex
CREATE INDEX "idx_claims_evidence_outcome" ON "claims"("evidence_outcome");

-- CreateIndex
CREATE INDEX "idx_evidence_category" ON "evidence"("source_category");

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_evidence_document_id_fkey" FOREIGN KEY ("evidence_document_id") REFERENCES "evidence_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evaluation_results" ADD CONSTRAINT "evaluation_results_run_id_fkey" FOREIGN KEY ("run_id") REFERENCES "evaluation_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;
