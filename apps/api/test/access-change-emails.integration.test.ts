import { randomUUID } from "node:crypto";
import { describe, expect, it, vi } from "vitest";

vi.mock("../src/auth/email.js", () => ({
  sendAccessChangeEmail: vi.fn(),
}));

describe.runIf(process.env.RUN_INTEGRATION === "1")(
  "access change email delivery",
  () => {
    it("retries a failed delivery before sending the next change for the same person", async () => {
      const { prisma } = await import("@nucb/database");
      const { sendAccessChangeEmail } = await import("../src/auth/email.js");
      const { queueAccessChangeEmail, deliverAccessChangeEmails } =
        await import("../src/auth/access-change-emails.js");
      const send = vi.mocked(sendAccessChangeEmail);
      const logger = { info: vi.fn(), error: vi.fn() };
      const notice = {
        resourceId: randomUUID(),
        resourceName: "Email retry test",
        recipient: "retry@example.test",
      };
      try {
        await prisma.$transaction(async (tx) => {
          await queueAccessChangeEmail(tx, { ...notice, kind: "group_added" });
          await queueAccessChangeEmail(tx, {
            ...notice,
            kind: "group_removed",
          });
          await tx.accessChangeEmail.updateMany({
            where: { resourceId: notice.resourceId },
            data: { nextAttemptAt: new Date(0) },
          });
        });
        send.mockRejectedValueOnce(
          new Error("Provider temporarily unavailable"),
        );
        await deliverAccessChangeEmails(logger);
        expect(logger.error).toHaveBeenCalledOnce();
        const first = await prisma.accessChangeEmail.findFirstOrThrow({
          where: { resourceId: notice.resourceId, kind: "group_added" },
        });
        expect(first.attempts).toBe(1);
        expect(first.nextAttemptAt.getTime()).toBeGreaterThan(Date.now());
        await deliverAccessChangeEmails(logger);
        expect(send).toHaveBeenCalledTimes(1);
        await prisma.accessChangeEmail.update({
          where: { id: first.id },
          data: { nextAttemptAt: new Date(0) },
        });
        await deliverAccessChangeEmails(logger);
        await deliverAccessChangeEmails(logger);
        expect(send.mock.calls.map(([sent]) => sent.kind)).toEqual([
          "group_added",
          "group_added",
          "group_removed",
        ]);
        expect(
          await prisma.accessChangeEmail.count({
            where: { resourceId: notice.resourceId },
          }),
        ).toBe(0);
      } finally {
        await prisma.accessChangeEmail.deleteMany({
          where: { resourceId: notice.resourceId },
        });
        await prisma.$disconnect();
      }
    });
  },
);
