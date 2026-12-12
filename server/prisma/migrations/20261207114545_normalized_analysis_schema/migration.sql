/*
  Warnings:

  - You are about to drop the column `news_id` on the `claims` table. All the data in the column will be lost.
  - You are about to drop the column `news_id` on the `sentence_analysis` table. All the data in the column will be lost.
  - You are about to drop the `news` table. If the table is not empty, all the data it contains will be lost.
  - Added the required column `analysis_id` to the `claims` table without a default value. This is not possible if the table is not empty.
  - Added the required column `analysis_id` to the `sentence_analysis` table without a default value. This is not possible if the table is not empty.

*/
-- DropForeignKey
ALTER TABLE "claims" DROP CONSTRAINT "claims_news_id_fkey";

-- DropForeignKey
ALTER TABLE "news" DROP CONSTRAINT "news_user_id_fkey";

-- DropForeignKey
ALTER TABLE "sentence_analysis" DROP CONSTRAINT "sentence_analysis_news_id_fkey";

-- DropIndex
DROP INDEX "idx_claims_news";

-- DropIndex
DROP INDEX "idx_sentence_news";

-- AlterTable
ALTER TABLE "claims" DROP COLUMN "news_id",
ADD COLUMN     "analysis_id" INTEGER NOT NULL,
ADD COLUMN     "metadata" JSONB;

-- AlterTable
ALTER TABLE "sentence_analysis" DROP COLUMN "news_id",
ADD COLUMN     "analysis_id" INTEGER NOT NULL,
ADD COLUMN     "metadata" JSONB;

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "profile_metadata" JSONB,
ADD COLUMN     "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- DropTable
DROP TABLE "news";

-- CreateTable
CREATE TABLE "analyses" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "overall_result" VARCHAR(20) NOT NULL,
    "overall_confidence" DOUBLE PRECISION NOT NULL,
    "explanation" TEXT,
    "fact_check_warning" TEXT,
    "ai_metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analyses_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "articles" (
    "id" SERIAL NOT NULL,
    "analysis_id" INTEGER NOT NULL,
    "title" VARCHAR(500),
    "content" TEXT NOT NULL,
    "source_url" VARCHAR(2048),
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "articles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "evidence" (
    "id" SERIAL NOT NULL,
    "claim_id" INTEGER NOT NULL,
    "source_name" VARCHAR(255) NOT NULL,
    "source_url" VARCHAR(2048),
    "rating" VARCHAR(100),
    "stance" VARCHAR(30) NOT NULL,
    "published_at" TIMESTAMP(3),
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "evidence_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bias_analysis" (
    "id" SERIAL NOT NULL,
    "analysis_id" INTEGER NOT NULL,
    "bias_type" VARCHAR(50),
    "bias_score" DOUBLE PRECISION,
    "emotional_tone" VARCHAR(50),
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "bias_analysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sources" (
    "id" SERIAL NOT NULL,
    "domain" VARCHAR(255) NOT NULL,
    "publisher_name" VARCHAR(255),
    "credibility_rating" DOUBLE PRECISION,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sources_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "source_analysis" (
    "id" SERIAL NOT NULL,
    "analysis_id" INTEGER NOT NULL,
    "source_id" INTEGER,
    "source_url" VARCHAR(2048),
    "credibility_score" DOUBLE PRECISION,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "source_analysis_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "analysis_history" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "analysis_id" INTEGER NOT NULL,
    "action" VARCHAR(30) NOT NULL DEFAULT 'CREATED',
    "snapshot" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "analysis_history_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "idx_analyses_user_created" ON "analyses"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_analyses_result" ON "analyses"("overall_result");

-- CreateIndex
CREATE UNIQUE INDEX "articles_analysis_id_key" ON "articles"("analysis_id");

-- CreateIndex
CREATE INDEX "idx_articles_source_url" ON "articles"("source_url");

-- CreateIndex
CREATE INDEX "idx_evidence_claim" ON "evidence"("claim_id");

-- CreateIndex
CREATE INDEX "idx_evidence_stance" ON "evidence"("stance");

-- CreateIndex
CREATE UNIQUE INDEX "bias_analysis_analysis_id_key" ON "bias_analysis"("analysis_id");

-- CreateIndex
CREATE INDEX "idx_bias_type" ON "bias_analysis"("bias_type");

-- CreateIndex
CREATE UNIQUE INDEX "sources_domain_key" ON "sources"("domain");

-- CreateIndex
CREATE UNIQUE INDEX "source_analysis_analysis_id_key" ON "source_analysis"("analysis_id");

-- CreateIndex
CREATE INDEX "idx_source_analysis_source" ON "source_analysis"("source_id");

-- CreateIndex
CREATE INDEX "idx_analysis_history_user_created" ON "analysis_history"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_analysis_history_analysis" ON "analysis_history"("analysis_id");

-- CreateIndex
CREATE INDEX "idx_claims_analysis" ON "claims"("analysis_id");

-- CreateIndex
CREATE INDEX "idx_sentence_analysis" ON "sentence_analysis"("analysis_id");

-- AddForeignKey
ALTER TABLE "analyses" ADD CONSTRAINT "analyses_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "articles" ADD CONSTRAINT "articles_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claims" ADD CONSTRAINT "claims_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "evidence" ADD CONSTRAINT "evidence_claim_id_fkey" FOREIGN KEY ("claim_id") REFERENCES "claims"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sentence_analysis" ADD CONSTRAINT "sentence_analysis_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bias_analysis" ADD CONSTRAINT "bias_analysis_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_analysis" ADD CONSTRAINT "source_analysis_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "source_analysis" ADD CONSTRAINT "source_analysis_source_id_fkey" FOREIGN KEY ("source_id") REFERENCES "sources"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_history" ADD CONSTRAINT "analysis_history_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "analysis_history" ADD CONSTRAINT "analysis_history_analysis_id_fkey" FOREIGN KEY ("analysis_id") REFERENCES "analyses"("id") ON DELETE CASCADE ON UPDATE CASCADE;
