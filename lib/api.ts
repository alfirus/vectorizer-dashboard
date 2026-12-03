import type {
  HealthResponse,
  Workspace,
  SearchResponse,
  SearchResult,
  BrainResponse,
  ChromaCollection,
  ChromaGetResponse,
  WorkspaceHealth,
  SearchAnalytics,
  Metrics,
  Session,
  Webhook,
  ApiKey,
  ActivityData,
} from "./types";
import { apiFetch } from "./auth";

// All client-side calls go through the Next.js proxy (/api/vectorizer/*)
// API key stays server-side — never exposed to the browser.
// Chroma calls go through /api/chroma/* proxy.
const PROXY = "/api/vectorizer";
const CHROMA_PROXY = "/api/chroma";

const jsonHeaders = { "Content-Type": "application/json" };

export async function getHealth(): Promise<HealthResponse> {
  const res = await apiFetch(`${PROXY}/health`);
  if (!res.ok) throw new Error(`Vectorizer unreachable: ${res.status}`);
  return res.json();
}

export async function getWorkspaces(): Promise<{ workspaces: Workspace[] }> {
  const res = await apiFetch(`${PROXY}/workspaces`, { headers: jsonHeaders });
  const data = await res.json();

  // Enrich with ChromaDB doc counts — GET /collections list has no count,
  // so fetch count per collection. Falls back to 0 on error.
  try {
    const colRes = await apiFetch(`${CHROMA_PROXY}/api/v2/tenants/default_tenant/databases/default_database/collections`);
    const cols = (await colRes.json()) as ChromaCollection[];
    const colMap: Record<string, number> = {};
    const countResults = await Promise.allSettled(
      cols.map(async (col) => {
        const countRes = await apiFetch(`${CHROMA_PROXY}/api/v2/tenants/default_tenant/databases/default_database/collections/${col.id}/count`);
        const n = await countRes.json().catch(() => 0);
        return { name: col.name, count: typeof n === "number" ? n : 0 };
      })
    );
    for (const r of countResults) {
      if (r.status === "fulfilled") colMap[r.value.name] = r.value.count;
    }
    for (const ws of data.workspaces || []) {
      ws.document_count = colMap[`ws_${ws.id}`] ?? 0;
    }
  } catch { /* ignore */ }

  return data;
}

export async function getMessages(
  workspaceId: string,
  sessionId?: string,
  limit = 50,
  offset = 0
) {
  const params = new URLSearchParams({ workspace_id: workspaceId, limit: String(limit), offset: String(offset) });
  if (sessionId) params.set("session_id", sessionId);
  const res = await apiFetch(`${PROXY}/messages?${params}`, { headers: jsonHeaders });
  const data = await res.json();

  // Normalize: API returns {document, metadata: {role, session_id, ...}}
  const messages = (data.messages || []).map((m: Record<string, unknown>) => ({
    id: m.id,
    content: m.document || m.content,
    role: (m.metadata as Record<string, string>)?.role || "unknown",
    session_id: (m.metadata as Record<string, string>)?.session_id || "",
    workspace_id: (m.metadata as Record<string, string>)?.workspace_id || workspaceId,
    timestamp: (m.metadata as Record<string, string>)?.created_at,
  }));

  return { count: data.count, messages };
}

export async function searchMessages(
  query: string,
  workspaceId?: string,
  nResults = 5,
  hybrid = false
): Promise<SearchResponse & { latency_ms?: number }> {
  const start = performance.now();
  let data: SearchResponse;
  if (!workspaceId) {
    data = await searchAllWorkspaces(query, nResults, hybrid);
  } else {
    const where: Record<string, unknown> = { workspace_id: workspaceId };
    if (hybrid) where.hybrid = true;
    const res = await apiFetch(`${PROXY}/messages/search`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ query, n_results: nResults, where }),
    });
    data = await res.json();
  }
  const latency_ms = Math.round(performance.now() - start);
  return { ...data, latency_ms };
}

