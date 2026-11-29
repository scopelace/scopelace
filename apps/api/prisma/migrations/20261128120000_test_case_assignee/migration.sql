-- Test cases can be assigned to a tester (team name).
ALTER TABLE "TestCase" ADD COLUMN "assignee" TEXT;
ALTER TABLE "TestCase" ADD COLUMN "assignedAt" DATETIME;
