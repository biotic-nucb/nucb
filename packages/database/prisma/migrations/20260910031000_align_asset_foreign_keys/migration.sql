ALTER TABLE "asset_references" DROP CONSTRAINT "asset_reference_revision_fk";
ALTER TABLE "asset_references" DROP CONSTRAINT "asset_references_asset_id_fkey";
ALTER TABLE "asset_references" DROP CONSTRAINT "asset_references_document_id_fkey";
ALTER TABLE "asset_references" DROP CONSTRAINT "asset_references_proposal_id_fkey";
ALTER TABLE "assets" DROP CONSTRAINT "assets_created_by_fkey";
ALTER TABLE "assets" DROP CONSTRAINT "assets_mcp_client_grant_id_fkey";
ALTER TABLE "assets" DROP CONSTRAINT "assets_staging_document_id_fkey";
ALTER TABLE "assets" DROP CONSTRAINT "assets_staging_task_id_fkey";

ALTER TABLE "assets" ADD CONSTRAINT "assets_created_by_fkey"
  FOREIGN KEY ("created_by") REFERENCES "users"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_mcp_client_grant_id_fkey"
  FOREIGN KEY ("mcp_client_grant_id") REFERENCES "mcp_client_grants"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_staging_document_id_fkey"
  FOREIGN KEY ("staging_document_id") REFERENCES "documents"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "assets" ADD CONSTRAINT "assets_staging_task_id_fkey"
  FOREIGN KEY ("staging_task_id") REFERENCES "editorial_tasks"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "asset_references" ADD CONSTRAINT "asset_references_asset_id_fkey"
  FOREIGN KEY ("asset_id") REFERENCES "assets"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "asset_references" ADD CONSTRAINT "asset_references_document_id_fkey"
  FOREIGN KEY ("document_id") REFERENCES "documents"("id")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "asset_references" ADD CONSTRAINT "asset_references_document_id_revision_number_fkey"
  FOREIGN KEY ("document_id", "revision_number")
  REFERENCES "document_revisions"("document_id", "revision_number")
  ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "asset_references" ADD CONSTRAINT "asset_references_proposal_id_fkey"
  FOREIGN KEY ("proposal_id") REFERENCES "document_change_proposals"("id")
  ON DELETE SET NULL ON UPDATE CASCADE;
