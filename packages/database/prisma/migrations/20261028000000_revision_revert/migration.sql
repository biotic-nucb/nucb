ALTER TABLE "document_revisions"
  ADD COLUMN "reverted_to_revision" INTEGER,
  ADD COLUMN "revert_reason" TEXT;

ALTER TABLE "document_revisions"
  ADD CONSTRAINT "revision_revert_target_check"
    CHECK (reverted_to_revision IS NULL OR
      (reverted_to_revision > 0 AND reverted_to_revision < revision_number)),
  ADD CONSTRAINT "revision_revert_reason_check"
    CHECK (revert_reason IS NULL OR
      (reverted_to_revision IS NOT NULL AND char_length(revert_reason) <= 500)),
  ADD CONSTRAINT "revision_revert_target_fk"
    FOREIGN KEY (document_id, reverted_to_revision)
    REFERENCES "document_revisions" (document_id, revision_number);
