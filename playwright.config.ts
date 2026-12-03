import { defineConfig } from "@playwright/test";

// Smoke suite (P2-2 eval-gates lane): 7 tests against a production build with
// stubbed upstream. webServer boots `next start` with a test-only
// DASHBOARD_AUTH_TOKEN; page tests stub /api/vectorizer/* + /api/chroma/*
// at the browser layer, while the auth tests hit the real /api/settings
// gate (no stub) to prove the 401/fail-closed behavior end to end.
export default defineConfig({
  testDir: "./tests",
  // P2-4: tests/contract/*.test.mjs are node:test suites (run via
  // `npm run test:contract` on Node 24 with TS type stripping). Playwright's
  // default testMatch would also collect them and import the TS sources
  // under Node 20 (no type stripping) — exclude the dir explicitly.
  testIgnore: "**/contract/**",
  fullyParallel: true,
  retries: process.env.CI ? 2 : 0,
  reporter: [["list"], ["html", { open: "never" }]],
  use: {
    baseURL: process.env.SMOKE_BASE_URL || "http://127.0.0.1:8092",
    trace: "on-first-retry",
  },
  webServer: {
    command: "npm run start",
    port: 8092,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
    env: {
      DASHBOARD_AUTH_TOKEN: "test-smoke-token",
    },
  },
});
