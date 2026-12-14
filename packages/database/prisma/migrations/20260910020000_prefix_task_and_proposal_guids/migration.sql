-- Keep document IDs bare, but make the type of task and proposal IDs obvious
-- wherever they are copied or pasted.

ALTER TABLE "document_change_proposals"
  DROP CONSTRAINT "document_change_proposals_id_format_check";
ALTER TABLE "editorial_tasks"
  DROP CONSTRAINT "editorial_tasks_id_format_check";

ALTER TABLE "document_revisions"
  ALTER COLUMN "change_proposal_id" TYPE VARCHAR(19);
ALTER TABLE "change_proposal_review_drafts"
  ALTER COLUMN "proposal_id" TYPE VARCHAR(19);
ALTER TABLE "editorial_tasks"
  ALTER COLUMN "proposal_id" TYPE VARCHAR(19),
  ALTER COLUMN "id" TYPE VARCHAR(15);
ALTER TABLE "editorial_task_links"
  ALTER COLUMN "task_id" TYPE VARCHAR(15);
ALTER TABLE "document_change_proposals"
  ALTER COLUMN "id" TYPE VARCHAR(19);

UPDATE "document_change_proposals"
SET "id" = 'proposal_' || "id";

UPDATE "editorial_tasks"
SET "id" = 'task_' || "id";

ALTER TABLE "document_change_proposals"
  ADD CONSTRAINT "document_change_proposals_id_format_check"
    CHECK ("id" ~ '^proposal_[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$');
ALTER TABLE "editorial_tasks"
  ADD CONSTRAINT "editorial_tasks_id_format_check"
    CHECK ("id" ~ '^task_[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$');
