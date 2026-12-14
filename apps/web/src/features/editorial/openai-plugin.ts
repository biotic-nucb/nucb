import { strToU8, zipSync } from "fflate";
import manifest from "../../../../../integrations/openai/plugins/nucb/.codex-plugin/plugin.json?raw";
import mcpConfig from "../../../../../integrations/openai/plugins/nucb/.mcp.json?raw";
import marketplace from "../../../../../integrations/openai/.agents/plugins/marketplace.json?raw";
import instructions from "../../../../../integrations/openai/INSTALL.md?raw";

export function createNucleusBPluginArchive(mcpUrl: string): Uint8Array {
  const url = new URL(mcpUrl);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username ||
    url.password ||
    url.search ||
    url.hash
  ) {
    throw new Error(
      "NucleusB plugins need an HTTPS MCP URL, or local HTTP, without credentials or query parameters.",
    );
  }

  // Only the instance URL is included; draft links, user identity and OAuth
  // credentials never enter the distributable archive.
  const config = JSON.parse(mcpConfig);
  config.mcpServers.nucb.url = url.href;
  const root = "nucleusb-plugin/";
  return zipSync({
    [`${root}.agents/plugins/marketplace.json`]: strToU8(marketplace),
    [`${root}plugins/nucb/.codex-plugin/plugin.json`]: strToU8(manifest),
    [`${root}plugins/nucb/.mcp.json`]: strToU8(
      JSON.stringify(config, null, 2) + "\n",
    ),
    [`${root}README.md`]: strToU8(instructions),
  });
}

export function downloadNucleusBPlugin(mcpUrl: string) {
  const archive = createNucleusBPluginArchive(mcpUrl);
  const href = URL.createObjectURL(
    new Blob([new Uint8Array(archive)], { type: "application/zip" }),
  );
  const link = document.createElement("a");
  link.href = href;
  link.download = "nucleusb-plugin.zip";
  document.body.append(link);
  link.click();
  link.remove();
  // Keep the object URL alive long enough for the browser to begin saving it.
  setTimeout(() => URL.revokeObjectURL(href), 1000);
}
