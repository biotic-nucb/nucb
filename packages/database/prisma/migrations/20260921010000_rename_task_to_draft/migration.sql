-- Users call an AI-agent's work a "draft", so Tasks become Drafts everywhere,
-- including their IDs (task_… → draft_…). The browser editor's short-lived
-- Proposal Drafts give up the name and become Proposal Edits (draft_… → edit_…).

-- 1. Proposal Drafts → Proposal Edits. This frees the draft_document_candidates name.
ALTER TABLE "proposal_drafts" RENAME TO "proposal_edits";
ALTER TABLE "proposal_edits" RENAME CONSTRAINT "proposal_drafts_pkey" TO "proposal_edits_pkey";
ALTER TABLE "proposal_edits" RENAME CONSTRAINT "proposal_drafts_created_by_fkey" TO "proposal_edits_created_by_fkey";
ALTER INDEX "proposal_drafts_created_by_status_expires_at_idx" RENAME TO "proposal_edits_created_by_status_expires_at_idx";

ALTER TABLE "draft_document_candidates" RENAME TO "edit_document_candidates";
ALTER TABLE "edit_document_candidates" RENAME COLUMN "draft_id" TO "edit_id";
ALTER TABLE "edit_document_candidates" RENAME CONSTRAINT "draft_document_candidates_pkey" TO "edit_document_candidates_pkey";
ALTER TABLE "edit_document_candidates" RENAME CONSTRAINT "draft_document_candidates_draft_id_fkey" TO "edit_document_candidates_edit_id_fkey";
ALTER INDEX "draft_document_candidates_draft_id_key" RENAME TO "edit_document_candidates_edit_id_key";

ALTER TABLE "assets" RENAME COLUMN "proposal_draft_id" TO "proposal_edit_id";
ALTER TABLE "assets" RENAME CONSTRAINT "assets_proposal_draft_id_fkey" TO "assets_proposal_edit_id_fkey";
ALTER INDEX "assets_proposal_draft_id_sha256_key" RENAME TO "assets_proposal_edit_id_sha256_key";

ALTER TABLE "document_change_proposals" RENAME COLUMN "proposal_draft_id" TO "proposal_edit_id";
ALTER TABLE "document_change_proposals" RENAME CONSTRAINT "document_change_proposals_proposal_draft_id_fkey" TO "document_change_proposals_proposal_edit_id_fkey";
ALTER INDEX "document_change_proposals_proposal_draft_id_key" RENAME TO "document_change_proposals_proposal_edit_id_key";

-- Foreign keys cascade on update, so children follow the new IDs.
UPDATE "proposal_edits" SET "id" = 'edit_' || substr("id", 7) WHERE "id" LIKE 'draft\_%';
UPDATE "proposal_edits" SET "commit_result" = replace("commit_result"::text, '"draft_', '"edit_')::jsonb WHERE "commit_result" IS NOT NULL;

-- 2. Tasks → Drafts.
ALTER TABLE "tasks" RENAME TO "drafts";
ALTER TABLE "drafts" RENAME CONSTRAINT "tasks_pkey" TO "drafts_pkey";
ALTER TABLE "drafts" RENAME CONSTRAINT "tasks_assigned_to_fkey" TO "drafts_assigned_to_fkey";
ALTER TABLE "drafts" RENAME CONSTRAINT "tasks_created_by_fkey" TO "drafts_created_by_fkey";
ALTER TABLE "drafts" RENAME CONSTRAINT "tasks_approved_by_fkey" TO "drafts_approved_by_fkey";
ALTER TABLE "drafts" RENAME CONSTRAINT "tasks_mcp_client_grant_id_fkey" TO "drafts_mcp_client_grant_id_fkey";
ALTER INDEX "tasks_bearer_hash_key" RENAME TO "drafts_bearer_hash_key";
ALTER INDEX "tasks_assigned_to_status_expires_at_idx" RENAME TO "drafts_assigned_to_status_expires_at_idx";

