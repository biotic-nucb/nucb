import type { DocumentTypeData } from "./index.js";

export type SummaryPage<T> = { items: T[]; nextCursor: string | null };
export type WorkSummary = {
  id: string;
  kind: "draft" | "saved-edits";
  title: string;
  label: string;
  documentType?: DocumentTypeData | null;
  updatedAt: string;
  reviewStatus: string | null;
  reviewable: boolean;
  href: string;
  targets: Array<{
    id: string;
    title: string;
    operation: string;
    documentType?: DocumentTypeData | null;
  }>;
  savedEdit?: { documentId: string; id: string; rowVersion: number };
};
export type PublicationSummary = {
  id: string;
  title: string;
  documentType: DocumentTypeData;
  owner: string;
  currentVersion: number;
  publishedVersion: number;
  publishedAt: string;
  actor: string | null;
  contributor: string | null;
  changeSummary: string | null;
  openCommentCount: number;
  pendingRevisionCount: number;
  hasSavedEdits: boolean;
};
export type DiscussionSummary = {
  id: string;
  documentId: string;
  documentTitle: string;
  documentType?: DocumentTypeData;
  author: string;
  authorId: string;
  excerpt: string;
  relationship: "On your document" | "Your comment";
  createdAt: string;
  href: string;
};
