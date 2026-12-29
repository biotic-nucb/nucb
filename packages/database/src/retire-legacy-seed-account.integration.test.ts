import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const name = `nucb_retire_test_${randomUUID().replaceAll("-", "")}`;
const migration = readFileSync(
  resolve(
    root,
    "prisma/migrations/20261024000000_retire_legacy_seed_account/migration.sql",
  ),
  "utf8",
);
const correction = migration
  .slice(migration.indexOf("DO $$"), migration.lastIndexOf("COMMIT;"))
  .trim();
const bindingMigration = readFileSync(
  resolve(
    root,
    "prisma/migrations/20261024010000_retired_account_draft_comment_bindings/migration.sql",
  ),
  "utf8",
);
const bindings = bindingMigration
  .replace(/^BEGIN;\s*/, "")
  .replace(/COMMIT;\s*$/, "");
const seeded = "00000000-0000-4000-8000-000000000001";
const registered = "00000000-0000-4000-8000-000000000099";
const placeholderEmail = "placeholder@example.test";
const registeredEmail = "registered@example.test";
const other = "00000000-0000-4000-8000-000000000002";
const docId = "doc_XRM845WSDE";
const deletedId = "doc_T8VQN2S4WY";
const oldTime = new Date("2020-01-01T00:00:00Z");
const future = new Date("2090-01-01T00:00:00Z");

