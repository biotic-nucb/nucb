ALTER TYPE "AssetCreatedVia" ADD VALUE 'workspace';

-- AlterTable
ALTER TABLE "document_comments" ADD COLUMN     "via_draft_link" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "draft_document_candidates" ADD COLUMN     "editor_provenance" JSONB;

-- AlterTable
ALTER TABLE "draft_document_revisions" ADD COLUMN     "editor_provenance" JSONB;

-- AlterTable
ALTER TABLE "draft_preview_comments" ADD COLUMN     "via_draft_link" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "draft_workspace_grants" (
    "id" UUID NOT NULL,
    "draft_id" VARCHAR(16) NOT NULL,
    "assigned_to" UUID NOT NULL,
    "issued_by" UUID NOT NULL,
    "mcp_client_grant_id" UUID,
    "secret_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revoked_at" TIMESTAMP(3),

    CONSTRAINT "draft_workspace_grants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "draft_workspace_sessions" (
    "id" UUID NOT NULL,
    "grant_id" UUID NOT NULL,
    "secret_hash" CHAR(64) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "draft_workspace_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "draft_workspace_grants_secret_hash_key" ON "draft_workspace_grants"("secret_hash");

-- CreateIndex
CREATE INDEX "draft_workspace_grants_draft_id_revoked_at_idx" ON "draft_workspace_grants"("draft_id", "revoked_at");

-- CreateIndex
CREATE UNIQUE INDEX "draft_workspace_sessions_secret_hash_key" ON "draft_workspace_sessions"("secret_hash");

-- CreateIndex
CREATE INDEX "draft_workspace_sessions_expires_at_idx" ON "draft_workspace_sessions"("expires_at");

-- AddForeignKey
ALTER TABLE "draft_workspace_grants" ADD CONSTRAINT "draft_workspace_grants_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "draft_workspace_sessions" ADD CONSTRAINT "draft_workspace_sessions_grant_id_fkey" FOREIGN KEY ("grant_id") REFERENCES "draft_workspace_grants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

