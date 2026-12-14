-- Add the installed-viewer contract without replacing editorial content or ownership.
-- A real revision preserves recovery; deployments do not need to rerun dev seeding.
DO $$
DECLARE
  guide RECORD;
  addition TEXT := E'\n\n### Installed file viewers\n\nUse the `viewer` directive only with a developer-approved installation. Call MCP `viewers_list`, then `viewer_describe` with the exact viewer slug and integer installation ID. Read every documentation `contentUrl` marked `requiredForAuthoring`. Draft opening and manifest responses include `viewerCatalog` with the directory URL and revision.\n\nThe argument is an exact reference such as `seqviz@1`. Provide `:alt:`, optional `:label:` and `:caption:`, and a height from 200 to 1200 pixels. The JSON body contains `inputs` (named uploaded asset paths) and `options` matching that installation\'s schema. Upload inputs first; submission rewrites staged filenames to managed paths. Multi-record FASTA requires an explicit record identifier. Reader interactions are temporary. Deprecation keeps old documents working; migration is an ordinary reviewed source edit. Do not guess settings, use latest aliases, supply executable code, or fetch remote input files.\n';
  revised TEXT;
  revised_hash TEXT;
  removed_lines JSONB;
  added_lines JSONB;
BEGIN
  SELECT * INTO guide FROM documents
  WHERE id = 'doc_A7KRM3V9WX' AND document_type = 'document_spec'
    AND deleted_at IS NULL FOR UPDATE;
  IF NOT FOUND OR strpos(guide.content_myst, 'Installed file viewers') > 0 THEN RETURN; END IF;
  IF guide.content_sha256 <> encode(sha256(convert_to(guide.content_myst, 'UTF8')), 'hex') THEN
    RAISE EXCEPTION 'Authoring guide content hash does not match its published content';
  END IF;
  revised := guide.content_myst || addition;
  revised_hash := encode(sha256(convert_to(revised, 'UTF8')), 'hex');
  SELECT jsonb_agg(match[1]) INTO removed_lines FROM regexp_matches(guide.content_myst, E'[^\n]*\n|[^\n]+', 'g') AS match;
  SELECT jsonb_agg(match[1]) INTO added_lines FROM regexp_matches(revised, E'[^\n]*\n|[^\n]+', 'g') AS match;
  INSERT INTO document_revisions (
    id, document_id, revision_number, parent_revision_number, patch,
    parent_content_sha256, content_sha256, lines_added, lines_deleted,
    change_summary, edit_base_revision_number, created_by
  ) VALUES (
    gen_random_uuid(), guide.id, guide.current_version_number + 1, guide.current_version_number,
    jsonb_build_object('format', 'nucb-line-patch', 'version', 1, 'newline', 'lf',
      'hunks', jsonb_build_array(jsonb_build_object('start', 0, 'removed', coalesce(removed_lines, '[]'::jsonb), 'added', added_lines))),
    guide.content_sha256, revised_hash, jsonb_array_length(added_lines), coalesce(jsonb_array_length(removed_lines), 0),
    'Document installed viewer discovery and authoring', guide.current_version_number, guide.created_by
  );
  UPDATE documents SET content_myst = revised, content_sha256 = revised_hash,
    current_version_number = guide.current_version_number + 1, updated_at = CURRENT_TIMESTAMP
  WHERE id = guide.id;
  -- Existing guide attachments remain referenced by the appended revision.
  INSERT INTO asset_references (id, asset_id, document_id, revision_number, reference_kind)
    SELECT gen_random_uuid(), asset_id, document_id, guide.current_version_number + 1, reference_kind
    FROM asset_references WHERE document_id = guide.id AND revision_number = guide.current_version_number
    ON CONFLICT DO NOTHING;
END $$;
