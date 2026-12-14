import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const name = `nucb_summary_test_${randomUUID().replaceAll("-", "")}`;
const migration = readFileSync(
  resolve(
    root,
    "prisma/migrations/20261024020000_component_summary_optional/migration.sql",
  ),
  "utf8",
);
const owner = "00000000-0000-4000-8000-000000000002";
const guideId = "doc_C8VQN2S4WY";
const oldSection = `## Component Summary

Every Component should have an associated **Component Summary**: a condensed overview, ideally one page, built around figures and tables. Include a prominent link near the top of the Component document to its Component Summary, and ensure the summary links back to this full Component document. Keep the summary aligned with the component's current revision, especially when its function, interfaces, performance, or limitations change.
`;
const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const lines = (value: string) => value.match(/[^\n]*\n|[^\n]+/g) ?? [];

integration("retire the separate Component Summary requirement", () => {
  let admin: PrismaClient;
  let db: PrismaClient;
  let url: string;

  beforeAll(async () => {
    admin = new PrismaClient();
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    const parsed = new URL(process.env.DATABASE_URL!);
    parsed.pathname = `/${name}`;
    url = parsed.toString();
    execFileSync("pnpm", ["exec", "prisma", "migrate", "deploy"], {
      cwd: root,
      env: { ...process.env, DATABASE_URL: url },
      timeout: 60_000,
    });
    db = new PrismaClient({ datasourceUrl: url });
  }, 60_000);

  beforeEach(async () => {
    await db.$executeRawUnsafe("TRUNCATE TABLE users CASCADE");
    await db.user.create({ data: { id: owner, displayName: "Guide owner" } });
  });

  afterAll(async () => {
    await db?.$disconnect();
    if (admin) {
      await admin.$executeRawUnsafe(
        `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`,
      );
      await admin.$disconnect();
    }
  });

  const apply = () => db.$executeRawUnsafe(migration);
  const initialize = () =>
    execFileSync("pnpm", ["exec", "tsx", "src/initialize.ts"], {
      cwd: root,
      env: { ...process.env, DATABASE_URL: url, NODE_ENV: "development" },
      timeout: 60_000,
    });
  async function fixture(contentMyst: string, id = guideId) {
    return db.document.create({
      data: {
        id,
        slug: id,
        title: "Edited Component style guide",
        documentType: "document_spec",
        contentMyst,
        contentSha256: hash(contentMyst),
        createdBy: owner,
        revisions: {
          create: {
            revisionNumber: 1,
            patch: {
              format: "nucb-line-patch",
              version: 1,
              newline: "lf",
              hunks: [{ start: 0, removed: [], added: lines(contentMyst) }],
            },
            parentContentSha256: hash(""),
            contentSha256: hash(contentMyst),
            editBaseRevisionNumber: 0,
            createdBy: owner,
          },
        },
      },
    });
  }

  it("preserves authored text and ownership, records a reversible revision, and survives initialization", async () => {
    const prefix = "# Components\n\nCustom guidance: α, 🧬, and tables.\n\n";
    const suffix =
      "\n## Evidence\n\nKeep this edited section without a final newline.";
    const original = await fixture(prefix + oldSection + suffix);
    const unrelated = await fixture(original.contentMyst, "doc_G3TYW8N2QC");
    await apply();
    const revised = await db.document.findUniqueOrThrow({
      where: { id: guideId },
    });
    expect(revised.contentMyst).toBe(
      prefix +
        "A Component document is self-contained; a separate summary document is not required.\n" +
        suffix,
    );
    expect(revised).toMatchObject({
      createdBy: owner,
      title: original.title,
      currentRevisionNumber: 2,
      contentSha256: hash(revised.contentMyst),
    });
    expect(
      await db.document.findUnique({ where: { id: unrelated.id } }),
    ).toEqual(unrelated);
    const revision = await db.documentRevision.findUniqueOrThrow({
      where: {
        documentId_revisionNumber: { documentId: guideId, revisionNumber: 2 },
      },
    });
    expect(revision).toMatchObject({
      parentRevisionNumber: 1,
      parentContentSha256: original.contentSha256,
      contentSha256: revised.contentSha256,
      editBaseRevisionNumber: 1,
      createdBy: owner,
      linesAdded: 1,
      linesDeleted: 3,
    });
    const patch = revision.patch as {
      hunks: { start: number; removed: string[]; added: string[] }[];
    };
    expect(patch).toMatchObject({
      format: "nucb-line-patch",
      version: 1,
      newline: "lf",
    });
    expect(patch.hunks).toHaveLength(1);
    const hunk = patch.hunks[0]!;
    const forward = lines(original.contentMyst);
    expect(
      forward.splice(hunk.start, hunk.removed.length, ...hunk.added),
    ).toEqual(hunk.removed);
    expect(forward.join("")).toBe(revised.contentMyst);
    const backward = lines(revised.contentMyst);
    expect(
      backward.splice(hunk.start, hunk.added.length, ...hunk.removed),
    ).toEqual(hunk.added);
    expect(backward.join("")).toBe(original.contentMyst);
    await apply();
    initialize();
    expect(await db.document.findUnique({ where: { id: guideId } })).toEqual(
      revised,
    );
    expect(
      await db.documentRevision.count({ where: { documentId: guideId } }),
    ).toBe(2);
  }, 60_000);

  it("leaves an already edited requirement and its history untouched", async () => {
    const original = await fixture(
      "# Components\n\n" +
        oldSection.replace("Every Component should", "Some Components may"),
    );
    await apply();
    expect(await db.document.findUnique({ where: { id: guideId } })).toEqual(
      original,
    );
    expect(await db.documentRevision.count()).toBe(1);
  });

  it("initializes fresh guides without a separate summary requirement", () => {
    initialize();
    return db.document
      .findUniqueOrThrow({ where: { id: guideId } })
      .then((guide) => {
        expect(guide.contentMyst).not.toContain("## Component Summary");
        expect(guide.contentMyst).toContain(
          "a separate summary document is not required",
        );
      });
  }, 60_000);

  it("initializes an empty database and preserves existing guide versions on retry", async () => {
    await db.$executeRawUnsafe("TRUNCATE TABLE users CASCADE");
    initialize();
    const system = await db.user.findFirstOrThrow();
    expect(await db.user.count()).toBe(1);
    expect(system).toMatchObject({ email: null, passwordHash: null });
    const guide = await db.editorialGuide.findFirstOrThrow();
    const version = await db.editorialGuideVersion.findFirstOrThrow({
      where: { guideId: guide.id },
    });
    await db.editorialGuideVersion.update({
      where: { guideId_versionNumber: { guideId: guide.id, versionNumber: 1 } },
      data: {
        contentMyst: "Edited guidance",
        contentSha256: hash("Edited guidance"),
      },
    });
    await db.editorialGuide.update({
      where: { id: guide.id },
      data: { currentVersion: 2, title: "Edited guide title" },
    });

    initialize();
    expect(
      await db.editorialGuide.findUnique({ where: { id: guide.id } }),
    ).toMatchObject({
      currentVersion: 2,
      title: "Edited guide title",
    });
    expect(
      await db.editorialGuideVersion.findFirst({
        where: { guideId: guide.id },
      }),
    ).toMatchObject({
      versionNumber: version.versionNumber,
      contentMyst: "Edited guidance",
    });
    expect(await db.user.count()).toBe(1);
  }, 60_000);
});
