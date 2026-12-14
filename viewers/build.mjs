import process from "node:process";
import { Buffer } from "node:buffer";
import { readFile, writeFile, mkdir, readdir, rm } from "node:fs/promises";
import { dirname, resolve, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import Ajv from "ajv";
import { build } from "esbuild";
import standaloneCode from "ajv/dist/standalone/index.js";
const root = resolve(
  process.argv[2] ?? dirname(fileURLToPath(import.meta.url)),
);
const read = (path) => readFile(resolve(root, path), "utf8");
const hash = (data) => createHash("sha256").update(data).digest("hex");
const catalog = JSON.parse(await read("directory.json"));
const ajv = new Ajv({ allErrors: true, code: { source: true, esm: true } });
if (!ajv.validate(JSON.parse(await read("directory.schema.json")), catalog))
  throw new Error(ajv.errorsText());
const safe = (path) => {
  const result = resolve(root, path);
  if (relative(root, result).startsWith(".."))
    throw new Error("Viewer path escapes viewers/");
  return result;
};
const legalFilename = /^(?:licen[cs]e|copying|notice|copyright)(?:\..+)?$/i;
const licenseFilename = /^(?:licen[cs]e|copying)(?:\..+)?$/i;
async function bundleNotices(release, checksums, bundle) {
  const distribution = safe(release.distribution);
  const upstreamFiles = Object.keys(checksums).filter(
    (file) => !file.includes("/") && legalFilename.test(file),
  );
  if (!upstreamFiles.some((file) => licenseFilename.test(file)))
    throw new Error(`Missing upstream license for ${release.distribution}`);

  const supplements = resolve(distribution, ".biotic/licenses");
  const entries = await readdir(supplements, {
    recursive: true,
    withFileTypes: true,
  }).catch((error) => {
    if (error.code === "ENOENT") return [];
    throw error;
  });
  const files = new Map(
    upstreamFiles.map((file) => [
      `Upstream/${file}`,
      resolve(distribution, file),
    ]),
  );
  files.set(
    "Release inventory",
    resolve(distribution, ".biotic/THIRD_PARTY_NOTICES.md"),
  );
  for (const entry of entries) {
    if (!entry.isFile()) continue;
    const path = resolve(entry.parentPath, entry.name);
    files.set(`Supplemental/${relative(supplements, path)}`, path);
  }

  const inputs = Object.values(bundle.metafile.outputs)[0].inputs;
  const packageDirs = new Set();
  for (const [input, { bytesInOutput }] of Object.entries(inputs)) {
    if (!bytesInOutput) continue;
    const match = input.match(/^(.*\/node_modules\/(?:@[^/]+\/)?[^/]+)\//);
    if (match) packageDirs.add(resolve(root, match[1]));
  }
  for (const dir of packageDirs) {
    const { name, version } = JSON.parse(
      await readFile(resolve(dir, "package.json"), "utf8"),
    );
    const licenses = (await readdir(dir)).filter((file) =>
      legalFilename.test(file),
    );
    if (!licenses.some((file) => licenseFilename.test(file)))
      throw new Error(`Missing license for bundled package ${name}@${version}`);
    for (const file of licenses)
      files.set(`${name}@${version}/${file}`, resolve(dir, file));
  }

  const sections = await Promise.all(
    [...files.keys()]
      .sort()
      .map(
        async (label) =>
          `${label}\n${"=".repeat(label.length)}\n\n${await readFile(files.get(label), "utf8")}`,
      ),
  );
  return Buffer.from(sections.join("\n\n"));
}
const output = resolve(root, "../apps/web/public/viewer-bundles");
// This ignored directory contains only generated bundles. Re-emit every retained release.
await rm(output, { recursive: true, force: true });
await mkdir(output, { recursive: true });
await mkdir(resolve(root, "src/generated"), { recursive: true });
const imports = [],
  validators = [],
  optionValidators = [],
  optionExports = {};
const slugs = new Set();
for (const viewer of catalog.viewers) {
  if (slugs.has(viewer.id)) throw new Error("Duplicate viewer id");
  slugs.add(viewer.id);
  const ids = new Set();
  for (const release of viewer.releases) {
    if (
      ids.has(release.id) ||
      release.distribution !== `${viewer.id}/${release.id}`
    )
      throw new Error("Invalid installation identity");
    ids.add(release.id);
    if (release.status !== "active" && !release.reason)
      throw new Error("Lifecycle changes require a reason");
    const checksums = JSON.parse(await read(release.upstream.checksums));
    for (const [file, digest] of Object.entries(checksums)) {
      if (
        hash(await readFile(safe(`${release.distribution}/${file}`))) !== digest
      )
        throw new Error(`Upstream checksum mismatch: ${file}`);
    }
    // Validate every installation, including deprecated/disabled ones.
    const bundle = await build({
      absWorkingDir: root,
      entryPoints: [safe(release.adapter)],
      bundle: true,
      format: "esm",
      platform: "browser",
      minify: true,
      write: false,
      metafile: true,
      nodePaths: [safe(`${release.distribution}/.biotic/node_modules`)],
      define: { "process.env.NODE_ENV": '"production"' },
      legalComments: "inline",
    });
    const notices = await bundleNotices(release, checksums, bundle);
    const source = Buffer.concat([
      Buffer.from(
        "/*! Third-party licenses are in this bundle's .LICENSE.txt companion. */\n",
      ),
      bundle.outputFiles[0].contents,
    ]);
    release.optionsSchema = JSON.parse(await read(release.optionsSchema));
    const optionName = `o${imports.length}`;
    const schemaId = `${viewer.id}@${release.id}`;
    ajv.addSchema(release.optionsSchema, schemaId);
    optionExports[optionName] = schemaId;
    optionValidators.push(`${JSON.stringify(schemaId)}: ${optionName}`);
    const validatorBuild = await build({
      absWorkingDir: root,
      entryPoints: [safe(release.validator)],
      bundle: true,
      format: "esm",
      platform: "browser",
      write: false,
      nodePaths: [safe(`${release.distribution}/.biotic/node_modules`)],
    });
    const validator = "// @ts-nocheck\n" + validatorBuild.outputFiles[0].text;
    release.buildIdentity = hash(
      Buffer.concat([
        source,
        notices,
        Buffer.from(
          validator +
            JSON.stringify(release.optionsSchema) +
            JSON.stringify(release.inputs),
        ),
      ]),
    );
    release.bundleSha256 = hash(source);
    release.bundle = `${viewer.id}-${release.id}-${release.buildIdentity}.js`;
    await writeFile(resolve(output, release.bundle), source);
    await writeFile(resolve(output, `${release.bundle}.LICENSE.txt`), notices);
    const key = `${viewer.id}-${release.id}`;
    await writeFile(resolve(root, `src/generated/${key}.ts`), validator);
    const symbol = `v${imports.length}`;
    imports.push(
      `import { validate as ${symbol} } from './generated/${key}.js';`,
    );
    validators.push(
      `${JSON.stringify(`${viewer.id}@${release.id}`)}: ${symbol}`,
    );
    for (const doc of release.documentation)
      if (doc.path) doc.content = await read(doc.path);
  }
  if (
    viewer.recommended !== null &&
    !viewer.releases.some(
      (r) => r.id === viewer.recommended && r.status === "active",
    )
  )
    throw new Error("Recommended installation must be active");
  const diskIds = (await readdir(safe(viewer.id), { withFileTypes: true }))
    .filter((d) => d.isDirectory() && /^[1-9][0-9]*$/.test(d.name))
    .map((d) => Number(d.name));
  if (diskIds.some((id) => !ids.has(id)))
    throw new Error("Unregistered installation directory");
}
const optionModule = await build({
  absWorkingDir: root,
  stdin: {
    contents: standaloneCode(ajv, optionExports),
    resolveDir: dirname(fileURLToPath(import.meta.url)),
  },
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
});
await writeFile(
  resolve(root, "src/generated/options.ts"),
  "// @ts-nocheck\n" + optionModule.outputFiles[0].text,
);
imports.push(
  `import { ${Object.keys(optionExports).join(",")} } from './generated/options.js';`,
);
const refs = new Set(
  catalog.viewers.flatMap((v) => v.releases.map((r) => `${v.id}@${r.id}`)),
);
for (const v of catalog.viewers)
  for (const r of v.releases)
    if (r.replacement && !refs.has(r.replacement))
      throw new Error("Unknown replacement");
catalog.revision = hash(JSON.stringify(catalog));
await writeFile(
  resolve(root, "src/generated.ts"),
  `${imports.join("\n")}\nexport const validators = {${validators.join(",")}};\nexport const optionsValidators = {${optionValidators.join(",")}};\nexport const generatedCatalog = ${JSON.stringify(catalog)};\n`,
);
await writeFile(
  resolve(output, "catalog.json"),
  JSON.stringify({ revision: catalog.revision }),
);
