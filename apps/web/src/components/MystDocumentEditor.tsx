import { ViewerHost, type ViewerNode } from "../features/viewers/ViewerHost.js";
import { ViewerInsert } from "../features/viewers/ViewerInsert.js";
import {
  MANAGED_ASSET_PATH_PATTERN as managedPath,
  CANONICAL_ASSET_PATH_PATTERN as canonicalManagedPath,
} from "@nucb/myst";
import {
  Component,
  createContext,
  memo,
  useEffect,
  useCallback,
  useContext,
  useId,
  useMemo,
  useRef,
  useState,
  type MouseEvent,
  type DragEvent,
  type ClipboardEvent,
  type CSSProperties,
  type ReactNode,
} from "react";
import {
  isPreviewableAsset,
  ASSET_UPLOAD_LIMITS,
  type CommentAnchorV1Data,
  type MystDiagnosticData,
} from "@nucb/contracts";
import {
  ArticleProvider,
  ThemeProvider,
  Theme,
  usePageKind,
} from "@myst-theme/providers";
import type { GenericNode, GenericParent } from "myst-common";
import { DEFAULT_RENDERERS, MyST } from "myst-to-react";
import { analyzeMyst } from "../lib/myst.js";
import { setDarkMode, useDarkMode } from "../lib/theme.js";
import { sourceOccurrenceAtOffset } from "../lib/selection.js";
import { useMystScrollSync } from "../lib/use-myst-scroll-sync.js";
import { MarkdownEditor } from "./MarkdownEditor.js";
import type { MarkdownEditorHandle } from "./MarkdownEditor.js";
import {
  apiUrl,
  protocolUrl,
  uploadDocumentAsset,
  uploadEditAsset,
} from "../lib/api.js";

export type MystDocumentEditorProps = {
  value: string;
  title: string;
  readOnly?: boolean;
  showSaveButton?: boolean;
  documentId?: string;
  proposalEditId?: string;
  draftPreviewId?: string;
  commentHighlights?: PreviewCommentHighlight[];
  focusedCommentId?: string | null;
  onCommentClick?(commentId: string): void;
  uploadDraftAsset?(
    file: File,
  ): Promise<{ name: string; sourcePath: string; mediaType: string }>;
  onChange(value: string): void;
  onSave(value: string): Promise<void>;
};

const EditPreviewContext = createContext<string | undefined>(undefined);
const PrivateAssetPreviewContext = createContext(false);
const DraftPreviewContext = createContext<string | undefined>(undefined);
const BrowserDiagnosticsContext = createContext<
  (diagnostic: MystDiagnosticData) => void
>(() => undefined);

function useManagedAsset(url: string, download = false) {
  const filename = url.split("/").at(-1) ?? "file";
  const previewable = isPreviewableAsset(filename);
  const match = managedPath.exec(url);
  const canonical = canonicalManagedPath.exec(url);
  const editGuid = useContext(EditPreviewContext);
  const privateAssets = useContext(PrivateAssetPreviewContext);
  const draftPreviewId = useContext(DraftPreviewContext);
  const isInternalNearMatch =
    url.startsWith("./assets/") ||
    url.startsWith("assets/") ||
    url.startsWith("/assets/");
  const [source, setSource] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!match && !canonical) return;
    const controller = new AbortController();
    let objectUrl: string | undefined;
    setSource(null);
    setFailed(false);
    const previewUrl = canonical
      ? draftPreviewId
        ? apiUrl(
            `/editorial-drafts/${draftPreviewId}/preview/assets/${canonical[1]}`,
          )
        : editGuid
          ? protocolUrl(`/proposal-edits/${editGuid}/assets/${canonical[1]}`)
          : protocolUrl(`/assets/${canonical[1]}`)
      : apiUrl(
          `/assets/${match![1]}/${download || !previewable ? "content" : "preview"}`,
        );
    if (
      !previewable ||
      (canonical && !editGuid && !privateAssets && !draftPreviewId)
    ) {
      setSource(previewUrl);
      return;
    }
    void fetch(previewUrl, {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (response) => {
        if (!response.ok) throw new Error("asset unavailable");
        objectUrl = URL.createObjectURL(await response.blob());
        setSource(objectUrl);
      })
      .catch((error) => {
        if ((error as Error).name !== "AbortError") setFailed(true);
      });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [editGuid, url, privateAssets, draftPreviewId, download, previewable]);
  return {
    source,
    filename,
    previewable,
    failed,
    setFailed,
    managed: Boolean(match || canonical),
    isInternalNearMatch,
  };
}

