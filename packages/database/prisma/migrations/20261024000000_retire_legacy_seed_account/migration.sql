BEGIN;

ALTER TABLE "users" ADD COLUMN "disabled_at" TIMESTAMP(3);
ALTER TABLE "users" ADD COLUMN "merged_into_user_id" UUID;
ALTER TABLE "users" ADD CONSTRAINT "users_merged_into_user_id_fkey"
  FOREIGN KEY ("merged_into_user_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

DO $$
DECLARE
  seeded_id CONSTANT UUID := '00000000-0000-4000-8000-000000000001';
  registered_id CONSTANT UUID := NULLIF(btrim(current_setting('nucb.retirement_user_id', true)), '')::UUID;
  registered_email CONSTANT TEXT := NULLIF(btrim(current_setting('nucb.retirement_user_email', true)), '');
  seeded_email CONSTANT TEXT := NULLIF(btrim(current_setting('nucb.retirement_seed_email', true)), '');
BEGIN
  IF registered_id IS NULL AND registered_email IS NULL THEN
    RETURN;
  END IF;
  IF registered_id IS NULL OR registered_email IS NULL OR registered_id = seeded_id THEN
    RAISE EXCEPTION 'Seeded account retirement requires a distinct registered user ID and email';
  END IF;

  -- Fresh/dev databases without the configured account keep their normal seeds.
  IF NOT EXISTS (SELECT 1 FROM "users" WHERE "id" = seeded_id)
    OR NOT EXISTS (SELECT 1 FROM "users" WHERE "id" = registered_id) THEN
    RAISE NOTICE 'Legacy account retirement skipped: the configured account pair is absent';
    RETURN;
  END IF;

  PERFORM 1 FROM "users" WHERE "id" IN (seeded_id, registered_id) ORDER BY "id" FOR UPDATE;
  IF NOT EXISTS (
    SELECT 1 FROM "users" WHERE "id" = seeded_id
      AND ("email" IS NULL OR lower("email") = lower(seeded_email))
  ) OR NOT EXISTS (
    SELECT 1 FROM "users" WHERE "id" = registered_id
      AND lower("email") = lower(registered_email)
      AND "password_hash" IS NOT NULL AND "disabled_at" IS NULL
  ) THEN
    RAISE EXCEPTION 'Cannot retire the legacy account: the expected placeholder and registered account do not match';
  END IF;

  -- Never overwrite one person's saved copy with another. Resolve collisions
  -- explicitly before retrying; this exception rolls back the entire migration.
  IF EXISTS (
    SELECT 1 FROM "document_saved_edits" a JOIN "document_saved_edits" b
      ON a."document_id" = b."document_id"
    WHERE a."user_id" = seeded_id AND b."user_id" = registered_id
  ) THEN
    RAISE EXCEPTION 'Cannot retire the legacy account: both accounts have saved edits for the same document';
  END IF;

  WITH transferred AS (
    UPDATE "documents" SET "created_by" = registered_id
    WHERE "created_by" = seeded_id RETURNING "id"
  )
  INSERT INTO "document_ownership_transfers" (
    "migration_key", "document_id", "from_owner_id", "to_owner_id"
  ) SELECT '20261024000000_retire_legacy_seed_account', "id", seeded_id, registered_id FROM transferred;

  -- Mutable content and private work follow the canonical account. Immutable
  -- revision authors and event actors keep their original IDs and timestamps.
  UPDATE "editorial_guides" SET "created_by" = registered_id WHERE "created_by" = seeded_id;
  UPDATE "document_comments" SET "created_by" = registered_id WHERE "created_by" = seeded_id;
  UPDATE "document_change_proposals" SET "created_by" = registered_id WHERE "created_by" = seeded_id;
  UPDATE "change_proposal_review_drafts" SET "reviewed_by" = registered_id WHERE "reviewed_by" = seeded_id;
  UPDATE "editorial_drafts" SET "assigned_to" = registered_id WHERE "assigned_to" = seeded_id;
  UPDATE "drafts" SET "assigned_to" = registered_id WHERE "assigned_to" = seeded_id;
  UPDATE "draft_preview_comments" SET "created_by" = registered_id WHERE "created_by" = seeded_id;
  UPDATE "proposal_edits" SET "created_by" = registered_id WHERE "created_by" = seeded_id;
  UPDATE "document_saved_edits" SET "user_id" = registered_id WHERE "user_id" = seeded_id;
  UPDATE "asset_upload_capabilities" SET "expires_at" = LEAST("expires_at", CURRENT_TIMESTAMP)
    WHERE "asset_id" IN (SELECT "id" FROM "assets" WHERE "created_by" = seeded_id);
  UPDATE "assets" SET "created_by" = registered_id WHERE "created_by" = seeded_id;
  UPDATE "editorial_workspaces" SET "user_id" = registered_id WHERE "user_id" = seeded_id;

  -- Authorization is revoked, not handed to another account.
  UPDATE "web_sessions" SET "revoked_at" = CURRENT_TIMESTAMP WHERE "user_id" = seeded_id AND "revoked_at" IS NULL;
  UPDATE "mcp_client_grants" SET "revoked_at" = CURRENT_TIMESTAMP WHERE "user_id" = seeded_id AND "revoked_at" IS NULL;
  UPDATE "oauth_access_tokens" SET "revoked_at" = CURRENT_TIMESTAMP
    WHERE "grant_id" IN (SELECT "id" FROM "mcp_client_grants" WHERE "user_id" = seeded_id) AND "revoked_at" IS NULL;
  UPDATE "oauth_refresh_tokens" SET "revoked_at" = CURRENT_TIMESTAMP
    WHERE "grant_id" IN (SELECT "id" FROM "mcp_client_grants" WHERE "user_id" = seeded_id) AND "revoked_at" IS NULL;
  UPDATE "oauth_authorization_codes" SET "used_at" = CURRENT_TIMESTAMP WHERE "user_id" = seeded_id AND "used_at" IS NULL;
  UPDATE "email_verification_tokens" SET "used_at" = CURRENT_TIMESTAMP WHERE "user_id" = seeded_id AND "used_at" IS NULL;
  UPDATE "password_reset_tokens" SET "used_at" = CURRENT_TIMESTAMP WHERE "user_id" = seeded_id AND "used_at" IS NULL;
  UPDATE "users" SET "disabled_at" = CURRENT_TIMESTAMP, "merged_into_user_id" = registered_id,
    "password_hash" = NULL, "external_subject" = NULL, "updated_at" = CURRENT_TIMESTAMP
    WHERE "id" = seeded_id;
END $$;

COMMIT;
