import {
  DOCUMENT_AUTHORING_GUIDE_ID,
  DOCUMENT_TYPE_GUIDE_IDS,
  prisma,
} from "@nucb/database";
import type { DocumentTypeData } from "@nucb/contracts";
import { fail } from "../../auth/principal.js";
import { readableDocument } from "../documents/visibility.js";
import { contentHash } from "../documents/history.js";

/** Both transports resolve exactly the same required authoring references. */
export async function loadAuthoringContext(
  documentTypes: DocumentTypeData[],
  userId?: string,
) {
  const types = [...new Set(documentTypes)];
  const documents = await prisma.document.findMany({
    where: {
      id: {
        in: [
          DOCUMENT_AUTHORING_GUIDE_ID,
          ...types.map((type) => DOCUMENT_TYPE_GUIDE_IDS[type]),
        ],
      },
      deletedAt: null,
      ...(await readableDocument(userId)),
      currentRevisionNumber: { gt: 0 },
    },
  });
  const byId = new Map(documents.map((document) => [document.id, document]));
  const specifications = new Map(
    types.map((type) => {
      const document = byId.get(DOCUMENT_TYPE_GUIDE_IDS[type]);
      if (!document)
        throw fail(
          "DOCUMENT_SPECIFICATION_NOT_FOUND",
          `The ${type} style guide was not found`,
          500,
        );
      return [type, document] as const;
    }),
  );
  const authoringGuide = byId.get(DOCUMENT_AUTHORING_GUIDE_ID);
  if (!authoringGuide)
    throw fail(
      "DOCUMENT_AUTHORING_GUIDE_NOT_FOUND",
      "The shared document authoring guidelines were not found",
      500,
    );
  for (const document of documents) {
    if (contentHash(document.contentMyst) !== document.contentSha256)
      throw fail(
        "DOCUMENT_INTEGRITY_FAILURE",
        "Document integrity check failed",
        500,
      );
  }
  return { authoringGuide, specifications };
}

export function authoringReference(document: {
  id: string;
  title: string;
  currentRevisionNumber: number;
  contentSha256: string;
}) {
  return {
    docGuid: document.id,
    name: document.title,
    revision: document.currentRevisionNumber,
    contentSha256: document.contentSha256,
  };
}
