-- Existing documents were already public.
ALTER TABLE "documents" ADD COLUMN "is_public" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "documents" ALTER COLUMN "is_public" SET DEFAULT false;