// ---- Streaming brain API ----

/** SSE event types returned by /api/brain */
export type BrainStreamEvent =
  | { type: "sources"; sources: { content: string; score: number }[] }
  | { type: "chunk"; content: string }
  | { type: "error"; error: string };

/**
 * Stream brain answer via SSE. Yields parsed events as they arrive.
 */
export async function* brainAskStream(
  question: string,
  workspaceId?: string,
  hybrid = false
): AsyncGenerator<BrainStreamEvent> {
  const res = await apiFetch("/api/brain", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, workspaceId, hybrid }),
  });

  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Request failed" }));
    throw new Error(err.error || "Brain request failed");
  }

  const reader = res.body?.getReader();
  if (!reader) throw new Error("No response body");

  const decoder = new TextDecoder();
  let buffer = "";

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;

    buffer += decoder.decode(value, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop() || "";

    for (const line of lines) {
      const trimmed = line.trim();
      if (!trimmed || !trimmed.startsWith("data: ")) continue;
      const payload = trimmed.slice(6);
      if (payload === "[DONE]") return;
      try {
        const parsed = JSON.parse(payload) as BrainStreamEvent;
        yield parsed;
      } catch {
        // skip malformed
      }
    }
  }

  // Flush remaining
  if (buffer.trim()) {
    const trimmed = buffer.trim();
    if (trimmed.startsWith("data: ")) {
      const payload = trimmed.slice(6);
      if (payload !== "[DONE]") {
        try {
          const parsed = JSON.parse(payload) as BrainStreamEvent;
          yield parsed;
        } catch { /* skip */ }
      }
    }
  }
}

/**
 * Non-streaming brain API (kept for backward compatibility).
 */
export async function brainAsk(
  question: string,
  workspaceId?: string,
  hybrid = false
): Promise<BrainResponse> {
  const res = await apiFetch(`/api/brain`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ question, workspaceId, hybrid }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ error: "Request failed" }));
    throw new Error(err.error || "Brain request failed");
  }
  return res.json();
}

export async function createWorkspace(name: string): Promise<{ workspace: Workspace }> {
  const res = await apiFetch(`${PROXY}/workspaces`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ name }),
  });
  if (!res.ok) throw new Error(`Create workspace failed: ${res.status}`);
  return res.json();
}

export async function deleteWorkspace(id: string): Promise<void> {
  const res = await apiFetch(`${PROXY}/workspaces/${id}`, {
    method: "DELETE",
    headers: jsonHeaders,
  });
  if (!res.ok) throw new Error(`Delete workspace failed: ${res.status}`);
}

export async function addMessage(
  workspaceId: string,
  sessionId: string,
  role: "user" | "assistant" | "system",
  content: string
): Promise<void> {
  const res = await apiFetch(`${PROXY}/messages`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ workspace_id: workspaceId, session_id: sessionId, role, content }),
  });
  if (!res.ok) throw new Error(`Add message failed: ${res.status}`);
}

// ---- ChromaDB via proxy (keeps Chroma internal, no direct browser access) ----

export async function getCollections(): Promise<ChromaCollection[]> {
  const res = await apiFetch(
    `${CHROMA_PROXY}/api/v2/tenants/default_tenant/databases/default_database/collections`
  );
  if (!res.ok) throw new Error(`ChromaDB unreachable: ${res.status}`);
  return res.json();
}

export async function getCollectionVectors(
  collectionId: string,
  limit = 500
): Promise<ChromaGetResponse> {
  const res = await apiFetch(
    `${CHROMA_PROXY}/api/v2/tenants/default_tenant/databases/default_database/collections/${collectionId}/get?limit=${limit}&include=embeddings,documents,metadatas`
  );
  return res.json();
}

// ---- Proxy-based API functions ----

