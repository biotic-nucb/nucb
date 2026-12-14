import { parseMystSource } from "@nucb/myst";
import { useState, useId, useMemo } from "react";
import {
  viewerCatalog,
  getViewer,
  viewerSnippet,
  validateBinding,
  type ViewerOptionSchema,
} from "@nucb/viewers";
import { apiUrl } from "../../lib/api.js";
export function ViewerInsert({
  insert,
  source,
}: {
  insert(source: string): void;
  source: string;
}) {
  const inputList = useId();
  const [open, setOpen] = useState(false);
  const assetPaths = useMemo(
    () =>
      open
        ? [...new Set(parseMystSource(source).assets.map((a) => a.sourcePath))]
        : [],
    [source, open],
  );
  const releases = viewerCatalog.viewers.flatMap((v) =>
    v.releases
      .filter((r) => r.status !== "disabled")
      .map((r) => ({
        ref: `${v.id}@${r.id}`,
        recommended: v.recommended === r.id,
        title: `${v.title} @${r.id}${v.recommended === r.id ? " (recommended)" : ""} · ${r.status}`,
      })),
  );
  const [ref, setRef] = useState(
    () => (releases.find((r) => r.recommended) ?? releases[0])?.ref ?? "",
  );
  const [inputs, setInputs] = useState<Record<string, string>>({});
  const [values, setValues] = useState<Record<string, string>>({});
  const [alt, setAlt] = useState("");
  const [error, setError] = useState("");
  const installed = getViewer(ref);
  if (!installed) return null;
  const optionField = ([key, spec]: [string, ViewerOptionSchema]) => {
    const value = values[key] ?? "";
    const set = (value: string) =>
      setValues((current) => ({ ...current, [key]: value }));
    return (
      <label key={key}>
        {key}: {spec.description}{" "}
        {spec.enum ? (
          <select value={value} onChange={(e) => set(e.target.value)}>
            <option value="">Use default</option>
            {spec.enum.map((item) => (
              <option key={String(item)} value={String(item)}>
                {String(item)}
              </option>
            ))}
          </select>
        ) : spec.type === "boolean" ? (
          <select value={value} onChange={(e) => set(e.target.value)}>
            <option value="">Use default</option>
            <option value="true">Yes</option>
            <option value="false">No</option>
          </select>
        ) : ["object", "array"].includes(spec.type ?? "") ? (
          <textarea
            value={value}
            rows={4}
            placeholder={`JSON ${spec.type} (optional)`}
            spellCheck={false}
            onChange={(e) => set(e.target.value)}
          />
        ) : (
          <input
            type={
              ["number", "integer"].includes(spec.type ?? "")
                ? "number"
                : "text"
            }
            min={spec.minimum}
            max={spec.maximum}
            step={spec.type === "integer" ? 1 : "any"}
            value={value}
            onChange={(e) => set(e.target.value)}
          />
        )}
      </label>
    );
  };
  const fields = Object.entries(installed.release.optionsSchema.properties);
  return (
    <details
      className="viewer-insert"
      onToggle={(e) => setOpen(e.currentTarget.open)}
    >
      <summary>Insert viewer</summary>
      <p>
        Attach the sequence file first, then choose its managed path.{" "}
        <a href={`${import.meta.env.BASE_URL}viewers`}>Browse viewers</a>
      </p>
      <label>
        Viewer installation{" "}
        <select
          value={ref}
          onChange={(e) => {
            setRef(e.target.value);
            setInputs({});
            setValues({});
          }}
        >
          {releases.map((r) => (
            <option key={r.ref} value={r.ref}>
              {r.title}
            </option>
          ))}
        </select>
      </label>
      <p>
        <a
          href={apiUrl(
            `/viewers/${installed.viewer.id}/${installed.release.id}/guide`,
          )}
        >
          Read this installation's guide
        </a>
      </p>
      {Object.entries(installed.release.inputs).map(([role, spec]) => (
        <label key={role}>
          {role} asset path ({spec.formats.join(", ")}){" "}
          <input
            list={`${inputList}-${role}`}
            value={inputs[role] ?? ""}
            placeholder="Choose an attached asset or paste its sourcePath"
            required={spec.required}
            onChange={(e) => setInputs({ ...inputs, [role]: e.target.value })}
          />
          <datalist id={`${inputList}-${role}`}>
            {assetPaths
              .filter((path) =>
                spec.formats.includes(
                  path.split(".").at(-1)?.toLowerCase() ?? "",
                ),
              )
              .map((path) => (
                <option key={path} value={path} />
              ))}
          </datalist>
        </label>
      ))}
      {fields
        .filter(([key]) => ["layout", "record"].includes(key))
        .map(optionField)}
      <details>
        <summary>Advanced viewer settings</summary>
        <p>
          Structured fields accept JSON. Coordinates and allowed values are
          described in the installation guide.
        </p>
        {fields
          .filter(([key]) => !["layout", "record"].includes(key))
          .map(optionField)}
      </details>
      <label>
        Accessible description{" "}
        <input value={alt} onChange={(e) => setAlt(e.target.value)} />
      </label>
      {error && <p role="alert">{error}</p>}
      <button
        type="button"
        onClick={() => {
          try {
            const options: Record<string, unknown> = {};
            for (const [key, spec] of fields) {
              const value = values[key];
              if (value === undefined || value === "") continue;
              if (["object", "array"].includes(spec.type ?? "")) {
                try {
                  options[key] = JSON.parse(value);
                } catch {
                  throw new Error(`${key} must contain valid JSON.`);
                }
              } else if (spec.type === "boolean")
                options[key] = value === "true";
              else if (["number", "integer"].includes(spec.type ?? ""))
                options[key] = Number(value);
              else options[key] = value;
            }
            const result = validateBinding(ref, { inputs, options });
            if (!alt.trim()) throw new Error("Describe the sequence display.");
            const issues = result.issues.filter((i) => i.severity === "error");
            if (issues.length)
              throw new Error(issues.map((i) => i.message).join(" "));
            insert(viewerSnippet(ref, inputs, options, alt));
            setError("");
          } catch (error) {
            setError(
              error instanceof Error
                ? error.message
                : "Invalid viewer settings.",
            );
          }
        }}
      >
        Insert {ref}
      </button>
    </details>
  );
}
