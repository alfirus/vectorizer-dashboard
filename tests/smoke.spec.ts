import { test, expect } from "@playwright/test";
import type { Page } from "@playwright/test";

// P2-2 smoke suite (7 tests). Upstream vectorizer/chroma are stubbed at the
// browser layer so the suite runs without a live stack; the auth tests hit
// the REAL /api/settings gate (DASHBOARD_AUTH_TOKEN=test-smoke-token in
// webServer env) to prove 401 accept/reject end to end.

const HEALTH = {
  status: "ok",
  name: "vectorizer",
  version: "0.4.0-test",
  llm_enabled: false,
  chromadb: "ok",
  embedding_model: "stub-hash",
};
const WORKSPACES = { workspaces: [{ id: "smoke-ws", name: "smoke-ws", document_count: 3 }] };

async function stubUpstream(page: Page) {
  await page.route("**/api/vectorizer/health", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(HEALTH) })
  );
  await page.route("**/api/vectorizer/workspaces", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(WORKSPACES) })
  );
  await page.route("**/api/chroma/**", (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify([]) })
  );
}

test("overview loads: hero + stat cards", async ({ page }) => {
  await stubUpstream(page);
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: "Semantic Memory" })).toBeVisible();
  await expect(page.getByText("All systems operational")).toBeVisible();
  // Stat cards render once health + workspaces resolve.
  await expect(page.getByText("Workspaces", { exact: true }).first()).toBeVisible();
});

test("search renders + submits query, results appear", async ({ page }) => {
  await stubUpstream(page);
  await page.route("**/api/vectorizer/messages/search/all", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        count: 1,
        results: [
          { id: "m1", document: "smoke marker doc about harbor lights", metadata: {}, score: 0.99 },
        ],
      }),
    })
  );
  await page.route("**/api/vectorizer/messages/search", (r) =>
    r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        count: 1,
        results: [
          { id: "m1", document: "smoke marker doc about harbor lights", metadata: {}, score: 0.99 },
        ],
      }),
    })
  );
  await page.goto("/dashboard/search");
  await page.getByPlaceholder("Search your memory…").fill("harbor lights");
  await page.getByRole("button", { name: "Search", exact: true }).click();
  await expect(page.getByText("smoke marker doc about harbor lights")).toBeVisible();
  // Latency badge proves the submit round-trip completed.
  await expect(page.getByText(/ms · 1 hits/)).toBeVisible();
});

test("rag page renders + streams a stubbed answer", async ({ page }) => {
  await stubUpstream(page);
  const sse = [
    'data: {"type":"chunk","content":"smoke streamed answer"}',
    "data: [DONE]",
    "",
  ].join("\n");
  await page.route("**/api/brain", (r) =>
    r.fulfill({ status: 200, contentType: "text/event-stream", body: sse })
  );
  await page.goto("/dashboard/rag");
  await expect(page.getByRole("heading", { name: "Ask RAG" })).toBeVisible();
  await page.getByPlaceholder("Ask anything…").fill("what is smoke?");
  await page.keyboard.press("Enter");
  await expect(page.getByText("smoke streamed answer")).toBeVisible();
});

test("auth gate: unauthenticated /api/* returns 401", async ({ request }) => {
  const anon = await request.get("/api/settings");
  expect(anon.status()).toBe(401);
  const wrong = await request.get("/api/settings", {
    headers: { Authorization: "Bearer wrong-token" },
  });
  expect(wrong.status()).toBe(401);
});

test("login accepts the correct token", async ({ page }) => {
  await page.goto("/login");
  await page.getByPlaceholder("Bearer token").fill("test-smoke-token");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page).toHaveURL(/\/dashboard|\/$/, { timeout: 10_000 });
});

test("login rejects a wrong token", async ({ page }) => {
  await page.goto("/login");
  await page.getByPlaceholder("Bearer token").fill("nope-wrong");
  await page.getByRole("button", { name: "Unlock" }).click();
  await expect(page.getByText("Invalid token.")).toBeVisible();
});

test("settings masks secrets: password inputs, no raw values", async ({ page }) => {
  // Seed the operator token the way /login would (server gate is real).
  await page.addInitScript(() => {
    window.localStorage.setItem("dashboard_token", "test-smoke-token");
  });
  await page.route("**/api/settings", (r) => {
    if (r.request().method() !== "GET") return r.fallback();
    return r.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify({
        env: {
          ALERT_TELEGRAM_BOT_TOKEN: "1234…XXXX",
          SMTP_PASS: "••••",
          DASHBOARD_AUTH_TOKEN: "test…oken",
        },
        schedules: {},
        hint: "",
      }),
    });
  });
  await page.goto("/dashboard/settings");
  await expect(page.getByRole("heading", { name: "Settings" })).toBeVisible();
  // Secret fields render as password inputs holding masked values only
  // (masked server-side per D2 — the raw secret never leaves the server).
  const passInputs = page.locator('input[type="password"]');
  expect(await passInputs.count()).toBeGreaterThan(0);
  await expect(page.locator('input[type="password"][value="1234…XXXX"]')).toBeVisible();
  const bodyText = await page.locator("body").innerText();
  expect(bodyText).not.toContain("test-smoke-token");
});
