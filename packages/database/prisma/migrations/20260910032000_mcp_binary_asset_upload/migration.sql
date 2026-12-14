CREATE TABLE "asset_upload_capabilities" (
  "asset_id" VARCHAR(16) PRIMARY KEY,
  "token_hash" CHAR(64) NOT NULL UNIQUE,
  "declared_media_type" TEXT NOT NULL,
  "expected_sha256" CHAR(64),
  "expires_at" TIMESTAMP(3) NOT NULL,
  "consumed_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "asset_upload_capabilities_asset_id_fkey"
    FOREIGN KEY ("asset_id") REFERENCES "assets"("id")
    ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX "asset_upload_capabilities_expires_at_idx"
  ON "asset_upload_capabilities"("expires_at");