ALTER TABLE "task_document_targets" RENAME TO "draft_document_targets";
ALTER TABLE "draft_document_targets" RENAME COLUMN "task_id" TO "draft_id";
ALTER TABLE "draft_document_targets" RENAME CONSTRAINT "task_document_targets_pkey" TO "draft_document_targets_pkey";
ALTER TABLE "draft_document_targets" RENAME CONSTRAINT "task_document_targets_task_id_fkey" TO "draft_document_targets_draft_id_fkey";
ALTER INDEX "task_document_targets_task_id_doc_guid_key" RENAME TO "draft_document_targets_draft_id_doc_guid_key";

ALTER TABLE "task_document_candidates" RENAME TO "draft_document_candidates";
ALTER TABLE "draft_document_candidates" RENAME COLUMN "task_id" TO "draft_id";
ALTER TABLE "draft_document_candidates" RENAME CONSTRAINT "task_document_candidates_pkey" TO "draft_document_candidates_pkey";
ALTER TABLE "draft_document_candidates" RENAME CONSTRAINT "task_document_candidates_task_id_fkey" TO "draft_document_candidates_draft_id_fkey";
ALTER TABLE "draft_document_candidates" RENAME CONSTRAINT "task_document_candidates_target_id_fkey" TO "draft_document_candidates_target_id_fkey";
ALTER TABLE "draft_document_candidates" RENAME CONSTRAINT "task_document_candidates_last_editor_user_id_fkey" TO "draft_document_candidates_last_editor_user_id_fkey";
ALTER INDEX "task_document_candidates_target_id_key" RENAME TO "draft_document_candidates_target_id_key";

ALTER TABLE "task_document_revisions" RENAME TO "draft_document_revisions";
ALTER TABLE "draft_document_revisions" RENAME COLUMN "task_id" TO "draft_id";
ALTER TABLE "draft_document_revisions" RENAME CONSTRAINT "task_document_revisions_pkey" TO "draft_document_revisions_pkey";
ALTER TABLE "draft_document_revisions" RENAME CONSTRAINT "task_document_revisions_task_id_fkey" TO "draft_document_revisions_draft_id_fkey";
ALTER TABLE "draft_document_revisions" RENAME CONSTRAINT "task_document_revisions_target_id_fkey" TO "draft_document_revisions_target_id_fkey";
ALTER INDEX "task_document_revisions_target_id_revision_key" RENAME TO "draft_document_revisions_target_id_revision_key";

ALTER TABLE "task_preview_comments" RENAME TO "draft_preview_comments";
ALTER TABLE "draft_preview_comments" RENAME COLUMN "task_id" TO "draft_id";
ALTER TABLE "draft_preview_comments" RENAME CONSTRAINT "task_preview_comments_pkey" TO "draft_preview_comments_pkey";
ALTER TABLE "draft_preview_comments" RENAME CONSTRAINT "task_preview_comments_task_id_fkey" TO "draft_preview_comments_draft_id_fkey";
ALTER TABLE "draft_preview_comments" RENAME CONSTRAINT "task_preview_comments_target_id_fkey" TO "draft_preview_comments_target_id_fkey";
ALTER TABLE "draft_preview_comments" RENAME CONSTRAINT "task_preview_comments_created_by_fkey" TO "draft_preview_comments_created_by_fkey";
ALTER TABLE "draft_preview_comments" RENAME CONSTRAINT "task_preview_comments_disposition_changed_by_fkey" TO "draft_preview_comments_disposition_changed_by_fkey";
ALTER INDEX "task_preview_comments_task_id_target_id_disposition_created_at_" RENAME TO "draft_preview_comments_draft_id_target_id_disposition_created_a";
ALTER INDEX "task_preview_comments_task_id_feedback_sequence_idx" RENAME TO "draft_preview_comments_draft_id_feedback_sequence_idx";

