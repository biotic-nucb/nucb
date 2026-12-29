import { Fragment, type ReactNode } from "react";
import { formatRelativeTime } from "../lib/time.js";

export type RecordDensity = "comfortable" | "compact";

export function RecordMetadata({ items }: { items: ReactNode[] }) {
  const visible = items.filter(
    (item) =>
      item !== null && item !== undefined && item !== false && item !== "",
  );
  if (!visible.length) return null;
  return (
    <div className="record-metadata">
      {visible.map((item, index) => (
        <Fragment key={index}>
          {index ? (
            <span className="record-separator" aria-hidden="true">
              {" · "}
            </span>
          ) : null}
          <span className="record-metadata-item">{item}</span>
        </Fragment>
      ))}
    </div>
  );
}

export function RecordTime({
  value,
  detail,
}: {
  value: string;
  detail?: string;
}) {
  const exact = new Date(value).toLocaleString();
  return (
    <time
      dateTime={value}
      title={detail ? `${exact}\n${detail}` : exact}
      aria-label={exact}
    >
      {formatRelativeTime(value)}
    </time>
  );
}
