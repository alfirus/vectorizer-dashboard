"use client";

import { useEffect, useState } from "react";
import { describeCompatibility } from "@/lib/compat";

/**
 * Version/compat banner (P2-4, C1 version coupling).
 * Fetches vectorizer /health (version field) via the dashboard proxy and
 * the dashboard's own /api/version, then renders ok/warn states.
 * Advisory only — never blocks the UI.
 */
export function VersionBanner() {
  const [vectorizer, setVectorizer] = useState<string | null>(null);
  const [dashboard, setDashboard] = useState<string | null>(null);
  const [healthStatus, setHealthStatus] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const [vecRes, dashRes] = await Promise.allSettled([
          fetch("/api/vectorizer/health", { cache: "no-store" }).then((r) => r.json()),
          fetch("/api/version", { cache: "no-store" }).then((r) => r.json()),
        ]);
        if (cancelled) return;
        if (vecRes.status === "fulfilled") {
          setVectorizer(vecRes.value?.version ?? null);
          setHealthStatus(vecRes.value?.status ?? null);
        }
        if (dashRes.status === "fulfilled") {
          setDashboard(dashRes.value?.version ?? null);
        }
      } catch {
        /* offline — banner shows unreachable state */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const { ok, message } = describeCompatibility(dashboard, vectorizer);
  const degraded = healthStatus === "degraded";

  return (
    <div
      role="status"
      aria-label="version compatibility"
      data-testid="version-banner"
      data-ok={ok && !degraded ? "true" : "false"}
      className={
        "text-xs px-3 py-1.5 border-b " +
        (ok && !degraded
          ? "bg-emerald-500/10 text-emerald-300 border-emerald-500/20"
          : "bg-amber-500/10 text-amber-300 border-amber-500/20")
      }
    >
      <span className="font-medium">vectorizer {vectorizer ?? "?"}</span>
      <span className="opacity-60"> · dashboard {dashboard ?? "?"}</span>
      <span className="opacity-80"> — {message}</span>
      {degraded && <span className="opacity-80"> · vectorizer reports degraded health</span>}
    </div>
  );
}
