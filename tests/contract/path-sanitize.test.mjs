// D5 regression tests: the generic /api/vectorizer proxy must never let
// path-prefix escapes reach the upstream. Exercises the SAME module the
// route handler imports (lib/vectorizer-path.ts) — no mirrors.
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { sanitizeVectorizerPath, buildVectorizerUrl } from "../../lib/vectorizer-path.ts";

describe("sanitizeVectorizerPath", () => {
  it("joins normal segments", () => {
    assert.equal(sanitizeVectorizerPath(["workspaces", "ws1", "health"]), "workspaces/ws1/health");
  });
  it("blocks traversal and empties", () => {
    for (const bad of [[".."], ["."], [""], ["..", "health"], ["workspaces", "..", "health"]]) {
      assert.throws(() => sanitizeVectorizerPath(bad), /blocked|empty/, JSON.stringify(bad));
    }
  });
  it("blocks absolute and encoded separators", () => {
    for (const bad of [
      ["a/b"],
      ["a\\b"],
      ["%2fhealth"],
      ["%2Fhealth"],
      ["%5cetc"],
      ["a%00b"],
    ]) {
      assert.throws(() => sanitizeVectorizerPath(bad), /blocked/, JSON.stringify(bad));
    }
  });
  it("rejects empty path", () => {
    assert.throws(() => sanitizeVectorizerPath([]), /empty/);
  });
});

describe("buildVectorizerUrl", () => {
  it("prefixes /api/v1 and preserves query", () => {
    assert.equal(
      buildVectorizerUrl("http://localhost:8091", "messages/search", "?q=hi"),
      "http://localhost:8091/api/v1/messages/search?q=hi",
    );
  });
  it("strips trailing slashes from base", () => {
    assert.equal(
      buildVectorizerUrl("http://localhost:8091///", "health", ""),
      "http://localhost:8091/api/v1/health",
    );
  });
});
