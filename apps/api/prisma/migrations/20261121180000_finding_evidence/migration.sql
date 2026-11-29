-- CreateTable
CREATE TABLE "FindingEvidence" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "programId" TEXT NOT NULL,
    "hypothesisId" TEXT NOT NULL,
    "exchangeId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "caption" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FindingEvidence_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FindingEvidence_hypothesisId_fkey" FOREIGN KEY ("hypothesisId") REFERENCES "Hypothesis" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FindingEvidence_exchangeId_fkey" FOREIGN KEY ("exchangeId") REFERENCES "Exchange" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "FindingEvidence_hypothesisId_idx" ON "FindingEvidence"("hypothesisId");

-- CreateIndex
CREATE UNIQUE INDEX "FindingEvidence_hypothesisId_exchangeId_key" ON "FindingEvidence"("hypothesisId", "exchangeId");
