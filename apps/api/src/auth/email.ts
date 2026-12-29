import { SESv2Client, SendEmailCommand } from "@aws-sdk/client-sesv2";
import nodemailer from "nodemailer";
import { prisma } from "@nucb/database";
import { preferenceForDelivery } from "./email-preferences.js";
import { isSingleMailbox } from "./identifiers.js";

type Logger = { info: (details: object, message: string) => void };
type Email = { to: string; subject: string; text: string; html: string };
type EmailDraft = Email & { action?: { label: string; url: string } };
type DeliveryResult =
  { status: "sent"; messageId?: string } | { status: "suppressed" };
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

const appUrl = (path: string, token?: string) => {
  const base = (
    process.env.WEB_ORIGIN ??
    process.env.API_PUBLIC_URL ??
    "http://localhost:5183"
  ).replace(/\/$/, "");
  return `${base}${path}${token ? `?token=${encodeURIComponent(token)}` : ""}`;
};

function sendSesEmail(from: string, input: Email) {
  sesClient ??= new SESv2Client({
    profile: process.env.SES_AWS_PROFILE?.trim() || undefined,
  });
  return sesClient.send(
    new SendEmailCommand({
      FromEmailAddress: from,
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
}

async function deliver(
  draft: EmailDraft,
  logger: Logger,
): Promise<DeliveryResult> {
  const to = draft.to.trim();
  if (!isSingleMailbox(to))
    throw new Error("Email delivery requires one valid recipient");
  const preference = await preferenceForDelivery(to);
  if (preference.unsubscribedAt) return { status: "suppressed" };

  const { action, ...content } = draft;
  const unsubscribeUrl = appUrl(
    `/unsubscribe#token=${preference.unsubscribeToken}`,
  );
  const input: Email = {
    ...content,
    to,
    text: [
      content.text,
      action ? `${action.label}:\n${action.url}` : null,
      `Unsubscribe:\n${unsubscribeUrl}`,
    ]
      .filter(Boolean)
      .join("\n\n"),
    html:
      content.html +
      (action
        ? `<p><a href="${escapeHtml(action.url)}">${escapeHtml(action.label)}</a></p>`
        : "") +
      `<hr><p><a href="${escapeHtml(unsubscribeUrl)}">Unsubscribe</a> from NucleusB emails.</p>`,
  };
  const sesFrom = process.env.SES_EMAIL_FROM;
  if (sesFrom) {
    const result = await sendSesEmail(sesFrom, input);
    return { status: "sent", messageId: result.MessageId };
  }
  if (!process.env.SMTP_HOST) {
    if (process.env.NODE_ENV === "production")
      throw Object.assign(new Error("Email delivery is not configured"), {
        code: "EMAIL_UNAVAILABLE",
        statusCode: 503,
      });
    logger.info({ to: input.to, text: input.text }, "development email");
    return { status: "sent" };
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
  const result = await transporter.sendMail({
    from: process.env.EMAIL_FROM,
    ...input,
  });
  return { status: "sent", messageId: result.messageId };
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
      text: `Hi ${displayName},\n\nVerify your email address to finish creating your account. The link expires in 24 hours. If you did not create this account, ignore this email.`,
      html: `<p>Hi ${safeName},</p><p>Verify your email address to finish creating your account. The link expires in 24 hours. If you did not create this account, ignore this email.</p>`,
      action: { label: "Verify your email address", url },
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
      text: `Hi ${displayName},\n\nUse the link to reset your password within one hour. If you did not request a reset, ignore this email.`,
      html: `<p>Hi ${safeName},</p><p>Use the link to reset your password within one hour. If you did not request a reset, ignore this email.</p>`,
      action: { label: "Reset your password", url },
    },
    logger,
  );
}

function sendAccountInvitationEmail(
  to: string,
  message: string,
  token: string,
  logger: Logger,
  resource?: { key: "document" | "draft"; id: string },
) {
  const signupUrl = appUrl("/accept-invitation", token);
  const url = resource
    ? `${signupUrl}&${resource.key}=${encodeURIComponent(resource.id)}`
    : signupUrl;
  const expiry = "The account setup link expires in seven days.";
  return deliver(
    {
      to,
      subject: "You’re invited to join NucleusB",
      text: `${message}\n\n${expiry}`,
      html: `<p>${escapeHtml(message)}</p><p>${expiry}</p>`,
      action: { label: "Create your account", url },
    },
    logger,
  );
}

export function sendGroupInvitationEmail(
  to: string,
  groupName: string,
  token: string,
  logger: Logger,
) {
  return sendAccountInvitationEmail(
    to,
    `You’ve been added to the group “${groupName}” on NucleusB.`,
    token,
    logger,
  );
}

export function sendDocumentInvitationEmail(
  to: string,
  documentTitle: string,
  token: string,
  logger: Logger,
  documentId: string,
) {
  return sendAccountInvitationEmail(
    to,
    `You’ve been added as an owner of “${documentTitle}” on NucleusB.`,
    token,
    logger,
    { key: "document", id: documentId },
  );
}

export function sendDraftInvitationEmail(
  to: string,
  draftTitle: string,
  token: string,
  logger: Logger,
  draftId: string,
) {
  return sendAccountInvitationEmail(
    to,
    `You’ve been invited to edit the draft “${draftTitle}” on NucleusB.`,
    token,
    logger,
    { key: "draft", id: draftId },
  );
}

export type AccessChangeNotice = {
  recipient: string;
  kind:
    | "group_added"
    | "group_removed"
    | "document_added"
    | "document_removed"
    | "draft_added"
    | "draft_removed";
  resourceId: string;
  resourceName: string;
};

export async function sendAccessChangeEmail(
  notice: AccessChangeNotice,
  logger: Logger,
) {
  const { recipient, kind, resourceId, resourceName } = notice;
  const messages = {
    group_added: [
      "You were added to a NucleusB group",
      `You were added directly to the group “${resourceName}”.`,
    ],
    group_removed: [
      "NucleusB group membership updated",
      `Your direct membership in the group “${resourceName}” was removed.`,
    ],
    document_added: [
      "You were added as a NucleusB document owner",
      `You were added as a direct owner of “${resourceName}”. Sign in to publish and manage this document.`,
    ],
    document_removed: [
      "NucleusB document ownership updated",
      `Your direct ownership of “${resourceName}” was removed.`,
    ],
    draft_added: [
      "You were invited to edit a NucleusB draft",
      `You can now edit the draft “${resourceName}”.`,
    ],
    draft_removed: [
      "NucleusB draft access updated",
      `Your direct access to the draft “${resourceName}” was removed.`,
    ],
  } as const;
  const [subject, message] = messages[kind];
  const basePath =
    kind === "group_added"
      ? "/groups/"
      : kind === "document_added"
        ? "/documents/"
        : null;
  const link =
    kind === "draft_added"
      ? appUrl(`/editorial-drafts/${encodeURIComponent(resourceId)}/preview`)
      : basePath
        ? appUrl(`${basePath}${encodeURIComponent(resourceId)}`)
        : null;
  await deliver(
    {
      to: recipient,
      subject,
      text: message,
      html: `<p>${escapeHtml(message)}</p>`,
      action: link ? { label: "Open in NucleusB", url: link } : undefined,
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

export async function productionEmailCheck(mode: "check" | "send") {
  if (process.env.NUCB_DEPLOYMENT_ENVIRONMENT !== "production") {
    throw new Error("The email check requires the production deployment.");
  }

  const to = process.env.NUCB_EMAIL_CHECK_TO?.trim();
  if (mode === "check" && !to) return "disabled";
  if (!to || !/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(to)) {
    throw new Error("Set NUCB_EMAIL_CHECK_TO to one operator email address.");
  }

  const from = process.env.SES_EMAIL_FROM;
  if (!from?.trim()) {
    throw new Error("The NucleusB email check requires SES_EMAIL_FROM.");
  }
  if (mode === "check") return "enabled";

  const text = `This test email was generated by NucleusB production at ${new Date().toISOString()}.`;
  const result = await deliver(
    {
      to,
      subject: "[NucleusB production] Daily email check",
      text,
      html: `<p>${text}</p>`,
    },
    console,
  );
  if (result.status === "suppressed")
    return "The daily email check was skipped because the recipient unsubscribed.";
  if (!result.messageId)
    throw new Error("SES returned no message ID for the email check.");
  return `SES accepted the NucleusB production email check (message ID ${result.messageId}).`;
}

if (import.meta.main) {
  try {
    const args = process.argv.slice(2);
    if (args.length && (args.length !== 1 || args[0] !== "--check-config")) {
      throw new Error("Usage: node email.js [--check-config]");
    }
    console.log(await productionEmailCheck(args.length ? "check" : "send"));
  } catch (error) {
    console.error("NucleusB email check failed.", error);
    process.exitCode = 1;
  } finally {
    await prisma.$disconnect();
  }
}
