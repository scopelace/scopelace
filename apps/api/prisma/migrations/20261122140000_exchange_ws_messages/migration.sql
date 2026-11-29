-- WebSocket frames stored with an upgrade request (0 for plain HTTP).
ALTER TABLE "Exchange" ADD COLUMN "wsMessages" INTEGER NOT NULL DEFAULT 0;