function ManagedLink({
  node,
  className,
}: {
  node: { url: string; children?: GenericNode[]; title?: string };
  className?: string;
}) {
  const { source, filename, failed, managed, isInternalNearMatch } =
    useManagedAsset(node.url, true);
  const children = <MyST ast={node.children} />;
  if (managed)
    return source && !failed ? (
      <a href={source} download={filename} className={className}>
        {children}
      </a>
    ) : (
      <span className="asset-fallback">
        {children} ({failed ? "attachment unavailable" : "loading attachment…"})
      </span>
    );
  if (isInternalNearMatch || /^(?:data|blob|javascript):/i.test(node.url))
    return <span>{children} (invalid link)</span>;
  const basePath = import.meta.env.BASE_URL.replace(/\/$/, "");
  const href = node.url.startsWith("/documents/")
    ? `${basePath}${node.url}`
    : node.url;
  return (
    <a href={href} className={className} title={node.title}>
      {children}
    </a>
  );
}

function ManagedImage({
  node,
  className,
}: {
  node: {
    url: string;
    alt?: string;
    title?: string;
    width?: string | number;
    height?: string | number;
    align?: string;
    identifier?: string;
    html_id?: string;
    key?: string;
  };
  className?: string;
}) {
  const {
    source,
    filename,
    previewable,
    failed,
    setFailed,
    managed,
    isInternalNearMatch,
  } = useManagedAsset(node.url);
  if (!managed) {
    if (isInternalNearMatch || /^(?:data|blob):/i.test(node.url))
      return (
        <span
          className="asset-fallback"
          role="img"
          aria-label={node.alt || "Unavailable image"}
        >
          Image reference is invalid
        </span>
      );
    const DefaultImage = DEFAULT_RENDERERS.image.base as unknown as (props: {
      node: typeof node;
      className?: string;
    }) => ReactNode;
    return <>{DefaultImage({ node, className })}</>;
  }
  if (!previewable)
    return source ? (
      <a href={source} download={filename} className={className}>
        Download {node.alt || filename}
      </a>
    ) : (
      <span>Loading attachment…</span>
    );
  if (failed)
    return (
      <span
        className="asset-fallback"
        role="img"
        aria-label={node.alt || "Unavailable image"}
      >
        Image is unavailable
      </span>
    );
  if (!source)
    return (
      <span
        className="asset-fallback loading"
        role="img"
        aria-label={node.alt || "Loading image"}
      >
        Loading image…
      </span>
    );
  return (
    <img
      className={className}
      id={node.html_id || node.identifier || node.key}
      src={source}
      alt={node.alt || node.title || ""}
      onError={() => setFailed(true)}
      style={{
        width: node.width,
        height: node.height,
        marginLeft:
          node.align === "right" || node.align === "center"
            ? "auto"
            : undefined,
        marginRight:
          node.align === "left" || node.align === "center" ? "auto" : undefined,
      }}
    />
  );
}

function safeGeneratedSvg(svg: string) {
  const parsed = new DOMParser().parseFromString(svg, "image/svg+xml");
  if (parsed.querySelector("parsererror,script,foreignObject"))
    throw new Error("Unsafe Mermaid output");
  for (const element of [...parsed.querySelectorAll("*")]) {
    for (const attribute of [...element.attributes]) {
      if (
        /^on/i.test(attribute.name) ||
        ((attribute.name === "href" || attribute.name === "xlink:href") &&
          !attribute.value.startsWith("#"))
      )
        element.removeAttribute(attribute.name);
    }
  }
  return new XMLSerializer().serializeToString(parsed.documentElement);
}

