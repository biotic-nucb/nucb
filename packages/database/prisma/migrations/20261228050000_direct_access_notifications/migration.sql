BEGIN;

-- CreateEnum
CREATE TYPE "AccessChangeKind" AS ENUM ('group_added', 'group_removed', 'document_added', 'document_removed');

-- AlterTable
ALTER TABLE "document_ownership_invitations" ADD COLUMN     "converted_at" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "access_change_emails" (
    "id" BIGSERIAL NOT NULL,
    "recipient" VARCHAR(254) NOT NULL,
    "kind" "AccessChangeKind" NOT NULL,
    "resource_id" TEXT NOT NULL,
    "resource_name" TEXT NOT NULL,
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "next_attempt_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "access_change_emails_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "access_change_emails_next_attempt_at_id_idx" ON "access_change_emails"("next_attempt_at", "id");

-- CreateIndex
CREATE INDEX "access_change_emails_recipient_resource_id_id_idx" ON "access_change_emails"("recipient", "resource_id", "id");

-- Resolve still-authorized pending grants in place and keep the invitation history.
-- Only new direct access changes generate notification emails.
WITH RECURSIVE group_owners(document_id, group_id) AS (
    SELECT document_id, group_id FROM document_group_owners
    WHERE document_id IN (
        SELECT document_id FROM document_ownership_invitations WHERE accepted_at IS NULL
    )
    UNION
    SELECT owner.document_id, nesting."B"
    FROM group_owners owner JOIN "_UserGroupNesting" nesting ON nesting."A" = owner.group_id
), converted AS (
    INSERT INTO document_owners (document_id, user_id, added_by)
    SELECT invitation.document_id, invitation.invitee_id, invitation.invited_by
    FROM document_ownership_invitations invitation
    JOIN documents document ON document.id = invitation.document_id AND document.deleted_at IS NULL
    JOIN users invitee ON invitee.id = invitation.invitee_id
    JOIN users inviter ON inviter.id = invitation.invited_by
    WHERE invitation.accepted_at IS NULL AND inviter.disabled_at IS NULL
      AND invitee.disabled_at IS NULL AND invitee.email IS NOT NULL AND invitee.password_hash IS NOT NULL
      AND (
          EXISTS (SELECT 1 FROM document_owners owner
                  WHERE owner.document_id = invitation.document_id AND owner.user_id = invitation.invited_by)
          OR EXISTS (SELECT 1 FROM group_owners owner
                     JOIN "_UserGroupMembers" member ON member."B" = owner.group_id
                     WHERE owner.document_id = invitation.document_id AND member."A" = invitation.invited_by)
      )
    ON CONFLICT (document_id, user_id) DO NOTHING
    RETURNING document_id, user_id
)
UPDATE document_ownership_invitations invitation SET converted_at = CURRENT_TIMESTAMP
FROM converted
WHERE invitation.document_id = converted.document_id AND invitation.invitee_id = converted.user_id;

COMMIT;
