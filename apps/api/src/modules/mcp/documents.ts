import { prisma } from "@nucb/database";
import type { DocumentTypeData } from "@nucb/contracts";
import { fail } from "../../auth/principal.js";
import { contentHash } from "../documents/history.js";
import { HIDDEN_STYLE_GUIDE_IDS } from "../documents/type-availability.js";

const documentUrl = (docGuid: string) =>
  `${(
    process.env.WEB_ORIGIN ??
    process.env.API_PUBLIC_URL ??
    "http://localhost:5183"
  ).replace(/\/$/, "")}/documents/${docGuid}`;

const metadata = (document: {
  id: string;
  title: string;
  documentType: DocumentTypeData;
  currentRevisionNumber: number;
  updatedAt: Date;
}) => ({
  docGuid: document.id,
  title: document.title,
  documentType: document.documentType,
  url: documentUrl(document.id),
  contentUrl: `${(
    process.env.API_PUBLIC_URL ?? `http://localhost:${process.env.PORT ?? 3000}`
  ).replace(/\/$/, "")}/documents/${document.id}.md`,
  version: document.currentRevisionNumber,
  updatedAt: document.updatedAt.toISOString(),
});

function excerpt(content: string, terms: string[]) {
  const text = content.replace(/\s+/g, " ").trim();
  const lower = text.toLowerCase();
  const matches = terms
    .map((term) => lower.indexOf(term.toLowerCase()))
    .filter((index) => index >= 0);
  const start = matches.length ? Math.max(0, Math.min(...matches) - 80) : 0;
  const end = Math.min(text.length, start + 320);
  return `${start > 0 ? "…" : ""}${text.slice(start, end)}${end < text.length ? "…" : ""}`;
}

// MCP authentication is enforced by the route; published references need no scope.
export async function documentsSearch(input: {
  query: string;
  documentType?: DocumentTypeData;
  limit?: number;
  cursor?: string;
}) {
  const terms = input.query.trim().split(/\s+/);
  const limit = input.limit ?? 20;
  const documents = await prisma.document.findMany({
    where: {
      deletedAt: null,
      isPublic: true,
      ...(input.documentType ? { documentType: input.documentType } : {}),
      id: {
        notIn: HIDDEN_STYLE_GUIDE_IDS,
        ...(input.cursor ? { gt: input.cursor } : {}),
      },
      AND: terms.map((term) => {
        // Prisma's contains uses LIKE; escape wildcards for literal searches.
        const contains = term.replace(/[\\%_]/g, "\\$&");
        return {
          OR: ["id", "title", "slug", "contentMyst"].map((field) => ({
            [field]: { contains, mode: "insensitive" as const },
          })),
        };
      }),
    },
    orderBy: { id: "asc" },
    take: limit + 1,
    select: {
      id: true,
      title: true,
      documentType: true,
      currentRevisionNumber: true,
      updatedAt: true,
      contentMyst: true,
    },
  });
  const page = documents.slice(0, limit);
  return {
    items: page.map((document) => ({
      ...metadata(document),
      excerpt: excerpt(document.contentMyst, terms),
    })),
    nextCursor: documents.length > limit ? page.at(-1)!.id : null,
  };
}

export async function documentRead(docGuid: string) {
  const document = await prisma.document.findFirst({
    where: { id: docGuid, deletedAt: null, isPublic: true },
    select: {
      id: true,
      title: true,
      documentType: true,
      currentRevisionNumber: true,
      updatedAt: true,
      contentMyst: true,
      contentSha256: true,
    },
  });
  if (!document) throw fail("DOCUMENT_NOT_FOUND", "Document not found", 404);
  if (contentHash(document.contentMyst) !== document.contentSha256)
    throw fail(
      "DOCUMENT_INTEGRITY_FAILURE",
      "Document integrity check failed",
      500,
    );
  return {
    ...metadata(document),
    nextAction:
      "Download contentUrl with local curl to read the published MyST Markdown as raw UTF-8. This public published-document URL requires no Authorization header. Use url for document links.",
  };
}