ALTER TABLE "task_preview_comment_events" RENAME TO "draft_preview_comment_events";
ALTER TABLE "draft_preview_comment_events" RENAME COLUMN "task_id" TO "draft_id";
ALTER TABLE "draft_preview_comment_events" RENAME CONSTRAINT "task_preview_comment_events_pkey" TO "draft_preview_comment_events_pkey";
ALTER TABLE "draft_preview_comment_events" RENAME CONSTRAINT "task_preview_comment_events_task_id_fkey" TO "draft_preview_comment_events_draft_id_fkey";
ALTER TABLE "draft_preview_comment_events" RENAME CONSTRAINT "task_preview_comment_events_comment_id_fkey" TO "draft_preview_comment_events_comment_id_fkey";
ALTER TABLE "draft_preview_comment_events" RENAME CONSTRAINT "task_preview_comment_events_actor_id_fkey" TO "draft_preview_comment_events_actor_id_fkey";
ALTER INDEX "task_preview_comment_events_task_id_feedback_sequence_key" RENAME TO "draft_preview_comment_events_draft_id_feedback_sequence_key";
ALTER INDEX "task_preview_comment_events_comment_id_created_at_idx" RENAME TO "draft_preview_comment_events_comment_id_created_at_idx";

ALTER TABLE "editorial_tasks" RENAME TO "editorial_drafts";
ALTER TABLE "editorial_drafts" RENAME CONSTRAINT "editorial_tasks_pkey" TO "editorial_drafts_pkey";
ALTER TABLE "editorial_drafts" RENAME CONSTRAINT "editorial_tasks_guide_id_fkey" TO "editorial_drafts_guide_id_fkey";
ALTER TABLE "editorial_drafts" RENAME CONSTRAINT "editorial_tasks_assigned_to_fkey" TO "editorial_drafts_assigned_to_fkey";
ALTER TABLE "editorial_drafts" RENAME CONSTRAINT "editorial_tasks_created_by_fkey" TO "editorial_drafts_created_by_fkey";
ALTER TABLE "editorial_drafts" RENAME CONSTRAINT "editorial_tasks_proposal_id_fkey" TO "editorial_drafts_proposal_id_fkey";
ALTER TABLE "editorial_drafts" RENAME CONSTRAINT "editorial_tasks_document_id_fkey" TO "editorial_drafts_document_id_fkey";
ALTER TABLE "editorial_drafts" DROP CONSTRAINT "editorial_tasks_id_format_check";
ALTER INDEX "editorial_tasks_assigned_to_status_created_at_idx" RENAME TO "editorial_drafts_assigned_to_status_created_at_idx";
ALTER INDEX "editorial_tasks_proposal_id_key" RENAME TO "editorial_drafts_proposal_id_key";

ALTER TABLE "editorial_task_links" RENAME TO "editorial_draft_links";
ALTER TABLE "editorial_draft_links" RENAME COLUMN "task_id" TO "draft_id";
ALTER TABLE "editorial_draft_links" RENAME CONSTRAINT "editorial_task_links_pkey" TO "editorial_draft_links_pkey";
ALTER TABLE "editorial_draft_links" RENAME CONSTRAINT "editorial_task_links_task_id_fkey" TO "editorial_draft_links_draft_id_fkey";
ALTER INDEX "editorial_task_links_token_hash_key" RENAME TO "editorial_draft_links_token_hash_key";
ALTER INDEX "editorial_task_links_task_id_created_at_idx" RENAME TO "editorial_draft_links_draft_id_created_at_idx";

ALTER TABLE "editorial_workspaces" RENAME COLUMN "task_id" TO "draft_id";
ALTER TABLE "editorial_workspaces" RENAME CONSTRAINT "editorial_workspaces_task_id_fkey" TO "editorial_workspaces_draft_id_fkey";
ALTER INDEX "editorial_workspaces_task_id_expires_at_idx" RENAME TO "editorial_workspaces_draft_id_expires_at_idx";

