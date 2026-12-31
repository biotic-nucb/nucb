import { createHash } from "node:crypto";
import {
  DOCUMENT_TYPE_GUIDE_IDS,
  Prisma,
  prisma,
  SYSTEM_USER_ID,
} from "./index.js";
import { DOCUMENT_AUTHORING_GUIDE } from "./authoring-guide.js";
import { DEFINITION_DOCUMENT_SPECIFICATION } from "./definition-specification.js";

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const initialPatch = (value: string) => ({
  format: "nucb-line-patch",
  version: 1,
  newline: "lf",
  hunks: [
    { start: 0, removed: [], added: value.match(/[^\n]*\n|[^\n]+/g) ?? [] },
  ],
});

async function ensureDocument(
  db: Prisma.TransactionClient,
  input: {
    id: string;
    slug: string;
    title: string;
    documentType: keyof typeof DOCUMENT_TYPE_GUIDE_IDS;
    contentMyst: string;
  },
): Promise<void> {
  if (
    await db.document.findUnique({
      where: { id: input.id },
      select: { id: true },
    })
  )
    return;
  const patch = initialPatch(input.contentMyst);
  await db.document.create({
    data: {
      ...input,
      isPublic: true,
      contentSha256: hash(input.contentMyst),
      createdBy: SYSTEM_USER_ID,
      revisions: {
        create: {
          revisionNumber: 1,
          patch,
          parentContentSha256: hash(""),
          contentSha256: hash(input.contentMyst),
          titleChanged: true,
          previousTitle: "",
          newTitle: input.title,
          linesAdded: patch.hunks[0].added.length,
          linesDeleted: 0,
          editBaseRevisionNumber: 0,
          createdBy: SYSTEM_USER_ID,
        },
      },
    },
  });
}

const documentTypeGuides = [
  {
    id: DOCUMENT_TYPE_GUIDE_IDS.component,
    slug: "document-type-component",
    title: "Component style guide",
    documentType: "document_spec" as const,
    contentMyst: `# Component documents

A **Component** document describes a reusable biological or technical entity, such as a DNA part, construct, strain, reagent, device, module, or complete system. It records the component's purpose, composition, behavior, requirements, provenance, and links to relevant sequences, protocols, data, and references. Components may contain or depend on other components.

Components are what you build with.

A Component document is self-contained; a separate summary document is not required.
`,
  },
  {
    id: DOCUMENT_TYPE_GUIDE_IDS.component_summary,
    slug: "document-type-component-summary",
    title: "Component Summary style guide",
    documentType: "document_spec" as const,
    contentMyst: `# Component Summary documents

A **Component Summary** is a very condensed, figure and table heavy overview of one associated Component document. Aim for a single readable page that helps someone quickly understand the component and judge whether it fits their needs.

## Content

- Name the component, state its purpose in one or two sentences, and link prominently to the full Component document near the top.
- Use a clear figure to show the component's structure, function, or inputs and outputs.
- Use compact tables for its key interfaces, operating conditions, performance, and practical limitations. Include units and essential context for quantitative claims.
- Keep prose, captions, and labels brief. Prioritize facts needed to understand and select the component; link to the full document for supporting methods, evidence, and detail.
- Summarize only information supported by the associated Component document. Mark unknowns and preserve qualifications rather than inventing or overstating results.

## Definition of done

- The summary is ideally one page at a readable size, with figures and tables carrying most of the information.
- The full Component document is linked from the summary, and that Component links back to this Component Summary near its top.
- The summary identifies the Component revision it summarizes and is kept consistent with it as the Component changes.
`,
  },
  {
    id: DOCUMENT_TYPE_GUIDE_IDS.protocol,
    slug: "document-type-protocol",
    title: "Protocol style guide",
    documentType: "document_spec" as const,
    contentMyst: `# Protocol documents

A **Protocol** document defines a reproducible procedure for accomplishing a task or transforming specified inputs into outputs. It records prerequisites, materials, equipment, ordered steps, parameters, expected results, safety information, validation status, and references. Protocols may invoke other protocols as subprocedures.

Protocols are what you do.
`,
  },
  {
    id: DOCUMENT_TYPE_GUIDE_IDS.definition,
    documentType: "document_spec" as const,
    ...DEFINITION_DOCUMENT_SPECIFICATION,
  },
  {
    id: DOCUMENT_TYPE_GUIDE_IDS.guide,
    slug: "document-type-guide",
    title: "Guide style guide",
    documentType: "document_spec" as const,
    contentMyst: `# Guide documents

A **Guide** document provides explanatory documentation that helps people understand, select, or use components and protocols. Guides include tutorials, how-to articles, conceptual overviews, troubleshooting information, and reference material. Unlike components and protocols, guides are narrative rather than canonical specifications.

Guides explain how and why.
`,
  },
  {
    id: DOCUMENT_TYPE_GUIDE_IDS.document_spec,
    slug: "document-type-document-spec",
    title: "Writing style guides",
    documentType: "document_spec" as const,
    contentMyst: `# Style guides

A **style guide** defines the purpose, expected content, and authoring expectations for a document type. It is a meta-document: it guides the creation and editing of other documents rather than recording a biological component, procedure, or explanatory guide.

Style guides define how documents in the system should be written.
`,
  },
];

const guideContent = `# NucleusB editorial style

- Preserve the document's technical meaning.
- Prefer concise, direct sentences and descriptive headings.
- Keep valid MyST syntax, links, directives, and citations intact.
- Address relevant open comments when the task asks for them.
- Return a complete document proposal; never publish it directly.
`;
const editorialGuideId = "10000000-0000-4000-8000-000000000001";

try {
  await prisma.$transaction(async (db) => {
    // Serialize initialization so two installs cannot create duplicate guides.
    await db.$queryRaw`SELECT 1 AS locked FROM pg_advisory_xact_lock(2136943813)`;
    if (
      process.argv.includes("--if-empty") &&
      (await db.user.findFirst({ select: { id: true } }))
    )
      return;

    await db.user.upsert({
      where: { id: SYSTEM_USER_ID },
      update: {},
      create: { id: SYSTEM_USER_ID, displayName: "System" },
    });

    for (const document of [...documentTypeGuides, DOCUMENT_AUTHORING_GUIDE]) {
      await ensureDocument(db, document);
    }

    if (
      await db.editorialGuide.findUnique({
        where: { id: editorialGuideId },
        select: { id: true },
      })
    )
      return;
    await db.editorialGuide.create({
      data: {
        id: editorialGuideId,
        title: "NucleusB editorial style",
        createdBy: SYSTEM_USER_ID,
        versions: {
          create: {
            versionNumber: 1,
            contentMyst: guideContent,
            contentSha256: hash(guideContent),
            createdBy: SYSTEM_USER_ID,
          },
        },
      },
    });
  });
} finally {
  await prisma.$disconnect();
}
