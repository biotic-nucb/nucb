import { Fragment, useState, type MouseEvent, type ReactNode } from "react";
import { useNavigate } from "react-router-dom";
import "./record-tables.css";

type SortValue = string | number | undefined;

export type RecordTableEntry = {
  key: string;
  values: Record<string, SortValue>;
  content: ReactNode;
};

const textOrder = new Intl.Collator(undefined, {
  numeric: true,
  sensitivity: "base",
});

function compareValues(a: SortValue, b: SortValue, direction: number) {
  const aMissing = a === undefined || a === "" || Number.isNaN(a);
  const bMissing = b === undefined || b === "" || Number.isNaN(b);
  if (aMissing || bMissing) return Number(aMissing) - Number(bMissing);

  return (
    direction *
    (typeof a === "number" && typeof b === "number"
      ? a - b
      : textOrder.compare(String(a), String(b)))
  );
}

export function RecordTable({
  label,
  className,
  columns,
  rows,
}: {
  label: string;
  className: string;
  columns: string[];
  rows: RecordTableEntry[];
}) {
  const [sort, setSort] = useState<{
    column: string;
    direction: "ascending" | "descending";
  }>();
  const sortedRows =
    sort && columns.includes(sort.column)
      ? [...rows].sort((a, b) =>
          compareValues(
            a.values[sort.column],
            b.values[sort.column],
            sort.direction === "ascending" ? 1 : -1,
          ),
        )
      : rows;

  return (
    <div
      className="record-table-frame"
      role="region"
      aria-label={`${label} results`}
      tabIndex={0}
    >
      <table className={`record-table ${className}`} aria-label={label}>
        <thead>
          <tr>
            {columns.map((column) => {
              const direction =
                sort?.column === column ? sort.direction : undefined;
              return (
                <th
                  key={column}
                  scope="col"
                  aria-hidden={column ? undefined : true}
                  aria-sort={direction}
                >
                  {column ? (
                    <button
                      className="record-table-sort"
                      type="button"
                      onClick={() =>
                        setSort((current) => ({
                          column,
                          direction:
                            current?.column === column &&
                            current.direction === "ascending"
                              ? "descending"
                              : "ascending",
                        }))
                      }
                    >
                      {column}
                      <svg
                        viewBox="0 0 12 12"
                        fill="none"
                        stroke="currentColor"
                        aria-hidden="true"
                      >
                        <path
                          d={
                            direction === "ascending"
                              ? "m2 8 4-4 4 4"
                              : direction === "descending"
                                ? "m2 4 4 4 4-4"
                                : "m3 4 3-3 3 3M3 8l3 3 3-3"
                          }
                        />
                      </svg>
                    </button>
                  ) : null}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {sortedRows.map(({ key, content }) => (
            <Fragment key={key}>{content}</Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function useRecordRowNavigation(href?: string) {
  const navigate = useNavigate();
  if (!href) return undefined;
  return (event: MouseEvent<HTMLTableRowElement>) => {
    if (
      !event.defaultPrevented &&
      !(
        event.target instanceof Element &&
        event.target.closest(
          "a, button, summary, input, textarea, select, label",
        )
      ) &&
      !event.metaKey &&
      !event.ctrlKey &&
      !event.shiftKey &&
      !event.altKey
    )
      navigate(href);
  };
}
