import { createHash, randomBytes } from "node:crypto";
import { prisma, type Prisma } from "@nucb/database";
import { fail, requireScope, type Principal } from "../../auth/principal.js";

type Db = Prisma.TransactionClient;
export const workspaceOrigin = () => {
  const configured = process.env.WORKSPACE_ORIGIN;
  if (!configured && process.env.NODE_ENV === "production")
    throw new Error("WORKSPACE_ORIGIN is required in production");
  const url = new URL(configured ?? "http://localhost:5184");
  const account = new URL(
    process.env.WEB_ORIGIN ??
      process.env.API_PUBLIC_URL ??
      "http://localhost:5183",
  );
  const accountApi = new URL(
    process.env.API_PUBLIC_URL ?? "http://localhost:3000",
  );
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    (process.env.NODE_ENV === "production" && url.protocol !== "https:")
  )
    throw new Error(
      "WORKSPACE_ORIGIN must be an HTTPS origin with an optional deployment path in production",
    );
  if (url.origin === account.origin || url.origin === accountApi.origin)
    throw new Error("Workspace and account origins must differ");
  return url.toString().replace(/\/$/, "");
};
export const workspaceHash = (secret: string) =>
  createHash("sha256").update(secret).digest("hex");
export const workspaceCookie = (grantId: string) =>
  `__Host-nucb_workspace_${grantId}`;
export const workspaceProvenance = (p?: Principal) =>
  p?.channel === "draft-workspace" && p.workspace
    ? {
        channel: p.channel,
        grantId: p.workspace.grantId,
        sessionId: p.workspace.sessionId,
      }
    : undefined;

const ended = () =>
  fail(
    "WORKSPACE_ACCESS_ENDED",
    "This editing link is no longer available. Ask the assigned editor for a new link.",
    403,
  );

async function hasPrivateTarget(draftId: string, db: Db) {
  const [result] = await db.$queryRaw<Array<{ blocked: boolean }>>`
    SELECT EXISTS (
      SELECT 1 FROM draft_document_targets t JOIN documents d ON d.id = t.doc_guid
      WHERE t.draft_id = ${draftId} AND NOT d.is_public
    ) AS blocked
  `;
  return result?.blocked === true;
}

async function validGrant(id: string, db: Db = prisma) {
  const grant = await db.draftWorkspaceGrant.findUnique({
    where: { id },
    include: { draft: { include: { assignee: true } } },
  });
  if (
    !grant ||
    grant.revokedAt ||
    grant.assignedTo !== grant.draft.assignedTo ||
    grant.draft.assignee.disabledAt ||
    !["ready", "in_progress"].includes(grant.draft.status) ||
    (grant.draft.expiresAt && grant.draft.expiresAt <= new Date())
  )
    throw ended();
  if (await hasPrivateTarget(grant.draftId, db)) throw ended();
  if (grant.mcpClientGrantId) {
    const parent = await db.mcpClientGrant.findUnique({
      where: { id: grant.mcpClientGrantId },
    });
    if (!parent || parent.revokedAt) throw ended();
  }
  return grant;
}

/** Recheck in write transactions, holding the grant against concurrent revocation. */
export async function assertWorkspaceAccess(
  p: Principal,
  draftId: string,
  db: Db = prisma,
) {
  if (
    p.channel !== "draft-workspace" ||
    !p.workspace ||
    p.workspace.draftId !== draftId
  )
    throw ended();
  if (db !== prisma) {
    await db.$queryRaw`SELECT id FROM drafts WHERE id = ${draftId} FOR NO KEY UPDATE`;
    await db.$queryRaw`SELECT id FROM draft_workspace_grants WHERE id = ${p.workspace.grantId}::uuid FOR SHARE`;
  }
  const grant = await validGrant(p.workspace.grantId, db);
  const session = await db.draftWorkspaceSession.findUnique({
    where: { id: p.workspace.sessionId },
  });
  if (
    !session ||
    session.grantId !== grant.id ||
    session.expiresAt <= new Date()
  )
    throw fail(
      "WORKSPACE_SESSION_EXPIRED",
      "Your editing session expired. Reopen the original editing link; no account login is needed.",
      401,
    );
  if (grant.draftId !== draftId || grant.assignedTo !== p.userId) throw ended();
  return grant;
}

type WorkspaceLink = { grantId: string; workspaceUrl: string };