export async function searchAllWorkspaces(
  query: string,
  nResults = 10,
  hybrid = false
): Promise<SearchResponse> {
  // /messages/search/all fuses vector + identifier-aware BM25 server-side by
  // default (hybrid ON unless opted out) with per-workspace fan-out, global RRF
  // merge, and honest `source` labels — one call covers both modes, so no
  // client-side fan-out needed. Toggle-off intentionally omits the field and
  // still gets fused results via the server default.
  const res = await apiFetch(`${PROXY}/messages/search/all`, {
    method: "POST",
    headers: jsonHeaders,
    body: JSON.stringify({ query, n_results: nResults, ...(hybrid ? { hybrid: true } : {}) }),
  });
  return res.json();
}

export async function getWorkspaceHealth(
  workspaceId: string
): Promise<WorkspaceHealth> {
  const res = await apiFetch(
    `${PROXY}/workspaces/${workspaceId}/health`,
    { headers: jsonHeaders }
  );
  return res.json();
}

export async function getSearchAnalytics(): Promise<SearchAnalytics> {
  const res = await apiFetch(`${PROXY}/messages/analytics`, {
    headers: jsonHeaders,
  });
  return res.json();
}

// ---- Grep + Temporal (keyword + time-range) ----

export async function grepMessages(
  workspaceId: string,
  q: string,
  sessionId?: string
): Promise<SearchResponse> {
  const params = new URLSearchParams({ workspace_id: workspaceId, q });
  if (sessionId) params.set("session_id", sessionId);
  const res = await apiFetch(`${PROXY}/messages/grep?${params}`, { headers: jsonHeaders });
  const data = await res.json();
  const results: SearchResult[] = (data.results || data.messages || []).map((m: Record<string, unknown>) => ({
    id: String(m.id || ""),
    document: String(m.document || m.content || ""),
    metadata: (m.metadata as Record<string, unknown>) || {},
    score: 1,
    source: "keyword",
  }));
  return { count: results.length, results };
}

export async function temporalSearch(
  workspaceId: string,
  q: string,
  after?: string,
  before?: string,
  sessionId?: string
): Promise<SearchResponse> {
  const params = new URLSearchParams({ workspace_id: workspaceId, q });
  if (after) params.set("after", after);
  if (before) params.set("before", before);
  if (sessionId) params.set("session_id", sessionId);
  const res = await apiFetch(`${PROXY}/messages/temporal?${params}`, { headers: jsonHeaders });
  const data = await res.json();
  const results: SearchResult[] = (data.results || []).map((m: Record<string, unknown>) => ({
    id: String(m.id || ""),
    document: String(m.document || ""),
    metadata: (m.metadata as Record<string, unknown>) || {},
    score: 1,
    source: "temporal",
  }));
  return { count: results.length, results };
}

// ---- Activity Dashboard ----

/** Parse Prometheus text metrics into structured object */
function parseMetrics(text: string): Metrics {
  const metrics: Metrics = { messages_added: 0, searches_total: 0, deriver_drops: 0, deriver_queue_depth: 0, writeback_writes: 0, writeback_drops: 0, writeback_skipped_ro: 0, writeback_queue_depth: 0 };
  for (const line of text.split("\n")) {
    if (line.startsWith("#") || !line.trim()) continue;
    const match = line.match(/^(\w+)\s+(\d+)/);
    if (match) {
      const [, key, val] = match;
      if (key === "vectorizer_messages_total") metrics.messages_added = Number(val);
      else if (key === "vectorizer_searches_total") metrics.searches_total = Number(val);
      else if (key === "vectorizer_deriver_drops_total") metrics.deriver_drops = Number(val);
      else if (key === "vectorizer_deriver_queue_depth") metrics.deriver_queue_depth = Number(val);
      else if (key === "vectorizer_writeback_writes_total") metrics.writeback_writes = Number(val);
      else if (key === "vectorizer_writeback_drops_total") metrics.writeback_drops = Number(val);
      else if (key === "vectorizer_writeback_skipped_ro_total") metrics.writeback_skipped_ro = Number(val);
      else if (key === "vectorizer_writeback_queue_depth") metrics.writeback_queue_depth = Number(val);
    }
  }
  return metrics;
}

