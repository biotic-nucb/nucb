import { readableDocument } from "../documents/visibility.js";
import { prisma } from "@nucb/database";
import type { DocumentTypeData } from "@nucb/contracts";
import type { Principal } from "../../auth/principal.js";
import { fail, requireScope } from "../../auth/principal.js";
import { loadAuthoringContext } from "../editorial/authoring-context.js";
import { createDraft, draftPreviewUrl } from "../protocol/service.js";
import { assertDocumentTypeAvailable } from "../documents/type-availability.js";

export async function draftCreate(
  principal: Principal,
  input: {
    documentType?: DocumentTypeData;
    docGuid?: string;
    instructions: string;
  },
) {
  requireScope(principal, "drafts:read");
  requireScope(principal, "proposals:create");
  if (principal.channel !== "mcp" || !principal.clientGrantId)
    throw fail(
      "MCP_GRANT_REQUIRED",
      "Connect an MCP client to create a draft",
      403,
    );

  if (Boolean(input.documentType) === Boolean(input.docGuid))
    throw fail(
      "DRAFT_TARGET_REQUIRED",
      "Provide either documentType for a new document or docGuid for an existing document",
      400,
    );

  let documentType = input.documentType;
  if (documentType) assertDocumentTypeAvailable(documentType);
  if (input.docGuid) {
    const document = await prisma.document.findFirst({
      where: {
        id: input.docGuid,
        deletedAt: null,
        ...(await readableDocument(principal.userId)),
      },
      select: { documentType: true },
    });
    if (!document) throw fail("DOCUMENT_NOT_FOUND", "Document not found", 404);
    documentType = document.documentType;
  }
  await loadAuthoringContext([documentType!], principal.userId);

  const draft = await createDraft(principal, {
    instructions: input.instructions,
    targets: [
      input.docGuid
        ? { operation: "update", docGuid: input.docGuid }
        : { operation: "create", documentType },
    ],
  });
  return {
    ...draft,
    documentType,
    previewUrl: draftPreviewUrl(draft.draftGuid),
    nextAction:
      "Call draft_open with the returned draftGuid, then read the latest draft source and feedback before editing. Existing personal work is resumed, including the user's manual edits; do not restart from the published document when a draft source exists. This is the same working draft the user opens from the document page. Nothing is published.",
  };
}
