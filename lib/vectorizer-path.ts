// Single source of truth for dashboard -> vectorizer proxy path handling.
// Imported by app/api/vectorizer/[...path]/route.ts AND by the contract
// tests (tests/contract/path-sanitize.test.mjs) — one implementation, no
// drift. Fixes D5 (proxy path-prefix escape): `..`, absolute paths, and
// encoded separators are rejected with a 400 instead of being forwarded.

/** Segments that must never traverse the proxy. */
const FORBIDDEN = new Set(["", ".", ".."]);

/**
 * Validate proxy path segments and join them into a vectorizer sub-path.
 * @throws Error with a safe message when the segments are unsafe.
 */
export function sanitizeVectorizerPath(segments: string[]): string {
  if (!Array.isArray(segments) || segments.length === 0) {
    throw new Error("empty vectorizer path");
  }
  for (const seg of segments) {
    if (typeof seg !== "string" || FORBIDDEN.has(seg.trim())) {
      throw new Error(`blocked vectorizer path segment: ${JSON.stringify(String(seg))}`);
    }
    if (
      seg.includes("/") ||
      seg.includes("\\") ||
      seg.includes("\0") ||
      /%2f/i.test(seg) ||
      /%5c/i.test(seg) ||
      /%00/i.test(seg)
    ) {
      throw new Error(`blocked vectorizer path segment: ${JSON.stringify(seg)}`);
    }
  }
  return segments.join("/");
}

/** Build the upstream URL. Search string must start with `?` or be empty. */
export function buildVectorizerUrl(base: string, subPath: string, search: string): string {
  const cleanBase = base.replace(/\/+$/, "");
  const safeSearch = search && search.startsWith("?") ? search : "";
  return `${cleanBase}/api/v1/${subPath}${safeSearch}`;
}
