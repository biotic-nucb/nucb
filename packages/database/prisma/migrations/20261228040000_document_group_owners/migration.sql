-- CreateTable
CREATE TABLE "document_group_owners" (
    "document_id" VARCHAR(14) NOT NULL,
    "group_id" UUID NOT NULL,
    "added_by" UUID NOT NULL,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_group_owners_pkey" PRIMARY KEY ("document_id","group_id")
);

-- CreateIndex
CREATE INDEX "document_group_owners_group_id_document_id_idx" ON "document_group_owners"("group_id", "document_id");

-- AddForeignKey
ALTER TABLE "document_group_owners" ADD CONSTRAINT "document_group_owners_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_group_owners" ADD CONSTRAINT "document_group_owners_group_id_fkey" FOREIGN KEY ("group_id") REFERENCES "user_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "document_group_owners" ADD CONSTRAINT "document_group_owners_added_by_fkey" FOREIGN KEY ("added_by") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

