# Install the NucleusB desktop plugin

This archive works with ChatGPT Work locally and Codex in the ChatGPT desktop
app. It contains the MCP URL for the NucleusB instance where you downloaded it.
It does not contain your draft, user identity, or credentials.

## ChatGPT Desktop App

1. Extract the archive and keep the `nucleusb-plugin` folder on your computer.
2. Open a terminal in that folder and run:

   ```sh
   codex plugin marketplace add .
   ```

3. Restart the ChatGPT desktop app. Open **Plugins**, choose the **NucleusB**
   marketplace, and install **NucleusB**.
4. Authenticate the plugin's NucleusB MCP server when prompted. On the NucleusB
   consent page, sign in as the draft recipient and approve access.
5. Start a new **ChatGPT Work** task with **Work locally** selected. Ask it to
   use NucleusB and paste the suggested prompt from your draft page. Work locally
   gives the agent access to local files and an HTTP client for the draft's raw
   document and asset transfers.

You can also set up the MCP server directly in **Settings → MCP servers → Add
server**: choose **Streamable HTTP**, paste the MCP URL from the draft page,
save, restart, and authenticate. Use either the plugin or a direct MCP
connection to avoid duplicate tools.

## Codex

Open a terminal in the extracted folder and run:

```sh
codex plugin marketplace add .
codex plugin add nucb@nucb
```

Open the app's MCP server settings, find the server supplied by the NucleusB
plugin, and authenticate. On NucleusB's consent page, sign in as the draft
recipient and approve access. Start a new conversation with NucleusB enabled
and paste the suggested prompt from your draft page.

The archive is configured for the NucleusB instance where you downloaded it.
OAuth access renews automatically for 30 days; then authenticate again. You can
revoke access from the draft page. NucleusB can submit proposals, but publishing
requires human review in NucleusB.

Choose either the plugin or a direct MCP setup for this instance to avoid
duplicate tools. A server at `localhost` only works on the computer running
NucleusB. If you change NucleusB instances, remove the old plugin and its
marketplace before installing the new archive.

For editorial work, the agent calls `draft_open` with the Draft ID. It reads base
documents from the returned public URLs, uploads raw Markdown and immutable
asset files through the exact returned Draft HTTP URLs, then calls `draft_commit`
with only the Draft ID. The server creates all asset names and computes all
hashes. Keep each arbitrary uploaded filename in the candidate's local asset
reference; commit rewrites it to the immutable canonical path. Asset upload
receipts do not expose hashes or canonical names. Returned URLs are ordinary
HTTP endpoints, not MCP tool parameters.
Use a local HTTP client such as Bash with `curl` for transfers; do not use
WebFetch or browser/cloud fetch tools for `localhost` or `127.0.0.1`. The agent
must never put Markdown, base64, SVG, PDF, other file bytes, hashes, or the Draft
bearer in an MCP argument. The bearer belongs only in an HTTP `Authorization`
header and must never be written into Markdown, URLs, or logs.

This is a private beta desktop marketplace. It does not install a connection
in ChatGPT web; use the ChatGPT web instructions on your draft page. NucleusB is
not yet listed in OpenAI's public Plugins Directory.
