// Version compatibility matrix: dashboard <-> vectorizer (P2-4, C1).
//
// Single source of truth, imported by components/VersionBanner.tsx and by
// tests/contract/compat.test.mjs. Zero imports so node --test can import it
// directly (type-stripped) and Next.js bundles it as-is.
//
// Rule: keys are dashboard `major.minor`, values are the vectorizer
// `major.minor` ranges known to speak a compatible contract. Anything not
// listed is treated as incompatible (warn, never block — the banner is
// advisory; proxying still works).

export const COMPAT_MATRIX: Record<string, string[]> = {
  "0.1": ["0.3"],
};

/** "0.1.0" -> "0.1"; garbage -> null. */
export function parseMinor(version: string | null | undefined): string | null {
  if (!version || typeof version !== "string") return null;
  const m = version.trim().replace(/^v/i, "").match(/^(\d+)\.(\d+)/);
  return m ? `${m[1]}.${m[2]}` : null;
}

/** True when the pair is a known-compatible combination. */
export function isCompatible(
  dashboardVersion: string | null | undefined,
  vectorizerVersion: string | null | undefined,
  matrix: Record<string, string[]> = COMPAT_MATRIX,
): boolean {
  const dash = parseMinor(dashboardVersion);
  const vec = parseMinor(vectorizerVersion);
  if (!dash || !vec) return false;
  return (matrix[dash] ?? []).includes(vec);
}

/** Human-readable banner line for a version pair. */
export function describeCompatibility(
  dashboardVersion: string | null | undefined,
  vectorizerVersion: string | null | undefined,
): { ok: boolean; message: string } {
  if (!vectorizerVersion) {
    return { ok: false, message: "vectorizer unreachable — showing cached dashboard data" };
  }
  if (!dashboardVersion) {
    return { ok: false, message: "dashboard version unknown" };
  }
  if (isCompatible(dashboardVersion, vectorizerVersion)) {
    return { ok: true, message: `compatible (dashboard ${dashboardVersion} ↔ vectorizer ${vectorizerVersion})` };
  }
  return {
    ok: false,
    message:
      `possible version mismatch (dashboard ${dashboardVersion} ↔ ` +
      `vectorizer ${vectorizerVersion}) — API shapes may differ; check docs/COMPATIBILITY.md`,
  };
}
