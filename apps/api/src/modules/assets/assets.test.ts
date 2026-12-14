import { ASSET_UPLOAD_LIMITS } from "@nucb/contracts";
import { describe, expect, it } from "vitest";
import {
  assetReferenceAlias,
  findLocalAssetReferences,
  parseAssetReferences,
} from "./references.js";
import { MemoryAssetStore } from "./store.js";
import {
  assetContentDisposition,
  detectProtocolAssetMediaType,
  prepareProtocolAsset,
  safeAssetFilename,
  sanitizeSvg,
  shortSha256,
} from "./service.js";
import { assetPropose, proposalCreateInline } from "../editorial/service.js";

const id = "asset_Q7M4W8K2XP";

describe("managed asset references", () => {
  it("extracts canonical immutable asset names", () => {
    const name = `${id}_AEBAGBAFAYD2.png`;
    expect(parseAssetReferences(`![Plot](./assets/${name})`)).toEqual([
      expect.objectContaining({ assetId: id, assetName: name, alt: "Plot" }),
    ]);
  });

  it("extracts ordinary links to non-image assets", () => {
    const name = `${id}_AEBAGBAFAYDQ.pdf`;
    expect(parseAssetReferences(`[Report](./assets/${name})`)).toEqual([
      expect.objectContaining({ assetId: id, assetName: name }),
    ]);
  });

  it("extracts Markdown and figure occurrences from the MyST AST", () => {
    const references = parseAssetReferences(
      `![A plot](./assets/${id}/plot.png)\n\n:::{figure} ./assets/${id}/plot.png\n:label: fig-plot\n:alt: Detailed plot\n\nGrowth over time.\n:::`,
    );
    expect(references).toHaveLength(2);
    expect(references[0]).toMatchObject({ assetId: id, alt: "A plot" });
    expect(references[1]).toMatchObject({
      assetId: id,
      alt: "Detailed plot",
      label: "fig-plot",
      captionText: "Growth over time.",
    });
  });

  it("rejects inline images and malformed internal paths", () => {
    expect(() =>
      parseAssetReferences("![x](data:image/png;base64,AAAA)"),
    ).toThrowError(
      expect.objectContaining({ code: "INLINE_IMAGE_NOT_ALLOWED" }),
    );
    expect(() =>
      parseAssetReferences(`![x](./assets/${id}/../secret.png)`),
    ).toThrowError(
      expect.objectContaining({ code: "ASSET_REFERENCE_INVALID" }),
    );
  });

  it("finds arbitrary local asset names for server-side rewriting", () => {
    const markdown =
      "![Growth](./assets/My%20weird%20chart%20%28FINAL%21%29%204.PNG)\n\n" +
      ":::{figure} ./assets/Grøwth curve FINAL!!.svg\n:alt: Curve\n\nCaption.\n:::\n\n" +
      "[Report](./assets/report%20final.pdf)\n\n" +
      "```md\n![Example only](./assets/example.png)\n```";
    expect(findLocalAssetReferences(markdown)).toEqual([
      expect.objectContaining({
        sourcePath: "./assets/My%20weird%20chart%20%28FINAL%21%29%204.PNG",
        alias: "My weird chart (FINAL!) 4.PNG",
      }),
      expect.objectContaining({
        sourcePath: "./assets/Grøwth curve FINAL!!.svg",
        alias: "Grøwth curve FINAL!!.svg",
      }),
      expect.objectContaining({
        sourcePath: "./assets/report%20final.pdf",
        alias: "report final.pdf",
      }),
    ]);
    expect(
      assetReferenceAlias("images/Gr%C3%B8wth%20curve.svg?download=1"),
    ).toBe("Grøwth curve.svg");
  });
});

