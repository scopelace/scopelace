-- Work merged from a teammate's file keeps their handle.
ALTER TABLE "Hypothesis" ADD COLUMN "author" TEXT;
ALTER TABLE "JournalEntry" ADD COLUMN "author" TEXT;
