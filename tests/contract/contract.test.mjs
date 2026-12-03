// Dashboard-against-stub contract tests (P2-4).
// Runs every dashboard-used vectorizer route against tests/contract/
// vectorizer-stub.mjs and asserts the response SHAPES the dashboard relies
// on (lib/api.ts, lib/types.ts). Any shape change without a spec update
// fails CI in both repos. Zero dependencies: node:test + node:assert.
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { createStub } from "./vectorizer-stub.mjs";

let base;

function req(method, path, body) {
  return new Promise((resolve, reject) => {
    fetch(`${base}${path}`, {
      method,
      headers: { "content-type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    }).then(
      async (r) => {
        const text = await r.text();
        let data;
        try {
          data = JSON.parse(text);
        } catch {
          data = text;
        }
        resolve({ status: r.status, data });
      },
      (e) => { if (e && e.message === "fetch failed") reject(e); else resolve({ status: 0, data: null }); },
    );
  }).catch((e) => { throw e; });
}
const get = (p) => req("GET", p);
const post = (p, b) => req("POST", p, b ?? {});

let server;
before(async () => {
  server = createStub();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  base = `http://127.0.0.1:${server.address().port}/api/v1`;
});
after(() => server.close());

describe("health + observability (version banner inputs)", () => {
  it("GET /health exposes status/name/version for the banner", async () => {
    const { status, data } = await get("/health");
    assert.equal(status, 200);
    for (const k of ["status", "name", "version"]) assert.ok(typeof data[k] === "string", `health.${k} missing`);
    assert.match(data.version, /^\d+\.\d+\.\d+$/);
  });
  it("GET /metrics is Prometheus text with vectorizer_up", async () => {
    const r = await fetch(`${base}/metrics`);
    const text = await r.text();
    assert.equal(r.status, 200);
    assert.match(text, /^vectorizer_up 1$/m);
    assert.match(text, /^vectorizer_messages_total \d+$/m);
  });
});

describe("workspaces (dashboard workspace list + cards)", () => {
  it("CRUD shape: list/create/get/stats/health", async () => {
    const list = await get("/workspaces");
    assert.equal(list.status, 200);
    assert.ok(Array.isArray(list.data.workspaces));
    assert.ok(typeof list.data.workspaces[0].id === "string");

    const created = await post("/workspaces", { name: "ws1" });
    assert.equal(created.status, 201);
    assert.ok(created.data.id);

    const one = await get("/workspaces/ws1");
    assert.equal(one.status, 200);
    assert.equal(one.data.id, "ws1");
    assert.ok(typeof one.data.stats === "object");

    const health = await get("/workspaces/ws1/health");
    assert.equal(health.status, 200);
    assert.ok(typeof health.data.status === "string");

    const stats = await get("/workspaces/ws1/stats");
    assert.equal(typeof stats.data.document_count, "number");
  });
});

describe("search + store (dashboard search page)", () => {
  it("POST /messages stores", async () => {
    const { status, data } = await post("/messages", {
      workspace_id: "ws1",
      session_id: "s1",
      role: "user",
      content: "hello",
    });
    assert.equal(status, 201);
    assert.equal(data.stored, true);
  });
  it("POST /messages/search returns results[] + count", async () => {
    const { status, data } = await post("/messages/search", { query: "hello", n_results: 5 });
    assert.equal(status, 200);
    assert.ok(Array.isArray(data.results));
    assert.equal(typeof data.count, "number");
    assert.ok(typeof data.results[0].document === "string");
  });
  it("POST /messages/search/all fuses across workspaces", async () => {
    const { status, data } = await post("/messages/search/all", { query: "hello" });
    assert.equal(status, 200);
    assert.ok(Array.isArray(data.results));
  });
  it("GET /messages/search + grep + temporal shapes", async () => {
    for (const p of [
      "/messages/search?q=hello&workspace_id=ws1",
      "/messages/grep?workspace_id=ws1&q=hello",
      "/messages/temporal?workspace_id=ws1&q=hello",
    ]) {
      const { status, data } = await get(p);
      assert.equal(status, 200, p);
      assert.ok(Array.isArray(data.results), p);
    }
  });
  it("GET /messages/analytics shape", async () => {
    const { status, data } = await get("/messages/analytics");
    assert.equal(status, 200);
    assert.ok(typeof data.total_workspaces === "number" || Array.isArray(data.workspaces));
  });
});

describe("reasoning pages (trace / stale / code)", () => {
  it("trace requires direction/id/nodes/count", async () => {
    const { status, data } = await get("/conclusions/trace?workspace_id=ws1&id=c1");
    assert.equal(status, 200);
    assert.ok(["forward", "reverse"].includes(data.direction));
    assert.equal(data.id, "c1");
    assert.ok(Array.isArray(data.nodes) && typeof data.count === "number");
  });
  it("stale returns candidates proposal list", async () => {
    const { status, data } = await get("/conclusions/stale?workspace_id=ws1");
    assert.equal(status, 200);
    assert.ok(Array.isArray(data.candidates) && typeof data.count === "number");
  });
  it("brief + representations shapes", async () => {
    assert.equal((await get("/conclusions/brief?workspace_id=ws1")).status, 200);
    const rep = await get("/representations?workspace_id=ws1");
    assert.equal(rep.status, 200);
    assert.ok(typeof rep.data.representation === "string");
  });
  it("code symbols + callers shapes", async () => {
    const sym = await get("/code/symbols?workspace_id=ws1");
    assert.equal(sym.status, 200);
    assert.ok(Array.isArray(sym.data.symbols) && typeof sym.data.count === "number");
    const call = await get("/code/callers?workspace_id=ws1&symbol=main");
    assert.equal(call.status, 200);
    assert.ok(Array.isArray(call.data.callers) && typeof call.data.count === "number");
  });
});

describe("usage + activity pages", () => {
  it("GET /usage/daily returns day buckets", async () => {
    const { status, data } = await get("/usage/daily?days=30");
    assert.equal(status, 200);
    assert.ok(Array.isArray(data.days));
  });
  it("sessions / webhooks / keys shapes", async () => {
    const sess = await get("/sessions?workspace_id=ws1");
    assert.equal(sess.status, 200);
    assert.ok(Array.isArray(sess.data.sessions));
    const wh = await get("/webhooks");
    assert.equal(wh.status, 200);
    assert.ok(Array.isArray(wh.data.endpoints));
    const keys = await get("/keys");
    assert.equal(keys.status, 200);
    assert.ok(Array.isArray(keys.data.keys));
  });
  it("brain endpoints report 503-with-error when disabled", async () => {
    const { status, data } = await post("/brain/ask", { question: "q" });
    assert.equal(status, 503);
    assert.ok(typeof data.error === "string");
  });
});
