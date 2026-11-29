-- Claims: who is testing an endpoint (null with a time = released), so teammates do not test the same thing twice.
ALTER TABLE "EndpointReview" ADD COLUMN "claimedBy" TEXT;
ALTER TABLE "EndpointReview" ADD COLUMN "claimedAt" DATETIME;

-- CreateTable
-- A comment on a finding, with its author (this install's team name, or a teammate's from a merged file).
CREATE TABLE "FindingComment" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "programId" TEXT NOT NULL,
    "hypothesisId" TEXT NOT NULL,
    "author" TEXT,
    "text" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "FindingComment_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "FindingComment_hypothesisId_fkey" FOREIGN KEY ("hypothesisId") REFERENCES "Hypothesis" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "FindingComment_hypothesisId_createdAt_idx" ON "FindingComment"("hypothesisId", "createdAt");
