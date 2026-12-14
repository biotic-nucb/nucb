-- PRD-010 replaces the prototype's public identity and editorial staging model.
ALTER TABLE "document_comments" DROP CONSTRAINT "document_comments_document_id_fkey";
ALTER TABLE "document_revisions" DROP CONSTRAINT "document_revisions_document_id_fkey";
ALTER TABLE "document_change_proposals" DROP CONSTRAINT "document_change_proposals_document_id_fkey";
ALTER TABLE "editorial_tasks" DROP CONSTRAINT "editorial_tasks_document_id_fkey";
ALTER TABLE "document_versions" DROP CONSTRAINT "document_versions_document_id_fkey";
ALTER TABLE "assets" DROP CONSTRAINT "assets_staging_document_id_fkey";
ALTER TABLE "asset_references" DROP CONSTRAINT "asset_references_document_id_fkey";
ALTER TABLE "asset_references" DROP CONSTRAINT "asset_references_document_id_revision_number_fkey";
ALTER TABLE "asset_references" DROP CONSTRAINT "asset_references_asset_id_fkey";
ALTER TABLE "asset_upload_capabilities" DROP CONSTRAINT "asset_upload_capabilities_asset_id_fkey";
ALTER TABLE "assets" DROP CONSTRAINT "assets_id_format_check";
ALTER TABLE "documents" DROP CONSTRAINT "documents_id_format_check";

ALTER TABLE "documents" ALTER COLUMN "id" TYPE VARCHAR(14);
ALTER TABLE "document_comments" ALTER COLUMN "document_id" TYPE VARCHAR(14);
ALTER TABLE "document_comment_events" ALTER COLUMN "document_id" TYPE VARCHAR(14);
ALTER TABLE "document_revisions" ALTER COLUMN "document_id" TYPE VARCHAR(14);
ALTER TABLE "document_change_proposals" ALTER COLUMN "document_id" TYPE VARCHAR(14);
ALTER TABLE "editorial_tasks" ALTER COLUMN "document_id" TYPE VARCHAR(14);
ALTER TABLE "document_versions" ALTER COLUMN "document_id" TYPE VARCHAR(14);
ALTER TABLE "assets" ALTER COLUMN "staging_document_id" TYPE VARCHAR(14);
ALTER TABLE "asset_references" ALTER COLUMN "document_id" TYPE VARCHAR(14);

-- Existing prototype documents used the same opaque GUID without the `doc_`
-- namespace. Foreign keys are temporarily absent above so the identity and
-- every referencing column can move to the new public form together.
UPDATE "documents"
SET "id" = 'doc_' || "id"
WHERE "id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$';
UPDATE "document_comments"
SET "document_id" = 'doc_' || "document_id"
WHERE "document_id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$';
UPDATE "document_comment_events"
SET "document_id" = 'doc_' || "document_id"
WHERE "document_id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$';
UPDATE "document_revisions"
SET "document_id" = 'doc_' || "document_id"
WHERE "document_id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$';
UPDATE "document_change_proposals"
SET "document_id" = 'doc_' || "document_id"
WHERE "document_id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$';
UPDATE "editorial_tasks"
SET "document_id" = 'doc_' || "document_id"
WHERE "document_id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$';
UPDATE "document_versions"
SET "document_id" = 'doc_' || "document_id"
WHERE "document_id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$';
UPDATE "assets"
SET "staging_document_id" = 'doc_' || "staging_document_id"
WHERE "staging_document_id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$';
UPDATE "asset_references"
SET "document_id" = 'doc_' || "document_id"
WHERE "document_id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$';

ALTER TABLE "assets" ALTER COLUMN "id" TYPE VARCHAR(64);
ALTER TABLE "asset_upload_capabilities" ALTER COLUMN "asset_id" TYPE VARCHAR(64);
ALTER TABLE "asset_references" ALTER COLUMN "asset_id" TYPE VARCHAR(64);

ALTER TABLE "documents" ADD CONSTRAINT "documents_id_format_check"
  CHECK ("id" ~ '^doc_[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$');

