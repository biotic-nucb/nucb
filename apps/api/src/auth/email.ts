import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import nodemailer from "nodemailer";

type Logger = { info: (details: object, message: string) => void };
let sesClient: SESv2Client | undefined;
const escapeHtml = (value: string) =>
  value.replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character]!,
  );

const appUrl = (path: string, token: string) => {
  const base = (
    process.env.WEB_ORIGIN ??
    process.env.API_PUBLIC_URL ??
    "http://localhost:5183"
  ).replace(/\/$/, "");
  return `${base}${path}?token=${encodeURIComponent(token)}`;
};

async function deliver(
  input: { to: string; subject: string; text: string; html: string },
  logger: Logger,
) {
  const sesFrom = process.env.SES_EMAIL_FROM;
  if (sesFrom) {
    sesClient ??= new SESv2Client({});
    await sesClient.send(
      new SendEmailCommand({
        FromEmailAddress: sesFrom,
        Destination: { ToAddresses: [input.to] },
        Content: {
          Simple: {
            Subject: { Data: input.subject, Charset: "UTF-8" },
            Body: {
              Text: { Data: input.text, Charset: "UTF-8" },
              Html: { Data: input.html, Charset: "UTF-8" },
            },
          },
        },
      }),
    );
    return;
  }
  if (!process.env.SMTP_HOST) {
    if (process.env.NODE_ENV === "production")
      throw Object.assign(new Error("Email delivery is not configured"), {
        code: "EMAIL_UNAVAILABLE",
        statusCode: 503,
      });
    logger.info({ to: input.to, text: input.text }, "development email");
    return;
  }
  const port = Number(process.env.SMTP_PORT ?? 587);
  const transporter = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port,
    secure: process.env.SMTP_SECURE === "true" || port === 465,
    requireTLS: port !== 465,
    auth:
      process.env.SMTP_USER && process.env.SMTP_PASSWORD
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASSWORD }
        : undefined,
    disableFileAccess: true,
    disableUrlAccess: true,
  });
  await transporter.sendMail({
    from: process.env.EMAIL_FROM,
    ...input,
  });
}

export async function sendVerificationEmail(
  to: string,
  displayName: string,
  token: string,
  logger: Logger,
) {
  const url = appUrl("/verify-email", token);
  const safeName = escapeHtml(displayName);
  await deliver(
    {
      to,
      subject: "Verify your NucleusB email address",
      text: `Hi ${displayName},\n\nVerify your email address by opening this link:\n${url}\n\nThis link expires in 24 hours. If you did not create this account, ignore this email.`,
      html: `<p>Hi ${safeName},</p><p><a href="${url}">Verify your email address</a> to finish creating your NucleusB account.</p><p>This link expires in 24 hours. If you did not create this account, ignore this email.</p>`,
    },
    logger,
  );
}

export async function sendPasswordResetEmail(
  to: string,
  displayName: string,
  token: string,
  logger: Logger,
) {
  const url = appUrl("/reset-password", token);
  const safeName = escapeHtml(displayName);
  await deliver(
    {
      to,
      subject: "Reset your NucleusB password",
      text: `Hi ${displayName},\n\nReset your password by opening this link:\n${url}\n\nThis link expires in one hour. If you did not request a reset, ignore this email.`,
      html: `<p>Hi ${safeName},</p><p><a href="${url}">Reset your NucleusB password</a>.</p><p>This link expires in one hour. If you did not request a reset, ignore this email.</p>`,
    },
    logger,
  );
}

export async function sendProblemReportEmail(
  report: { id: string; message: string; deploymentVersion?: string },
  reporter: { displayName: string; email: string },
  logger: Logger,
) {
  const to = process.env.PROBLEM_REPORT_EMAIL;
  if (!to) return;
  const versionText = report.deploymentVersion
    ? `\nVersion: ${report.deploymentVersion}`
    : "";
  const versionHtml = report.deploymentVersion
    ? `<br><strong>Version:</strong> ${escapeHtml(report.deploymentVersion)}`
    : "";
  await deliver(
    {
      to,
      subject: "New NucleusB problem report",
      text: `Submitted by: ${reporter.displayName}\nAccount email: ${reporter.email}\nReport ID: ${report.id}${versionText}\n\n${report.message}`,
      html: `<p><strong>Submitted by:</strong> ${escapeHtml(reporter.displayName)}<br><strong>Account email:</strong> ${escapeHtml(reporter.email)}<br><strong>Report ID:</strong> ${escapeHtml(report.id)}${versionHtml}</p><p style="white-space: pre-wrap">${escapeHtml(report.message)}</p>`,
    },
    logger,
  );
}
