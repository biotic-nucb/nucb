import { randomUUID } from "node:crypto";
import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { describe, expect, it, vi } from "vitest";

describe.runIf(process.env.RUN_INTEGRATION === "1")(
  "email delivery preferences",
  () => {
    it("unsubscribes an address without an account and restores delivery from settings after signup", async () => {
      const [
        { prisma },
        { buildApp },
        { tokenHash, createSession, sessionCookieName },
        { sendDocumentInvitationEmail, sendPasswordResetEmail },
      ] = await Promise.all([
        import("@nucb/database"),
        import("../src/app.js"),
        import("../src/auth/session.js"),
        import("../src/auth/email.js"),
      ]);
      const app = buildApp();
      const email = `${randomUUID()}@example.test`;
      const emailKey = tokenHash(email);
      const settings = "/api/v1/auth/email-preferences";
      const unsubscribe = "/api/v1/auth/unsubscribe";
      vi.stubEnv("SES_EMAIL_FROM", "no-reply@example.test");
      const transport = vi
        .spyOn(SESv2Client.prototype, "send")
        .mockImplementation(() => Promise.resolve({}));
      const logger = { info: vi.fn() };
      const deliver = (recipient = email) =>
        sendDocumentInvitationEmail(
          recipient,
          "Apples",
          "account-token",
          logger,
          "doc_XRM845WSDE",
        );
      try {
        const anonymous = await app.inject({ url: settings });
        expect(anonymous.statusCode).toBe(401);
        expect(
          (
            await app.inject({
              method: "PUT",
              url: settings,
              payload: { enabled: true },
            })
          ).statusCode,
        ).toBe(401);
        expect(await prisma.user.findUnique({ where: { email } })).toBeNull();
        await deliver(email.toUpperCase());
        const command = transport.mock.lastCall?.[0] as SendEmailCommand;
        const text = command.input.Content?.Simple?.Body?.Text?.Data;
        const token = text?.match(/\/unsubscribe#token=([a-f0-9-]+)/)?.[1];
        expect(token).toBeTruthy();
        expect(
          (
            await app.inject({
              method: "POST",
              url: unsubscribe,
              payload: { token: randomUUID() },
            })
          ).statusCode,
        ).toBe(404);
        expect(
          (await app.inject({ url: `${unsubscribe}?token=${token}` }))
            .statusCode,
        ).toBe(404);
        const request = () =>
          app.inject({ method: "POST", url: unsubscribe, payload: { token } });
        expect((await request()).statusCode).toBe(204);
        expect((await request()).statusCode).toBe(204);
        expect(await deliver()).toEqual({ status: "suppressed" });
        expect(transport).toHaveBeenCalledTimes(1);

        const user = await prisma.user.create({
          data: {
            email,
            displayName: `Suppressed ${emailKey}`,
            passwordHash: "test",
            emailVerifiedAt: new Date(),
          },
        });
        const session = await createSession(user.id);
        const headers = {
          cookie: `${sessionCookieName()}=${session.rawToken}`,
        };
        const change = (enabled: boolean) =>
          app.inject({
            method: "PUT",
            url: settings,
            headers,
            payload: { enabled, email: "someone-else@example.test" },
          });
        const status = await app.inject({ url: settings, headers });
        expect(status.json()).toEqual({ email, enabled: false });
        expect(status.headers["cache-control"]).toBe("private, no-store");

        const reset = await app.inject({
          method: "POST",
          url: "/api/v1/auth/forgot-password",
          payload: { email },
        });
        expect(reset.statusCode).toBe(202);
        expect(
          await prisma.passwordResetToken.count({ where: { userId: user.id } }),
        ).toBe(0);
        expect(transport).toHaveBeenCalledTimes(1);

        expect((await change(true)).json()).toEqual({ email, enabled: true });
        await sendPasswordResetEmail(
          email,
          user.displayName,
          "reset-token",
          logger,
        );
        expect(transport).toHaveBeenCalledTimes(2);

        expect((await change(false)).json()).toEqual({ email, enabled: false });
        expect(await deliver()).toEqual({ status: "suppressed" });
        expect(transport).toHaveBeenCalledTimes(2);
      } finally {
        await app.close();
        await prisma.emailDeliveryPreference.deleteMany({
          where: { emailKey },
        });
        await prisma.user.deleteMany({ where: { email } });
        await prisma.$disconnect();
        vi.restoreAllMocks();
        vi.unstubAllEnvs();
      }
    });
  },
);
