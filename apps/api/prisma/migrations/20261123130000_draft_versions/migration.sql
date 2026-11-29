-- CreateTable
-- Earlier saved versions of a report or submission text (the last 30 per draft), to compare and restore.
CREATE TABLE "ReportDraftVersion" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "programId" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT NOT NULL,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "ReportDraftVersion_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateIndex
CREATE INDEX "ReportDraftVersion_programId_key_platform_createdAt_idx" ON "ReportDraftVersion"("programId", "key", "platform", "createdAt");
