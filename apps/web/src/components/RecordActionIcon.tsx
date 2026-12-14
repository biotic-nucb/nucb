const paths = {
  copy: "M9 9h12v12H9ZM5 15H3V3h12v2",
  edit: "m15 5 4 4M4 20l4-1L20 7a2.8 2.8 0 0 0-4-4L4 15ZM4 15l4 4",
  delete: "M3 6h18M9 6V4h6v2M5 6l1 14h12l1-14M10 10v6M14 10v6",
  discussion:
    "M21 15a2 2 0 0 1-2 2H8l-5 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2ZM7 8h10M7 12h6",
  close: "m5 12 4 4L19 6",
  history: "M3 11a9 9 0 1 1 2.6 7.4M3 4v7h7M12 7v5l3 2",
  sidebar: "M3 4h18v16H3ZM15 4v16",
  chevron: "m9 5 7 7-7 7",
};

/** Leading icons share a fixed size so record actions align consistently. */
export function RecordActionIcon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      className="record-action-icon"
      width="16"
      height="16"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}
