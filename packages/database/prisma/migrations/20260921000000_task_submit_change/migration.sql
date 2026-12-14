-- Tasks no longer expire on their own; the requester keeps or discards them.
-- Task bearers remain short-lived.
ALTER TABLE "tasks" ALTER COLUMN "expires_at" DROP NOT NULL;
UPDATE "tasks" SET "expires_at" = NULL WHERE "status" IN ('ready', 'in_progress');

CREATE TABLE "task_document_revisions" (
  "id" UUID NOT NULL,
  "task_id" VARCHAR(15) NOT NULL,
  "target_id" UUID NOT NULL,
  "revision" INTEGER NOT NULL,
  "content_myst" TEXT NOT NULL,
  "content_sha256" CHAR(64) NOT NULL,
  "editor_type" TEXT NOT NULL,
  "editor_user_id" UUID,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "task_document_revisions_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "task_document_revisions_task_id_fkey" FOREIGN KEY ("task_id") REFERENCES "tasks"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT "task_document_revisions_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "task_document_targets"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX "task_document_revisions_target_id_revision_key" ON "task_document_revisions"("target_id", "revision");

-- Seed history with each active draft's current version.
INSERT INTO "task_document_revisions" ("id", "task_id", "target_id", "revision", "content_myst", "content_sha256", "editor_type", "editor_user_id", "created_at")
SELECT gen_random_uuid(), c."task_id", c."target_id", c."revision", c."content_myst", c."content_sha256", c."last_editor_type", c."last_editor_user_id", c."updated_at"
FROM "task_document_candidates" c;
