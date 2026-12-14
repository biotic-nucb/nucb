# NucleusB OpenAI plugin

This directory is a complete local desktop marketplace. `plugins/nucb` is an
MCP-only plugin: its manifest points to `.mcp.json`, which connects directly to
NucleusB using Streamable HTTP and the server's OAuth discovery. No wrapper,
API token, hooks, GPT-specific plugin, or additional skills are needed. The same
plugin works in ChatGPT Work locally and Codex in the ChatGPT desktop app.

The checked-in connection uses `http://localhost:3000/mcp` for local development.
For a deployed instance, download the **NucleusB desktop plugin** from an editorial draft
page. The page packages these same source files with that instance's MCP URL,
including any deployment path prefix. It never includes the draft's temporary
link, draft contents, user identity, or access tokens.

## Local development

Start NucleusB, then register this marketplace from the repository root:

```sh
codex plugin marketplace add ./integrations/openai
codex plugin add nucb@nucb
```

Authenticate the plugin's NucleusB server in the app's MCP server settings, then
start a new conversation. For ChatGPT Work, select **Work locally** so the agent
can transfer raw draft files. See [the included install instructions](INSTALL.md)
for both desktop workflows and recipient selection.

## Private Git marketplace

Download a plugin archive from the target deployment and extract it. Put the
**contents** of `nucleusb-plugin/` at the root of a dedicated plugin-distribution
repository, preserving the hidden `.agents` and `.codex-plugin` directories.
The repository root must contain `.agents/plugins/marketplace.json` and
`plugins/nucb/`; do not add another enclosing folder.

After pushing that repository, give beta users its Git URL. They run
`codex plugin marketplace add <repository-url>` and `codex plugin add nucb@nucb`,
then authenticate. Private repositories require Git access. The `nucb`
marketplace name is reserved for one NucleusB instance per host; remove the old
plugin and marketplace before switching instances.

Do not direct customers to add the application repository as a marketplace:
the catalog lives under `integrations/openai`, and its checked-in URL is local.
The extracted distribution is the ready-to-share marketplace root.

## ChatGPT web and public distribution

The downloadable marketplace is for the desktop app. ChatGPT web requires its
own remote connection. Use the draft page's Developer mode instructions to test
the deployed HTTPS MCP endpoint, subject to account and workspace policy.

There is deliberately no `.app.json`: that file needs a real registered
OpenAI MCP connection ID, which is not currently configured in this repository.
After registering the server in ChatGPT Developer mode, copy the technical
`plugin_asdk_app...` ID from the connection URL and provide it to plugin-creator.
It can generate `.app.json` and the manifest's `apps` reference for that
registered connection. Replace the direct MCP wiring in that variant so users
do not receive duplicate connections.

A public MCP-only plugin is submitted through the OpenAI Platform using the
server URL and listing information. A local archive does not register the
server or publish it. See [the launch requirements](../../docs/editorial-mcp.md#public-plugin-launch)
before submission. In particular, this prototype's user selector must become
real user authentication before a public customer launch.

Once approved and published, the customer instructions can become: open
Plugins, find NucleusB, install, and connect your NucleusB account. Replace the beta
instructions with the actual listing link only after publication.

Sources: [OpenAI desktop MCP setup](https://learn.chatgpt.com/docs/extend/mcp),
[OpenAI plugin packaging](https://developers.openai.com/plugins/build/plugins),
[connection testing](https://developers.openai.com/plugins/deploy/connect-chatgpt),
and [submission](https://developers.openai.com/plugins/deploy/submission).
