const UNITS = [
  [365 * 24 * 60 * 60, "yr"],
  [30 * 24 * 60 * 60, "mo"],
  [7 * 24 * 60 * 60, "wk"],
  [24 * 60 * 60, "d"],
  [60 * 60, "hr"],
  [60, "min"],
  [1, "sec"],
] as const;

/** Formats a date as a compact relative timestamp, such as "5 min ago". */
export function formatRelativeTime(value: string | Date, now = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  const seconds = Math.floor((now.getTime() - date.getTime()) / 1_000);

  if (Number.isNaN(seconds)) return "Unknown time";
  if (seconds <= 0) return "now";

  for (const [unitSeconds, unit] of UNITS) {
    if (seconds >= unitSeconds) {
      return `${Math.floor(seconds / unitSeconds)} ${unit} ago`;
    }
  }

  return "now";
}
