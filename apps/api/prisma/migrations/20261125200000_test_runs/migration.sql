-- AlterTable
ALTER TABLE "Hypothesis" ADD COLUMN "expected" TEXT;
ALTER TABLE "Hypothesis" ADD COLUMN "actual" TEXT;

-- CreateTable
CREATE TABLE "TestRun" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "programId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "note" TEXT,
    "author" TEXT,
    "results" JSONB NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TestRun_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "TestRun_programId_createdAt_idx" ON "TestRun"("programId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "TestRun_programId_name_createdAt_key" ON "TestRun"("programId", "name", "createdAt");
