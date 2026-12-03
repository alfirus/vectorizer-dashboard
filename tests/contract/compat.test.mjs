// C1 compat-matrix tests: banner logic for dashboard <-> vectorizer pairs.
// Exercises the SAME module VersionBanner imports (lib/compat.ts).
import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { COMPAT_MATRIX, isCompatible, parseMinor, describeCompatibility } from "../../lib/compat.ts";

describe("parseMinor", () => {
  it("extracts major.minor, tolerates v-prefix and patch", () => {
    assert.equal(parseMinor("0.3.0"), "0.3");
    assert.equal(parseMinor("v0.1.0"), "0.1");
    assert.equal(parseMinor("10.2.7"), "10.2");
  });
  it("returns null for garbage", () => {
    assert.equal(parseMinor(null), null);
    assert.equal(parseMinor(""), null);
    assert.equal(parseMinor("latest"), null);
  });
});

describe("isCompatible", () => {
  it("dashboard 0.1.x is compatible with vectorizer 0.3.x", () => {
    assert.equal(isCompatible("0.1.0", "0.3.0"), true);
    assert.equal(isCompatible("0.1.5", "0.3.9"), true);
  });
  it("unknown pairs are incompatible (warn, never block)", () => {
    assert.equal(isCompatible("0.1.0", "0.4.0"), false);
    assert.equal(isCompatible("0.2.0", "0.3.0"), false);
    assert.equal(isCompatible("0.1.0", null), false);
  });
  it("matrix stays the single source of truth", () => {
    assert.deepEqual(COMPAT_MATRIX["0.1"], ["0.3"]);
  });
});

describe("describeCompatibility", () => {
  it("ok message names both versions", () => {
    const r = describeCompatibility("0.1.0", "0.3.0");
    assert.equal(r.ok, true);
    assert.match(r.message, /0\.1\.0.*0\.3\.0/);
  });
  it("unreachable vectorizer yields a clear warning", () => {
    const r = describeCompatibility("0.1.0", null);
    assert.equal(r.ok, false);
    assert.match(r.message, /unreachable/);
  });
});
