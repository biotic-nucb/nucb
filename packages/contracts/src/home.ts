import type { DocumentTypeData } from "./index.js";

export type SummaryPage<T> = { items: T[]; nextCursor: string | null };
export type DocumentPublicationDetails = {
  isPublic: boolean;
  ownerNames: string[];
  publishedAt: string;
  pendingRevisionCount: number;
};
export type WorkSummary = {
  sharedWithYou?: boolean;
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
    publication?: DocumentPublicationDetails;
  }>;
  savedEdit?: {
    documentId: string;
    id: string;
    rowVersion: number;
    publication?: DocumentPublicationDetails;
  };
};
export type PublicationSummary = DocumentPublicationDetails & {
  id: string;
  title: string;
  documentType: DocumentTypeData;
  owner: string | null;
  currentVersion: number;
  publishedVersion: number;
  actor: string | null;
  contributor: string | null;
  changeSummary: string | null;
  openCommentCount: number;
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
  relationship: "On your document" | "Your comment" | "On your draft";
  close?: { rowVersion: number };
  createdAt: string;
  href: string;
};
