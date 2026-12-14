ALTER TABLE "tasks"
  ADD COLUMN "workspace_revision" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "preview_revision" INTEGER,
  ADD COLUMN "approved_revision" INTEGER,
  ADD COLUMN "approved_snapshot" JSONB,
  ADD COLUMN "review_status" TEXT,
  ADD COLUMN "feedback_sequence" INTEGER NOT NULL DEFAULT 0,
  ADD COLUMN "previewed_at" TIMESTAMP(3),
  ADD COLUMN "review_updated_at" TIMESTAMP(3),
  ADD COLUMN "approved_at" TIMESTAMP(3),
  ADD COLUMN "approved_by" UUID;

ALTER TABLE "editorial_tasks"
  ALTER COLUMN "document_id" DROP NOT NULL,
  ADD COLUMN "target_doc_guid" VARCHAR(14),
  ADD COLUMN "target_document_type" "DocumentType";

ALTER TABLE "task_document_candidates"
  ADD COLUMN "revision" INTEGER NOT NULL DEFAULT 1,
  ADD COLUMN "last_editor_type" TEXT NOT NULL DEFAULT 'agent',
  ADD COLUMN "last_editor_user_id" UUID,
  ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

ALTER TABLE "task_document_targets"
  ADD COLUMN "document_type" "DocumentType";

ALTER TABLE "tasks"
  ADD CONSTRAINT "tasks_approved_by_fkey" FOREIGN KEY ("approved_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

ALTER TABLE "task_document_candidates"
  ADD CONSTRAINT "task_document_candidates_last_editor_user_id_fkey" FOREIGN KEY ("last_editor_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

CREATE TABLE "task_preview_comments" (
  "id" UUID NOT NULL,
  "task_id" VARCHAR(15) NOT NULL,
  "target_id" UUID NOT NULL,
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
  "feedback_sequence" INTEGER NOT NULL,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL,
  "row_version" INTEGER NOT NULL DEFAULT 1,
  CONSTRAINT "task_preview_comments_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_preview_comments_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_preview_comments_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "task_document_targets"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_preview_comments_created_by_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  CONSTRAINT "task_preview_comments_disposition_changed_by_fkey" FOREIGN KEY ("disposition_changed_by") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE INDEX "task_preview_comments_task_id_target_id_disposition_created_at_idx" ON "task_preview_comments"("task_id", "target_id", "disposition", "created_at");
CREATE INDEX "task_preview_comments_task_id_feedback_sequence_idx" ON "task_preview_comments"("task_id", "feedback_sequence");

CREATE TABLE "task_preview_comment_events" (
  "id" UUID NOT NULL,
  "task_id" VARCHAR(15) NOT NULL,
  "comment_id" UUID NOT NULL,
  "event_type" TEXT NOT NULL,
  "document_revision" INTEGER NOT NULL,
  "feedback_sequence" INTEGER NOT NULL,
  "from_disposition" TEXT,
  "to_disposition" TEXT,
  "actor_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_preview_comment_events_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_preview_comment_events_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_preview_comment_events_comment_id_fkey" FOREIGN KEY ("comment_id") REFERENCES "task_preview_comments"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_preview_comment_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "task_preview_comment_events_task_id_feedback_sequence_key" ON "task_preview_comment_events"("task_id", "feedback_sequence");
CREATE INDEX "task_preview_comment_events_comment_id_created_at_idx" ON "task_preview_comment_events"("comment_id", "created_at");
