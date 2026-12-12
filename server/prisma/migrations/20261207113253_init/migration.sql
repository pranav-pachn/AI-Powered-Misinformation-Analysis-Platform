-- CreateTable
CREATE TABLE "users" (
    "id" SERIAL NOT NULL,
    "username" VARCHAR(50) NOT NULL,
    "email" VARCHAR(100) NOT NULL,
    "password" VARCHAR(255) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "news" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "content" TEXT NOT NULL,
    "source_url" VARCHAR(2048),
    "overall_result" VARCHAR(20) NOT NULL,
    "overall_confidence" DOUBLE PRECISION NOT NULL,
    "bias_type" VARCHAR(50),
    "bias_score" DOUBLE PRECISION,
    "emotional_tone" VARCHAR(50),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "news_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "claims" (
    "id" SERIAL NOT NULL,
    "news_id" INTEGER NOT NULL,
    "claim_text" TEXT NOT NULL,
    "explanation" TEXT,
    "verdict" VARCHAR(20) NOT NULL,
    "confidence" DOUBLE PRECISION NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "claims_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "sentence_analysis" (
    "id" SERIAL NOT NULL,
    "news_id" INTEGER NOT NULL,
    "sentence_text" TEXT NOT NULL,
    "risk_level" VARCHAR(20) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "sentence_analysis_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_username_key" ON "users"("username");

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE INDEX "idx_news_user_created" ON "news"("user_id", "created_at");

-- CreateIndex
CREATE INDEX "idx_news_result" ON "news"("overall_result");

-- CreateIndex
CREATE INDEX "idx_news_bias_type" ON "news"("bias_type");

-- CreateIndex
CREATE INDEX "idx_news_source_url" ON "news"("source_url");

-- CreateIndex
CREATE INDEX "idx_claims_news" ON "claims"("news_id");

-- CreateIndex
CREATE INDEX "idx_claims_verdict" ON "claims"("verdict");

-- CreateIndex
CREATE INDEX "idx_sentence_news" ON "sentence_analysis"("news_id");

-- CreateIndex
CREATE INDEX "idx_sentence_risk" ON "sentence_analysis"("risk_level");

-- AddForeignKey
ALTER TABLE "news" ADD CONSTRAINT "news_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "claims" ADD CONSTRAINT "claims_news_id_fkey" FOREIGN KEY ("news_id") REFERENCES "news"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sentence_analysis" ADD CONSTRAINT "sentence_analysis_news_id_fkey" FOREIGN KEY ("news_id") REFERENCES "news"("id") ON DELETE CASCADE ON UPDATE CASCADE;