export async function getMetrics(): Promise<Metrics> {
  const res = await apiFetch(`${PROXY}/metrics`);
  const text = await res.text();
  return parseMetrics(text);
}

export async function getSessions(): Promise<{ sessions: Session[] }> {
  const res = await apiFetch(`${PROXY}/sessions`, { headers: jsonHeaders });
  return res.json();
}

export async function getWebhooks(): Promise<{ webhooks: Webhook[] }> {
  const res = await apiFetch(`${PROXY}/webhooks`, { headers: jsonHeaders });
  return res.json();
}

export async function getApiKeys(): Promise<{ keys: ApiKey[] }> {
  const res = await apiFetch(`${PROXY}/keys`, { headers: jsonHeaders });
  return res.json();
}

/** Get all recent messages across all workspaces (for activity feed) */
export async function getRecentMessages(limit = 20): Promise<{ messages: import("./types").Message[] }> {
  // Fetch from all workspaces in parallel
  const ws = await getWorkspaces();
  const allMessages: import("./types").Message[] = [];
  const fetches = (ws.workspaces || []).map(async (w) => {
    try {
      const msgs = await getMessages(w.id, undefined, limit, 0);
      return msgs.messages || [];
    } catch { return []; }
  });
  const results = await Promise.allSettled(fetches);
  for (const r of results) {
    if (r.status === "fulfilled") allMessages.push(...r.value);
  }
  // Sort by timestamp descending, take top N
  allMessages.sort((a, b) => {
    const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
    const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
    return tb - ta;
  });
  return { messages: allMessages.slice(0, limit) };
}

/** Aggregate all activity data in one call (for the activity page) */
export async function getActivity(): Promise<ActivityData> {
  const [health, metricsText, workspacesData, sessionsData, webhooksData, keysData] = await Promise.all([
    getHealth(),
    apiFetch(`${PROXY}/metrics`).then(r => r.text()),
    getWorkspaces(),
    getSessions().catch(() => ({ sessions: [] as Session[] })),
    getWebhooks().catch(() => ({ webhooks: [] as Webhook[] })),
    getApiKeys().catch(() => ({ keys: [] as ApiKey[] })),
  ]);

  const metrics = parseMetrics(metricsText);

  // Fetch recent messages from all workspaces
  const allMessages: import("./types").Message[] = [];
  const fetches = (workspacesData.workspaces || []).map(async (w) => {
    try { return (await getMessages(w.id, undefined, 10, 0)).messages || []; }
    catch { return []; }
  });
  const msgResults = await Promise.allSettled(fetches);
  for (const r of msgResults) {
    if (r.status === "fulfilled") allMessages.push(...r.value);
  }
  allMessages.sort((a, b) => {
    const ta = a.timestamp ? new Date(a.timestamp).getTime() : 0;
    const tb = b.timestamp ? new Date(b.timestamp).getTime() : 0;
    return tb - ta;
  });

  return {
    health,
    metrics,
    workspaces: workspacesData.workspaces || [],
    recentMessages: allMessages.slice(0, 30),
    sessions: sessionsData.sessions || [],
    webhooks: webhooksData.webhooks || [],
    apiKeys: keysData.keys || [],
    timestamp: new Date().toISOString(),
  };
}

// ---- Peers + chat playground (P2) ----
// All calls go through the Next.js /api/vectorizer proxy (server-side key).

import type {
  Peer,
  PeerCard,
  PeerSessionInfo,
  PeerRepresentation,
  ChatPlaygroundRequest,
  ChatPlaygroundResponse,
  ChatToolTrace,
} from "./types";

/** Error carrying the HTTP status from the vectorizer proxy. */
export class VectorizerError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = "VectorizerError";
    this.status = status;
  }
}

