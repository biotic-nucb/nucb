import {
  DOCUMENT_TYPES,
  DOCUMENT_TYPE_LABELS,
  isDocumentTypeAvailable,
  type DocumentTypeData,
} from "@nucb/contracts";
import { DOCUMENT_TYPE_GUIDE_IDS } from "@nucb/database";
import { fail } from "../../auth/principal.js";

// Use stable IDs so renaming a guide does not change its visibility. The guide
// about style guides stays internal even when that document type is available.
export const HIDDEN_STYLE_GUIDE_IDS = DOCUMENT_TYPES.filter(
  (type) => type === "document_spec" || !isDocumentTypeAvailable(type),
).map((type) => DOCUMENT_TYPE_GUIDE_IDS[type]);

export function assertDocumentTypeAvailable(type: DocumentTypeData) {
  if (!isDocumentTypeAvailable(type))
    throw fail(
      "DOCUMENT_TYPE_UNAVAILABLE",
      `${DOCUMENT_TYPE_LABELS[type]} documents are not currently available for creation or reclassification.`,
      400,
    );
}
