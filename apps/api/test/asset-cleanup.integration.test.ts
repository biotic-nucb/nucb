import { createHash, randomUUID } from "node:crypto";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  MemoryAssetStore,
  setAssetStoreForTests,
} from "../src/modules/assets/store.js";

dotenv.config({
  path: resolve(dirname(fileURLToPath(import.meta.url)), "../../../.env"),
  quiet: true,
});

describe.runIf(process.env.RUN_INTEGRATION === "1")(
  "staged asset cleanup",
  () => {
    let prisma: typeof import("@nucb/database").prisma;
    let assetGuid: typeof import("@nucb/database").assetGuid;
    let draftGuid: typeof import("@nucb/database").draftGuid;
    let cleanupStagedAssets: typeof import("../src/modules/assets/service.js").cleanupStagedAssets;
    const userId = randomUUID();
    const guideId = randomUUID();
    const store = new MemoryAssetStore();
    // Keep all real development uploads outside the cleanup window.
    const cutoff = new Date(1);
    let createdUser = false;

    beforeAll(async () => {
      ({ prisma, assetGuid, draftGuid } = await import("@nucb/database"));
      ({ cleanupStagedAssets } =
        await import("../src/modules/assets/service.js"));
      setAssetStoreForTests(store);
      await prisma.user.create({
        data: { id: userId, displayName: "Asset cleanup test" },
      });
      createdUser = true;
      await prisma.editorialGuide.create({
        data: {
          id: guideId,
          title: "Asset cleanup guide",
          createdBy: userId,
        },
      });
    });

    afterAll(async () => {
      if (createdUser) {
        await prisma.asset.deleteMany({ where: { createdBy: userId } });
        await prisma.draft.deleteMany({ where: { createdBy: userId } });
        await prisma.editorialDraft.deleteMany({
          where: { createdBy: userId },
        });
        await prisma.editorialGuide.deleteMany({
          where: { createdBy: userId },
        });
        await prisma.user.delete({ where: { id: userId } });
      }
      setAssetStoreForTests();
      await prisma?.$disconnect();
    });

    async function draft(status: string, expiresAt: Date | null = null) {
      return prisma.draft.create({
        data: {
          id: draftGuid(),
          instructions: "Keep the uploaded figure for review",
          assignedTo: userId,
          createdBy: userId,
          status,
          expiresAt,
          // Expiring a transfer credential must not expire the draft's assets.
          bearerExpiresAt: new Date(0),
          reviewStatus: "awaiting_review",
        },
      });
    }

    async function asset(
      container: {
        protocolDraftId?: string;
        stagingDraftId?: string;
      } = {},
    ) {
      const id = assetGuid();
      const bytes = Buffer.from("original attachment");
      const sha256 = createHash("sha256").update(bytes).digest("hex");
      const objectKey = `assets/${id}/original/${sha256}`;
      const previewObjectKey = `assets/${id}/preview/${sha256}`;
      await store.put(objectKey, bytes, {
        contentType: "image/png",
        sha256,
      });
      await store.put(previewObjectKey, bytes, {
        contentType: "image/webp",
        sha256,
      });
      return prisma.asset.create({
        data: {
          id,
          status: "ready",
          originalFilename: "figure.png",
          safeFilename: "figure.png",
          createdBy: userId,
          createdVia: "mcp",
          createdAt: new Date(0),
          objectKey,
          previewObjectKey,
          ...container,
        },
      });
    }

    async function expectRetained(row: Awaited<ReturnType<typeof asset>>) {
      expect(
        await prisma.asset.findUnique({ where: { id: row.id } }),
      ).not.toBeNull();
      expect(await store.head(row.objectKey!)).not.toBeNull();
      expect(await store.head(row.previewObjectKey!)).not.toBeNull();
    }

    async function expectDeleted(row: Awaited<ReturnType<typeof asset>>) {
      expect(
        await prisma.asset.findUnique({ where: { id: row.id } }),
      ).toBeNull();
      expect(await store.head(row.objectKey!)).toBeNull();
      expect(await store.head(row.previewObjectKey!)).toBeNull();
    }

    it("retains old uploads in active drafts regardless of expired bearer credentials", async () => {
      const drafts = await Promise.all([
        draft("ready"),
        draft("in_progress"),
        draft("in_progress", new Date(Date.now() + 60_000)),
        draft("committing", new Date(0)),
      ]);
      const retained = await Promise.all(
        drafts.map((row) => asset({ protocolDraftId: row.id })),
      );
      await cleanupStagedAssets(cutoff);
      for (const row of retained) await expectRetained(row);
    });

    it("collects abandoned uploads and releases draft uploads on publication, discard, or explicit expiration", async () => {
      const drafts = await Promise.all([
        draft("in_progress"),
        draft("in_progress"),
        draft("in_progress"),
        draft("in_progress"),
      ]);
      const released = await Promise.all(
        drafts.map((row) => asset({ protocolDraftId: row.id })),
      );
      await cleanupStagedAssets(cutoff);
      for (const row of released) await expectRetained(row);
      await Promise.all([
        prisma.draft.update({
          where: { id: drafts[0]!.id },
          data: { status: "committed" },
        }),
        prisma.draft.update({
          where: { id: drafts[1]!.id },
          data: { status: "cancelled" },
        }),
        prisma.draft.update({
          where: { id: drafts[2]!.id },
          data: { expiresAt: new Date(0) },
        }),
        prisma.draft.update({
          where: { id: drafts[3]!.id },
          data: { status: "expired" },
        }),
      ]);
      released.push(await asset());
      await cleanupStagedAssets(cutoff);
      for (const row of released) await expectDeleted(row);
    });

    it("retains legacy editorial draft uploads until the draft closes", async () => {
      const editorial = await prisma.editorialDraft.create({
        data: {
          id: draftGuid(),
          subject: "Figure review",
          instructions: "Review the figure",
          guideId,
          guideVersion: 1,
          assignedTo: userId,
          createdBy: userId,
        },
      });
      const upload = await asset({ stagingDraftId: editorial.id });
      await cleanupStagedAssets(cutoff);
      await expectRetained(upload);
      await prisma.editorialDraft.update({
        where: { id: editorial.id },
        data: { status: "withdrawn" },
      });
      await cleanupStagedAssets(cutoff);
      await expectDeleted(upload);
    });
  },
);
