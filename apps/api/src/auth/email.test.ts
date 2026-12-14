import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import { afterEach, expect, it, vi } from "vitest";
import { sendProblemReportEmail } from "./email.js";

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