function MermaidDiagram({
  node,
}: {
  node: { value?: string; position?: MystDiagnosticData["range"] };
}) {
  const reportDiagnostic = useContext(BrowserDiagnosticsContext);
  const darkMode = useDarkMode();
  const source = node.value ?? "";
  const [svg, setSvg] = useState<string>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setSvg(undefined);
    setFailed(false);
    void import("mermaid")
      .then(async ({ default: mermaid }) => {
        mermaid.initialize({
          startOnLoad: false,
          theme: darkMode ? "dark" : "default",
          securityLevel: "strict",
          htmlLabels: false,
          suppressErrorRendering: true,
        });
        const result = await mermaid.render(
          `mermaid-${crypto.randomUUID()}`,
          source,
        );
        if (active) setSvg(safeGeneratedSvg(result.svg));
      })
      .catch(() => {
        if (active) {
          setFailed(true);
          reportDiagnostic({
            code: "MYST_MERMAID_RENDER_FAILED",
            severity: "warning",
            message:
              "Diagram could not be rendered. Correct the Mermaid source; its source is available below.",
            range: node.position,
          });
        }
      });
    return () => {
      active = false;
    };
  }, [source, reportDiagnostic, node.position, darkMode]);
  return (
    <figure className="mermaid-diagram">
      {svg ? (
        <div
          role="img"
          aria-label="Mermaid diagram"
          dangerouslySetInnerHTML={{ __html: svg }}
        />
      ) : (
        <div role="img" aria-label="Mermaid diagram">
          {failed
            ? "Warning: Diagram could not be rendered. Correct the Mermaid source below."
            : "Rendering diagram…"}
        </div>
      )}
      <details>
        <summary>Diagram source</summary>
        <pre>{source}</pre>
      </details>
    </figure>
  );
}

function ManagedViewer({ node }: { node: ViewerNode }) {
  const editGuid = useContext(EditPreviewContext);
  const draftPreviewId = useContext(DraftPreviewContext);
  const dark = useDarkMode();
  const resolve = useCallback(
    (path: string) => {
      const canonical = canonicalManagedPath.exec(path);
      const legacy = managedPath.exec(path);
      if (canonical)
        return draftPreviewId
          ? apiUrl(
              `/editorial-drafts/${draftPreviewId}/preview/assets/${canonical[1]}`,
            )
          : editGuid
            ? protocolUrl(`/proposal-edits/${editGuid}/assets/${canonical[1]}`)
            : protocolUrl(`/assets/${canonical[1]}`);
      if (legacy) return apiUrl(`/assets/${legacy[1]}/content`);
      return undefined;
    },
    [editGuid, draftPreviewId],
  );
  return <ViewerHost node={node} resolve={resolve} dark={dark} />;
}

const NUCLEUSB_RENDERERS = {
  ...DEFAULT_RENDERERS,
  image: { base: ManagedImage },
  link: { base: ManagedLink },
  mermaid: { base: MermaidDiagram },
  viewer: { base: ManagedViewer },
} as unknown as typeof DEFAULT_RENDERERS;

function sourceLine(node: GenericNode): number | undefined {
  return (
    node.position?.start.line ??
    node.children?.map(sourceLine).find((line) => line !== undefined)
  );
}

// Preserve the theme's markup and spacing; these wrappers only carry source locations.
const SCROLL_RENDERERS = { ...NUCLEUSB_RENDERERS };
for (const type of [
  "heading",
  "paragraph",
  "code",
  "math",
  "table",
  "list",
  "blockquote",
  "admonition",
  "mermaid",
  "container",
]) {
  if (!SCROLL_RENDERERS[type]) continue;
  SCROLL_RENDERERS[type] = Object.fromEntries(
    Object.entries(SCROLL_RENDERERS[type]).map(([selector, Renderer]) => [
      selector,
      function SourceBlock(props: { node: GenericNode; className?: string }) {
        return (
          <div
            className="preview-source-block"
            data-source-line={sourceLine(props.node)}
          >
            <Renderer {...props} />
          </div>
        );
      },
    ]),
  ) as (typeof SCROLL_RENDERERS)[string];
}

export type PreviewCommentHighlight = {
  id: string;
  anchorHealth: string;
  disposition: string;
  currentAnchor: CommentAnchorV1Data | null;
};

