-- The task preview migration makes EditorialTask.documentId optional. Keep the
-- foreign key behavior aligned with Prisma's optional relation semantics.
ALTER TABLE "editorial_tasks"
  DROP CONSTRAINT "editorial_tasks_document_id_fkey";

ALTER TABLE "editorial_tasks"
  ADD CONSTRAINT "editorial_tasks_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "documents"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;

-- The default in the preceding migration exists only so existing candidate rows
-- can receive a value while the NOT NULL column is introduced. Future writes are
-- managed by Prisma's @updatedAt behavior.
ALTER TABLE "task_document_candidates"
  ALTER COLUMN "updated_at" DROP DEFAULT;
