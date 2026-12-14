import { URL } from "node:url";
import { readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { viewerCatalog } from "./dist/index.js";
const root = new URL("../apps/web/dist/viewer-bundles/", import.meta.url);
const deployed = JSON.parse(
  await readFile(new URL("catalog.json", root), "utf8"),
);
if (deployed.revision !== viewerCatalog.revision)
  throw new Error("API/browser viewer catalog mismatch");
for (const viewer of viewerCatalog.viewers)
  for (const release of viewer.releases) {
    const bytes = await readFile(new URL(release.bundle, root));
    if (
      createHash("sha256").update(bytes).digest("hex") !== release.bundleSha256
    )
      throw new Error(`Invalid viewer bundle: ${viewer.id}@${release.id}`);
    const notices = await readFile(
      new URL(`${release.bundle}.LICENSE.txt`, root),
      "utf8",
    );
    if (!notices.trim())
      throw new Error(
        `Empty viewer license notices: ${viewer.id}@${release.id}`,
      );
  }
