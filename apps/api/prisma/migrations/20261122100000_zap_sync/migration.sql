-- CreateTable
CREATE TABLE "ZapSync" (
    "programId" TEXT NOT NULL PRIMARY KEY,
    "lastId" INTEGER NOT NULL DEFAULT 0,
    "watch" BOOLEAN NOT NULL DEFAULT false,
    "imported" INTEGER NOT NULL DEFAULT 0,
    "lastSyncAt" DATETIME,
    "lastError" TEXT,
    CONSTRAINT "ZapSync_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
