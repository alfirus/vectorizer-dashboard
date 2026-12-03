// Minimal vectorizer stub implementing the OpenAPI contract
// (vectorizer/docs/openapi.yaml) for dashboard contract tests.
// Zero dependencies — plain node:http. Serves fixture shapes for every
// route the dashboard actually calls (lib/api.ts), so CI fails when a
// response shape changes without a spec + dashboard update.
//
// Usage: node vectorizer-stub.mjs [port]  (0 = ephemeral, prints PORT=...)
// Contract: tests/contract/contract.test.mjs
import http from "node:http";

const VERSION = "0.3.0";

function json(res, status, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(status, { "content-type": "application/json", "content-length": Buffer.byteLength(body) });
  res.end(body);
}

function searchResult(id, doc) {
  return { id, score: 0.9, distance: 0.1, document: doc, metadata: { workspace_id: "ws1" }, source: "semantic" };
}

const METRICS_TEXT = [
  "vectorizer_up 1",
  "vectorizer_messages_total 42",
  "vectorizer_searches_total 7",
  "vectorizer_deriver_drops_total 0",
  "vectorizer_deriver_queue_depth 0",
  "vectorizer_writeback_writes_total 3",
  "vectorizer_writeback_drops_total 0",
  "vectorizer_writeback_skipped_ro_total 0",
  "vectorizer_writeback_queue_depth 0",
  "",
].join("\n");

export function createStub() {
  return http.createServer((req, res) => {
    const u = new URL(req.url, "http://stub");
    const p = u.pathname.replace(/^\/api\/v1/, "") || "/";
    const q = u.searchParams;
    const method = req.method;

    // Drain body (all POST/PUT fixtures ignore it, but must consume it).
    let body = "";
    req.on("data", (c) => (body += c));
    req.on("end", () => {
      const route = `${method} ${p}`;

      // ---- health / observability (no auth) ----
      if (route === "GET /health")
        return json(res, 200, {
          status: "ok",
          name: "vectorizer",
          version: VERSION,
          llm_enabled: false,
          chromadb: "ok",
          embedding_model: "qwen3-0.6b",
          embedding: "ok",
        });
      if (route === "GET /metrics") {
        res.writeHead(200, { "content-type": "text/plain" });
        return res.end(METRICS_TEXT);
      }

      // ---- workspaces ----
      if (route === "GET /workspaces")
        return json(res, 200, { workspaces: [{ id: "ws1", name: "ws1", created_at: "2026-01-01T00:00:00Z" }] });
      if (route === "POST /workspaces")
        return json(res, 201, { id: "ws1", name: "ws1", created_at: "2026-01-01T00:00:00Z" });
      if (p === "/workspaces/ws1" && method === "GET")
        return json(res, 200, { id: "ws1", stats: { workspace_id: "ws1", document_count: 10 } });
      if (p === "/workspaces/ws1/health" && method === "GET")
        return json(res, 200, {
          workspace_id: "ws1",
          document_count: 10,
          embedding_model: "qwen3-0.6b",
          embedding_dim: 1536,
          status: "healthy",
        });
      if (p === "/workspaces/ws1/stats" && method === "GET")
        return json(res, 200, { workspace_id: "ws1", document_count: 10 });
      if (p === "/workspaces/ws1" && method === "DELETE") return json(res, 202, { deleted: true });

      // ---- messages: store + search ----
      if (route === "POST /messages")
        return json(res, 201, { id: "m1", workspace_id: "ws1", session_id: "s1", role: "user", stored: true });
      if (route === "POST /messages/search" || route === "POST /messages/search/all")
        return json(res, 200, { results: [searchResult("m1", "hello world")], count: 1 });
      if (route === "GET /messages/search")
        return json(res, 200, { results: [searchResult("m1", "hello world")], count: 1 });
      if (route === "GET /messages")
        return json(res, 200, {
          messages: [{ id: "m1", document: "hello", metadata: { role: "user", session_id: "s1" } }],
          count: 1,
        });
      if (route === "GET /messages/analytics")
        return json(res, 200, {
          total_workspaces: 1,
          total_documents: 10,
          workspaces: [{ workspace_id: "ws1", document_count: 10 }],
        });
      if (route === "GET /messages/grep")
        return json(res, 200, { results: [searchResult("m1", "hello world")] });
      if (route === "GET /messages/temporal")
        return json(res, 200, { results: [searchResult("m1", "hello world")] });

      // ---- usage / activity ----
      if (route === "GET /usage/daily") return json(res, 200, { days: [{ date: "2026-11-26", searches: 7 }] });
      if (route === "GET /sessions") return json(res, 200, { sessions: [] });
      if (route === "POST /sessions")
        return json(res, 201, { workspace_id: "ws1", session_id: "s1", peer_ids: [], scope: "" });
      if (route === "GET /webhooks") return json(res, 200, { endpoints: [] });
      if (route === "GET /keys") return json(res, 200, { keys: [] }); // deprecated shape

      // ---- reasoning: trace / stale / brief / representations ----
      if (route === "GET /conclusions/trace")
        return json(res, 200, { direction: q.get("direction") || "forward", id: "c1", nodes: [], count: 0 });
      if (route === "GET /conclusions/stale")
        return json(res, 200, { workspace_id: "ws1", candidates: [], count: 0 });
      if (route === "GET /conclusions/brief") return json(res, 200, { workspace_id: "ws1", summary: "ok" });
      if (route === "GET /representations") return json(res, 200, { representation: "rep", conclusions: [] });
      if (route === "GET /conclusions") return json(res, 200, { conclusions: [] });

      // ---- code ----
      if (route === "GET /code/symbols")
        return json(res, 200, {
          symbols: [{ file: "main.go", language: "go", symbols: "main" }],
          count: 1,
        });
      if (route === "GET /code/callers")
        return json(res, 200, { workspace_id: "ws1", symbol: "main", callers: ["run"], count: 1 });

      // ---- brain disabled by default (matches server without LLM key) ----
      if (p.startsWith("/brain/")) return json(res, 503, { error: "LLM brain is not enabled" });

      return json(res, 404, { error: `stub: no fixture for ${route}` });
    });
  });
}

// Standalone mode: node vectorizer-stub.mjs [port]
const standalone = process.argv[1] && process.argv[1].endsWith("vectorizer-stub.mjs");
if (standalone) {
  const port = Number(process.argv[2] || "0");
  const server = createStub();
  server.listen(port, () => console.log(`STUB_PORT=${server.address().port}`));
}
