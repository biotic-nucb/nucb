import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { viewerCatalog, getViewer } from "@nucb/viewers";
import { api, apiUrl } from "../../lib/api.js";
export function ViewersPage() {
  const [usage, setUsage] = useState<string>();
  const [cursor, setCursor] = useState<string>();
  const result = useQuery({
    queryKey: ["viewer-usage", usage, cursor],
    enabled: !!usage,
    queryFn: () =>
      api<{
        items: {
          docGuid: string;
          title: string;
          currentReferences: number;
          historicalReferences: number;
        }[];
        nextCursor: string | null;
        scannedDocuments: number;
      }>(
        `/viewers/${usage}/usage${cursor ? `?cursor=${encodeURIComponent(cursor)}` : ""}`,
      ),
  });
  return (
    <main id="main-content" className="narrow">
      <h1>Available viewers</h1>
      <p>
        Choose an installed viewer for an uploaded file. Documents keep their
        exact installation even after a new release becomes recommended.
      </p>
      {viewerCatalog.viewers.map((viewer) => (
        <section key={viewer.id}>
          <h2>{viewer.title}</h2>
          <p>{viewer.description}</p>
          {viewer.releases.map((release) => {
            const ref = `${viewer.id}@${release.id}`;
            const installed = getViewer(ref)!;
            return (
              <article key={ref}>
                <h3>
                  {ref}
                  {viewer.recommended === release.id ? " · Recommended" : ""}
                </h3>
                <p>
                  {release.status}
                  {release.reason ? `: ${release.reason}` : ""}
                </p>
                <p>
                  {Object.entries(release.inputs)
                    .map(
                      ([role, input]) =>
                        `${role}: ${input.formats.join(", ")}${input.required ? " (required)" : ""}`,
                    )
                    .join("; ")}
                </p>
                <p>
                  Upstream {release.upstream.version}. Supported limits:{" "}
                  {Object.entries(release.limits)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join("; ")}
                  .
                </p>
                <p>
                  <a href={apiUrl(`/viewers/${viewer.id}/${release.id}/guide`)}>
                    Authoring guide
                  </a>{" "}
                  ·{" "}
                  <a href={apiUrl(`/viewers/${viewer.id}/${release.id}`)}>
                    Settings and metadata
                  </a>
                </p>
                <pre>{installed.release.examples[0]}</pre>
                <button
                  type="button"
                  onClick={() => {
                    setUsage(`${viewer.id}/${release.id}`);
                    setCursor(undefined);
                  }}
                >
                  Show document usage
                </button>
              </article>
            );
          })}
        </section>
      ))}
      {usage && (
        <section>
          <h2>Document usage</h2>
          <p>
            Current references and references in older retained versions are
            counted separately. Only published documents are included.
          </p>
          {result.isPending ? (
            <p>Loading usage…</p>
          ) : result.error ? (
            <p role="alert">Could not read viewer usage.</p>
          ) : (
            <>
              <p>
                Scanned {result.data.scannedDocuments} documents in this page.
              </p>
              <ul>
                {result.data.items.map((item) => (
                  <li key={item.docGuid}>
                    <a
                      href={`${import.meta.env.BASE_URL}documents/${item.docGuid}`}
                    >
                      {item.title}
                    </a>
                    : {item.currentReferences} current,{" "}
                    {item.historicalReferences} historical. Open the document
                    and edit its viewer binding through the normal review flow
                    to migrate it.
                  </li>
                ))}
              </ul>
              {result.data.nextCursor && (
                <button onClick={() => setCursor(result.data.nextCursor!)}>
                  Next page
                </button>
              )}
            </>
          )}
        </section>
      )}
    </main>
  );
}
