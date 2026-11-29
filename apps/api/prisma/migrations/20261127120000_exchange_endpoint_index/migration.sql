-- Latest requests of one endpoint, and the requests of one import, without a full scan.
CREATE INDEX "Exchange_endpointId_startedAt_idx" ON "Exchange"("endpointId", "startedAt");
CREATE INDEX "Exchange_importRunId_idx" ON "Exchange"("importRunId");
