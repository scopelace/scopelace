-- Keys are either for the browser/Burp/ZAP extensions ("ingest") or for the command-line tool ("automation").
ALTER TABLE "IngestToken" ADD COLUMN "kind" TEXT NOT NULL DEFAULT 'ingest';
