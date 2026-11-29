-- CreateTable
CREATE TABLE "ContractReview" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "programId" TEXT NOT NULL,
    "opKey" TEXT NOT NULL,
    "at" TEXT NOT NULL,
    "problem" TEXT NOT NULL,
    "state" TEXT NOT NULL,
    "note" TEXT,
    "author" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "ContractReview_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE UNIQUE INDEX "ContractReview_programId_opKey_at_problem_key" ON "ContractReview"("programId", "opKey", "at", "problem");

