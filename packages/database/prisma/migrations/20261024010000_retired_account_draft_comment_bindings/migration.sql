BEGIN;

-- Comment snapshots bind a draft to its editor separately from assigned_to.
-- Keep private drafts and open proposals usable after the account transfer.
UPDATE "draft_document_targets" t
SET "comment_editor_id" = u."merged_into_user_id"
FROM "users" u, "drafts" d
WHERE u."id" = '00000000-0000-4000-8000-000000000001'::uuid
  AND u."disabled_at" IS NOT NULL AND u."merged_into_user_id" IS NOT NULL
  AND t."comment_editor_id" = u."id" AND t."draft_id" = d."id"
  AND d."assigned_to" = u."merged_into_user_id";

UPDATE "document_change_proposals" p
SET "comment_snapshot" = jsonb_set(
  jsonb_set(p."comment_snapshot", '{editorId}', to_jsonb(u."merged_into_user_id"::text)),
  '{comments}',
  COALESCE((SELECT jsonb_agg(
    CASE WHEN c->>'createdBy' = u."id"::text
      THEN jsonb_set(c, '{createdBy}', to_jsonb(u."merged_into_user_id"::text))
      ELSE c END ORDER BY ordinal
  ) FROM jsonb_array_elements(p."comment_snapshot"->'comments') WITH ORDINALITY AS entries(c, ordinal)), '[]'::jsonb)
)
FROM "users" u, "draft_document_targets" t, "drafts" d
WHERE u."id" = '00000000-0000-4000-8000-000000000001'::uuid
  AND u."disabled_at" IS NOT NULL AND u."merged_into_user_id" IS NOT NULL
  AND p."status" = 'open' AND p."comment_snapshot"->>'editorId' = u."id"::text
  AND jsonb_typeof(p."comment_snapshot"->'comments') = 'array'
  AND p."comment_snapshot"->>'targetId' = t."id"::text
  AND t."draft_id" = d."id" AND d."assigned_to" = u."merged_into_user_id";

COMMIT;