async function proxyFetch(path: string, init?: RequestInit): Promise<unknown> {
  let res: Response;
  try {
    res = await fetch(`${PROXY}${path}`, init);
  } catch {
    // Network failure reaching the Next proxy / vectorizer down.
    throw new VectorizerError(502, "Vectorizer unreachable");
  }
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    let detail = "";
    try {
      const parsed = JSON.parse(body) as { error?: string };
      if (parsed.error) detail = `: ${parsed.error}`;
    } catch { /* keep raw */ }
    throw new VectorizerError(res.status, `Vectorizer request failed (${res.status})${detail}`);
  }
  try {
    return await res.json();
  } catch {
    return {};
  }
}

/** Map a VectorizerError status to the dashboard banner copy. */
export function vectorizerStatusMessage(status: number): string {
  if (status === 401 || status === 403)
    return "Not authorized — check VECTORIZER_API_KEY / peer JWT";
  if (status === 503) return "LLM brain not enabled";
  if (status === 502) return "Vectorizer unreachable";
  return `Vectorizer request failed (${status})`;
}

function asRecord(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
}

function str(v: unknown, fallback = ""): string {
  return typeof v === "string" ? v : fallback;
}

/** Strict workspace list for the peers/chat pages: throws VectorizerError
 *  on proxy/backend failure (unlike getWorkspaces, which resolves empty). */
export async function listWorkspaces(): Promise<{ workspaces: { id: string; name: string }[] }> {
  const data = asRecord(await proxyFetch("/workspaces", { headers: jsonHeaders }));
  const raw = Array.isArray(data.workspaces) ? (data.workspaces as unknown[]) : [];
  return {
    workspaces: raw.map((w) => {
      const m = asRecord(w);
      return { id: str(m.id), name: str(m.name) || str(m.id) };
    }).filter((w) => w.id),
  };
}

/** List peers in a workspace. Response shape: `{ peers: [...] }` (Chroma doc maps). */
export async function getPeers(workspaceId: string): Promise<{ peers: Peer[] }> {
  const data = asRecord(await proxyFetch(`/workspaces/${workspaceId}/peers`, { headers: jsonHeaders }));
  const raw = Array.isArray(data.peers) ? (data.peers as unknown[]) : [];
  const peers: Peer[] = raw.map((p) => {
    const m = asRecord(p);
    const meta = asRecord(m.metadata);
    const id = str(m.id) || str(meta.peer_name) || str(m.document);
    const name = str(meta.peer_name) || str(m.document) || id;
    return { id, name, metadata: meta };
  }).filter((p) => p.id);
  return { peers };
}

/** Create a peer. Body: `{ id }` (name falls back to id server-side). */
export async function createPeer(workspaceId: string, id: string): Promise<{ id: string; name: string }> {
  const data = asRecord(
    await proxyFetch(`/workspaces/${workspaceId}/peers`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify({ id }),
    })
  );
  return { id: str(data.id, id), name: str(data.name, id) };
}

/** Get a peer card. Response: `{ peer_id, lines }` (lines may be null when unset). */
export async function getPeerCard(workspaceId: string, peerId: string): Promise<PeerCard> {
  const data = asRecord(
    await proxyFetch(`/workspaces/${workspaceId}/peers/${peerId}/card`, { headers: jsonHeaders })
  );
  const lines = Array.isArray(data.lines)
    ? (data.lines as unknown[]).map((l) => String(l ?? ""))
    : [];
  return { peer_id: str(data.peer_id, peerId), lines };
}

/** Set a peer card. "Remove card" = PUT `{ lines: [] }`. */
export async function setPeerCard(
  workspaceId: string,
  peerId: string,
  lines: string[]
): Promise<void> {
  await proxyFetch(`/workspaces/${workspaceId}/peers/${peerId}/card`, {
    method: "PUT",
    headers: jsonHeaders,
    body: JSON.stringify({ lines }),
  });
}