integration("retire a legacy seed account in an isolated database", () => {
  let admin: PrismaClient;
  let db: PrismaClient;
  let url: string;
  beforeAll(async () => {
    admin = new PrismaClient();
    await admin.$executeRawUnsafe(`CREATE DATABASE "${name}"`);
    const parsed = new URL(process.env.DATABASE_URL!);
    parsed.pathname = `/${name}`;
    url = parsed.toString();
    const historical = mkdtempSync(join(tmpdir(), "nucb-retire-migrations-"));
    try {
      // The historical fixture needs to create the duplicate accounts that existed before username uniqueness.
      cpSync(join(root, "prisma"), historical, {
        recursive: true,
        filter: (source) =>
          basename(source) !== "20261228030000_unique_usernames",
      });
      execFileSync(
        "pnpm",
        [
          "exec",
          "prisma",
          "migrate",
          "deploy",
          "--schema",
          join(historical, "schema.prisma"),
        ],
        {
          cwd: root,
          env: { ...process.env, DATABASE_URL: url },
          timeout: 60_000,
        },
      );
    } finally {
      rmSync(historical, { recursive: true, force: true });
    }
    db = new PrismaClient({ datasourceUrl: url });
  }, 60_000);
  beforeEach(async () => {
    await db.$executeRawUnsafe(
      "TRUNCATE TABLE users, document_ownership_transfers, mcp_oauth_clients CASCADE",
    );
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
  const apply = (email = registeredEmail) =>
    db.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT set_config('nucb.retirement_user_id', ${registered}, true) AS user_id,
                                 set_config('nucb.retirement_user_email', ${email}, true) AS email,
                                 set_config('nucb.retirement_seed_email', ${placeholderEmail}, true) AS placeholder_email`;
      await tx.$executeRawUnsafe(correction);
      // The follow-up contains two statements, kept separate for prepared queries.
      for (const statement of bindings
        .split(";")
        .filter((value) => value.trim()))
        await tx.$executeRawUnsafe(statement);
    });
  async function fixture() {
    await db.user.createMany({
      data: [
        {
          id: seeded,
          displayName: "Fixture Author",
          email: placeholderEmail,
          passwordHash: "placeholder hash",
        },
        {
          id: registered,
          displayName: "Fixture Author",
          email: registeredEmail,
          passwordHash: "registered hash",
        },
        {
          id: other,
          displayName: "Other Author",
          passwordHash: "unrelated hash",
        },
      ],
    });
    await db.document.createMany({
      data: [docId, deletedId].map((id) => ({
        id,
        slug: id,
        title: "Preserve this document",
        documentType: "component" as const,
        contentMyst: "# Preserve this document\n\nPublished text.",
        createdBy: seeded,
        createdAt: oldTime,
        updatedAt: oldTime,
        deletedAt: id === deletedId ? oldTime : null,
      })),
    });
    await db.documentRevision.create({
      data: {
        documentId: docId,
        revisionNumber: 1,
        patch: {},
        parentContentSha256: "",
        contentSha256: "",
        editBaseRevisionNumber: 0,
        createdBy: seeded,
        createdAt: oldTime,
      },
    });
    await db.documentOwnershipTransfer.create({
      data: {
        migrationKey: "20261023000000_transfer_legacy_system_documents",
        documentId: docId,
        fromOwnerId: other,
        toOwnerId: seeded,
      },
    });
    const comment = await db.documentComment.create({
      data: {
        documentId: docId,
        body: "Keep my feedback",
        originalAnchor: {},
        currentAnchor: {},
        anchorHealth: "unanchored",
        lastReconciledRevision: 1,
        createdBy: seeded,
        createdAt: oldTime,
        updatedAt: oldTime,
      },
    });
    await db.commentEvent.create({
      data: {
        commentId: comment.id,
        documentId: docId,
        eventType: "created",
        revisionNumber: 1,
        actorId: seeded,
      },
    });
    await db.draft.create({
      data: {
        id: "draft_KD6W5K1BB5",
        instructions: "Keep unfinished work",
        assignedTo: seeded,
        createdBy: other,
      },
    });
    const target = await db.draftDocumentTarget.create({
      data: {
        draftId: "draft_KD6W5K1BB5",
        docGuid: docId,
        operation: "update",
        commentsInitializedAt: oldTime,
        commentPolicy: "owner_merge",
        commentEditorId: seeded,
      },
    });
    const snapshot = {
      policy: "owner_merge",
      editorId: seeded,
      targetId: target.id,
      comments: [
        {
          createdBy: seeded,
          body: "Frozen feedback",
          events: [{ actorId: seeded }],
        },
      ],
    };
    const proposal = await db.documentChangeProposal.create({
      data: {
        id: "proposal_KD6W5K1BB5",
        documentId: docId,
        baseRevisionNumber: 1,
        baseContentSha256: "",
        proposedContentSha256: "",
        patch: {},
        baseTitle: "Before",
        proposedTitle: "After",
        hunkCount: 0,
        createdBy: seeded,
        commentSnapshot: snapshot,
      },
    });
    await db.documentSavedEdit.create({
      data: {
        documentId: docId,
        userId: seeded,
        baseRevision: 1,
        contentMyst: "Unpublished copy",
        updatedAt: oldTime,
      },
    });
    await db.asset.create({
      data: {
        id: "asset-one",
        originalFilename: "figure.png",
        safeFilename: "figure.png",
        createdBy: seeded,
        createdVia: "web",
      },
    });
    await db.assetUploadCapability.create({
      data: {
        assetId: "asset-one",
        tokenHash: "a".repeat(64),
        declaredMediaType: "image/png",
        expiresAt: future,
      },
    });
    await db.webSession.createMany({
      data: [seeded, registered].map((userId) => ({
        userId,
        tokenHash: userId.padEnd(64, "0"),
        expiresAt: future,
      })),
    });
    await db.mcpOAuthClient.create({
      data: {
        id: "client",
        name: "Agent",
        redirectUris: ["https://example.com/callback"],
      },
    });
    const grant = await db.mcpClientGrant.create({
      data: {
        userId: seeded,
        clientId: "client",
        clientName: "Agent",
        scopes: ["documents:read"],
        resource: "http://localhost:3000/mcp",
        expiresAt: future,
      },
    });
    await db.oAuthAccessToken.create({
      data: {
        grantId: grant.id,
        tokenHash: "access",
        scopes: [],
        resource: grant.resource,
        expiresAt: future,
      },
    });
    await db.oAuthRefreshToken.create({
      data: {
        grantId: grant.id,
        tokenHash: "refresh",
        expiresAt: future,
      },
    });
    await db.passwordResetToken.create({
      data: {
        userId: seeded,
        tokenHash: "reset".padEnd(64, "0"),
        expiresAt: future,
      },
    });
    return { comment, grant, target, proposal };
  }

  it("moves live ownership, keeps immutable history, revokes access, and survives initialization", async () => {
    const { comment, grant, target, proposal } = await fixture();
    const before = await db.document.findUniqueOrThrow({
      where: { id: docId },
    });
    await apply();
    expect(await db.user.findUnique({ where: { id: seeded } })).toMatchObject({
      mergedIntoUserId: registered,
      disabledAt: expect.any(Date),
      passwordHash: null,
    });
    expect(
      await db.user.findUnique({ where: { id: registered } }),
    ).toMatchObject({ disabledAt: null, passwordHash: "registered hash" });
    expect(await db.document.findUnique({ where: { id: docId } })).toEqual({
      ...before,
      createdBy: registered,
    });
    expect(await db.document.count({ where: { createdBy: seeded } })).toBe(0);
    expect(await db.document.count({ where: { createdBy: registered } })).toBe(
      2,
    );
    expect(
      await db.documentOwnershipTransfer.count({
        where: { migrationKey: "20261024000000_retire_legacy_seed_account" },
      }),
    ).toBe(2);
    expect(await db.documentRevision.findFirst()).toMatchObject({
      createdBy: seeded,
      createdAt: oldTime,
    });
    expect(await db.commentEvent.findFirst()).toMatchObject({
      actorId: seeded,
    });
    expect(
      await db.documentComment.findUnique({ where: { id: comment.id } }),
    ).toMatchObject({
      createdBy: registered,
      body: comment.body,
      updatedAt: oldTime,
    });
    expect(await db.draft.findFirst()).toMatchObject({
      assignedTo: registered,
      createdBy: other,
    });
    expect(
      await db.draftDocumentTarget.findUnique({ where: { id: target.id } }),
    ).toMatchObject({ commentEditorId: registered });
    expect(
      await db.documentChangeProposal.findUnique({
        where: { id: proposal.id },
      }),
    ).toMatchObject({
      createdBy: registered,
      commentSnapshot: {
        editorId: registered,
        comments: [
          {
            createdBy: registered,
            body: "Frozen feedback",
            events: [{ actorId: seeded }],
          },
        ],
      },
    });
    expect(await db.documentSavedEdit.findFirst()).toMatchObject({
      userId: registered,
      contentMyst: "Unpublished copy",
      updatedAt: oldTime,
    });
    expect(await db.asset.findFirst()).toMatchObject({
      createdBy: registered,
    });
    expect(
      (await db.assetUploadCapability.findFirstOrThrow()).expiresAt.getTime(),
    ).toBeLessThan(Date.now());
    expect(
      await db.mcpClientGrant.findUnique({ where: { id: grant.id } }),
    ).toMatchObject({ userId: seeded, revokedAt: expect.any(Date) });
    expect(await db.oAuthAccessToken.findFirst()).toMatchObject({
      revokedAt: expect.any(Date),
    });
    expect(await db.oAuthRefreshToken.findFirst()).toMatchObject({
      revokedAt: expect.any(Date),
    });
    expect(await db.passwordResetToken.findFirst()).toMatchObject({
      usedAt: expect.any(Date),
    });
    expect(
      await db.webSession.findFirst({ where: { userId: seeded } }),
    ).toMatchObject({ revokedAt: expect.any(Date) });
    expect(
      await db.webSession.findFirst({ where: { userId: registered } }),
    ).toMatchObject({ revokedAt: null });
    execFileSync("pnpm", ["exec", "tsx", "src/initialize.ts"], {
      cwd: root,
      env: {
        ...process.env,
        DATABASE_URL: url,
      },
      timeout: 60_000,
    });
    expect(await db.user.findUnique({ where: { id: seeded } })).toMatchObject({
      disabledAt: expect.any(Date),
      passwordHash: null,
    });
    expect(await db.document.count({ where: { createdBy: seeded } })).toBe(0);
    expect(await db.editorialGuide.findFirst()).toMatchObject({
      createdBy: "00000000-0000-4000-8000-000000000004",
    });
  }, 60_000);

  it("refuses conflicting saved copies without transferring or disabling anything", async () => {
    await fixture();
    await db.documentSavedEdit.create({
      data: {
        documentId: docId,
        userId: registered,
        baseRevision: 1,
        contentMyst: "Another private copy",
      },
    });
    await expect(apply()).rejects.toThrow("both accounts have saved edits");
    expect(
      await db.document.findUnique({ where: { id: docId } }),
    ).toMatchObject({ createdBy: seeded });
    expect(await db.user.findUnique({ where: { id: seeded } })).toMatchObject({
      disabledAt: null,
      passwordHash: "placeholder hash",
    });
    expect(await db.documentSavedEdit.count()).toBe(2);
  });

  it("refuses an unexpected recipient instead of matching a display name", async () => {
    await fixture();
    await db.user.update({
      where: { id: registered },
      data: { email: "wrong@example.com" },
    });
    await expect(apply()).rejects.toThrow(
      "expected placeholder and registered account do not match",
    );
    expect(await db.document.count({ where: { createdBy: seeded } })).toBe(2);
  });

  it("refuses an incomplete retirement configuration", async () => {
    await fixture();
    await expect(apply("")).rejects.toThrow(
      "requires a distinct registered user ID and email",
    );
    expect(await db.document.count({ where: { createdBy: seeded } })).toBe(2);
  });

  it("leaves ordinary development seeds alone when the known registered account is absent", async () => {
    await db.user.create({
      data: {
        id: seeded,
        displayName: "Fixture Author",
        passwordHash: "development hash",
      },
    });
    await apply();
    expect(await db.user.findUnique({ where: { id: seeded } })).toMatchObject({
      disabledAt: null,
      passwordHash: "development hash",
    });
  });
  it("recognizes completed legacy migrations without replaying their schema changes", async () => {
    const migrations = [
      [
        "20261023000000_transfer_legacy_system_documents",
        "28f0fd3b06e882948ba2fa95a57d032f0ac6a31a431f28eff67d9c36d6d15587",
      ],
      [
        "20261024000000_retire_legacy_seed_account",
        "ad5a2513b91096a6f9dc27fbd43340b4d5b3caf9e12c24eb1403cbbf767f5d36",
      ],
      [
        "20261024010000_retired_account_draft_comment_bindings",
        "56d6691d4869e473d54140b76ce04fec1879f34e321036f476d62c411a462943",
      ],
    ] as const;
    const user = await db.user.create({
      data: { displayName: "Existing user" },
    });
    for (const [name, checksum] of migrations) {
      await db.$executeRaw`UPDATE "_prisma_migrations"
        SET migration_name = ${`${name.slice(0, 15)}archived`}, checksum = ${checksum}
        WHERE migration_name = ${name}`;
    }

    const run = () =>
      execFileSync("pnpm", ["exec", "tsx", "src/migrate-deploy.ts"], {
        cwd: root,
        env: { ...process.env, DATABASE_URL: url },
        timeout: 60_000,
      });
    run();
    run();
    for (const [name] of migrations) {
      const [match] = await db.$queryRaw<{ count: bigint }[]>`
        SELECT count(*) FROM "_prisma_migrations"
        WHERE migration_name IN (${name}, ${`${name.slice(0, 15)}archived`})
          AND finished_at IS NOT NULL AND rolled_back_at IS NULL
      `;
      expect(match?.count).toBe(2n);
    }
    expect(await db.user.findUnique({ where: { id: user.id } })).toEqual(user);
  }, 60_000);
});
