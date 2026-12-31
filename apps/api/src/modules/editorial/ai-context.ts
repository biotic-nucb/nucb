import { readableDocument } from "../documents/visibility.js";
import {
  authoringReference,
  loadAuthoringContext,
} from "./authoring-context.js";
import { createHash } from "node:crypto";
import { prisma } from "@nucb/database";
import { DOCUMENT_TYPE_LABELS, manualAiContextPrompt } from "@nucb/contracts";
import { zipSync } from "fflate";
import { parseMystSource } from "@nucb/myst";
import { fail, type Principal } from "../../auth/principal.js";
import { assetStore } from "../assets/store.js";
import {
  assetReferenceAlias,
  findLocalAssetReferences,
} from "../assets/references.js";
import {
  CANONICAL_ASSET_PATH_PATTERN,
  MANAGED_ASSET_PATH_PATTERN,
} from "../assets/constants.js";
import { contentHash, titleFromContent } from "../documents/history.js";
import { reconstruct } from "../documents/routes.js";
import {
  draftDocumentEtag,
  draftForBrowser,
  openBrowserDraft,
  stageBrowserDraftAsset,
  stageDraftDocument,
  submitBrowserDraftChange,
} from "../protocol/service.js";
import {
  AI_CONTEXT_LIMITS,
  contextFileByName,
  expandContextFiles,
  type ContextFile,
} from "./context-files.js";
import {
  loadAiContextComments,
  renderAiContextComments,
} from "./context-comments.js";

const hash = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");