function visibleRange(root: HTMLElement, quote: string, occurrence = 0) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: { node: Text; start: number; end: number }[] = [];
  let text = "",
    node: Node | null;
  while ((node = walker.nextNode())) {
    const value = node.textContent ?? "";
    nodes.push({
      node: node as Text,
      start: text.length,
      end: text.length + value.length,
    });
    text += value;
  }
  let start = -1;
  for (let index = 0; index <= occurrence; index += 1)
    start = text.indexOf(quote, start + 1);
  if (start < 0) return null;
  const end = start + quote.length;
  const first = nodes.find((item) => item.start <= start && item.end >= start);
  const last = nodes.find((item) => item.start <= end && item.end >= end);
  if (!first || !last) return null;
  const range = document.createRange();
  range.setStart(first.node, start - first.start);
  range.setEnd(last.node, end - last.start);
  return range;
}

class PreviewBoundary extends Component<
  { children: ReactNode; source: string },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <div role="alert">
        <p>
          Preview could not render. The source is still available for editing.
        </p>
        <pre>{this.props.source}</pre>
      </div>
    ) : (
      this.props.children
    );
  }
}

export const MystPreview = memo(function MystPreview({
  value,
  onSelection,
  commentHighlights = [],
  focusedCommentId,
  onCommentClick,
  privateAssets = false,
  draftPreviewId,
  sourceMapping = false,
  pending = false,
}: {
  value: string;
  onSelection?: () => void;
  commentHighlights?: PreviewCommentHighlight[];
  focusedCommentId?: string | null;
  onCommentClick?(commentId: string): void;
  privateAssets?: boolean;
  draftPreviewId?: string;
  sourceMapping?: boolean;
  pending?: boolean;
}) {
  const darkMode = useDarkMode();
  const analysis = useMemo(() => analyzeMyst(value), [value]);
  const ast = analysis.tree;
  const [browserDiagnostics, setBrowserDiagnostics] = useState<{
    source: string;
    items: MystDiagnosticData[];
  }>({ source: value, items: [] });
  const reportDiagnostic = useCallback(
    (diagnostic: MystDiagnosticData) => {
      setBrowserDiagnostics((current) => {
        const items = current.source === value ? current.items : [];
        if (
          items.some(
            (item) =>
              item.code === diagnostic.code &&
              item.range?.start.line === diagnostic.range?.start.line,
          )
        )
          return current;
        return { source: value, items: [...items, diagnostic] };
      });
    },
    [value],
  );
  const diagnostics = [
    ...analysis.diagnostics,
    ...(browserDiagnostics.source === value ? browserDiagnostics.items : []),
  ];

  const kind = usePageKind();
  const references = useMemo(() => ({ article: ast }), [ast]);
  const footnotes = useMemo(() => {
    const collect = (node: GenericNode): GenericParent[] =>
      node.type === "footnoteDefinition"
        ? [node as GenericParent]
        : (node.children ?? []).flatMap(collect);
    return collect(ast);
  }, [ast]);
  const root = useRef<HTMLDivElement>(null);
  const ranges = useRef(new Map<string, Range>());
  useEffect(() => {
    const css = globalThis.CSS as typeof CSS & {
      highlights?: Map<string, unknown>;
    };
    const Highlight = (
      globalThis as unknown as {
        Highlight?: new (...ranges: Range[]) => unknown;
      }
    ).Highlight;
    if (!root.current || !css.highlights || !Highlight) return;
    ranges.current.clear();
    for (const comment of commentHighlights) {
      if (
        !comment.currentAnchor ||
        comment.anchorHealth !== "attached" ||
        comment.disposition !== "open"
      )
        continue;
      const range = visibleRange(
        root.current,
        comment.currentAnchor.visibleQuote,
        sourceOccurrenceAtOffset(
          value,
          comment.currentAnchor.exactSource,
          comment.currentAnchor.startOffset,
        ) ?? 0,
      );
      if (range) ranges.current.set(comment.id, range);
    }
    css.highlights.set(
      "nucb-comments",
      new Highlight(...ranges.current.values()),
    );
    const focused = focusedCommentId
      ? ranges.current.get(focusedCommentId)
      : undefined;
    css.highlights.set(
      "nucb-comment-focus",
      new Highlight(...(focused ? [focused] : [])),
    );
    return () => {
      css.highlights?.delete("nucb-comments");
      css.highlights?.delete("nucb-comment-focus");
    };
  }, [commentHighlights, focusedCommentId, value]);
  const commentAt = (event: MouseEvent<HTMLDivElement>) => {
    const point = document.caretRangeFromPoint?.(event.clientX, event.clientY);
    if (!point) return undefined;
    return [...ranges.current.entries()].find(([, range]) =>
      range.isPointInRange(point.startContainer, point.startOffset),
    )?.[0];
  };
  return (
    <div
      ref={root}
      // The MyST theme stylesheet is scoped to `myst-content` (see postcss.config.cjs);
      // the classes it styles live on the inner element.
      className="myst-content"
      onMouseUp={onSelection}
      onKeyUp={onSelection}
      onMouseMove={(event) => {
        event.currentTarget.style.cursor = commentAt(event)
          ? "pointer"
          : "text";
      }}
      onClick={(event) => {
        const commentId = commentAt(event);
        if (commentId) onCommentClick?.(commentId);
      }}
    >
      {pending ? (
        <p role="status">Updating preview and diagnostics…</p>
      ) : (
        diagnostics.length > 0 && (
          <details className="myst-diagnostics" open>
            <summary>
              {diagnostics.length} MyST diagnostic
              {diagnostics.length === 1 ? "" : "s"}
            </summary>
            <ul>
              {diagnostics.map((item, index) => (
                <li key={index} data-severity={item.severity}>
                  <strong>
                    {item.severity === "error" ? "Error" : "Warning"}
                  </strong>
                  {item.range
                    ? ` (line ${item.range.start.line}, column ${item.range.start.column})`
                    : ""}
                  : {item.message}
                </li>
              ))}
            </ul>
          </details>
        )
      )}
      <PreviewBoundary key={value} source={value}>
        <BrowserDiagnosticsContext.Provider value={reportDiagnostic}>
          <PrivateAssetPreviewContext.Provider value={privateAssets}>
            <DraftPreviewContext.Provider value={draftPreviewId}>
              <ThemeProvider
                theme={darkMode ? Theme.dark : Theme.light}
                setTheme={(theme) => setDarkMode(theme === Theme.dark)}
                renderers={
                  sourceMapping ? SCROLL_RENDERERS : NUCLEUSB_RENDERERS
                }
              >
                {/* `prose` is what the MyST theme styles hang off of; without it the rendered
              content loses table spacing, link icons and heading rhythm. */}
                <div className="prose max-w-none dark:prose-invert">
                  {/* Reference popovers resolve their content from the current article. */}
                  <ArticleProvider kind={kind} references={references}>
                    <MyST ast={ast} />
                    {footnotes.length > 0 && (
                      <aside className="myst-footnotes" aria-label="Footnotes">
                        {footnotes.map((node) => (
                          <div
                            key={String(node.identifier)}
                            id={`fn-${node.identifier}`}
                            className="myst-footnote"
                          >
                            <span>
                              [{String(node.enumerator ?? node.identifier)}]
                            </span>
                            <div>
                              <MyST ast={node.children} />
                            </div>
                          </div>
                        ))}
                      </aside>
                    )}
                  </ArticleProvider>
                </div>
              </ThemeProvider>
            </DraftPreviewContext.Provider>
          </PrivateAssetPreviewContext.Provider>
        </BrowserDiagnosticsContext.Provider>
      </PreviewBoundary>
    </div>
  );
});

