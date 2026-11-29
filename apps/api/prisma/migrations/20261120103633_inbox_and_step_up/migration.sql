-- AlterTable
ALTER TABLE "Session" ADD COLUMN "stepUpUntil" DATETIME;

-- CreateTable
CREATE TABLE "InboxState" (
    "programId" TEXT NOT NULL PRIMARY KEY,
    "watch" BOOLEAN NOT NULL DEFAULT false,
    "imported" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "lastScanAt" DATETIME,
    "lastError" TEXT,
    CONSTRAINT "InboxState_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "InboxFile" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "programId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "sha256" TEXT NOT NULL,
    "bytes" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "adapter" TEXT,
    "detail" JSONB,
    "importRunId" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InboxFile_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "InboxFile_programId_createdAt_idx" ON "InboxFile"("programId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "InboxFile_programId_sha256_key" ON "InboxFile"("programId", "sha256");
