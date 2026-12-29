import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  productionEmailCheck,
  sendAccessChangeEmail,
  sendDocumentInvitationEmail,
  sendGroupInvitationEmail,
  sendPasswordResetEmail,
  sendProblemReportEmail,
  sendVerificationEmail,
} from "./email.js";
import { preferenceForDelivery } from "./email-preferences.js";

vi.mock("./email-preferences.js", () => ({ preferenceForDelivery: vi.fn() }));

const unsubscribeToken = "a57da4c5-b11f-4799-ad74-bca54a5fe4f1";
beforeEach(() => {
  vi.stubEnv("WEB_ORIGIN", "https://nucb.example");
  vi.mocked(preferenceForDelivery)
    .mockReset()
    .mockResolvedValue({ unsubscribedAt: null, unsubscribeToken });
});

function expectUnsubscribe(command: SendEmailCommand) {
  const { Body } = command.input.Content?.Simple ?? {};
  const href = `https://nucb.example/unsubscribe#token=${unsubscribeToken}`;
  expect(Body?.Text?.Data).toContain(`Unsubscribe:\n${href}`);
  expect(Body?.Html?.Data).toContain(`<a href="${href}">Unsubscribe</a>`);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

it("includes the submitter details and version in both problem report email formats", async () => {
  vi.stubEnv("SES_EMAIL_FROM", "no-reply@example.com");
  vi.stubEnv("PROBLEM_REPORT_EMAIL", "reports@example.com");
  const send = vi
    .spyOn(SESv2Client.prototype, "send")
    .mockImplementation(() => Promise.resolve({}));

  const deploymentVersion = `stag · ${"a".repeat(40)} · 2026-12-14T12:34:56Z`;
  await sendProblemReportEmail(
    {
      id: "report-id",
      message: "The report includes <details>.",
      deploymentVersion,
    },
    { displayName: "Research & Development", email: "reporter@example.com" },
    { info: vi.fn() },
  );

  const command = send.mock.calls[0]?.[0];
  expect(command).toBeInstanceOf(SendEmailCommand);
  expect((command as SendEmailCommand).input.Destination?.ToAddresses).toEqual([
    "reports@example.com",
  ]);
  expectUnsubscribe(command as SendEmailCommand);
  const body = (command as SendEmailCommand).input.Content?.Simple?.Body;
  expect(body?.Text?.Data).toContain(
    "Submitted by: Research & Development\nAccount email: reporter@example.com\n",
  );
  expect(body?.Html?.Data).toContain(
    "<strong>Submitted by:</strong> Research &amp; Development<br><strong>Account email:</strong> reporter@example.com",
  );
  expect(body?.Html?.Data).toContain("The report includes &lt;details&gt;.");
  expect(body?.Text?.Data).toContain(`Version: ${deploymentVersion}\n`);
  expect(body?.Html?.Data).toContain(
    `<strong>Version:</strong> ${deploymentVersion}`,
  );
});

it("validates the email check without sending, then sends to the operator through SES", async () => {
  vi.stubEnv("NUCB_DEPLOYMENT_ENVIRONMENT", "production");
  vi.stubEnv("NUCB_EMAIL_CHECK_TO", "operator@example.com");
  vi.stubEnv("SES_EMAIL_FROM", "no-reply@example.com");
  const send = vi
    .spyOn(SESv2Client.prototype, "send")
    .mockImplementation(() => Promise.resolve({ MessageId: "ses-message-id" }));

  await expect(productionEmailCheck("check")).resolves.toBe("enabled");
  expect(send).not.toHaveBeenCalled();
  await expect(productionEmailCheck("send")).resolves.toContain(
    "ses-message-id",
  );

  const command = send.mock.calls[0]?.[0];
  expect(command).toBeInstanceOf(SendEmailCommand);
  expectUnsubscribe(command as SendEmailCommand);
  expect((command as SendEmailCommand).input).toMatchObject({
    FromEmailAddress: "no-reply@example.com",
    Destination: { ToAddresses: ["operator@example.com"] },
    Content: {
      Simple: { Subject: { Data: "[NucleusB production] Daily email check" } },
    },
  });
});

it("leaves an unconfigured check disabled and requires SES to enable it", async () => {
  vi.stubEnv("NUCB_DEPLOYMENT_ENVIRONMENT", "production");
  vi.stubEnv("NUCB_EMAIL_CHECK_TO", undefined);
  vi.stubEnv("SES_EMAIL_FROM", undefined);
  vi.stubEnv("SMTP_HOST", "smtp.example.com");

  await expect(productionEmailCheck("check")).resolves.toBe("disabled");
  await expect(productionEmailCheck("send")).rejects.toThrow(
    "NUCB_EMAIL_CHECK_TO",
  );

  vi.stubEnv("NUCB_EMAIL_CHECK_TO", "operator@example.com");
  await expect(productionEmailCheck("check")).rejects.toThrow("SES_EMAIL_FROM");
  await expect(productionEmailCheck("send")).rejects.toThrow("SES_EMAIL_FROM");
});

it("includes a create-account action in both formats of document and group invitations", async () => {
  vi.stubEnv("SES_EMAIL_FROM", "no-reply@example.com");
  const send = vi
    .spyOn(SESv2Client.prototype, "send")
    .mockImplementation(() => Promise.resolve({}));
  const logger = { info: vi.fn() };
  await sendDocumentInvitationEmail(
    "recipient@example.com",
    "Apples & Pears",
    "signup-token",
    logger,
    "doc_XRM845WSDE",
  );
  await sendGroupInvitationEmail(
    "recipient@example.com",
    "Orchard",
    "signup-token",
    logger,
  );
  const [document, group] = send.mock.calls.map(
    ([command]) => command as SendEmailCommand,
  );
  expectUnsubscribe(document!);
  expectUnsubscribe(group!);
  const accountUrl =
    "https://nucb.example/accept-invitation?token=signup-token";
  expect(document?.input.Content?.Simple?.Body?.Text?.Data).toContain(
    `Create your account:\n${accountUrl}&document=doc_XRM845WSDE`,
  );
  expect(document?.input.Content?.Simple?.Body?.Html?.Data).toContain(
    `<a href="${accountUrl}&amp;document=doc_XRM845WSDE">Create your account</a>`,
  );
  expect(document?.input.Content?.Simple?.Body?.Html?.Data).toContain(
    "Apples &amp; Pears",
  );
  expect(group?.input.Content?.Simple?.Body?.Text?.Data).toContain(
    `Create your account:\n${accountUrl}`,
  );
  expect(group?.input.Content?.Simple?.Body?.Html?.Data).toContain(
    `<a href="${accountUrl}">Create your account</a>`,
  );
});

it("adds the unsubscribe footer to verification, password reset and membership changes", async () => {
  vi.stubEnv("SES_EMAIL_FROM", "no-reply@example.com");
  const send = vi
    .spyOn(SESv2Client.prototype, "send")
    .mockImplementation(() => Promise.resolve({}));
  const to = "recipient@example.com";
  const logger = { info: vi.fn() };
  await sendVerificationEmail(to, "Name", "verify-token", logger);
  await sendPasswordResetEmail(to, "Name", "reset-token", logger);
  await sendAccessChangeEmail(
    {
      recipient: to,
      kind: "document_added",
      resourceId: "doc_XRM845WSDE",
      resourceName: "Apples",
    },
    logger,
  );
  expect(send).toHaveBeenCalledTimes(3);
  for (const [command] of send.mock.calls)
    expectUnsubscribe(command as SendEmailCommand);
});

it("blocks suppressed recipients even for password resets and the production email check", async () => {
  vi.stubEnv("SES_EMAIL_FROM", "no-reply@example.com");
  vi.stubEnv("NUCB_DEPLOYMENT_ENVIRONMENT", "production");
  vi.stubEnv("NUCB_EMAIL_CHECK_TO", "recipient@example.com");
  vi.mocked(preferenceForDelivery).mockResolvedValue({
    unsubscribedAt: new Date(),
    unsubscribeToken,
  });
  const send = vi
    .spyOn(SESv2Client.prototype, "send")
    .mockImplementation(() => Promise.resolve({}));
  const logger = { info: vi.fn() };
  await sendPasswordResetEmail(
    "recipient@example.com",
    "Name",
    "reset-token",
    logger,
  );
  await expect(productionEmailCheck("send")).resolves.toContain("skipped");
  expect(send).not.toHaveBeenCalled();
});
