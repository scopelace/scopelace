-- CreateTable
CREATE TABLE "WatchRule" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "programId" TEXT,
    "name" TEXT NOT NULL,
    "description" TEXT,
    "severity" TEXT NOT NULL DEFAULT 'low',
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "definition" JSONB NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'manual',
    "prompt" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "WatchRule_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "RuleMatch" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "ruleId" TEXT NOT NULL,
    "programId" TEXT NOT NULL,
    "exchangeId" TEXT,
    "endpointId" TEXT,
    "reasons" JSONB NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'new',
    "dedupeKey" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "RuleMatch_ruleId_fkey" FOREIGN KEY ("ruleId") REFERENCES "WatchRule" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RuleMatch_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "WatchRule_programId_idx" ON "WatchRule"("programId");

-- CreateIndex
CREATE INDEX "RuleMatch_programId_status_idx" ON "RuleMatch"("programId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "RuleMatch_ruleId_dedupeKey_key" ON "RuleMatch"("ruleId", "dedupeKey");
