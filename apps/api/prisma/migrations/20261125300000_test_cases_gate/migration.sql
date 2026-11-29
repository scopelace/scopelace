-- AlterTable
ALTER TABLE "TestRun" ADD COLUMN "cases" JSONB;
ALTER TABLE "TestRun" ADD COLUMN "decision" TEXT;
ALTER TABLE "TestRun" ADD COLUMN "defects" JSONB;
ALTER TABLE "TestRun" ADD COLUMN "gate" JSONB;
ALTER TABLE "TestRun" ADD COLUMN "signNote" TEXT;
ALTER TABLE "TestRun" ADD COLUMN "signedAt" DATETIME;
ALTER TABLE "TestRun" ADD COLUMN "signedBy" TEXT;
ALTER TABLE "TestRun" ADD COLUMN "suite" TEXT;

-- CreateTable
CREATE TABLE "TestCase" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "programId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "number" INTEGER NOT NULL,
    "title" TEXT NOT NULL,
    "preconditions" TEXT,
    "steps" JSONB NOT NULL,
    "expected" TEXT,
    "tags" TEXT NOT NULL DEFAULT '',
    "endpointId" TEXT,
    "externalId" TEXT,
    "result" TEXT NOT NULL DEFAULT 'not-run',
    "actual" TEXT,
    "resultNote" TEXT,
    "testedBy" TEXT,
    "testedAt" DATETIME,
    "hypothesisId" TEXT,
    "author" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "TestCase_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TestCase_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "Endpoint" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "TestCase_hypothesisId_fkey" FOREIGN KEY ("hypothesisId") REFERENCES "Hypothesis" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "ReleaseGate" (
    "programId" TEXT NOT NULL PRIMARY KEY,
    "rules" JSONB NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ReleaseGate_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_Hypothesis" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "programId" TEXT NOT NULL,
    "endpointId" TEXT NOT NULL,
    "aiJobId" TEXT,
    "source" TEXT NOT NULL DEFAULT 'ai',
    "model" TEXT,
    "title" TEXT NOT NULL,
    "rationale" TEXT NOT NULL,
    "confidence" REAL NOT NULL,
    "verifySteps" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'unverified',
    "severity" TEXT,
    "notes" TEXT,
    "cvss" TEXT,
    "cvssScore" REAL,
    "cwe" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedAt" DATETIME,
    "checkingAt" DATETIME,
    "reportedAt" DATETIME,
    "author" TEXT,
    "plausible" BOOLEAN NOT NULL DEFAULT false,
    "strength" TEXT,
    "grounding" JSONB,
    "feedback" TEXT,
    "feedbackReason" TEXT,
    "expected" TEXT,
    "actual" TEXT,
    "defectState" TEXT,
    "fixedIn" TEXT,
    "fixedAt" DATETIME,
    "verifiedIn" TEXT,
    "verifiedAt" DATETIME,
    "reopenCount" INTEGER NOT NULL DEFAULT 0,
    CONSTRAINT "Hypothesis_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Hypothesis_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "Endpoint" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Hypothesis_aiJobId_fkey" FOREIGN KEY ("aiJobId") REFERENCES "AiJob" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_Hypothesis" ("actual", "aiJobId", "author", "checkingAt", "confidence", "createdAt", "cvss", "cvssScore", "cwe", "decidedAt", "endpointId", "expected", "feedback", "feedbackReason", "grounding", "id", "model", "notes", "plausible", "programId", "rationale", "reportedAt", "severity", "source", "status", "strength", "title", "verifySteps") SELECT "actual", "aiJobId", "author", "checkingAt", "confidence", "createdAt", "cvss", "cvssScore", "cwe", "decidedAt", "endpointId", "expected", "feedback", "feedbackReason", "grounding", "id", "model", "notes", "plausible", "programId", "rationale", "reportedAt", "severity", "source", "status", "strength", "title", "verifySteps" FROM "Hypothesis";
DROP TABLE "Hypothesis";
ALTER TABLE "new_Hypothesis" RENAME TO "Hypothesis";
CREATE INDEX "Hypothesis_programId_status_idx" ON "Hypothesis"("programId", "status");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;

-- CreateIndex
CREATE INDEX "TestCase_programId_number_idx" ON "TestCase"("programId", "number");

-- CreateIndex
CREATE UNIQUE INDEX "TestCase_programId_key_key" ON "TestCase"("programId", "key");

