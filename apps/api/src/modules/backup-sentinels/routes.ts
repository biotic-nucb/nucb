import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { Type, type Static } from "@sinclair/typebox";
import { prisma } from "@nucb/database";
import { fail } from "../../auth/principal.js";

const BackupSentinelBody = Type.Object(
  {
    id: Type.String({ format: "uuid" }),
    // The runner currently supplies a 256-bit lowercase hexadecimal token.
    // Keep this constrained so this internal endpoint cannot be used as an
    // arbitrary data-writing endpoint.
    value: Type.String({ pattern: "^[a-f0-9]{32,128}$" }),
  },
  { additionalProperties: false },
);
const BackupSentinelParams = Type.Object({
  id: Type.String({ format: "uuid" }),
});
const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;

function isLoopback(address: string | undefined) {
  return (
    address === "127.0.0.1" ||
    address === "::1" ||
    address === "::ffff:127.0.0.1"
  );
}

function hasBackupCredential(request: FastifyRequest) {
  const expected = process.env.BACKUP_SENTINEL_TOKEN;
  const supplied = request.headers["x-nucb-backup-token"];
  if (!expected || typeof supplied !== "string") return false;
  const expectedBytes = Buffer.from(expected);
  const suppliedBytes = Buffer.from(supplied);
  return (
    expectedBytes.length === suppliedBytes.length &&
    timingSafeEqual(expectedBytes, suppliedBytes)
  );
}

function requireBackupCaller(request: FastifyRequest) {
  // Do not use request.ip: trustProxy intentionally changes it for public
  // traffic. The raw peer is the container-local connection made by the host
  // runner through `docker compose exec app`.
  if (
    !isLoopback(request.raw.socket.remoteAddress) ||
    !hasBackupCredential(request)
  )
    throw fail(
      "BACKUP_CALLER_FORBIDDEN",
      "Backup caller is not authorized",
      403,
    );
}

export async function backupSentinelRoutes(app: FastifyInstance) {
  app.post<{ Body: Static<typeof BackupSentinelBody> }>(
    "/internal/backup-sentinels",
    { schema: { hide: true, body: BackupSentinelBody } },
    async (request, reply) => {
      requireBackupCaller(request);
      const { id, value } = request.body;
      const created = await prisma.$transaction(async (tx) => {
        await tx.backupSentinel.deleteMany({
          where: { createdAt: { lt: new Date(Date.now() - THIRTY_DAYS_MS) } },
        });
        return tx.backupSentinel.create({ data: { id, value } });
      });
      return reply.code(201).send({ id: created.id, value: created.value });
    },
  );

  app.delete<{ Params: Static<typeof BackupSentinelParams> }>(
    "/internal/backup-sentinels/:id",
    { schema: { hide: true, params: BackupSentinelParams } },
    async (request, reply) => {
      requireBackupCaller(request);
      await prisma.backupSentinel.deleteMany({
        where: { id: request.params.id },
      });
      return reply.code(204).send();
    },
  );
}
