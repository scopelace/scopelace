-- AlterTable
ALTER TABLE "Hypothesis" ADD COLUMN "feedback" TEXT;
ALTER TABLE "Hypothesis" ADD COLUMN "feedbackReason" TEXT;
ALTER TABLE "Hypothesis" ADD COLUMN "grounding" JSONB;
ALTER TABLE "Hypothesis" ADD COLUMN "strength" TEXT;