/** Only actual links on our site, never document-looking text or remote URLs. */
export function linkedContextDocuments(contentMyst: string) {
  const identities = new Set<string>();
  const origins = new Set(
    [
      process.env.WEB_ORIGIN ?? "http://localhost:5183",
      process.env.API_PUBLIC_URL ?? "http://localhost:3000",
    ].map((url) => new URL(url).origin),
  );
  const add = (destination: string) => {
    let path = destination.split(/[?#]/)[0]!;
    if (
      /^[a-z][a-z0-9+.-]*:/i.test(destination) ||
      destination.startsWith("//")
    ) {
      try {
        const url = new URL(destination, [...origins][0]);
        if (!origins.has(url.origin)) return;
        path = url.pathname;
      } catch {
        return;
      }
    }
    try {
      path = decodeURIComponent(path);
    } catch {
      return;
    }
    const documentRoute = /(?:^|\/)documents\/([^/]+?)(?:\.md)?\/?$/.exec(path);
    const markdownFile = /^(?:\.\/)?(?:context\/)?([^/]+)\.md$/.exec(path);
    const guid =
      /^(?:\.\/)?(doc_[ABCDEFGHJKMNPQRSTUVWXYZ][ABCDEFGHJKMNPQRSTUVWXYZ123456789]{9})$/.exec(
        path,
      );
    const identity = documentRoute?.[1] ?? markdownFile?.[1] ?? guid?.[1];
    if (identity) identities.add(identity);
  };
  type Node = {
    type?: string;
    url?: string;
    name?: string;
    value?: string;
    children?: Node[];
  };
  const visit = (node: Node) => {
    if (node.type === "link" && node.url) add(node.url);
    for (const child of node.children ?? []) visit(child);
  };
  visit(parseMystSource(contentMyst).tree as Node);
  return [...identities];
}

async function readableContextAsset(draftId: string, sourcePath: string) {
  const canonical = CANONICAL_ASSET_PATH_PATTERN.exec(sourcePath);
  const legacy = MANAGED_ASSET_PATH_PATTERN.exec(sourcePath);
  const asset = await prisma.asset.findFirst({
    where: {
      status: "ready",
      ...(canonical
        ? { canonicalName: canonical[1] }
        : legacy
          ? { id: legacy[1] }
          : {
              protocolDraftId: draftId,
              sourceAliases: { has: assetReferenceAlias(sourcePath) },
            }),
    },
    include: {
      references: {
        where: { referenceKind: "revision" },
        select: { id: true },
      },
    },
  });
  if (!asset || !(asset.protocolDraftId === draftId || asset.references.length))
    throw fail(
      "ASSET_REFERENCE_MISSING",
      `The asset referenced as ${sourcePath} is unavailable`,
      409,
    );
  return asset;
}

async function mainDraft(
  principal: Principal,
  draftGuid: string,
  rebase = false,
) {
  const draft = await openBrowserDraft(draftGuid, principal, { rebase });
  if (draft.targets.length !== 1 || draft.targets[0]!.operation === "delete")
    throw fail(
      "AI_CONTEXT_TARGET_INVALID",
      "AI context requires a single document draft",
      400,
    );
  const target = draft.targets[0]!;
  const document =
    target.operation === "update"
      ? await prisma.document.findFirst({
          where: { id: target.docGuid, deletedAt: null },
        })
      : null;
  if (target.operation === "update" && !document)
    throw fail("DOCUMENT_NOT_FOUND", "Document not found", 404);
  const documentType = target.documentType ?? document?.documentType ?? "guide";
  const contentMyst =
    target.candidate?.contentMyst ??
    (document
      ? (await reconstruct(document.id, target.baseVersion!, prisma, true))
          .contentMyst
      : `# Untitled ${DOCUMENT_TYPE_LABELS[documentType]}\n`);
  return { draft, target, documentType, contentMyst };
}

export async function downloadAiContext(
  principal: Principal,
  draftGuid: string,
) {
  const { draft, target, documentType, contentMyst } = await mainDraft(
    principal,
    draftGuid,
    true,
  );
  const { authoringGuide, specifications } = await loadAuthoringContext(
    [documentType],
    principal.userId,
  );
  const specification = specifications.get(documentType)!;
  const specificationId = specification.id;
  const authoringGuideFile = `context/${authoringGuide.id}.md`;
  const files: Record<string, Uint8Array> = Object.create(null);
  let size = 0;
  const add = (path: string, bytes: Uint8Array) => {
    size += bytes.byteLength - (files[path]?.byteLength ?? 0);
    if (!files[path] && Object.keys(files).length >= AI_CONTEXT_LIMITS.entries)
      throw fail(
        "AI_CONTEXT_TOO_MANY_FILES",
        "AI context contains too many files",
        413,
      );
    if (size > AI_CONTEXT_LIMITS.totalBytes)
      throw fail("AI_CONTEXT_TOO_LARGE", "AI context exceeds 100 MiB", 413);
    files[path] = bytes;
  };
  const addDocument = (
    path: string,
    document: { contentMyst: string; contentSha256: string },
  ) => {
    if (contentHash(document.contentMyst) !== document.contentSha256)
      throw fail(
        "DOCUMENT_INTEGRITY_FAILURE",
        "Document integrity check failed",
        500,
      );
    add(path, Buffer.from(document.contentMyst));
  };
  if (
    target.candidate &&
    contentHash(contentMyst) !== target.candidate.contentSha256
  )
    throw fail(
      "DOCUMENT_INTEGRITY_FAILURE",
      "Draft document integrity check failed",
      500,
    );
  addDocument(authoringGuideFile, authoringGuide);
  addDocument(`context/${specification.id}.md`, specification);
  const identities = linkedContextDocuments(contentMyst);
  const linked = await prisma.document.findMany({
    where: {
      deletedAt: null,
      currentRevisionNumber: { gt: 0 },
      AND: [await readableDocument(principal.userId)],
      OR: [{ id: { in: identities } }, { slug: { in: identities } }],
    },
  });
  for (const document of linked) {
    if (
      document.id === target.docGuid ||
      document.id === specificationId ||
      document.id === authoringGuide.id
    )
      continue;
    addDocument(`context/${document.id}.md`, document);
  }
  // Only the main document contributes assets. Linked documents stay text-only.
  const references = findLocalAssetReferences(contentMyst);
  const exportPaths = new Map<string, string>();
  for (const reference of new Map(
    references.map((ref) => [ref.sourcePath, ref]),
  ).values()) {
    const asset = await readableContextAsset(draft.id, reference.sourcePath);
    if (!asset.objectKey || !asset.sha256)
      throw fail(
        "ASSET_NOT_FOUND",
        "A referenced draft asset was not found",
        404,
      );
    const object = await assetStore().get(asset.objectKey);
    if (hash(object.bytes) !== asset.sha256 || object.sha256 !== asset.sha256)
      throw fail(
        "ASSET_HASH_MISMATCH",
        "Stored asset integrity check failed",
        500,
      );
    // Pending agent uploads can still contain local paths. Export their
    // immutable paths so the ZIP never contains absolute or parent paths.
    const path = asset.canonicalName
      ? `assets/${asset.canonicalName}`
      : reference.sourcePath.replace(/^\.\//, "");
    if (
      !asset.canonicalName &&
      !MANAGED_ASSET_PATH_PATTERN.test(reference.sourcePath)
    )
      throw fail(
        "ASSET_REFERENCE_INVALID",
        "The referenced asset path is invalid",
        400,
      );
    add(path, object.bytes);
    exportPaths.set(reference.sourcePath, `./${path}`);
  }
  let exportedContent = contentMyst;
  for (const reference of [...references].reverse()) {
    const path = exportPaths.get(reference.sourcePath)!;
    exportedContent =
      exportedContent.slice(0, reference.sourceStart) +
      path +
      exportedContent.slice(reference.sourceEnd);
  }
  add(`${target.docGuid}.md`, Buffer.from(exportedContent));
  const comments = await loadAiContextComments(
    draft.id,
    target.id,
    target.docGuid,
  );
  add(
    "comments.md",
    Buffer.from(renderAiContextComments(draft.id, target.docGuid, comments)),
  );
  add("PROMPT.txt", Buffer.from(manualAiContextPrompt(draft.id) + "\n"));
  add(
    "ai-context.json",
    Buffer.from(
      JSON.stringify(
        {
          draftGuid: draft.id,
          docGuid: target.docGuid,
          documentFile: `${target.docGuid}.md`,
          documentSpecification: `context/${specificationId}.md`,
          authoringGuide: {
            ...authoringReference(authoringGuide),
            file: authoringGuideFile,
          },
          documentEtag: target.candidate
            ? draftDocumentEtag(target.candidate)
            : null,
          instructions: draft.instructions,
          downloadedAt: new Date().toISOString(),
          workspaceRevision: draft.workspaceRevision,
          feedbackSequence: Math.max(
            draft.feedbackSequence,
            ...comments.draft.map((comment) => comment.feedbackSequence),
          ),
          commentsFile: "comments.md",
          promptFile: "PROMPT.txt",
          comments,
        },
        null,
        2,
      ),
    ),
  );
  add(
    "README.txt",
    Buffer.from(
      `AI context for ${draft.id}\n\nUse PROMPT.txt for this archive's suggested prompt. If another prompt names a different draft, ask for the matching context before editing. Upload returned files to the same draft: ${draft.id}.\n\nEdit ${target.docGuid}.md and keep its filename. Read the shared document authoring guidelines at ${authoringGuideFile} and the style guide at context/${specificationId}.md before writing. The shared guidelines apply to every document type; the style guide adds type-specific requirements.\n\n${draft.instructions}\n\nRead comments.md for the draft comment snapshot, including inherited comments and unanchored quotes. Closed history is included separately. ai-context.json includes the same snapshot with full anchors and history. Address open feedback and summarize what you changed. Closure is permanent and requires an explicit authorized action. Uploading files never closes omitted comments. Comments on someone else’s document stay local to the draft/proposal.\n\nPut new attachments in assets/ and reference them from the main Markdown document. Any file extension is accepted up to 10 MB per file. Use image syntax for PNG, JPEG, WebP, or SVG, and ordinary Markdown download links for other files. Keep existing asset references unless replacing those assets. Files in context/ are reference material; their assets are intentionally omitted.\n\nReturn the edited Markdown and its assets as files or a ZIP. You may also upload the original ZIP alongside edited files; loose files override archived copies. Other documents and unreferenced files are ignored. Uploading prepares a draft for review; publish or propose it from the draft preview.\n`,
    ),
  );
  return Buffer.from(zipSync(files));
}

export async function uploadAiContext(
  principal: Principal,
  draftGuid: string,
  uploads: ContextFile[],
) {
  // Expand and overlay everything before deciding which files belong to the draft.
  const files = expandContextFiles(uploads);
  const manifest = contextFileByName(files, "ai-context.json");
  if (manifest) {
    let metadata: unknown;
    try {
      metadata = JSON.parse(
        new TextDecoder("utf-8", { fatal: true }).decode(manifest.bytes),
      );
    } catch {
      throw fail(
        "AI_CONTEXT_MANIFEST_INVALID",
        "ai-context.json must contain valid UTF-8 JSON",
        400,
      );
    }
    if (
      !metadata ||
      typeof metadata !== "object" ||
      !("draftGuid" in metadata) ||
      typeof metadata.draftGuid !== "string" ||
      !("docGuid" in metadata) ||
      typeof metadata.docGuid !== "string"
    )
      throw fail(
        "AI_CONTEXT_MANIFEST_INVALID",
        "ai-context.json must identify its draft and document",
        400,
      );
    // Check identity before opening or modifying the destination draft.
    const destination = await draftForBrowser(draftGuid, principal);
    if (
      metadata.draftGuid !== destination.id ||
      destination.targets.length !== 1 ||
      metadata.docGuid !== destination.targets[0]!.docGuid
    )
      throw fail(
        "AI_CONTEXT_DRAFT_MISMATCH",
        `These files identify draft ${metadata.draftGuid} and document ${metadata.docGuid}, but this upload is for ${destination.id}. Open the matching draft or download this draft's context again.`,
        409,
      );
  }
  const { draft, target } = await mainDraft(principal, draftGuid);
  const main =
    contextFileByName(files, `${target.docGuid}.md`) ??
    contextFileByName(files, "document.md");
  if (!main)
    throw fail(
      "AI_CONTEXT_DOCUMENT_MISSING",
      `Upload ${target.docGuid}.md with the edited draft`,
      400,
    );
  if (main.bytes.byteLength > 2_000_000)
    throw fail(
      "PROPOSAL_TOO_LARGE",
      "The document exceeds the byte limit",
      413,
    );
  let contentMyst: string;
  try {
    contentMyst = new TextDecoder("utf-8", { fatal: true }).decode(main.bytes);
  } catch {
    throw fail("DOCUMENT_ENCODING_INVALID", "The document must be UTF-8", 400);
  }
  titleFromContent(contentMyst);
  const references = findLocalAssetReferences(contentMyst);
  const assets = new Map<string, { bytes: Uint8Array; filename: string }>();
  for (const reference of references) {
    const uploaded = contextFileByName(files, reference.alias);
    if (uploaded)
      assets.set(reference.alias, {
        bytes: uploaded.bytes,
        filename: reference.alias,
      });
    else {
      await readableContextAsset(draft.id, reference.sourcePath);
    }
  }
  const replacements = new Map<string, string>();
  for (const [alias, asset] of assets) {
    // Reuse unchanged canonical files. A changed file gets a new immutable name.
    const existing = await prisma.asset.findFirst({
      where: { canonicalName: alias, status: "ready" },
      include: {
        references: {
          where: { referenceKind: "revision" },
          select: { id: true },
        },
      },
    });
    if (
      existing &&
      existing.sha256 === hash(asset.bytes) &&
      (existing.protocolDraftId === draft.id || existing.references.length)
    )
      continue;
    const staged = await stageBrowserDraftAsset({
      draftGuid,
      principal,
      ...asset,
    });
    replacements.set(alias, staged.sourcePath);
  }
  for (const reference of [...references].reverse()) {
    const replacement = replacements.get(reference.alias);
    if (replacement)
      contentMyst =
        contentMyst.slice(0, reference.sourceStart) +
        replacement +
        contentMyst.slice(reference.sourceEnd);
  }
  await stageDraftDocument({
    draftGuid,
    principal,
    docGuid: target.docGuid,
    bytes: Buffer.from(contentMyst),
    ifMatch: target.candidate ? draftDocumentEtag(target.candidate) : undefined,
    editorType: "agent",
  });
  const result = await submitBrowserDraftChange(principal, draftGuid);
  return {
    ...result,
    uploadedAssets: assets.size,
    ignoredFiles: files.size - 1 - assets.size,
  };
}