/**
 * NucleusB's shared CodeMirror source editor and MyST preview boundary.
 */
export function MystDocumentEditor({
  value,
  title,
  readOnly = false,
  showSaveButton = true,
  documentId,
  proposalEditId,
  draftPreviewId,
  uploadDraftAsset,
  commentHighlights,
  focusedCommentId,
  onCommentClick,
  onChange,
  onSave,
}: MystDocumentEditorProps) {
  const [compactPane, setCompactPane] = useState<"source" | "preview">(
    "source",
  );
  const previewPaneId = useId();
  const [sourceWidth, setSourceWidth] = useState(50);
  const [resizing, setResizing] = useState(false);
  const layout = useRef<HTMLElement>(null);
  const resizeStart = useRef<{
    pointerId: number;
    x: number;
    sourceWidth: number;
    availableWidth: number;
  } | null>(null);
  const sourcePaneId = useId();
  const [previewValue, setPreviewValue] = useState(value);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState("");
  const fileInput = useRef<HTMLInputElement>(null);
  const markdownEditor = useRef<MarkdownEditorHandle>(null);
  const previewScroller = useRef<HTMLDivElement>(null);
  const onSourceActivity = useMystScrollSync(
    markdownEditor,
    previewScroller,
    value,
    readOnly ? value : previewValue,
    readOnly,
  );

  useEffect(() => {
    if (readOnly || value === previewValue) return;
    const timeout = window.setTimeout(() => setPreviewValue(value), 250);
    return () => window.clearTimeout(timeout);
  }, [value, previewValue, readOnly]);

  function resizeSource(width: number) {
    setSourceWidth(Math.min(80, Math.max(20, width)));
  }

  async function addAsset(file: File) {
    if ([...file.name].length > ASSET_UPLOAD_LIMITS.filenameCharacters) {
      setUploadError("The filename is too long.");
      return;
    }
    const byteLimit = ASSET_UPLOAD_LIMITS.fileBytes;
    if (file.size > byteLimit) {
      setUploadError("The file exceeds the 10 MB upload limit.");
      return;
    }
    setUploading(true);
    setUploadError("");
    try {
      let snippet: string;
      if (uploadDraftAsset) {
        const asset = await uploadDraftAsset(file);
        snippet = isPreviewableAsset(asset.name)
          ? `![TODO: describe ${asset.name}](${asset.sourcePath})`
          : `[Download ${asset.name}](${asset.sourcePath})`;
      } else if (proposalEditId) {
        const asset = await uploadEditAsset<{
          name: string;
          sourcePath: string;
          mediaType: string;
        }>(proposalEditId, file);
        snippet = isPreviewableAsset(asset.name)
          ? `![TODO: describe ${asset.name}](${asset.sourcePath})`
          : `[Download ${asset.name}](${asset.sourcePath})`;
      } else if (documentId) {
        const asset = await uploadDocumentAsset<{
          name: string;
          sourcePath: string;
          mediaType: string;
        }>(documentId, file);
        snippet = isPreviewableAsset(asset.name)
          ? `![TODO: describe ${asset.name}](${asset.sourcePath})`
          : `[Download ${asset.name}](${asset.sourcePath})`;
      } else {
        throw new Error("Create the document before adding a file.");
      }
      markdownEditor.current?.insert(`\n\n${snippet}\n\n`);
    } catch (error) {
      setUploadError(
        error instanceof Error ? error.message : "File upload failed.",
      );
    } finally {
      setUploading(false);
    }
  }

  function dropped(event: DragEvent) {
    const file = event.dataTransfer.files[0];
    if (!file) return;
    event.preventDefault();
    void addAsset(file);
  }

  function pasted(event: ClipboardEvent) {
    const file = event.clipboardData.files[0];
    if (!file) return;
    event.preventDefault();
    void addAsset(file);
  }

  async function save() {
    setSaving(true);
    try {
      await onSave(value);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="document-editor-workspace" data-compact-pane={compactPane}>
      <div
        className="segmented-control editor-layout-tabs"
        role="group"
        aria-label="Editor layout"
      >
        <button
          type="button"
          aria-pressed={compactPane === "source"}
          aria-controls={sourcePaneId}
          onClick={() => setCompactPane("source")}
        >
          Source
        </button>
        <button
          type="button"
          aria-pressed={compactPane === "preview"}
          aria-controls={previewPaneId}
          onClick={() => setCompactPane("preview")}
        >
          Preview
        </button>
      </div>
      <section
        ref={layout}
        className={`editor${resizing ? " editor-resizing" : ""}`}
        style={
          {
            "--editor-source-width": `${sourceWidth}fr`,
            "--editor-preview-width": `${100 - sourceWidth}fr`,
          } as CSSProperties
        }
        aria-label={`${title} MyST editor`}
        onPaste={pasted}
      >
        <div
          id={sourcePaneId}
          className="editor-pane"
          onDragOver={(event) => {
            if (
              [...event.dataTransfer.items].some((item) => item.kind === "file")
            )
              event.preventDefault();
          }}
          onDrop={dropped}
        >
          <div className="pane-heading">
            <h2>MyST source</h2>
            <span className="file-type">.md</span>
          </div>
          {!readOnly && (proposalEditId || documentId || uploadDraftAsset) ? (
            <div className="asset-upload-controls">
              <input
                ref={fileInput}
                className="sr-only"
                type="file"
                onChange={(event) => {
                  const file = event.currentTarget.files?.[0];
                  if (file) void addAsset(file);
                  event.currentTarget.value = "";
                }}
              />
              <button
                type="button"
                className="button secondary compact"
                disabled={uploading}
                onClick={() => fileInput.current?.click()}
              >
                {uploading ? "Uploading file…" : "Attach file"}
              </button>
              <span>or drop/paste a file (max 10 MB)</span>
            </div>
          ) : null}
          {!readOnly && (
            <ViewerInsert
              source={value}
              insert={(snippet) =>
                markdownEditor.current?.insert(`\n\n${snippet}\n\n`)
              }
            />
          )}
          {uploadError ? (
            <p className="notice error" role="alert">
              {uploadError}
            </p>
          ) : null}
          {/\.\/assets\/asset_[A-Z1-9]+\//.test(value) &&
          /:alt:\s*TODO:|!\[TODO:/i.test(value) ? (
            <p className="status-line" role="status">
              This document still has placeholder image alt text. Replace the
              TODO before publishing.
            </p>
          ) : null}
          <MarkdownEditor
            ref={markdownEditor}
            ariaLabel="MyST source"
            value={value}
            readOnly={readOnly}
            onChange={onChange}
            minHeight="36rem"
            onSourceActivity={onSourceActivity}
          />
          {showSaveButton ? (
            <button type="button" onClick={save} disabled={readOnly || saving}>
              {saving ? "Saving…" : "Save version"}
            </button>
          ) : null}
        </div>
        <div
          className="editor-divider"
          role="separator"
          tabIndex={0}
          aria-label="Resize source and preview panes"
          aria-orientation="vertical"
          aria-controls={sourcePaneId}
          aria-valuemin={20}
          aria-valuemax={80}
          aria-valuenow={Math.round(sourceWidth)}
          aria-valuetext={`${Math.round(sourceWidth)}% source, ${Math.round(100 - sourceWidth)}% preview`}
          onPointerDown={(event) => {
            if (event.button !== 0 || !layout.current) return;
            event.preventDefault();
            const gap = parseFloat(getComputedStyle(layout.current).columnGap);
            resizeStart.current = {
              pointerId: event.pointerId,
              x: event.clientX,
              sourceWidth,
              availableWidth:
                layout.current.clientWidth -
                event.currentTarget.offsetWidth -
                2 * gap,
            };
            event.currentTarget.setPointerCapture(event.pointerId);
            event.currentTarget.focus();
            setResizing(true);
          }}
          onPointerMove={(event) => {
            const start = resizeStart.current;
            if (!start || start.pointerId !== event.pointerId) return;
            resizeSource(
              start.sourceWidth +
                ((event.clientX - start.x) / start.availableWidth) * 100,
            );
          }}
          onPointerUp={(event) => {
            if (resizeStart.current?.pointerId !== event.pointerId) return;
            event.currentTarget.releasePointerCapture(event.pointerId);
            resizeStart.current = null;
            setResizing(false);
          }}
          onLostPointerCapture={() => {
            resizeStart.current = null;
            setResizing(false);
          }}
          onKeyDown={(event) => {
            const width = {
              ArrowLeft: sourceWidth - 5,
              ArrowRight: sourceWidth + 5,
              Home: 20,
              End: 80,
            }[event.key];
            if (width === undefined) return;
            event.preventDefault();
            resizeSource(width);
          }}
          onDoubleClick={() => setSourceWidth(50)}
        />
        <section
          id={previewPaneId}
          className="myst-preview"
          aria-label="Rendered MyST preview"
        >
          <div className="pane-heading">
            <h2>Preview</h2>
            <span className="live-label">Live</span>
          </div>
          <div
            ref={previewScroller}
            className="preview-content"
            tabIndex={0}
            aria-label="Scrollable MyST preview"
          >
            <EditPreviewContext.Provider value={proposalEditId}>
              <MystPreview
                value={readOnly ? value : previewValue}
                pending={!readOnly && value !== previewValue}
                privateAssets={!readOnly}
                draftPreviewId={draftPreviewId}
                sourceMapping
                commentHighlights={commentHighlights}
                focusedCommentId={focusedCommentId}
                onCommentClick={onCommentClick}
              />
            </EditPreviewContext.Provider>
          </div>
        </section>
      </section>
    </div>
  );
}
