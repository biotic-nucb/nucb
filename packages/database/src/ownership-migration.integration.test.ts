import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { PrismaClient } from "@prisma/client";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const integration = describe.runIf(process.env.RUN_INTEGRATION === "1");
const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const migrationName = "20261027000000_shared_document_ownership";

integration("shared ownership migration from existing documents", () => {
  const databaseName = `nucb_ownership_${randomUUID().replaceAll("-", "")}`;
  let admin: PrismaClient;
  let db: PrismaClient;
  let temporary: string;
  let schema: string;
  let url: string;
  const ownerId = randomUUID(),
    otherId = randomUUID();
  const createdAt = new Date("2026-09-01T12:00:00.000Z");
  beforeAll(async () => {
    admin = new PrismaClient();
    await admin.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`);
    const parsed = new URL(process.env.DATABASE_URL!);
    parsed.pathname = `/${databaseName}`;
    url = parsed.toString();
    temporary = mkdtempSync(join(tmpdir(), "biotic-ownership-migration-"));
    cpSync(join(root, "prisma"), join(temporary, "prisma"), {
      recursive: true,
    });
    rmSync(join(temporary, "prisma/migrations", migrationName), {
      recursive: true,
    });
    schema = join(temporary, "prisma/schema.prisma");
    execFileSync(
      "pnpm",
      ["exec", "prisma", "migrate", "deploy", "--schema", schema],
      {
        cwd: root,
        env: { ...process.env, DATABASE_URL: url },
        timeout: 60_000,
      },
    );
    db = new PrismaClient({ datasourceUrl: url });
    await db.user.createMany({
      data: [
        { id: ownerId, displayName: "Existing owner" },
        { id: otherId, displayName: "Another user" },
      ],
    });
    await db.document.createMany({
      data: [
        {
          id: "doc_A7KRM3V9WX",
          slug: "existing",
          title: "Existing",
          documentType: "component",
          createdBy: ownerId,
          createdAt,
        },
        {
          id: "doc_B7KRM3V9WX",
          slug: "deleted",
          title: "Deleted",
          documentType: "component",
          createdBy: ownerId,
          createdAt,
          deletedAt: new Date(),
        },
      ],
    });
  }, 60_000);
  afterAll(async () => {
    await db?.$disconnect();
    if (admin) {
      await admin.$executeRawUnsafe(
        `DROP DATABASE IF EXISTS "${databaseName}" WITH (FORCE)`,
      );
      await admin.$disconnect();
    }
    if (temporary) rmSync(temporary, { recursive: true, force: true });
  });

  it("backfills current owners, initializes new owners and separates creator attribution from authority", async () => {
    execFileSync(
      "pnpm",
      [
        "exec",
        "prisma",
        "db",
        "execute",
        "--schema",
        schema,
        "--file",
        join(root, "prisma/migrations", migrationName, "migration.sql"),
      ],
      {
        cwd: root,
        env: { ...process.env, DATABASE_URL: url },
        timeout: 60_000,
      },
    );
    const memberships = await db.documentOwner.findMany({
      orderBy: { documentId: "asc" },
    });
    expect(memberships).toEqual([
      {
        documentId: "doc_A7KRM3V9WX",
        userId: ownerId,
        addedBy: ownerId,
        addedAt: createdAt,
      },
      {
        documentId: "doc_B7KRM3V9WX",
        userId: ownerId,
        addedBy: ownerId,
        addedAt: createdAt,
      },
    ]);
    expect(
      await db.document.findUniqueOrThrow({ where: { id: "doc_A7KRM3V9WX" } }),
    ).toMatchObject({ createdBy: ownerId, createdAt });
    await db.document.create({
      data: {
        id: "doc_C7KRM3V9WX",
        slug: "new",
        title: "New",
        documentType: "component",
        createdBy: otherId,
      },
    });
    expect(
      await db.documentOwner.findMany({
        where: { documentId: "doc_C7KRM3V9WX" },
      }),
    ).toEqual([expect.objectContaining({ userId: otherId, addedBy: otherId })]);
    await db.document.update({
      where: { id: "doc_A7KRM3V9WX" },
      data: { createdBy: otherId },
    });
    expect(
      await db.documentOwner.findMany({
        where: { documentId: "doc_A7KRM3V9WX" },
      }),
    ).toEqual([memberships[0]]);
    await expect(
      db.documentOwner.create({
        data: {
          documentId: "doc_C7KRM3V9WX",
          userId: otherId,
          addedBy: ownerId,
        },
      }),
    ).rejects.toMatchObject({ code: "P2002" });
  }, 60_000);
});
