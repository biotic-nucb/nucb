-- Shared authoring requirements are specifications for all document types.
-- Correct existing installations without replacing authored content or ownership.
UPDATE "documents"
SET "document_type" = 'document_spec', "updated_at" = CURRENT_TIMESTAMP
WHERE "id" = 'doc_A7KRM3V9WX' AND "document_type" = 'guide';
