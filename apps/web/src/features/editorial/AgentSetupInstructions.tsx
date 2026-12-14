import { DocumentBackNavigation } from "../../components/DocumentNavigation.js";
import { useState } from "react";
import { readLocalState, setLocalState } from "../../lib/local-state.js";
import { useMutation } from "@tanstack/react-query";
import {
  AVAILABLE_DOCUMENT_TYPES,
  manualAiContextPrompt,
} from "@nucb/contracts";
import { Link } from "react-router-dom";
import { mcpUrl } from "../../lib/api.js";
import { AiContextActions } from "./AiContextActions.js";
import { downloadNucleusBPlugin } from "./openai-plugin.js";

type AgentSetupInstructionsProps = {
  mcpUrl: string;
  suggestedPrompt: string;
  document?: { id: string; title: string };
};

type AgentWorkflowSectionsProps = {
  mcpUrl: string;
  draftId?: string;
};

type ManualAgentSetup = {
  serviceName: "nucb_dev" | "nucb_stag" | "nucb";
  chatGptUrl: string;
  claudeUrl: string;
};

export function mcpServiceName(mcpUrl: string) {
  const hostname = new URL(mcpUrl).hostname;
  if (["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname))
    return "nucb_dev";
  if (
    import.meta.env.VITE_NUCB_DEPLOYMENT_ENVIRONMENT === "staging" ||
    /(?:^|[.-])stag(?:ing)?(?:[.-]|$)/i.test(hostname)
  )
    return "nucb_stag";
  return "nucb";
}

export function manualAgentSetupFor(mcpEndpoint: string): ManualAgentSetup {
  return {
    serviceName: mcpServiceName(mcpEndpoint),
    chatGptUrl: mcpEndpoint,
    claudeUrl: mcpEndpoint,
  };
}

export function claudeCliSetupFor(mcpEndpoint: string) {
  const setup = manualAgentSetupFor(mcpEndpoint);
  return `claude mcp remove ${setup.serviceName}\nclaude mcp add --transport http ${setup.serviceName} ${setup.claudeUrl}\nclaude mcp login ${setup.serviceName}`;
}

export function suggestedPromptFor(
  draftId: string | undefined,
  mcpUrl: string,
) {
  if (!draftId)
    return `Use MCP service ${mcpServiceName(mcpUrl)} to create the NucleusB documents needed for this task. Choose an appropriate document type for each document you create, and create a separate draft for each document. Available types for new documents: ${AVAILABLE_DOCUMENT_TYPES.join(", ")}. Read the shared authoring guidelines and each document's associated style guide before writing, then [YOUR INSTRUCTIONS HERE]`;
  return `Start NucleusB Draft using MCP service ${mcpServiceName(mcpUrl)} for ${draftId}. Please read the shared authoring guidelines and associated style guide, then [YOUR INSTRUCTIONS HERE]`;
}

export function manualSyncPromptFor(draftId: string) {
  return manualAiContextPrompt(draftId);
}

export function SuggestedAgentPrompt({
  prompt,
  mode,
}: {
  prompt: string;
  mode: string;
}) {
  return (
    <div className="agent-workflow-prompt">
      <h3>Suggested prompt</h3>
      <div className="copy-row">
        <code>{prompt}</code>
        <button
          type="button"
          className="button secondary compact"
          aria-label={`Copy ${mode} prompt`}
          onClick={() => navigator.clipboard.writeText(prompt)}
        >
          Copy
        </button>
      </div>
    </div>
  );
}

const defaultWorkflowState = {
  mcpExpanded: true,
  manualExpanded: false,
};

export function AgentWorkflowSections({
  mcpUrl,
  draftId,
}: AgentWorkflowSectionsProps) {
  const [expanded, setExpanded] = useState(() => {
    if (!draftId) return defaultWorkflowState;
    const saved = readLocalState().aiAgentWorkflow ?? defaultWorkflowState;
    // Older preferences allowed both workflows to be open. Prefer manual sync
    // when restoring that state, since it was explicitly expanded by the user.
    return {
      mcpExpanded: saved.mcpExpanded && !saved.manualExpanded,
      manualExpanded: saved.manualExpanded,
    };
  });
  const rememberExpanded = (key: keyof typeof expanded, open: boolean) => {
    if (expanded[key] === open) return;
    const next = {
      ...expanded,
      [key]: open,
    };
    if (open && key === "mcpExpanded") next.manualExpanded = false;
    if (open && key === "manualExpanded") next.mcpExpanded = false;
    setExpanded(next);
    setLocalState("aiAgentWorkflow", next);
  };
  return (
    <>
      <details
        className="card agent-workflow agent-setup-help"
        open={expanded.mcpExpanded}
        onToggle={(event) =>
          rememberExpanded("mcpExpanded", event.currentTarget.open)
        }
      >
        <summary>
          <div>
            <h2>Use automated AI agent communication (MCP)</h2>
            <p>
              Your agent connects to NucleusB to read and submit draft changes.
            </p>
          </div>
        </summary>
        <div className="agent-workflow-content">
          <Link to="/agent-setup">
            Help setting up your AI agent connection
          </Link>
          <SuggestedAgentPrompt
            prompt={suggestedPromptFor(draftId, mcpUrl)}
            mode="MCP"
          />
          <p className="comment-help">
            Authentication happens between your MCP host and NucleusB. Never
            paste a password or bearer token into a model prompt.
          </p>
        </div>
      </details>
      {draftId ? (
        <details
          className="card agent-workflow agent-setup-help"
          open={expanded.manualExpanded}
          onToggle={(event) =>
            rememberExpanded("manualExpanded", event.currentTarget.open)
          }
        >
          <summary>
            <div>
              <h2>Use manual agent file sync</h2>
              <p>
                Exchange draft files when your agent cannot use the MCP server.
              </p>
            </div>
          </summary>
          <div className="agent-workflow-content">
            <ol className="agent-workflow-steps">
              <li>
                Download the AI context ZIP and give it to your agent with the
                prompt below.
              </li>
              <li>
                Ask your agent to return the edited Markdown and any referenced
                assets.
              </li>
              <li>
                Upload those files or a ZIP, then open the draft preview to
                review the changes.
              </li>
            </ol>
            <div className="form-actions">
              <AiContextActions key={draftId} draftId={draftId} />
            </div>
            <SuggestedAgentPrompt
              prompt={manualSyncPromptFor(draftId)}
              mode="manual file sync"
            />
            <p className="comment-help">
              For another round of edits, download the latest draft context
              again. Uploads prepare changes for your review.
            </p>
          </div>
        </details>
      ) : null}
    </>
  );
}

function CopyIconButton({ value, label }: { value: string; label: string }) {
  return (
    <button
      type="button"
      className="icon-copy-button"
      onClick={() => navigator.clipboard.writeText(value)}
      aria-label={label}
      title={label}
    >
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden="true"
      >
        <rect x="9" y="9" width="13" height="13" rx="2" />
        <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
      </svg>
    </button>
  );
}

function CopyableValue({ value, label }: { value: string; label: string }) {
  return (
    <span className="copyable-value">
      <code>{value}</code>
      <CopyIconButton value={value} label={`Copy ${label}`} />
    </span>
  );
}

function EndpointValue({ url }: { url: string | null }) {
  if (!url) return <>Not yet available</>;
  return <CopyableValue value={url} label="URL" />;
}

export function ManualAgentSetupPage() {
  const mcpEndpoint = mcpUrl();
  const authorizeUrl = new URL("./oauth/authorize", mcpEndpoint).href;
  const setup = manualAgentSetupFor(mcpEndpoint);
  const claudeCliSetup = claudeCliSetupFor(mcpEndpoint);
  const geminiTestPrompt =
    'Use nucb to create a new draft component document as a test with the heading "this component was made by gemini".';
  return (
    <main id="main-content" className="narrow editorial-page manual-agent-page">
      <DocumentBackNavigation to="/documents">
        ← Back to documents
      </DocumentBackNavigation>
      <div className="page-heading">
        <p className="eyebrow">Developer mode</p>
        <h1>Set up your agent manually</h1>
        <p>
          Add the NucleusB MCP server to your desktop app, then authenticate it
          with your NucleusB account.
        </p>
      </div>

      <section className="card manual-agent-setup">
        <h2>ChatGPT desktop app</h2>
        <ol>
          <li>
            From the main menu, choose <strong>ChatGPT → Settings</strong>.
          </li>
          <li>
            In the left list, scroll to <strong>Plugins</strong>, then select
            the <strong>MCPs</strong> tab. If <code>{setup.serviceName}</code>{" "}
            is already listed, do not add it again—continue with authentication
            below.
          </li>
          <li>
            Select <strong>Add</strong> in the top right, then select{" "}
            <strong>Add MCP server</strong>.
          </li>
          <li>
            Enter the following values, leaving the remaining fields at their
            defaults:
            <ul>
              <li>
                <strong>Name:</strong>{" "}
                <CopyableValue value={setup.serviceName} label="name" />
              </li>
              <li>
                <strong>Type:</strong> Streamable HTTP
              </li>
              <li>
                <strong>URL:</strong> <EndpointValue url={setup.chatGptUrl} />
              </li>
            </ul>
          </li>
          <li>
            Return to <strong>Plugins → MCPs</strong>. On the{" "}
            <code>{setup.serviceName}</code> row, select{" "}
            <strong>Authenticate</strong>.
          </li>
          <li>
            A browser page opens at <code>{authorizeUrl}</code>. Select{" "}
            <strong>Authorize</strong>, close the tab, then select{" "}
            <strong>Back to app</strong> in the upper left.
          </li>
        </ol>
      </section>

      <section className="card manual-agent-setup">
        <h2>Claude desktop app</h2>
        {setup.serviceName === "nucb_dev" ? (
          <p className="notice">
            Claude Desktop does not allow MCP connectors at{" "}
            <code>http://localhost</code>. Local NucleusB development is not
            available in Claude Desktop; use the staging connection instead.
          </p>
        ) : (
          <ol>
            <li>
              From the main menu, choose <strong>Claude → Settings</strong>.
            </li>
            <li>
              In the left list, scroll to the bottom and select{" "}
              <strong>Connectors</strong>.
            </li>
            <li>
              Select <strong>Add</strong> in the top right, then enter:
              <ul>
                <li>
                  <strong>Name:</strong>{" "}
                  <CopyableValue value={setup.serviceName} label="name" />
                </li>
                <li>
                  <strong>URL:</strong> <EndpointValue url={setup.claudeUrl} />
                </li>
              </ul>
              Select <strong>Continue</strong>.
            </li>
            <li>
              Under <strong>Authentication</strong>, select{" "}
              <strong>Sign in now</strong>.
            </li>
            <li>
              For <strong>OAuth client</strong>, choose{" "}
              <strong>Register automatically</strong>, then select{" "}
              <strong>Add</strong>. You may need to scroll to find the button.
            </li>
            <li>
              Select <strong>Add</strong> (bottom; you may need to scroll down).
            </li>
            <li>
              A page will appear saying "You're not connected yet". Click{" "}
              <strong>Connect</strong>.
            </li>
            <li>
              A webpage will open to <code>claude.ai/login</code> that says
              "Finish connecting a connector". Click{" "}
              <strong>Continue connecting</strong>.
            </li>
            <li>
              Another webpage will open to <code>{authorizeUrl}</code>. Click{" "}
              <strong>Authorize</strong>.
            </li>
            <li>
              Your browser will ask "Allow this site to open the claude link
              with Claude?". Click <strong>Open Link</strong>. In the Claude app
              the connector will show "needs approval". Click the dropdown and
              choose <strong>Always allow</strong>.
            </li>
            <li>
              Close the dialog (<strong>×</strong> in the upper right corner).
            </li>
          </ol>
        )}
      </section>

      <section className="card manual-agent-setup">
        <h2>Gemini desktop app</h2>
        <ol>
          <li>
            <a href="https://gemini.google/desktop/">
              Download the Gemini desktop app
            </a>{" "}
            and open it. Sign in with your Google Account.
          </li>
          <li>
            From the main menu, choose{" "}
            <strong>
              Gemini → Settings → Personal Intelligence → Connected Apps
            </strong>
            . Select <strong>+ custom</strong>.
          </li>
          <li>
            In <strong>Set up a custom connected app</strong>, select{" "}
            <strong>Cloud MCP</strong>. Paste{" "}
            <EndpointValue
              url={mcpEndpoint.startsWith("https://") ? mcpEndpoint : null}
            />{" "}
            into <strong>Add a custom app link</strong>, then select{" "}
            <strong>Next</strong>.
          </li>
          <li>
            In <strong>Connect this MCP server</strong>, scroll down and check
            the <strong>I understand</strong> box. Select <strong>Allow</strong>
            .
          </li>
          <li>
            In the <strong>Account Linking</strong> browser window, sign in with
            your Google Account and complete two-step verification if prompted.
            On <strong>Link to your Google Account</strong>, scroll down and
            select <strong>Agree and continue</strong>.
          </li>
          <li>
            In the new NucleusB browser tab, select <strong>Authorize</strong>{" "}
            on the <strong>Connect Google?</strong> page. Close the tab when the
            page confirms that authorization is complete.
          </li>
          <li>
            Back in Gemini, in <strong>Save your custom app</strong>, set{" "}
            <strong>App name</strong> to{" "}
            <CopyableValue value="nucb" label="name" /> and select{" "}
            <strong>Connect</strong>. Scroll to the bottom of{" "}
            <strong>Connectors</strong> in Settings and confirm that{" "}
            <code>nucb</code> is listed.
          </li>
          <li>
            Start a new chat, select <strong>Task</strong> below the prompt box,
            and send this test prompt.
            <div className="copy-row">
              <code>{geminiTestPrompt}</code>
              <button
                type="button"
                className="button secondary compact"
                onClick={() => navigator.clipboard.writeText(geminiTestPrompt)}
                aria-label="Copy Gemini test prompt"
              >
                Copy
              </button>
            </div>
          </li>
          <li>
            When Gemini asks for access to the <code>nucb</code> tools, select{" "}
            <strong>Always Allow</strong>. If Gemini asks to run a command for
            the test, such as one that creates a temporary directory or uses
            bearer authentication, review the command and select{" "}
            <strong>Allow</strong> if it matches the task.
          </li>
          <li>
            Open the new draft in your web browser and confirm it has the test
            heading.
          </li>
        </ol>
        <p className="notice">
          IMPORTANT: As of November 2026, the Gemini desktop app does not
          support an in-app browser (IAB). To preview draft changes, open
          NucleusB in your web browser and switch between it and the Gemini app.
        </p>
      </section>

      <section className="card manual-agent-setup">
        <h2>Claude Code CLI</h2>
        <p>
          Run these commands in a terminal from the folder you will use for this
          work. This connection will be available to agents started in that
          folder. The last command opens a web page where you authorize the
          connection.
        </p>
        <div className="copy-row command-row">
          <code>{claudeCliSetup}</code>
          <button
            className="button secondary compact"
            onClick={() => navigator.clipboard.writeText(claudeCliSetup)}
            aria-label="Copy Claude Code CLI setup commands"
          >
            Copy
          </button>
        </div>
      </section>
    </main>
  );
}

export function AgentSetupInstructions({
  mcpUrl,
  suggestedPrompt,
  document,
}: AgentSetupInstructionsProps) {
  const pluginDownload = useMutation({
    mutationFn: async (url: string) => {
      downloadNucleusBPlugin(url);
    },
  });
  const claudeAdd = `claude mcp add --transport http nucb ${mcpUrl}`;
  const claudeSetup = `claude mcp remove nucb\n${claudeAdd}\nclaude mcp login nucb`;
  const codexSetup = `codex mcp add nucb --url '${mcpUrl.replaceAll("'", "'\\\\''")}'\ncodex mcp login nucb`;
  const codexRepair = `codex mcp remove nucb\n${codexSetup}`;

  return (
    <>
      <details className="card connect-agent agent-setup-help">
        <summary>
          <h2>Help with local Agent Setup</h2>
        </summary>
        <div className="agent-setup-help-content">
          <p>
            Choose the agent you use, then follow its setup steps. When NucleusB
            asks you to authorize access, sign in with the account that received
            this draft. Access renews automatically for 30 days unless you
            revoke it; proposals still require human review in NucleusB.
          </p>
          {document ? (
            <p>
              <strong>Document:</strong>{" "}
              <Link to={`/documents/${document.id}`}>{document.title}</Link>
            </p>
          ) : null}
          <div className="agent-setup-grid">
            <details className="agent-setup">
              <summary className="agent-setup-heading">
                <h3 id="codex-setup">Codex</h3>
                <a
                  href="https://learn.chatgpt.com/docs/extend/mcp"
                  target="_blank"
                  rel="noreferrer"
                >
                  Documentation
                </a>
              </summary>
              <p>
                For the beta, run these commands in your terminal, then approve
                access in the browser. Start a new Codex conversation afterward.
              </p>
              <div className="copy-row command-row">
                <code>{codexSetup}</code>
                <button
                  className="button secondary compact"
                  onClick={() => navigator.clipboard.writeText(codexSetup)}
                  aria-label="Copy Codex setup commands"
                >
                  Copy
                </button>
              </div>
              <details className="manual-mcp-setup">
                <summary>Replace an existing NucleusB connection</summary>
                <p>
                  If you previously added <code>nucb</code>, use these commands
                  to remove that configuration before adding the current
                  endpoint.
                </p>
                <div className="copy-row command-row">
                  <code>{codexRepair}</code>
                  <button
                    className="button secondary compact"
                    onClick={() => navigator.clipboard.writeText(codexRepair)}
                    aria-label="Copy Codex replacement commands"
                  >
                    Copy
                  </button>
                </div>
              </details>
              <details className="manual-mcp-setup">
                <summary>Install the Codex beta plugin instead</summary>
                <p>
                  Download the plugin for this NucleusB instance and extract it.
                  Open a terminal in the extracted <code>nucleusb-plugin</code>{" "}
                  folder and run:
                </p>
                <pre className="copy-row command-row">
                  <code>
                    {
                      "codex plugin marketplace add .\ncodex plugin add nucb@nucb"
                    }
                  </code>
                </pre>
                <p>
                  In Codex MCP server settings, find the NucleusB plugin's
                  server and authenticate. Start a new conversation with
                  NucleusB enabled. Choose this option or the direct setup above
                  to avoid duplicate connections.
                </p>
                <button
                  className="button secondary"
                  disabled={pluginDownload.isPending}
                  onClick={() => pluginDownload.mutate(mcpUrl)}
                >
                  {pluginDownload.isPending
                    ? "Preparing download…"
                    : "Download NucleusB desktop plugin"}
                </button>
                {pluginDownload.isError ? (
                  <p role="alert">
                    The plugin could not be downloaded. Try again or use the
                    direct setup commands above.
                  </p>
                ) : null}
                <p className="comment-help">
                  This private beta plugin is not yet in the public Plugins
                  Directory. It connects to this NucleusB instance only.
                </p>
              </details>
            </details>
            <details className="agent-setup">
              <summary className="agent-setup-heading">
                <h3 id="chatgpt-desktop-setup">ChatGPT Desktop App</h3>
                <a
                  href="https://learn.chatgpt.com/docs/extend/mcp"
                  target="_blank"
                  rel="noreferrer"
                >
                  Documentation
                </a>
              </summary>
              <p>
                Use <strong>Work locally</strong> in the desktop app so ChatGPT
                can transfer the draft&apos;s document and asset files. Set up
                the NucleusB MCP connection once for this instance. If you
                already added it in Codex, skip the first two steps:
              </p>
              <ol className="agent-setup-steps">
                <li>
                  Open <strong>Settings → MCP servers → Add server</strong>.
                </li>
                <li>
                  Name it <strong>NucleusB</strong>, choose{" "}
                  <strong>Streamable HTTP</strong>, paste the URL below, save,
                  then select <strong>Restart</strong>.
                </li>
                <li>
                  In <strong>Settings → MCP servers</strong>, select{" "}
                  <strong>Authenticate</strong> for NucleusB. On the NucleusB
                  consent page, sign in as the draft recipient and approve
                  access.
                </li>
                <li>
                  Start a new <strong>ChatGPT Work</strong> task with{" "}
                  <strong>Work locally</strong> selected. Paste the suggested
                  prompt below.
                </li>
              </ol>
              <div className="copy-row">
                <code>{mcpUrl}</code>
                <button
                  className="button secondary compact"
                  onClick={() => navigator.clipboard.writeText(mcpUrl)}
                  aria-label="Copy MCP server URL for ChatGPT Desktop App"
                >
                  Copy
                </button>
              </div>
              {!mcpUrl.startsWith("https://") ? (
                <p className="notice">
                  This local MCP URL works only when the desktop app and
                  NucleusB run on the same computer.
                </p>
              ) : null}
              <details className="manual-mcp-setup">
                <summary>Install the prepared plugin instead</summary>
                <p>
                  Download and extract the plugin for this NucleusB instance.
                  Open a terminal in the extracted <code>nucleusb-plugin</code>{" "}
                  folder and run:
                </p>
                <div className="copy-row">
                  <code>codex plugin marketplace add .</code>
                  <button
                    className="button secondary compact"
                    onClick={() =>
                      navigator.clipboard.writeText(
                        "codex plugin marketplace add .",
                      )
                    }
                    aria-label="Copy ChatGPT Desktop plugin setup command"
                  >
                    Copy
                  </button>
                </div>
                <p>
                  Restart the desktop app. In <strong>Plugins</strong>, choose
                  the <strong>NucleusB</strong> marketplace and install the{" "}
                  <strong>NucleusB</strong> plugin. Authenticate its MCP server
                  when prompted, then start a new Work locally draft. Use the
                  plugin or the direct connection above to avoid duplicate
                  tools.
                </p>
                <button
                  className="button secondary"
                  disabled={pluginDownload.isPending}
                  onClick={() => pluginDownload.mutate(mcpUrl)}
                >
                  {pluginDownload.isPending
                    ? "Preparing download…"
                    : "Download NucleusB desktop plugin"}
                </button>
                {pluginDownload.isError ? (
                  <p role="alert">
                    The plugin could not be downloaded. Use the direct MCP setup
                    above.
                  </p>
                ) : null}
              </details>
            </details>
            <details className="agent-setup">
              <summary className="agent-setup-heading">
                <h3 id="chatgpt-setup">ChatGPT web</h3>
                <a
                  href="https://developers.openai.com/plugins/deploy/connect-chatgpt"
                  target="_blank"
                  rel="noreferrer"
                >
                  Documentation
                </a>
              </summary>
              <p>
                Beta access requires Developer mode, if your account and
                workspace allow it. Connect ChatGPT separately from Codex.
              </p>
              <ol className="agent-setup-steps">
                <li>
                  Open <strong>Settings → Security and login</strong> and enable{" "}
                  <strong>Developer mode</strong>.
                </li>
                <li>
                  Open <strong>Plugins</strong>, select <strong>+</strong>, and
                  name the connection <strong>NucleusB</strong>.
                </li>
                <li>
                  Paste the MCP server URL below, choose OAuth authentication,
                  and create the connection. Approve access on NucleusB&apos;s
                  consent page.
                </li>
                <li>
                  Start a new chat, select NucleusB from the tools menu, and
                  paste the suggested prompt below.
                </li>
              </ol>
              <div className="copy-row">
                <code>{mcpUrl}</code>
                <button
                  className="button secondary compact"
                  onClick={() => navigator.clipboard.writeText(mcpUrl)}
                  aria-label="Copy MCP server URL for ChatGPT web"
                >
                  Copy
                </button>
              </div>
              {!mcpUrl.startsWith("https://") ? (
                <p className="notice">
                  This is a local server URL. ChatGPT web needs a reachable
                  HTTPS deployment or OpenAI&apos;s Secure MCP Tunnel; use Codex
                  locally for this instance.
                </p>
              ) : null}
            </details>
            <details className="agent-setup">
              <summary className="agent-setup-heading">
                <h3 id="claude-setup">Claude Code</h3>
                <a
                  href="https://code.claude.com/docs/en/mcp"
                  target="_blank"
                  rel="noreferrer"
                >
                  Documentation
                </a>
              </summary>
              <p>
                Replace any existing NucleusB connection, add the current one,
                then start its OAuth flow. Complete authorization in the browser
                or manage the connection from <code>/mcp</code>.
              </p>
              <div className="copy-row command-row">
                <code>{claudeSetup}</code>
                <button
                  className="button secondary compact"
                  onClick={() => navigator.clipboard.writeText(claudeSetup)}
                  aria-label="Copy Claude Code setup commands"
                >
                  Copy
                </button>
              </div>
            </details>
            <details className="agent-setup">
              <summary className="agent-setup-heading">
                <h3>Other MCP-enabled Agent</h3>
              </summary>
              <p>
                Add this as a remote Streamable HTTP server and complete the
                host&apos;s OAuth flow.
              </p>
              <div className="copy-row">
                <code>{mcpUrl}</code>
                <button
                  className="button secondary compact"
                  onClick={() => navigator.clipboard.writeText(mcpUrl)}
                  aria-label="Copy MCP server URL"
                >
                  Copy
                </button>
              </div>
            </details>
          </div>
        </div>
      </details>
      <section className="card suggested-prompt">
        <label>
          <span>Suggested prompt</span>
          <div className="copy-row">
            <code>{suggestedPrompt}</code>
            <button
              className="button secondary compact"
              onClick={() => navigator.clipboard.writeText(suggestedPrompt)}
            >
              Copy
            </button>
          </div>
        </label>
        <p className="comment-help">
          Authentication happens between your MCP host and NucleusB. Never paste
          a password or bearer token into a model prompt.
        </p>
      </section>
    </>
  );
}
