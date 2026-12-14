-- Replace UUID task and proposal identities with the same ten-character,
-- unambiguous base-32 formulation used for document identities. The temporary
-- maps retain every relationship while the referenced columns are rewritten.

CREATE TEMP TABLE "proposal_id_map" AS
WITH source AS (
  SELECT
    "id" AS "old_id",
    decode(replace("id"::text, '-', ''), 'hex') AS "bytes"
  FROM "document_change_proposals"
)
SELECT
  "old_id",
  substr('ABCDEFGHJKMNPQRSTUVWXYZ', (get_byte("bytes", 0) % 23) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 1) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 2) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 3) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 4) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 5) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 6) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 7) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 8) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 9) % 31) + 1, 1)
    AS "new_id"
FROM source;

ALTER TABLE "proposal_id_map" ADD PRIMARY KEY ("old_id");
ALTER TABLE "proposal_id_map" ADD CONSTRAINT "proposal_id_map_new_id_key" UNIQUE ("new_id");

ALTER TABLE "document_revisions"
  DROP CONSTRAINT "document_revisions_change_proposal_id_fkey";
ALTER TABLE "editorial_tasks"
  DROP CONSTRAINT "editorial_tasks_proposal_id_fkey";
ALTER TABLE "change_proposal_review_drafts"
  DROP CONSTRAINT "change_proposal_review_drafts_proposal_id_fkey";
ALTER TABLE "document_change_proposals"
  DROP CONSTRAINT "document_change_proposals_pkey";
ALTER TABLE "change_proposal_review_drafts"
  DROP CONSTRAINT "change_proposal_review_drafts_pkey";

ALTER TABLE "document_revisions"
  ALTER COLUMN "change_proposal_id" TYPE TEXT USING "change_proposal_id"::text;
ALTER TABLE "editorial_tasks"
  ALTER COLUMN "proposal_id" TYPE TEXT USING "proposal_id"::text;
ALTER TABLE "change_proposal_review_drafts"
  ALTER COLUMN "proposal_id" TYPE TEXT USING "proposal_id"::text;
ALTER TABLE "document_change_proposals"
  ALTER COLUMN "id" TYPE TEXT USING "id"::text;

UPDATE "document_revisions" AS "revision"
SET "change_proposal_id" = "map"."new_id"
FROM "proposal_id_map" AS "map"
WHERE "revision"."change_proposal_id" = "map"."old_id"::text;

UPDATE "editorial_tasks" AS "task"
SET "proposal_id" = "map"."new_id"
FROM "proposal_id_map" AS "map"
WHERE "task"."proposal_id" = "map"."old_id"::text;

UPDATE "change_proposal_review_drafts" AS "draft"
SET "proposal_id" = "map"."new_id"
FROM "proposal_id_map" AS "map"
WHERE "draft"."proposal_id" = "map"."old_id"::text;

UPDATE "document_change_proposals" AS "proposal"
SET "id" = "map"."new_id"
FROM "proposal_id_map" AS "map"
WHERE "proposal"."id" = "map"."old_id"::text;

ALTER TABLE "document_revisions"
  ALTER COLUMN "change_proposal_id" TYPE VARCHAR(10);
ALTER TABLE "editorial_tasks"
  ALTER COLUMN "proposal_id" TYPE VARCHAR(10);
ALTER TABLE "change_proposal_review_drafts"
  ALTER COLUMN "proposal_id" TYPE VARCHAR(10);
ALTER TABLE "document_change_proposals"
  ALTER COLUMN "id" TYPE VARCHAR(10);

CREATE TEMP TABLE "task_id_map" AS
WITH source AS (
  SELECT
    "id" AS "old_id",
    decode(replace("id"::text, '-', ''), 'hex') AS "bytes"
  FROM "editorial_tasks"
)
SELECT
  "old_id",
  substr('ABCDEFGHJKMNPQRSTUVWXYZ', (get_byte("bytes", 0) % 23) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 1) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 2) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 3) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 4) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 5) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 6) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 7) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 8) % 31) + 1, 1)
  || substr('ABCDEFGHJKMNPQRSTUVWXYZ123456789', (get_byte("bytes", 9) % 31) + 1, 1)
    AS "new_id"
FROM source;

ALTER TABLE "task_id_map" ADD PRIMARY KEY ("old_id");
ALTER TABLE "task_id_map" ADD CONSTRAINT "task_id_map_new_id_key" UNIQUE ("new_id");

ALTER TABLE "editorial_task_links"
  DROP CONSTRAINT "editorial_task_links_task_id_fkey";
ALTER TABLE "editorial_tasks"
  DROP CONSTRAINT "editorial_tasks_pkey";
DROP INDEX "editorial_tasks_public_id_key";

ALTER TABLE "editorial_task_links"
  ALTER COLUMN "task_id" TYPE TEXT USING "task_id"::text;
ALTER TABLE "editorial_tasks"
  ALTER COLUMN "id" TYPE TEXT USING "id"::text;

UPDATE "editorial_task_links" AS "link"
SET "task_id" = "map"."new_id"
FROM "task_id_map" AS "map"
WHERE "link"."task_id" = "map"."old_id"::text;

UPDATE "editorial_tasks" AS "task"
SET "id" = "map"."new_id"
FROM "task_id_map" AS "map"
WHERE "task"."id" = "map"."old_id"::text;

ALTER TABLE "editorial_task_links"
  ALTER COLUMN "task_id" TYPE VARCHAR(10);
ALTER TABLE "editorial_tasks"
  ALTER COLUMN "id" TYPE VARCHAR(10),
  DROP COLUMN "public_id";

ALTER TABLE "document_change_proposals"
  ADD CONSTRAINT "document_change_proposals_pkey" PRIMARY KEY ("id"),
  ADD CONSTRAINT "document_change_proposals_id_format_check"
    CHECK ("id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$');
ALTER TABLE "editorial_tasks"
  ADD CONSTRAINT "editorial_tasks_pkey" PRIMARY KEY ("id"),
  ADD CONSTRAINT "editorial_tasks_id_format_check"
    CHECK ("id" ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}$');
ALTER TABLE "change_proposal_review_drafts"
  ADD CONSTRAINT "change_proposal_review_drafts_pkey" PRIMARY KEY ("proposal_id");

ALTER TABLE "document_revisions"
  ADD CONSTRAINT "document_revisions_change_proposal_id_fkey"
    FOREIGN KEY ("change_proposal_id") REFERENCES "document_change_proposals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "editorial_tasks"
  ADD CONSTRAINT "editorial_tasks_proposal_id_fkey"
    FOREIGN KEY ("proposal_id") REFERENCES "document_change_proposals"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "change_proposal_review_drafts"
  ADD CONSTRAINT "change_proposal_review_drafts_proposal_id_fkey"
    FOREIGN KEY ("proposal_id") REFERENCES "document_change_proposals"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "editorial_task_links"
  ADD CONSTRAINT "editorial_task_links_task_id_fkey"
    FOREIGN KEY ("task_id") REFERENCES "editorial_tasks"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
