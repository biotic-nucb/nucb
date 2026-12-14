-- Remove only the obsolete seeded requirement from the Component style guide.
-- Preserve editorial additions, ownership, and the ability to reconstruct history.
DO $$
DECLARE
  guide RECORD;
  obsolete_section TEXT := E'## Component Summary\n\nEvery Component should have an associated **Component Summary**: a condensed overview, ideally one page, built around figures and tables. Include a prominent link near the top of the Component document to its Component Summary, and ensure the summary links back to this full Component document. Keep the summary aligned with the component\'s current revision, especially when its function, interfaces, performance, or limitations change.\n';
  replacement TEXT := E'A Component document is self-contained; a separate summary document is not required.\n';
  section_offset INTEGER;
  prefix TEXT;
  revised_content TEXT;
  revised_hash TEXT;
  removed_lines JSONB;
  added_lines JSONB;
BEGIN
  SELECT * INTO guide FROM documents
  WHERE id = 'doc_C8VQN2S4WY' AND document_type = 'document_spec'
    AND deleted_at IS NULL
  FOR UPDATE;
  IF NOT FOUND THEN RETURN; END IF;

  section_offset := strpos(guide.content_myst, obsolete_section);
  IF section_offset = 0 THEN RETURN; END IF;
  prefix := left(guide.content_myst, section_offset - 1);
  -- Only match the original standalone section, never text inside a paragraph.
  IF prefix <> '' AND right(prefix, 1) <> E'\n' THEN RETURN; END IF;

  IF guide.content_sha256 <> encode(sha256(convert_to(guide.content_myst, 'UTF8')), 'hex') THEN
    RAISE EXCEPTION 'Component style guide content hash does not match its published content';
  END IF;

  revised_content := overlay(guide.content_myst placing replacement
    from section_offset for length(obsolete_section));
  revised_hash := encode(sha256(convert_to(revised_content, 'UTF8')), 'hex');
  SELECT jsonb_agg(match[1]) INTO removed_lines
    FROM regexp_matches(obsolete_section, E'[^\n]*\n|[^\n]+', 'g') AS match;
  SELECT jsonb_agg(match[1]) INTO added_lines
    FROM regexp_matches(replacement, E'[^\n]*\n|[^\n]+', 'g') AS match;

  INSERT INTO document_revisions (
    id, document_id, revision_number, parent_revision_number, patch,
    parent_content_sha256, content_sha256, lines_added, lines_deleted,
    change_summary, edit_base_revision_number, created_by
  ) VALUES (
    gen_random_uuid(), guide.id, guide.current_version_number + 1,
    guide.current_version_number,
    jsonb_build_object(
      'format', 'nucb-line-patch', 'version', 1, 'newline', 'lf',
      'hunks', jsonb_build_array(jsonb_build_object(
        'start', length(prefix) - length(replace(prefix, E'\n', '')),
        'removed', removed_lines, 'added', added_lines
      ))
    ),
    guide.content_sha256, revised_hash, jsonb_array_length(added_lines),
    jsonb_array_length(removed_lines), 'Remove the separate Component Summary requirement',
    guide.current_version_number, guide.created_by
  );

  UPDATE documents SET content_myst = revised_content,
    content_sha256 = revised_hash,
    current_version_number = guide.current_version_number + 1,
    updated_at = CURRENT_TIMESTAMP
  WHERE id = guide.id;
END $$;
