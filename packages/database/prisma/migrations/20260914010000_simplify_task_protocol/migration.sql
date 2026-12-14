-- PRD-011 makes Task and Proposal Draft identities their idempotency keys and
-- keeps immutable base/candidate bookkeeping server-owned.
ALTER TABLE "tasks"
  DROP COLUMN "commit_idempotency_key",
  DROP COLUMN "commit_input_hash";

DROP INDEX "task_document_candidates_task_id_doc_guid_key";
ALTER TABLE "task_document_candidates"
  DROP COLUMN "doc_guid",
  DROP COLUMN "operation",
  DROP COLUMN "base_version",
  DROP COLUMN "base_sha256";

ALTER TABLE "proposal_drafts"
  DROP COLUMN "commit_idempotency_key",
  DROP COLUMN "commit_input_hash";

CREATE UNIQUE INDEX "assets_protocol_task_id_sha256_key"
  ON "assets"("protocol_task_id", "sha256");
CREATE UNIQUE INDEX "assets_proposal_draft_id_sha256_key"
  ON "assets"("proposal_draft_id", "sha256");
