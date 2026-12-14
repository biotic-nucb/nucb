CREATE TABLE "document_owners" (
  "document_id" VARCHAR(14) NOT NULL REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "user_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "added_by" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "added_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY ("document_id", "user_id")
);
CREATE INDEX "document_owners_user_id_document_id_idx" ON "document_owners"("user_id", "document_id");

CREATE TABLE "document_ownership_invitations" (
  "id" UUID NOT NULL PRIMARY KEY,
  "document_id" VARCHAR(14) NOT NULL REFERENCES "documents"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "invitee_id" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "invited_by" UUID NOT NULL REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "accepted_at" TIMESTAMP(3),
  UNIQUE ("document_id", "invitee_id")
);
CREATE INDEX "document_ownership_invitations_invitee_id_accepted_at_idx" ON "document_ownership_invitations"("invitee_id", "accepted_at");

-- Preserve current ownership without rewriting creator or revision attribution.
INSERT INTO "document_owners" ("document_id", "user_id", "added_by", "added_at")
SELECT "id", "created_by", "created_by", "created_at" FROM "documents";

-- All creation paths (including seeds and reserved draft documents) start owned.
-- This runs only on insertion: changing creator attribution never grants authority.
CREATE FUNCTION initialize_document_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  INSERT INTO document_owners (document_id, user_id, added_by, added_at)
  VALUES (NEW.id, NEW.created_by, NEW.created_by, NEW.created_at);
  RETURN NEW;
END;
$$;
CREATE TRIGGER document_initial_owner AFTER INSERT ON documents
FOR EACH ROW EXECUTE FUNCTION initialize_document_owner();
