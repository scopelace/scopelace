-- CreateTable
-- The bounty tracker: where each confirmed finding was submitted, its state on the platform and the payout.
CREATE TABLE "Submission" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "programId" TEXT NOT NULL,
    "hypothesisId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "reference" TEXT,
    "state" TEXT NOT NULL DEFAULT 'submitted',
    "payout" REAL,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "submittedAt" DATETIME NOT NULL,
    "paidAt" DATETIME,
    "note" TEXT,
    "history" JSONB NOT NULL,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "Submission_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "Submission_hypothesisId_fkey" FOREIGN KEY ("hypothesisId") REFERENCES "Hypothesis" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "Submission_hypothesisId_key" ON "Submission"("hypothesisId");

-- CreateIndex
CREATE INDEX "Submission_programId_state_idx" ON "Submission"("programId", "state");