/** List sessions visible to a peer. Response: `{ sessions: [...] }`. */
export async function getPeerSessions(
  workspaceId: string,
  peerId: string
): Promise<{ sessions: PeerSessionInfo[] }> {
  const data = asRecord(
    await proxyFetch(`/workspaces/${workspaceId}/peers/${peerId}/sessions`, { headers: jsonHeaders })
  );
  const raw = Array.isArray(data.sessions) ? (data.sessions as unknown[]) : [];
  const sessions: PeerSessionInfo[] = raw.map((s) => {
    const m = asRecord(s);
    const meta = asRecord(m.metadata);
    const id =
      str(m.id) || str(m.session_id) || str(meta.session_id) || str(meta.session) || str(m.document);
    return { id, raw: m };
  }).filter((s) => s.id);
  return { sessions };
}

/**
 * Peer representation.
 * NOTE: vectorizer main.go registers this route as
 * `POST /workspaces/:id/peers/:pid/representation` (not GET), so POST first
 * and fall back to GET for forward-compatibility. Response keys tolerated:
 * `{ text | representation, conclusions }`.
 */
export async function getPeerRepresentation(
  workspaceId: string,
  peerId: string,
  sessionId?: string
): Promise<PeerRepresentation> {
  const qs = sessionId ? `?session_id=${encodeURIComponent(sessionId)}` : "";
  const path = `/workspaces/${workspaceId}/peers/${peerId}/representation${qs}`;
  let data: Record<string, unknown>;
  try {
    data = asRecord(await proxyFetch(path, { method: "POST", headers: jsonHeaders }));
  } catch (e) {
    if (e instanceof VectorizerError && (e.status === 404 || e.status === 405)) {
      data = asRecord(await proxyFetch(path, { headers: jsonHeaders }));
    } else {
      throw e;
    }
  }
  const text = str(data.text) || str(data.representation);
  const conclusions = Array.isArray(data.conclusions)
    ? (data.conclusions as PeerRepresentation["conclusions"])
    : [];
  return { text, conclusions };
}

/**
 * Dialectic peer chat. POST-JSON first (the Next proxy buffers the body, so
 * true SSE is impossible through it). Renders `answer` plus any tool-trace
 * array if the backend includes one (`tools`, `tool_trace`, or `trace`).
 */
export async function peerChat(
  workspaceId: string,
  req: ChatPlaygroundRequest
): Promise<ChatPlaygroundResponse> {
  // Mirror the backend observer/observed fallback client-side so the request
  // is explicit even before the server fills blanks.
  const observer = req.observer?.trim() || req.observed?.trim() || "";
  const observed = req.observed?.trim() || req.observer?.trim() || "";
  const body: Record<string, unknown> = {
    query: req.query,
    observer,
    observed,
    ...(req.session_id?.trim() ? { session_id: req.session_id.trim() } : {}),
    reasoning_level: req.reasoning_level || "low",
  };
  const data = asRecord(
    await proxyFetch(`/workspaces/${workspaceId}/chat`, {
      method: "POST",
      headers: jsonHeaders,
      body: JSON.stringify(body),
    })
  );
  const toolsRaw: unknown[] | null =
    (Array.isArray(data.tools) && (data.tools as unknown[])) ||
    (Array.isArray(data.tool_trace) && (data.tool_trace as unknown[])) ||
    (Array.isArray(data.trace) && (data.trace as unknown[])) ||
    null;
  const tools: ChatToolTrace[] | undefined = toolsRaw
    ? toolsRaw.map((t) => (typeof t === "object" && t !== null ? (t as ChatToolTrace) : { result: String(t) }))
    : undefined;
  return {
    answer: str(data.answer),
    observer: str(data.observer, observer) || undefined,
    observed: str(data.observed, observed) || undefined,
    tools,
    raw: data,
  };
}
