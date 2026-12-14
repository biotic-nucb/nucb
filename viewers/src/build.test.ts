import { mkdtemp, writeFile, mkdir, readFile, cp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { it, expect } from "vitest";
import { viewerCatalog } from "./index.js";
it("builds side-by-side releases with conflicting dependencies and preserves a deprecated bundle", async () => {
  const temp = await mkdtemp(join(tmpdir(), "biotic-viewer-build-"));
  const root = join(temp, "viewers");
  try {
    await mkdir(root, { recursive: true });
    await cp(
      new URL("../directory.schema.json", import.meta.url),
      join(root, "directory.schema.json"),
    );
    const viewer = structuredClone(viewerCatalog.viewers[0]);
    viewer.recommended = 2;
    viewer.releases = [1, 2].map((id) => ({
      ...structuredClone(viewer.releases[0]),
      id,
      distribution: `seqviz/${id}`,
      adapter: `seqviz/${id}/.biotic/adapter.ts`,
      validator: `seqviz/${id}/.biotic/validate.ts`,
      optionsSchema: `seqviz/${id}/.biotic/options.schema.json`,
      status: id === 1 ? "deprecated" : "active",
      reason: id === 1 ? "Use seqviz@2" : undefined,
      buildIdentity: undefined,
      bundle: undefined,
      bundleSha256: undefined,
      documentation: [
        {
          title: "Guide",
          purpose: "Contract",
          requiredForAuthoring: true,
          path: `seqviz/${id}/.biotic/guide.md`,
        },
      ],
      upstream: {
        ...viewer.releases[0].upstream,
        checksums: `seqviz/${id}/.biotic/checksums.json`,
      },
    })) as never;
    for (const id of [1, 2]) {
      const dir = join(root, `seqviz/${id}/.biotic`);
      await mkdir(join(dir, "node_modules/conflict"), { recursive: true });
      await writeFile(
        join(dir, "node_modules/conflict/package.json"),
        JSON.stringify({
          name: "conflict",
          main: "index.js",
          version: `${id}.0.0`,
        }),
      );
      await writeFile(
        join(dir, "node_modules/conflict/LICENSE"),
        `Test notice for dependency ${id}\n`,
      );
      await writeFile(
        join(dir, "node_modules/conflict/index.js"),
        `module.exports = "dependency-${id}";`,
      );
      await writeFile(
        join(dir, "adapter.ts"),
        'import value from "conflict"; export function mount(el) { el.value = value; return () => {}; }',
      );
      await writeFile(
        join(dir, "validate.ts"),
        'export function validate() { return {name:"a",sequence:"ACTG",layout:"linear"}; }',
      );
      const license = `Test upstream license for release ${id}\n`;
      await writeFile(join(dir, "../LICENSE"), license);
      await writeFile(
        join(dir, "checksums.json"),
        JSON.stringify({
          LICENSE: createHash("sha256").update(license).digest("hex"),
        }),
      );
      await writeFile(
        join(dir, "THIRD_PARTY_NOTICES.md"),
        "# Test inventory\n",
      );
      await writeFile(
        join(dir, "options.schema.json"),
        JSON.stringify(viewerCatalog.viewers[0].releases[0].optionsSchema),
      );
      await writeFile(join(dir, "guide.md"), "# Guide");
    }
    await writeFile(
      join(root, "directory.json"),
      JSON.stringify({ schemaVersion: 1, viewers: [viewer] }),
    );
    await promisify(execFile)(process.execPath, [
      fileURLToPath(new URL("../build.mjs", import.meta.url)),
      root,
    ]);
    const generated = await readFile(join(root, "src/generated.ts"), "utf8");
    const catalog = JSON.parse(
      /export const generatedCatalog = (.*);/.exec(generated)![1],
    );
    for (const release of catalog.viewers[0].releases) {
      const file = join(temp, "apps/web/public/viewer-bundles", release.bundle);
      const notices = await readFile(`${file}.LICENSE.txt`, "utf8");
      expect(notices).toContain(
        `Test upstream license for release ${release.id}`,
      );
      expect(notices).toContain(`Test notice for dependency ${release.id}`);
      const copy = `${file}.mjs`;
      await cp(file, copy);
      const adapter = await import(pathToFileURL(copy).href);
      const el: { value?: string } = {};
      adapter.mount(el);
      expect(el.value).toBe(`dependency-${release.id}`);
    }
    viewer.recommended = null;
    for (const release of viewer.releases) {
      release.status = "disabled";
      release.reason = "Developer disabled execution";
    }
    await writeFile(
      join(root, "directory.json"),
      JSON.stringify({ schemaVersion: 1, viewers: [viewer] }),
    );
    await promisify(execFile)(process.execPath, [
      fileURLToPath(new URL("../build.mjs", import.meta.url)),
      root,
    ]);
    const after = JSON.parse(
      /export const generatedCatalog = (.*);/.exec(
        await readFile(join(root, "src/generated.ts"), "utf8"),
      )![1],
    );
    expect(
      after.viewers[0].releases.map((r: { bundle: string }) => r.bundle),
    ).toEqual(
      catalog.viewers[0].releases.map((r: { bundle: string }) => r.bundle),
    );
  } finally {
    await rm(temp, { recursive: true, force: true });
  }
});
