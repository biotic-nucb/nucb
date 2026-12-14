import { describe, expect, it } from "vitest";
import {
  DOCUMENT_GUID_ALPHABET,
  DOCUMENT_GUID_PATTERN,
  OPAQUE_GUID_PATTERN,
  documentGuid,
  assetGuid,
  proposalGuid,
  draftGuid,
} from "./document-guid.js";

describe("documentGuid", () => {
  it("creates prefixed document IDs with an unambiguous base-32 suffix", () => {
    const ids = Array.from({ length: 1_000 }, documentGuid);

    expect(ids).toHaveLength(new Set(ids).size);
    for (const id of ids) {
      expect(id).toMatch(new RegExp(DOCUMENT_GUID_PATTERN));
      expect(
        [...id.slice(4)].every((character) =>
          DOCUMENT_GUID_ALPHABET.includes(character),
        ),
      ).toBe(true);
    }
  });
});

it("prefixes draft and proposal IDs without changing their GUID suffix", () => {
  expect(draftGuid()).toMatch(new RegExp(`^draft_${OPAQUE_GUID_PATTERN}$`));
  expect(proposalGuid()).toMatch(
    new RegExp(`^proposal_${OPAQUE_GUID_PATTERN}$`),
  );
  expect(assetGuid()).toMatch(new RegExp(`^asset_${OPAQUE_GUID_PATTERN}$`));
});
