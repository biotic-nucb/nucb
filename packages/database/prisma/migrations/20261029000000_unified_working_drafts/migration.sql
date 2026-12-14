ALTER TABLE "drafts" ADD COLUMN "agent_active_at" TIMESTAMP(3);

CREATE TABLE "document_working_drafts" (
    "document_id" VARCHAR(14) NOT NULL,
    "user_id" UUID NOT NULL,
    "draft_id" VARCHAR(16) NOT NULL,
    CONSTRAINT "document_working_drafts_pkey" PRIMARY KEY ("document_id", "user_id"),
    CONSTRAINT "document_working_drafts_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "document_working_drafts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "document_working_drafts_draft_id_fkey" FOREIGN KEY ("draft_id") REFERENCES "drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "document_working_drafts_draft_id_idx" ON "document_working_drafts"("draft_id");
