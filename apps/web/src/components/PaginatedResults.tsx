import type { ReactNode } from "react";
import { RecordActionIcon } from "./RecordActionIcon.js";

type Pagination = {
  page: number;
  canGoNext: boolean;
  loadingNext?: boolean;
  disableNext?: boolean;
  nextPage: () => void | Promise<void>;
  previousPage: () => void;
};

export function PaginatedResults({
  label,
  pagination,
  children,
}: {
  label: string;
  pagination: Pagination;
  children?: ReactNode;
}) {
  const { page, canGoNext, loadingNext, disableNext, nextPage, previousPage } =
    pagination;

  return (
    <>
      {page > 1 || canGoNext ? (
        <nav className="summary-pagination" aria-label={`${label} pagination`}>
          <span role="status">
            Page {page}
            {loadingNext ? (
              <span className="sr-only">, loading next page</span>
            ) : null}
          </span>
          <div className="summary-pagination-arrows">
            <button
              type="button"
              aria-label="Previous"
              title="Previous page"
              disabled={page === 1 || loadingNext}
              onClick={previousPage}
            >
              <RecordActionIcon name="chevron" />
            </button>
            <button
              type="button"
              aria-label="Next"
              title="Next page"
              disabled={!canGoNext || disableNext}
              onClick={() => void nextPage()}
            >
              {loadingNext ? "…" : <RecordActionIcon name="chevron" />}
            </button>
          </div>
        </nav>
      ) : null}
      {children}
    </>
  );
}
