// @vitest-environment node
import { describe, expect, it } from "vitest";
import { strFromU8, unzipSync } from "fflate";
import { createNucleusBPluginArchive } from "./openai-plugin.js";

describe("NucleusB plugin download", () => {
  it("ships a resolvable marketplace wired to the exact deployment URL", () => {
    const mcpUrl = "https://nucb.example/private-beta/mcp";
    const files = unzipSync(createNucleusBPluginArchive(mcpUrl));
    const root = "nucleusb-plugin/";
    const json = (path: string) => JSON.parse(strFromU8(files[root + path]));
    const marketplace = json(".agents/plugins/marketplace.json");
    const entry = marketplace.plugins[0];
    const pluginRoot = entry.source.path.replace(/^\.\//, "") + "/";
    const manifest = json(pluginRoot + ".codex-plugin/plugin.json");
    const mcp = json(pluginRoot + manifest.mcpServers.replace(/^\.\//, ""));

    expect(entry.name).toBe(manifest.name);
    expect(entry.policy).toEqual({
      installation: "AVAILABLE",
      authentication: "ON_INSTALL",
    });
    expect(mcp).toEqual({
      mcpServers: { nucb: { type: "http", url: mcpUrl } },
    });
    expect(manifest.apps).toBeUndefined();
    expect(manifest.skills).toBeUndefined();
    expect(Object.keys(files)).toHaveLength(4);
    expect(strFromU8(files[root + "README.md"])).toContain(
      "codex plugin add nucb@nucb",
    );
    expect(strFromU8(files[root + "README.md"])).toContain(
      "## ChatGPT Desktop App",
    );
    expect(marketplace.interface.displayName).toBe("NucleusB");
  });

  it("supports local development without changing the source URL for later downloads", () => {
    createNucleusBPluginArchive("https://nucb.example/deployed/mcp");
    const files = unzipSync(
      createNucleusBPluginArchive("http://localhost:3000/mcp"),
    );
    expect(
      JSON.parse(strFromU8(files["nucleusb-plugin/plugins/nucb/.mcp.json"]))
        .mcpServers.nucb.url,
    ).toBe("http://localhost:3000/mcp");
  });

  it.each([
    "http://nucb.example/mcp",
    "https://user:secret@nucb.example/mcp",
    "https://nucb.example/mcp?token=secret",
    "https://nucb.example/mcp#secret",
    "javascript:alert(1)",
  ])("rejects non-distributable endpoint %s", (url) => {
    expect(() => createNucleusBPluginArchive(url)).toThrow();
  });
});
