-- CreateTable
CREATE TABLE "CaidoSync" (
    "programId" TEXT NOT NULL PRIMARY KEY,
    "cursor" TEXT,
    "watch" BOOLEAN NOT NULL DEFAULT false,
    "imported" INTEGER NOT NULL DEFAULT 0,
    "lastSyncAt" DATETIME,
    "lastError" TEXT,
    CONSTRAINT "CaidoSync_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
