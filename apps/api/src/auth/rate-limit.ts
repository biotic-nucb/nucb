import { createHash } from "node:crypto";
import { fail } from "./principal.js";

type Entry = { count: number; resetsAt: number };
const attempts = new Map<string, Entry>();

export function rateLimit(
  category: string,
  identifier: string,
  limit: number,
  windowMs = 15 * 60 * 1000,
) {
  const now = Date.now();
  const safeIdentifier = createHash("sha256")
    .update(identifier)
    .digest("base64url");
  const key = `${category}:${safeIdentifier}`;
  const current = attempts.get(key);
  const entry =
    !current || current.resetsAt <= now
      ? { count: 0, resetsAt: now + windowMs }
      : current;
  entry.count += 1;
  attempts.set(key, entry);
  if (attempts.size > 10_000)
    for (const [candidate, value] of attempts)
      if (value.resetsAt <= now) attempts.delete(candidate);
  if (entry.count > limit)
    throw fail(
      "RATE_LIMITED",
      "Too many attempts. Wait a few minutes and try again.",
      429,
      { retryAfter: Math.ceil((entry.resetsAt - now) / 1000) },
    );
}

export function resetRateLimitsForTests() {
  attempts.clear();
}
