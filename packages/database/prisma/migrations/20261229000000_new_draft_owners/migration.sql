BEGIN;

ALTER TYPE "AccessChangeKind" ADD VALUE 'draft_added';
ALTER TYPE "AccessChangeKind" ADD VALUE 'draft_removed';

CREATE TABLE "draft_owners" (
    "draft_id" VARCHAR(16) NOT NULL REFERENCES "drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("draft_id", "user_id")
);
CREATE INDEX "draft_owners_user_id_draft_id_idx" ON "draft_owners"("user_id", "draft_id");

CREATE TABLE "draft_group_owners" (
    "draft_id" VARCHAR(16) NOT NULL REFERENCES "drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "group_id" UUID NOT NULL REFERENCES "user_groups"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY ("draft_id", "group_id")
);
CREATE INDEX "draft_group_owners_group_id_draft_id_idx" ON "draft_group_owners"("group_id", "draft_id");

COMMIT;
