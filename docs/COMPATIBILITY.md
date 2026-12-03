# Compatibility: vectorizer ↔ dashboard (P2-4, C1)

The banner in the dashboard header (`components/VersionBanner.tsx`) reads
the vectorizer `version` from `GET /health` and the dashboard version from
`GET /api/version` (package.json), then checks `lib/compat.ts`.

## Matrix

| Dashboard | Vectorizer | Status |
|-----------|------------|--------|
| 0.1.x     | 0.3.x      | ✅ compatible (current) |
| anything else | anything else | ⚠️ warn — API shapes may differ |

The banner is **advisory only**: it never blocks the UI or the proxy. A
warning means "check the OpenAPI diff before trusting new fields".

## Bumping versions

1. Vectorizer: bump `version` in `main.go` `/health` handler **and**
   `info.version` in `docs/openapi.yaml` (CI parity test enforces the spec,
   not the number — keep them in sync by hand).
2. Dashboard: bump `package.json` version.
3. If the pair stays compatible, extend `COMPAT_MATRIX` in `lib/compat.ts`
   and update this table. Contract tests (`tests/contract/compat.test.mjs`)
   pin the matrix, so a silent change fails CI.
4. If the pair breaks compat, add a migration note here and surface it in
   the release notes of both repos.

## Contract docs

- Spec: `docs/openapi.yaml` (vectorizer repo)
- Stub: `tests/contract/vectorizer-stub.mjs` (dashboard repo, mirrors spec shapes)
- Route parity: `openapi_routes_test.go` (vectorizer CI) + `node --test tests/contract/` (dashboard CI)