export function issueWorkspaceLink(
  p: Principal,
  draftId: string,
): Promise<WorkspaceLink>;
export function issueWorkspaceLink(
  p: Principal,
  draftId: string,
  options: { skipPrivate: true },
): Promise<WorkspaceLink | undefined>;
export async function issueWorkspaceLink(
  p: Principal,
  draftId: string,
  { skipPrivate = false } = {},
) {
  if (p.channel === "draft-workspace") throw ended();
  if (p.channel === "mcp") requireScope(p, "drafts:read");
  const secret = randomBytes(32).toString("base64url");
  const grant = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM drafts WHERE id = ${draftId} FOR UPDATE`;
    const draft = await tx.draft.findUnique({
      where: { id: draftId },
      include: { assignee: true },
    });
    if (
      !draft ||
      draft.assignedTo !== p.userId ||
      draft.assignee.disabledAt ||
      !["ready", "in_progress"].includes(draft.status) ||
      (draft.expiresAt && draft.expiresAt <= new Date())
    )
      throw ended();
    if (await hasPrivateTarget(draftId, tx)) {
      if (skipPrivate) return null;
      throw fail(
        "PRIVATE_DOCUMENT",
        "Sign-in as a document owner is required for this draft",
        403,
      );
    }
    if (p.channel === "mcp") {
      if (
        !p.clientGrantId ||
        (draft.mcpClientGrantId && draft.mcpClientGrantId !== p.clientGrantId)
      )
        throw ended();
      const parent = await tx.mcpClientGrant.findUnique({
        where: { id: p.clientGrantId },
      });
      if (
        !parent ||
        parent.userId !== p.userId ||
        parent.revokedAt ||
        parent.expiresAt <= new Date()
      )
        throw ended();
    }
    if (draft.status === "ready")
      await tx.draft.update({
        where: { id: draftId },
        data: { status: "in_progress" },
      });
    return tx.draftWorkspaceGrant.create({
      data: {
        draftId,
        assignedTo: p.userId,
        issuedBy: p.userId,
        secretHash: workspaceHash(secret),
        mcpClientGrantId: p.channel === "mcp" ? p.clientGrantId : null,
      },
    });
  });
  if (!grant) return;
  return {
    grantId: grant.id,
    workspaceUrl: `${workspaceOrigin()}/workspace/${draftId}#key=${secret}`,
  };
}

export async function openWorkspaceSession(draftId: string, secret: string) {
  if (!/^[A-Za-z0-9_-]{43}$/.test(secret)) throw ended();
  const found = await prisma.draftWorkspaceGrant.findUnique({
    where: { secretHash: workspaceHash(secret) },
  });
  if (!found || found.draftId !== draftId) throw ended();
  const grant = await validGrant(found.id);
  const raw = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + 8 * 60 * 60 * 1000);
  await prisma.draftWorkspaceSession.create({
    data: { grantId: grant.id, secretHash: workspaceHash(raw), expiresAt },
  });
  return { raw, expiresAt, grantId: grant.id };
}

export async function workspacePrincipal(
  draftId: string,
  cookie: string | undefined,
  grantId?: string,
): Promise<Principal> {
  const prefix =
    process.env.NODE_ENV === "production"
      ? "__Host-nucb_workspace_"
      : "nucb_workspace_";
  const candidates = (cookie ?? "")
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s.startsWith(prefix));
  // An explicit non-secret selector keeps independent links in the same browser
  // from replacing each other's cookies. Without a selector require one session.
  const selected = grantId
    ? candidates.find((s) => s.startsWith(`${prefix}${grantId}=`))
    : candidates.length === 1
      ? candidates[0]
      : undefined;
  const raw = selected?.slice(selected.indexOf("=") + 1);
  if (!raw || !/^[A-Za-z0-9_-]{43}$/.test(raw))
    throw fail(
      "WORKSPACE_SESSION_EXPIRED",
      "Reopen the original editing link; no account login is needed.",
      401,
    );
  const session = await prisma.draftWorkspaceSession.findUnique({
    where: { secretHash: workspaceHash(raw) },
  });
  if (!session || session.expiresAt <= new Date())
    throw fail(
      "WORKSPACE_SESSION_EXPIRED",
      "Your editing session expired. Reopen the original editing link.",
      401,
    );
  const grant = await validGrant(session.grantId);
  if (grant.draftId !== draftId || (grantId && grant.id !== grantId))
    throw ended();
  return {
    userId: grant.assignedTo,
    displayName: grant.draft.assignee.displayName,
    channel: "draft-workspace",
    scopes: new Set(),
    workspace: { draftId, grantId: grant.id, sessionId: session.id },
  };
}

export async function manageWorkspaceLinks(
  p: Principal,
  draftId: string,
  revoke?: string,
) {
  if (p.channel !== "web") throw ended();
  return prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT id FROM drafts WHERE id = ${draftId} FOR UPDATE`;
    const draft = await tx.draft.findFirst({
      where: { id: draftId, assignedTo: p.userId },
    });
    if (!draft) throw ended();
    if (revoke)
      await tx.draftWorkspaceGrant.updateMany({
        where: {
          draftId,
          ...(revoke === "all" ? {} : { id: revoke }),
          revokedAt: null,
        },
        data: { revokedAt: new Date() },
      });
    return tx.draftWorkspaceGrant.findMany({
      where: { draftId },
      select: {
        id: true,
        createdAt: true,
        revokedAt: true,
        mcpClientGrantId: true,
      },
      orderBy: { createdAt: "desc" },
    });
  });
}
