-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "DocumentType" AS ENUM ('component', 'protocol', 'guide', 'document_spec');

-- CreateTable
CREATE TABLE "users" (
    "id" UUID NOT NULL,
    "display_name" TEXT NOT NULL,
    "external_subject" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "documents" (
    "id" VARCHAR(10) NOT NULL,
    "slug" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "document_type" "DocumentType" NOT NULL,
    "content_myst" TEXT NOT NULL DEFAULT '',
    "content_sha256" TEXT NOT NULL DEFAULT '',
    "current_version_number" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "documents_pkey" PRIMARY KEY ("id")
);

ALTER TABLE "documents" ADD CONSTRAINT "documents_id_format_check"
  CHECK ("id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$');

-- CreateTable
CREATE TABLE "document_comments" (
    "id" UUID NOT NULL,
    "document_id" VARCHAR(10) NOT NULL,
    "body" TEXT NOT NULL,
    "disposition" TEXT NOT NULL DEFAULT 'open',
    "disposition_changed_by" UUID,
    "disposition_changed_at" TIMESTAMP(3),
    "anchor_health" TEXT NOT NULL DEFAULT 'attached',
    "original_anchor" JSONB NOT NULL,
    "current_anchor" JSONB NOT NULL,
    "last_reconciled_revision" INTEGER NOT NULL,
    "failed_reconciliation_revision" INTEGER,
    "anchor_failure_code" TEXT,
    "anchor_confidence" DOUBLE PRECISION,
    "anchor_algorithm_version" INTEGER NOT NULL DEFAULT 1,
    "candidate_anchors" JSONB NOT NULL DEFAULT '[]',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "row_version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "document_comments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_comment_events" (
    "id" UUID NOT NULL,
    "comment_id" UUID NOT NULL,
    "document_id" VARCHAR(10) NOT NULL,
    "event_type" TEXT NOT NULL,
    "from_disposition" TEXT,
    "to_disposition" TEXT,
    "from_anchor" JSONB,
    "to_anchor" JSONB,
    "revision_number" INTEGER NOT NULL,
    "actor_id" UUID,
    "metadata" JSONB,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_comment_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_revisions" (
    "id" UUID NOT NULL,
    "document_id" VARCHAR(10) NOT NULL,
    "revision_number" INTEGER NOT NULL,
    "parent_revision_number" INTEGER,
    "patch" JSONB NOT NULL,
    "patch_format_version" INTEGER NOT NULL DEFAULT 1,
    "parent_content_sha256" TEXT NOT NULL,
    "content_sha256" TEXT NOT NULL,
    "title_changed" BOOLEAN NOT NULL DEFAULT false,
    "previous_title" TEXT,
    "new_title" TEXT,
    "lines_added" INTEGER NOT NULL DEFAULT 0,
    "lines_deleted" INTEGER NOT NULL DEFAULT 0,
    "change_summary" TEXT,
    "edit_base_revision_number" INTEGER NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "change_proposal_id" UUID,

    CONSTRAINT "document_revisions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "document_change_proposals" (
    "id" UUID NOT NULL,
    "document_id" VARCHAR(10) NOT NULL,
    "base_revision_number" INTEGER NOT NULL,
    "base_content_sha256" TEXT NOT NULL,
    "proposed_content_sha256" TEXT NOT NULL,
    "patch" JSONB NOT NULL,
    "patch_format_version" INTEGER NOT NULL DEFAULT 1,
    "base_title" TEXT NOT NULL,
    "proposed_title" TEXT NOT NULL,
    "summary" TEXT,
    "lines_added" INTEGER NOT NULL DEFAULT 0,
    "lines_deleted" INTEGER NOT NULL DEFAULT 0,
    "hunk_count" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closed_by" UUID,
    "closed_at" TIMESTAMP(3),
    "applied_revision_number" INTEGER,
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "submitted_via" TEXT NOT NULL DEFAULT 'web',
    "mcp_client_grant_id" UUID,

    CONSTRAINT "document_change_proposals_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "editorial_guides" (
    "id" UUID NOT NULL,
    "title" TEXT NOT NULL,
    "current_version" INTEGER NOT NULL DEFAULT 1,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "deleted_at" TIMESTAMP(3),

    CONSTRAINT "editorial_guides_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "editorial_guide_versions" (
    "id" UUID NOT NULL,
    "guide_id" UUID NOT NULL,
    "version_number" INTEGER NOT NULL,
    "content_myst" TEXT NOT NULL,
    "content_sha256" TEXT NOT NULL,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "editorial_guide_versions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "editorial_tasks" (
    "id" UUID NOT NULL,
    "public_id" TEXT NOT NULL,
    "subject" TEXT NOT NULL,
    "instructions" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "document_id" VARCHAR(10) NOT NULL,
    "guide_id" UUID NOT NULL,
    "guide_version" INTEGER NOT NULL,
    "assigned_to" UUID NOT NULL,
    "created_by" UUID NOT NULL,
    "proposal_id" UUID,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "row_version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "editorial_tasks_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "editorial_task_links" (
    "id" UUID NOT NULL,
    "task_id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "invalidated_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "editorial_task_links_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mcp_oauth_clients" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "redirect_uris" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "mcp_oauth_clients_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "mcp_client_grants" (
    "id" UUID NOT NULL,
    "user_id" UUID NOT NULL,
    "client_id" TEXT NOT NULL,
    "client_name" TEXT NOT NULL,
    "scopes" JSONB NOT NULL,
    "resource" TEXT NOT NULL,
    "authorized_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "mcp_client_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "oauth_authorization_codes" (
    "id" UUID NOT NULL,
    "code_hash" TEXT NOT NULL,
    "user_id" UUID NOT NULL,
    "client_id" TEXT NOT NULL,
    "grant_id" UUID NOT NULL,
    "redirect_uri" TEXT NOT NULL,
    "scopes" JSONB NOT NULL,
    "resource" TEXT NOT NULL,
    "code_challenge" TEXT NOT NULL,
    "code_challenge_method" TEXT NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "used_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "oauth_authorization_codes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "oauth_access_tokens" (
    "id" UUID NOT NULL,
    "token_hash" TEXT NOT NULL,
    "grant_id" UUID NOT NULL,
    "resource" TEXT NOT NULL,
    "scopes" JSONB NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "oauth_access_tokens_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "change_proposal_review_drafts" (
    "proposal_id" UUID NOT NULL,
    "review_base_revision_number" INTEGER NOT NULL,
    "review_base_content_sha256" TEXT NOT NULL,
    "draft_content_sha256" TEXT NOT NULL,
    "draft_patch" JSONB NOT NULL,
    "draft_patch_format_version" INTEGER NOT NULL DEFAULT 1,
    "review_base_title" TEXT NOT NULL,
    "draft_title" TEXT NOT NULL,
    "hunk_dispositions" JSONB NOT NULL,
    "collision_resolutions" JSONB NOT NULL,
    "reviewer_edits" JSONB NOT NULL DEFAULT '[]',
    "reviewed_by" UUID NOT NULL,
    "started_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    "row_version" INTEGER NOT NULL DEFAULT 1,

    CONSTRAINT "change_proposal_review_drafts_pkey" PRIMARY KEY ("proposal_id")
);

-- CreateTable
CREATE TABLE "document_versions" (
    "id" UUID NOT NULL,
    "document_id" VARCHAR(10) NOT NULL,
    "version_number" INTEGER NOT NULL,
    "content_myst" TEXT NOT NULL,
    "content_sha256" TEXT NOT NULL,
    "change_summary" TEXT,
    "created_by" UUID NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_external_subject_key" ON "users"("external_subject");

-- CreateIndex
CREATE UNIQUE INDEX "documents_slug_key" ON "documents"("slug");

-- CreateIndex
CREATE INDEX "document_comments_document_id_disposition_created_at_idx" ON "document_comments"("document_id", "disposition", "created_at");

-- CreateIndex
CREATE INDEX "document_comments_document_id_anchor_health_idx" ON "document_comments"("document_id", "anchor_health");

-- CreateIndex
CREATE INDEX "document_comment_events_document_id_created_at_idx" ON "document_comment_events"("document_id", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "document_revisions_change_proposal_id_key" ON "document_revisions"("change_proposal_id");

-- CreateIndex
CREATE INDEX "document_revisions_document_id_revision_number_idx" ON "document_revisions"("document_id", "revision_number" DESC);

-- CreateIndex
CREATE UNIQUE INDEX "document_revisions_document_id_revision_number_key" ON "document_revisions"("document_id", "revision_number");

-- CreateIndex
CREATE INDEX "document_change_proposals_document_id_status_created_at_idx" ON "document_change_proposals"("document_id", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "document_change_proposals_document_id_applied_revision_numb_key" ON "document_change_proposals"("document_id", "applied_revision_number");

-- CreateIndex
CREATE UNIQUE INDEX "editorial_guide_versions_guide_id_version_number_key" ON "editorial_guide_versions"("guide_id", "version_number");

-- CreateIndex
CREATE UNIQUE INDEX "editorial_tasks_public_id_key" ON "editorial_tasks"("public_id");

-- CreateIndex
CREATE UNIQUE INDEX "editorial_tasks_proposal_id_key" ON "editorial_tasks"("proposal_id");

-- CreateIndex
CREATE INDEX "editorial_tasks_assigned_to_status_created_at_idx" ON "editorial_tasks"("assigned_to", "status", "created_at");

-- CreateIndex
CREATE UNIQUE INDEX "editorial_task_links_token_hash_key" ON "editorial_task_links"("token_hash");

-- CreateIndex
CREATE INDEX "editorial_task_links_task_id_created_at_idx" ON "editorial_task_links"("task_id", "created_at");

-- CreateIndex
CREATE INDEX "mcp_client_grants_user_id_revoked_at_idx" ON "mcp_client_grants"("user_id", "revoked_at");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_authorization_codes_code_hash_key" ON "oauth_authorization_codes"("code_hash");

-- CreateIndex
CREATE UNIQUE INDEX "oauth_access_tokens_token_hash_key" ON "oauth_access_tokens"("token_hash");

-- CreateIndex
CREATE INDEX "oauth_access_tokens_grant_id_expires_at_idx" ON "oauth_access_tokens"("grant_id", "expires_at");

-- CreateIndex
CREATE INDEX "document_versions_document_id_idx" ON "document_versions"("document_id");

-- CreateIndex
CREATE UNIQUE INDEX "document_versions_document_id_version_number_key" ON "document_versions"("document_id", "version_number");

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_comments" ADD CONSTRAINT "document_comments_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_comments" ADD CONSTRAINT "document_comments_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_comments" ADD CONSTRAINT "document_comments_disposition_changed_by_fkey" FOREIGN KEY ("disposition_changed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_comment_events" ADD CONSTRAINT "document_comment_events_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "document_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_comment_events" ADD CONSTRAINT "document_comment_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_revisions" ADD CONSTRAINT "document_revisions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_revisions" ADD CONSTRAINT "document_revisions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_revisions" ADD CONSTRAINT "document_revisions_change_proposal_id_fkey" FOREIGN KEY ("change_proposal_id") REFERENCES "document_change_proposals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_change_proposals" ADD CONSTRAINT "document_change_proposals_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_change_proposals" ADD CONSTRAINT "document_change_proposals_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_change_proposals" ADD CONSTRAINT "document_change_proposals_closed_by_fkey" FOREIGN KEY ("closed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_change_proposals" ADD CONSTRAINT "document_change_proposals_mcp_client_grant_id_fkey" FOREIGN KEY ("mcp_client_grant_id") REFERENCES "mcp_client_grants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_guides" ADD CONSTRAINT "editorial_guides_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_guide_versions" ADD CONSTRAINT "editorial_guide_versions_guide_id_fkey" FOREIGN KEY ("guide_id") REFERENCES "editorial_guides"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_guide_versions" ADD CONSTRAINT "editorial_guide_versions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_tasks" ADD CONSTRAINT "editorial_tasks_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_tasks" ADD CONSTRAINT "editorial_tasks_guide_id_fkey" FOREIGN KEY ("guide_id") REFERENCES "editorial_guides"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_tasks" ADD CONSTRAINT "editorial_tasks_assigned_to_fkey" FOREIGN KEY ("assigned_to") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_tasks" ADD CONSTRAINT "editorial_tasks_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_tasks" ADD CONSTRAINT "editorial_tasks_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "document_change_proposals"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "editorial_task_links" ADD CONSTRAINT "editorial_task_links_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "editorial_tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_client_grants" ADD CONSTRAINT "mcp_client_grants_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "mcp_client_grants" ADD CONSTRAINT "mcp_client_grants_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "mcp_oauth_clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_client_id_fkey" FOREIGN KEY ("client_id") REFERENCES "mcp_oauth_clients"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_authorization_codes" ADD CONSTRAINT "oauth_authorization_codes_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "mcp_client_grants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "oauth_access_tokens" ADD CONSTRAINT "oauth_access_tokens_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "mcp_client_grants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_proposal_review_drafts" ADD CONSTRAINT "change_proposal_review_drafts_proposal_id_fkey" FOREIGN KEY ("proposal_id") REFERENCES "document_change_proposals"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "change_proposal_review_drafts" ADD CONSTRAINT "change_proposal_review_drafts_reviewed_by_fkey" FOREIGN KEY ("reviewed_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_versions" ADD CONSTRAINT "document_versions_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
