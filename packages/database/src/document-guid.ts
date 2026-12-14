import { randomBytes } from "node:crypto";

export const DOCUMENT_GUID_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ123456789";
export const DOCUMENT_GUID_LETTERS = DOCUMENT_GUID_ALPHABET.slice(0, 23);
export const DOCUMENT_GUID_LENGTH = 10;
export const OPAQUE_GUID_PATTERN =
  "[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9}";
export const DOCUMENT_GUID_PATTERN = `^doc_${OPAQUE_GUID_PATTERN}$`;

/** Generates a URL-safe document identifier that always begins with a letter. */
function opaqueGuid() {
  const bytes = randomBytes(DOCUMENT_GUID_LENGTH);
  let id = DOCUMENT_GUID_LETTERS[bytes[0]! % DOCUMENT_GUID_LETTERS.length]!;
  for (let index = 1; index < bytes.length; index++)
    id +=
      DOCUMENT_GUID_ALPHABET[bytes[index]! % DOCUMENT_GUID_ALPHABET.length]!;
  return id;
}

export const documentGuid = () => `doc_${opaqueGuid()}`;
export const draftGuid = () => `draft_${opaqueGuid()}`;
export const proposalGuid = () => `proposal_${opaqueGuid()}`;
export const assetGuid = () => `asset_${opaqueGuid()}`;
export const editGuid = () => `edit_${opaqueGuid()}`;
