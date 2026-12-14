BEGIN;

CREATE TABLE "document_ownership_transfers" (
    "migration_key" TEXT NOT NULL,
    "document_id" VARCHAR(14) NOT NULL,
    "from_owner_id" UUID NOT NULL,
    "to_owner_id" UUID NOT NULL,
    "transferred_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "document_ownership_transfers_pkey" PRIMARY KEY ("migration_key", "document_id")
);

-- Fresh databases have no system pages yet, so there is nothing to move.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM "documents"
        WHERE "created_by" = '00000000-0000-4000-8000-000000000004'::uuid
    ) THEN
        IF NOT EXISTS (
            SELECT 1 FROM "users"
            WHERE "id" = '00000000-0000-4000-8000-000000000004'::uuid
        ) OR NOT EXISTS (
            SELECT 1 FROM "users"
            WHERE "id" = '00000000-0000-4000-8000-000000000001'::uuid
        ) THEN
            RAISE EXCEPTION 'Cannot transfer system pages: a reserved legacy account is missing';
        END IF;
    END IF;
END $$;

-- Snapshot exactly the rows updated, including soft-deleted pages. Preserve
-- revision/comment authorship and the system account for the eventual return.
WITH transferred AS (
    UPDATE "documents"
    SET "created_by" = '00000000-0000-4000-8000-000000000001'::uuid,
        "updated_at" = CURRENT_TIMESTAMP
    WHERE "created_by" = '00000000-0000-4000-8000-000000000004'::uuid
    RETURNING "id"
)
INSERT INTO "document_ownership_transfers" (
    "migration_key", "document_id", "from_owner_id", "to_owner_id"
)
SELECT '20261023000000_transfer_legacy_system_documents', "id",
       '00000000-0000-4000-8000-000000000004'::uuid,
       '00000000-0000-4000-8000-000000000001'::uuid
FROM transferred;

COMMIT;
