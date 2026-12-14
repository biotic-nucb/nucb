import { Value } from "@sinclair/typebox/value";
import { describe, expect, it } from "vitest";
import {
  CreateDocument,
  Document,
  DocumentId,
  ProposalId,
  ProposalEditCommit,
  ProposalEditCreate,
  DraftCommit,
  DraftId,
  UpdateDocument,
} from "./index.js";

describe("document contracts", () => {
  it("accepts a portable document payload", () => {
    expect(
      Value.Check(CreateDocument, {
        slug: "seed-protocol",
        documentType: "protocol",
        contentMyst: "# Seed protocol",
      }),
    ).toBe(true);
    expect(
      Value.Check(CreateDocument, {
        title: "A separate title is not accepted",
        slug: "seed-protocol",
        documentType: "protocol",
        contentMyst: "# Seed protocol",
      }),
    ).toBe(false);
    expect(
      Value.Check(CreateDocument, {
        slug: "document-type-component",
        documentType: "document_spec",
        contentMyst: "# Component documents",
      }),
    ).toBe(true);
  });

  it("accepts Component Summary documents", () => {
    expect(
      Value.Check(CreateDocument, {
        slug: "sensor-summary",
        documentType: "component_summary",
        contentMyst:
          "# Sensor summary\n\n[Full component](/documents/doc_C8VQN2S4WY)\n",
      }),
    ).toBe(true);
  });

  it("accepts Definition documents", () => {
    expect(
      Value.Check(CreateDocument, {
        slug: "operating-envelope",
        documentType: "definition",
        contentMyst: "# Operating envelope\n\nThe conditions of operation.\n",
      }),
    ).toBe(true);
  });

  it("identifies whether the current principal can edit directly", () => {
    expect(Document.properties.owner).toMatchObject({ type: "string" });
    expect(Document.properties.canEditDirectly).toMatchObject({
      type: "boolean",
    });
    expect(Document.required).toContain("owner");
    expect(Document.required).toContain("canEditDirectly");
  });

  it("rejects unstable slugs and invalid version numbers", () => {
    expect(
      Value.Check(CreateDocument, {
        slug: "Seed Protocol",
        documentType: "protocol",
        contentMyst: "",
      }),
    ).toBe(false);
    expect(
      Value.Check(CreateDocument, {
        title: "Seed protocol",
        slug: "seed-protocol",
        documentType: "essay",
        contentMyst: "",
      }),
    ).toBe(false);
    expect(
      Value.Check(UpdateDocument, {
        contentMyst: "# Changed",
        expectedVersion: 0,
      }),
    ).toBe(false);
  });
});

describe("document IDs", () => {
  it("accepts prefixed document IDs with an unambiguous suffix", () => {
    expect(Value.Check(DocumentId, "doc_C8VQN2S4WY")).toBe(true);
    expect(Value.Check(DocumentId, "C8VQN2S4WY")).toBe(false);
    expect(Value.Check(DocumentId, "doc_C8VQN2S4WI")).toBe(false);
  });

  it("uses the same format for draft and proposal IDs", () => {
    expect(Value.Check(DraftId, "draft_T8VQN2S4WY")).toBe(true);
    expect(Value.Check(ProposalId, "proposal_P8VQN2S4WY")).toBe(true);
    expect(Value.Check(DraftId, "draft_example")).toBe(false);
    expect(
      Value.Check(ProposalId, "00000000-0000-4000-8000-000000000020"),
    ).toBe(false);
  });
});

describe("server-owned staging contracts", () => {
  it("commits a Draft with only its identity", () => {
    expect(Value.Check(DraftCommit, { draftGuid: "draft_T8VQN2S4WY" })).toBe(
      true,
    );
    expect(
      Value.Check(DraftCommit, {
        draftGuid: "draft_T8VQN2S4WY",
        idempotencyKey: "client-key",
        documents: [],
      }),
    ).toBe(false);
  });

  it("pins Proposal edit bases on the server and commits empty input", () => {
    expect(
      Value.Check(ProposalEditCreate, {
        operation: "update",
        docGuid: "doc_C8VQN2S4WY",
      }),
    ).toBe(true);
    expect(
      Value.Check(ProposalEditCreate, {
        operation: "update",
        docGuid: "doc_C8VQN2S4WY",
        basedOn: { version: 1, sha256: "a".repeat(64) },
      }),
    ).toBe(false);
    expect(Value.Check(ProposalEditCommit, {})).toBe(true);
    expect(
      Value.Check(ProposalEditCommit, { candidateSha256: "a".repeat(64) }),
    ).toBe(false);
  });
});
