CREATE TYPE "AssetStatus" AS ENUM ('uploading', 'ready', 'failed');
CREATE TYPE "AssetCreatedVia" AS ENUM ('web', 'mcp');
CREATE TYPE "AssetReferenceKind" AS ENUM ('revision', 'proposal');

CREATE TABLE "assets" (
  "id" VARCHAR(16) PRIMARY KEY,
  "status" "AssetStatus" NOT NULL DEFAULT 'uploading',
  "original_filename" TEXT NOT NULL,
  "safe_filename" TEXT NOT NULL,
  "media_type" TEXT,
  "byte_size" INTEGER,
  "sha256" TEXT,
  "width" INTEGER,
  "height" INTEGER,
  "object_key" TEXT UNIQUE,
  "preview_media_type" TEXT,
  "preview_byte_size" INTEGER,
  "preview_sha256" TEXT,
  "preview_width" INTEGER,
  "preview_height" INTEGER,
  "preview_object_key" TEXT UNIQUE,
  "created_by" UUID NOT NULL REFERENCES "users"("id"),
  "created_via" "AssetCreatedVia" NOT NULL,
  "mcp_client_grant_id" UUID REFERENCES "mcp_client_grants"("id"),
  "staging_document_id" VARCHAR(10) REFERENCES "documents"("id"),
  "staging_task_id" VARCHAR(15) REFERENCES "editorial_tasks"("id"),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "ready_at" TIMESTAMP(3),
  "failed_at" TIMESTAMP(3),
  "failure_code" VARCHAR(80),
  CONSTRAINT "assets_id_format_check" CHECK ("id" ~ '^asset_[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$')
);

CREATE TABLE "asset_references" (
  "id" UUID PRIMARY KEY,
  "asset_id" VARCHAR(16) NOT NULL REFERENCES "assets"("id"),
  "document_id" VARCHAR(10) NOT NULL REFERENCES "documents"("id"),
  "revision_number" INTEGER,
  "proposal_id" VARCHAR(19) REFERENCES "document_change_proposals"("id"),
  "reference_kind" "AssetReferenceKind" NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "asset_reference_shape_check" CHECK (
    ("reference_kind" = 'revision' AND "revision_number" IS NOT NULL AND "proposal_id" IS NULL) OR
    ("reference_kind" = 'proposal' AND "revision_number" IS NULL AND "proposal_id" IS NOT NULL)
  ),
  CONSTRAINT "asset_reference_revision_fk" FOREIGN KEY ("document_id", "revision_number")
    REFERENCES "document_revisions"("document_id", "revision_number")
);

CREATE UNIQUE INDEX "asset_references_document_id_revision_number_asset_id_key"
  ON "asset_references"("document_id", "revision_number", "asset_id");
CREATE UNIQUE INDEX "asset_references_proposal_id_asset_id_key"
  ON "asset_references"("proposal_id", "asset_id");
CREATE INDEX "assets_created_by_status_created_at_idx" ON "assets"("created_by", "status", "created_at");
CREATE INDEX "assets_staging_document_id_idx" ON "assets"("staging_document_id");
CREATE INDEX "assets_staging_task_id_idx" ON "assets"("staging_task_id");
CREATE INDEX "asset_references_asset_id_idx" ON "asset_references"("asset_id");
CREATE INDEX "asset_references_document_id_revision_number_idx" ON "asset_references"("document_id", "revision_number");
