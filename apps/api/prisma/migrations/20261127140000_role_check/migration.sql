-- Coverage by role: one recorded result per endpoint, test user and environment.
CREATE TABLE "RoleCheck" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "programId" TEXT NOT NULL,
    "endpointId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "environment" TEXT NOT NULL DEFAULT '',
    "status" TEXT NOT NULL,
    "note" TEXT,
    "recordedBy" TEXT,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "RoleCheck_programId_fkey" FOREIGN KEY ("programId") REFERENCES "Program" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "RoleCheck_endpointId_fkey" FOREIGN KEY ("endpointId") REFERENCES "Endpoint" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "RoleCheck_endpointId_role_environment_key" ON "RoleCheck"("endpointId", "role", "environment");
CREATE INDEX "RoleCheck_programId_idx" ON "RoleCheck"("programId");
