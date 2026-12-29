import dotenv from "dotenv";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { buildApp } from "./app.js";
import { prisma } from "@nucb/database";
import { cleanupStagedAssets } from "./modules/assets/service.js";
import { cleanupEditorialWorkspaces } from "./modules/editorial/service.js";
import { cleanupExpiredAuthData } from "./auth/session.js";
import { deliverAccessChangeEmails } from "./auth/access-change-emails.js";
import { cleanupExpiredDrafts } from "./modules/protocol/service.js";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
dotenv.config({ path: resolve(root, ".env") });
execFileSync("/bin/sh", [resolve(root, "confirm_env.sh")], {
  stdio: "inherit",
});
const app = buildApp();
const cleanAssets = async () => {
  try {
    const [
      assetsDeleted,
      workspacesDeleted,
      authRecordsDeleted,
      draftsExpired,
    ] = await Promise.all([
      cleanupStagedAssets(),
      cleanupEditorialWorkspaces(),
      cleanupExpiredAuthData(),
      cleanupExpiredDrafts(),
    ]);
    if (assetsDeleted)
      app.log.info(
        { deleted: assetsDeleted },
        "abandoned staged assets cleaned",
      );
    if (workspacesDeleted)
      app.log.info(
        { deleted: workspacesDeleted },
        "expired editorial workspaces cleaned",
      );
    if (authRecordsDeleted)
      app.log.info(
        { deleted: authRecordsDeleted },
        "expired authentication records cleaned",
      );
    if (draftsExpired)
      app.log.info(
        { expired: draftsExpired },
        "expired Draft previews cleaned",
      );
  } catch (error) {
    app.log.error({ err: error }, "background cleanup failed");
  }
};
void cleanAssets();
const assetCleanupTimer = setInterval(cleanAssets, 60 * 60 * 1000);
assetCleanupTimer.unref();
let emailDelivery: Promise<void> | undefined;
const sendAccessNotifications = () => {
  emailDelivery ??= deliverAccessChangeEmails(app.log)
    .catch((error) =>
      app.log.error({ err: error }, "access change email queue failed"),
    )
    .finally(() => {
      emailDelivery = undefined;
    });
};
sendAccessNotifications();
const accessEmailTimer = setInterval(sendAccessNotifications, 5_000);
accessEmailTimer.unref();
const close = async () => {
  clearInterval(assetCleanupTimer);
  clearInterval(accessEmailTimer);
  await app.close();
  await emailDelivery;
  await prisma.$disconnect();
  process.exit(0);
};
process.on("SIGINT", close);
process.on("SIGTERM", close);
await app.listen({
  port: Number(process.env.PORT ?? 3000),
  // Keep local development private by default, while allowing the container
  // listener to be reached by its in-container reverse proxy.
  host: process.env.HOST ?? "127.0.0.1",
});
