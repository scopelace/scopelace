-- Watch rules shared through a team file or folder keep who wrote them.
ALTER TABLE "WatchRule" ADD COLUMN "author" TEXT;
