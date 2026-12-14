-- CreateTable
CREATE TABLE "document_saved_edits" (
    "id" UUID NOT NULL,
    "document_id" VARCHAR(14) NOT NULL,
    "user_id" UUID NOT NULL,
    "base_revision" INTEGER NOT NULL,
    "content_myst" TEXT NOT NULL,
    "row_version" INTEGER NOT NULL DEFAULT 1,
    "proposal_edit_id" VARCHAR(16),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "document_saved_edits_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "_saved_edit_assets" (
    "A" VARCHAR(64) NOT NULL,
    "B" UUID NOT NULL,

    CONSTRAINT "_saved_edit_assets_AB_pkey" PRIMARY KEY ("A","B")
);

-- CreateIndex
CREATE UNIQUE INDEX "document_saved_edits_proposal_edit_id_key" ON "document_saved_edits"("proposal_edit_id");

-- CreateIndex
CREATE INDEX "document_saved_edits_user_id_updated_at_idx" ON "document_saved_edits"("user_id", "updated_at");

-- CreateIndex
CREATE UNIQUE INDEX "document_saved_edits_document_id_user_id_key" ON "document_saved_edits"("document_id", "user_id");

-- CreateIndex
CREATE INDEX "_saved_edit_assets_B_index" ON "_saved_edit_assets"("B");

-- AddForeignKey
ALTER TABLE "document_saved_edits" ADD CONSTRAINT "document_saved_edits_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_saved_edits" ADD CONSTRAINT "document_saved_edits_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_saved_edits" ADD CONSTRAINT "document_saved_edits_proposal_edit_id_fkey" FOREIGN KEY ("proposal_edit_id") REFERENCES "proposal_edits"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_saved_edit_assets" ADD CONSTRAINT "_saved_edit_assets_A_fkey" FOREIGN KEY ("A") REFERENCES "assets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "_saved_edit_assets" ADD CONSTRAINT "_saved_edit_assets_B_fkey" FOREIGN KEY ("B") REFERENCES "document_saved_edits"("id") ON DELETE CASCADE ON UPDATE CASCADE;