describe("asset validation helpers", () => {
  it("encodes human-facing SHA prefixes in base32", () => {
    expect(shortSha256("0102030405060708090a".padEnd(64, "0"))).toBe(
      "AEBAGBAFAYDQ",
    );
  });

  it("detects protocol media types from bytes rather than upload labels", () => {
    expect(detectProtocolAssetMediaType(Buffer.from("%PDF-1.7\n"))).toBe(
      "application/pdf",
    );
    expect(
      detectProtocolAssetMediaType(
        Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
      ),
    ).toBe("image/png");
  });

  it("validates protocol files beyond their magic bytes", async () => {
    await expect(
      prepareProtocolAsset(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])),
    ).rejects.toMatchObject({ code: "ASSET_MEDIA_TYPE_INVALID" });
    await expect(
      prepareProtocolAsset(Buffer.from("%PDF-1.7\nnot-finished")),
    ).rejects.toMatchObject({ code: "ASSET_MEDIA_TYPE_INVALID" });

    const image = await prepareProtocolAsset(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
        "base64",
      ),
    );
    expect(image).toMatchObject({
      mediaType: "image/png",
      extension: "png",
      width: 1,
      height: 1,
    });
  });

  it.each([
    "sequence.gb",
    "dataset.custom_extension",
    "dataset.this_extension_is_longer_than_twenty_two_characters",
    "archive.longextensionname",
    "README",
    "unsafe.pn!g",
    "page.html",
    "empty.bin",
  ])(
    "accepts %s as a download without changing its bytes",
    async (filename) => {
      const bytes =
        filename === "empty.bin"
          ? Buffer.alloc(0)
          : Buffer.from("LOCUS       sequence\nORIGIN\n        1 acgt\n//\n");
      const asset = await prepareProtocolAsset(bytes, filename);
      expect(asset).toMatchObject({
        bytes,
        mediaType: "application/octet-stream",
        width: null,
        height: null,
      });
      expect(assetContentDisposition(`attachment.${asset.extension}`)).toMatch(
        /^attachment;/,
      );
    },
  );

  it("accepts exactly 10 MB and rejects one byte more for every upload channel", async () => {
    await expect(
      prepareProtocolAsset(
        Buffer.alloc(ASSET_UPLOAD_LIMITS.fileBytes),
        "sequence.gb",
      ),
    ).resolves.toMatchObject({ extension: "gb" });
    await expect(
      prepareProtocolAsset(
        Buffer.alloc(ASSET_UPLOAD_LIMITS.fileBytes + 1),
        "sequence.gb",
      ),
    ).rejects.toMatchObject({ code: "ASSET_TOO_LARGE", statusCode: 413 });
  });

  it("keeps image validation and uses inline disposition only for previewable formats", async () => {
    await expect(
      prepareProtocolAsset(Buffer.from("not a PNG"), "plot.PNG"),
    ).rejects.toMatchObject({ code: "ASSET_MEDIA_TYPE_INVALID" });
    expect(assetContentDisposition("plot.PNG")).toBe(
      'inline; filename="plot.PNG"',
    );
    expect(assetContentDisposition("sequence.gb")).toBe(
      'attachment; filename="sequence.gb"',
    );
    expect(assetContentDisposition("page.html")).toBe(
      'attachment; filename="page.html"',
    );
    expect(assetContentDisposition('bad"\r\n.html')).not.toMatch(/[\r\n]/);
  });

  it("creates a portable ASCII filename", () => {
    expect(safeAssetFilename("  Grøwth curve FINAL!!.JPEG", "image/jpeg")).toBe(
      "gr-wth-curve-final.jpg",
    );
  });

  it("removes active SVG content while retaining safe vector content", () => {
    const clean = sanitizeSvg(
      Buffer.from(
        '<svg viewBox="0 0 10 10"><script>alert(1)</script><rect width="10" height="10" onload="bad()"/><circle cx="5" cy="5" r="2" style="fill: #123456; stroke: #fff"/></svg>',
      ),
    ).toString();
    expect(clean).toContain("<circle");
    expect(clean).toContain("style=");
    expect(clean).not.toMatch(/script|onload/i);
  });

  it("loudly rejects encoded MCP uploads", async () => {
    await expect(
      assetPropose(
        {
          userId: "00000000-0000-4000-8000-000000000001",
          displayName: "demoauthor",
          channel: "mcp",
          scopes: new Set(["assets:propose"]),
          clientGrantId: "00000000-0000-4000-8000-000000000002",
        },
        {
          draftId: "draft_Q7M4W8K2XP",
          filename: "plot.png",
          mediaType: "image/png",
          dataBase64: "YWJjZA==",
        },
      ),
    ).rejects.toMatchObject({ code: "BINARY_UPLOAD_REQUIRED" });
  });

  it("loudly rejects full documents in MCP proposal arguments", async () => {
    await expect(
      proposalCreateInline(
        {
          userId: "00000000-0000-4000-8000-000000000001",
          displayName: "demoauthor",
          channel: "mcp",
          scopes: new Set(["proposals:create"]),
        },
        {
          draftId: "draft_Q7M4W8K2XP",
          baseRevision: 1,
          contentMyst: "# Do not send this inline",
        },
      ),
    ).rejects.toMatchObject({ code: "DOCUMENT_UPLOAD_REQUIRED" });
  });
});

it("implements immutable in-memory object storage", async () => {
  const store = new MemoryAssetStore();
  const key = `assets/${id}/original/${"a".repeat(64)}`;
  await store.put(key, Buffer.from("first"), {
    contentType: "image/png",
    sha256: "a".repeat(64),
  });
  await expect(
    store.put(key, Buffer.from("second"), {
      contentType: "image/png",
      sha256: "a".repeat(64),
    }),
  ).rejects.toThrow("Immutable asset object collision");
  expect(Buffer.from((await store.get(key)).bytes).toString()).toBe("first");
});
