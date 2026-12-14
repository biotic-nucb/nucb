-- AlterTable
ALTER TABLE "document_comments" ADD COLUMN     "closure_reason" TEXT,
ADD COLUMN     "draft_origin_id" UUID;

-- AlterTable
ALTER TABLE "document_change_proposals" ADD COLUMN     "comment_snapshot" JSONB;

-- AlterTable
ALTER TABLE "draft_document_targets" ADD COLUMN     "comment_editor_id" UUID,
ADD COLUMN     "comment_policy" TEXT,
ADD COLUMN     "comments_initialized_at" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "draft_preview_comments" ADD COLUMN     "baseline_body" TEXT,
ADD COLUMN     "baseline_disposition" TEXT,
ADD COLUMN     "closure_reason" TEXT,
ADD COLUMN     "forked_at" TIMESTAMP(3),
ADD COLUMN     "origin" TEXT NOT NULL DEFAULT 'draft',
ADD COLUMN     "source_comment_id" UUID,
ADD COLUMN     "source_document_revision" INTEGER,
ADD COLUMN     "source_history" JSONB NOT NULL DEFAULT '[]',
ADD COLUMN     "source_row_version" INTEGER;

-- AlterTable
ALTER TABLE "draft_preview_comment_events" ADD COLUMN     "metadata" JSONB;

-- CreateIndex
CREATE UNIQUE INDEX "document_comments_draft_origin_id_key" ON "document_comments"("draft_origin_id");

-- CreateIndex
CREATE UNIQUE INDEX "draft_preview_comments_target_id_source_comment_id_key" ON "draft_preview_comments"("target_id", "source_comment_id");


-- Keep historical events (including reopenings) intact; migrate current state only.
UPDATE document_comments SET closure_reason = CASE disposition WHEN 'resolved' THEN 'addressed' WHEN 'ignored' THEN 'dismissed' END,
  disposition = CASE WHEN disposition IN ('resolved', 'ignored') THEN 'closed' ELSE disposition END;
UPDATE draft_preview_comments SET closure_reason = CASE disposition WHEN 'resolved' THEN 'addressed' WHEN 'ignored' THEN 'dismissed' END,
  disposition = CASE WHEN disposition IN ('resolved', 'ignored') THEN 'closed' ELSE disposition END;
ALTER TABLE document_comments ADD CONSTRAINT document_comment_state CHECK (disposition IN ('open', 'closed'));
ALTER TABLE draft_preview_comments ADD CONSTRAINT draft_comment_state CHECK (disposition IN ('open', 'closed'));
CREATE FUNCTION prevent_comment_reopening() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.disposition = 'closed' AND NEW.disposition <> 'closed' THEN
    RAISE EXCEPTION 'Comment closure is permanent';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER document_comment_permanent_closure BEFORE UPDATE ON document_comments
FOR EACH ROW EXECUTE FUNCTION prevent_comment_reopening();
CREATE TRIGGER draft_comment_permanent_closure BEFORE UPDATE ON draft_preview_comments
FOR EACH ROW EXECUTE FUNCTION prevent_comment_reopening();

ALTER TABLE document_comment_events ADD COLUMN source_draft_event_id UUID;
CREATE UNIQUE INDEX document_comment_events_source_draft_event_id_key ON document_comment_events(source_draft_event_id);