ALTER TABLE "assets" RENAME COLUMN "staging_task_id" TO "staging_draft_id";
ALTER TABLE "assets" RENAME COLUMN "protocol_task_id" TO "protocol_draft_id";
ALTER TABLE "assets" RENAME CONSTRAINT "assets_staging_task_id_fkey" TO "assets_staging_draft_id_fkey";
ALTER TABLE "assets" RENAME CONSTRAINT "assets_protocol_task_id_fkey" TO "assets_protocol_draft_id_fkey";
ALTER INDEX "assets_staging_task_id_idx" RENAME TO "assets_staging_draft_id_idx";
ALTER INDEX "assets_protocol_task_id_sha256_key" RENAME TO "assets_protocol_draft_id_sha256_key";

ALTER TABLE "document_change_proposals" RENAME COLUMN "task_id" TO "draft_id";
ALTER TABLE "document_change_proposals" RENAME CONSTRAINT "document_change_proposals_task_id_fkey" TO "document_change_proposals_draft_id_fkey";

-- draft_ IDs are one character longer than task_ IDs.
ALTER TABLE "drafts" ALTER COLUMN "id" TYPE VARCHAR(16);
ALTER TABLE "editorial_drafts" ALTER COLUMN "id" TYPE VARCHAR(16);
ALTER TABLE "draft_document_targets" ALTER COLUMN "draft_id" TYPE VARCHAR(16);
ALTER TABLE "draft_document_candidates" ALTER COLUMN "draft_id" TYPE VARCHAR(16);
ALTER TABLE "draft_document_revisions" ALTER COLUMN "draft_id" TYPE VARCHAR(16);
ALTER TABLE "draft_preview_comments" ALTER COLUMN "draft_id" TYPE VARCHAR(16);
ALTER TABLE "draft_preview_comment_events" ALTER COLUMN "draft_id" TYPE VARCHAR(16);
ALTER TABLE "editorial_draft_links" ALTER COLUMN "draft_id" TYPE VARCHAR(16);
ALTER TABLE "editorial_workspaces" ALTER COLUMN "draft_id" TYPE VARCHAR(16);
ALTER TABLE "assets" ALTER COLUMN "staging_draft_id" TYPE VARCHAR(16);
ALTER TABLE "assets" ALTER COLUMN "protocol_draft_id" TYPE VARCHAR(16);
ALTER TABLE "document_change_proposals" ALTER COLUMN "draft_id" TYPE VARCHAR(16);

-- Rewrite IDs. Foreign keys cascade on update; editorial_drafts shares IDs
-- with drafts without a foreign key, so it is rewritten separately.
UPDATE "drafts" SET "id" = 'draft_' || substr("id", 6) WHERE "id" LIKE 'task\_%';
UPDATE "editorial_drafts" SET "id" = 'draft_' || substr("id", 6) WHERE "id" LIKE 'task\_%';
UPDATE "drafts" SET
  "commit_result" = replace("commit_result"::text, 'task_', 'draft_')::jsonb
WHERE "commit_result" IS NOT NULL;
UPDATE "drafts" SET
  "approved_snapshot" = replace("approved_snapshot"::text, 'task_', 'draft_')::jsonb
WHERE "approved_snapshot" IS NOT NULL;

ALTER TABLE "editorial_drafts" ADD CONSTRAINT "editorial_drafts_id_format_check"
  CHECK ("id" ~ '^draft_[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$');

-- The MCP scope tasks:read is now drafts:read.
UPDATE "mcp_client_grants" SET "scopes" = replace("scopes"::text, '"tasks:read"', '"drafts:read"')::jsonb;
UPDATE "oauth_authorization_codes" SET "scopes" = replace("scopes"::text, '"tasks:read"', '"drafts:read"')::jsonb;
UPDATE "oauth_access_tokens" SET "scopes" = replace("scopes"::text, '"tasks:read"', '"drafts:read"')::jsonb;