ALTER TABLE "document_comments" ADD CONSTRAINT "document_comments_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_revisions" ADD CONSTRAINT "document_revisions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "document_change_proposals" ADD CONSTRAINT "document_change_proposals_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "editorial_tasks" ADD CONSTRAINT "editorial_tasks_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_staging_document_id_fkey" FOREIGN KEY ("staging_document_id") REFERENCES "documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "asset_references" ADD CONSTRAINT "asset_references_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "asset_references" ADD CONSTRAINT "asset_references_document_id_revision_number_fkey" FOREIGN KEY ("document_id", "revision_number") REFERENCES "document_revisions"("document_id", "revision_number") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "asset_references" ADD CONSTRAINT "asset_references_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "asset_upload_capabilities" ADD CONSTRAINT "asset_upload_capabilities_asset_id_fkey" FOREIGN KEY ("asset_id") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "tasks" (
    "id" VARCHAR(15) NOT NULL,
    "instructions" TEXT NOT NULL,
    "permitted_context" JSONB NOT NULL DEFAULT '[]',
    "status" TEXT NOT NULL DEFAULT 'ready',
    "assigned_to" UUID NOT NULL,
    "created_by" UUID NOT NULL,
    "mcp_client_grant_id" UUID,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "bearer_hash" CHAR(64),
    "bearer_expires_at" TIMESTAMP(3),
    "commit_idempotency_key" TEXT,
    "commit_input_hash" CHAR(64),
    "commit_result" JSONB,
    "terminal_reason" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "tasks_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_document_targets" (
    "id" UUID NOT NULL,
    "task_id" VARCHAR(15) NOT NULL,
    "doc_guid" VARCHAR(14) NOT NULL,
    "operation" TEXT NOT NULL,
    "base_version" INTEGER,
    "base_sha256" CHAR(64),
    CONSTRAINT "task_document_targets_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "task_document_candidates" (
    "id" UUID NOT NULL,
    "task_id" VARCHAR(15) NOT NULL,
    "target_id" UUID NOT NULL,
    "doc_guid" VARCHAR(14) NOT NULL,
    "operation" TEXT NOT NULL,
    "base_version" INTEGER,
    "base_sha256" CHAR(64),
    "content_myst" TEXT NOT NULL,
    "content_sha256" CHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "task_document_candidates_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "proposal_drafts" (
    "id" VARCHAR(16) NOT NULL,
    "operation" TEXT NOT NULL,
    "doc_guid" VARCHAR(14) NOT NULL,
    "base_version" INTEGER,
    "base_sha256" CHAR(64),
    "status" TEXT NOT NULL DEFAULT 'open',
    "created_by" UUID NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "commit_idempotency_key" TEXT,
    "commit_input_hash" CHAR(64),
    "commit_result" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "proposal_drafts_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "draft_document_candidates" (
    "id" UUID NOT NULL,
    "draft_id" VARCHAR(16) NOT NULL,
    "content_myst" TEXT NOT NULL,
    "content_sha256" CHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "draft_document_candidates_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "assets"
    ADD COLUMN "canonical_name" TEXT,
    ADD COLUMN "short_sha" TEXT,
    ADD COLUMN "extension" TEXT,
    ADD COLUMN "protocol_task_id" VARCHAR(15),
    ADD COLUMN "proposal_draft_id" VARCHAR(16);

ALTER TABLE "document_change_proposals"
    ADD COLUMN "operation" TEXT NOT NULL DEFAULT 'update',
    ADD COLUMN "candidate_content_myst" TEXT,
    ADD COLUMN "integration_status" TEXT NOT NULL DEFAULT 'current',
    ADD COLUMN "task_id" VARCHAR(15),
    ADD COLUMN "proposal_draft_id" VARCHAR(16);

CREATE UNIQUE INDEX "tasks_bearer_hash_key" ON "tasks"("bearer_hash");
CREATE INDEX "tasks_assigned_to_status_expires_at_idx" ON "tasks"("assigned_to", "status", "expires_at");
CREATE UNIQUE INDEX "task_document_targets_task_id_doc_guid_key" ON "task_document_targets"("task_id", "doc_guid");
CREATE UNIQUE INDEX "task_document_candidates_target_id_key" ON "task_document_candidates"("target_id");
CREATE UNIQUE INDEX "task_document_candidates_task_id_doc_guid_key" ON "task_document_candidates"("task_id", "doc_guid");
CREATE INDEX "proposal_drafts_created_by_status_expires_at_idx" ON "proposal_drafts"("created_by", "status", "expires_at");
CREATE UNIQUE INDEX "draft_document_candidates_draft_id_key" ON "draft_document_candidates"("draft_id");
CREATE UNIQUE INDEX "assets_canonical_name_key" ON "assets"("canonical_name");
CREATE UNIQUE INDEX "document_change_proposals_proposal_draft_id_key" ON "document_change_proposals"("proposal_draft_id");

ALTER TABLE "tasks" ADD CONSTRAINT "tasks_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "tasks" ADD CONSTRAINT "tasks_mcp_client_grant_id_fkey" FOREIGN KEY ("mcp_client_grant_id") REFERENCES "mcp_client_grants"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "task_document_targets" ADD CONSTRAINT "task_document_targets_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_document_candidates" ADD CONSTRAINT "task_document_candidates_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "task_document_candidates" ADD CONSTRAINT "task_document_candidates_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "task_document_targets"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "proposal_drafts" ADD CONSTRAINT "proposal_drafts_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "draft_document_candidates" ADD CONSTRAINT "draft_document_candidates_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "proposal_drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_protocol_task_id_fkey" FOREIGN KEY ("protocol_task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_proposal_draft_id_fkey" FOREIGN KEY ("proposal_draft_id") REFERENCES "proposal_drafts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "document_change_proposals" ADD CONSTRAINT "document_change_proposals_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "document_change_proposals" ADD CONSTRAINT "document_change_proposals_proposal_draft_id_fkey" FOREIGN KEY ("proposal_draft_id") REFERENCES "proposal_drafts"("id") ON DELETE SET NULL ON UPDATE CASCADE;
