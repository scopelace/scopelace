-- The documented answer schema per status (OpenAPI), to check stored answers against.
ALTER TABLE "DeclaredEndpoint" ADD COLUMN "contract" JSONB;
