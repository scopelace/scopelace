-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_InboxState" (
    "programId" TEXT NOT NULL PRIMARY KEY,
    "watch" BOOLEAN NOT NULL DEFAULT true,
    "imported" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "lastScanAt" DATETIME,
    "lastError" TEXT,
    CONSTRAINT "InboxState_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_InboxState" ("failed", "imported", "lastError", "lastScanAt", "programId", "watch") SELECT "failed", "imported", "lastError", "lastScanAt", "programId", "watch" FROM "InboxState";
DROP TABLE "InboxState";
ALTER TABLE "new_InboxState" RENAME TO "InboxState";
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
