import { Prisma, PrismaClient } from "@prisma/client";
export { Prisma };
export { DOCUMENT_AUTHORING_GUIDE_ID } from "./authoring-guide.js";

export {
  DOCUMENT_GUID_ALPHABET,
  DOCUMENT_GUID_LENGTH,
  DOCUMENT_GUID_PATTERN,
  documentGuid,
  assetGuid,
  proposalGuid,
  draftGuid,
  editGuid,
} from "./document-guid.js";

export const prisma = new PrismaClient();

export const SYSTEM_USER_ID = "00000000-0000-4000-8000-000000000004";

export const DOCUMENT_TYPE_GUIDE_IDS = {
  component: "doc_C8VQN2S4WY",
  component_summary: "doc_S9FTR3K6NW",
  protocol: "doc_P7RDM4X9KA",
  definition: "doc_F5NKM8R2XA",
  guide: "doc_G3TYW8N2QC",
  document_spec: "doc_D6MZK5V7RH",
} as const;
