import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { buildOriginPatterns, normalizeDomain } from "../extension/core/normalize.js";

test("buildOriginPatterns emits explicit https/http patterns matching manifest optional_host_permissions", () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.resolve("extension/manifest.json"), "utf8")
  );
  const optionalHosts = manifest.optional_host_permissions || [];

  assert.deepEqual(buildOriginPatterns("hdfilmcehennemi.nl"), [
    "https://*.hdfilmcehennemi.nl/*",
    "http://*.hdfilmcehennemi.nl/*"
  ]);
  assert.deepEqual(buildOriginPatterns("https://www.dizibox.tv/dizi/test"), [
    "https://*.dizibox.tv/*",
    "http://*.dizibox.tv/*"
  ]);
  assert.deepEqual(buildOriginPatterns("localhost"), [
    "https://localhost/*",
    "http://localhost/*"
  ]);
  assert.deepEqual(buildOriginPatterns("127.0.0.1"), [
    "https://127.0.0.1/*",
    "http://127.0.0.1/*"
  ]);
  assert.deepEqual(buildOriginPatterns("chrome://extensions"), []);

  for (const pattern of buildOriginPatterns("hdfilmcehennemi.nl")) {
    const scheme = pattern.split("://")[0];
    assert.ok(
      optionalHosts.includes(`${scheme}://*/*`),
      `Pattern ${pattern} must be covered by manifest optional_host_permissions`
    );
  }
});

test("normalizeDomain strips www/m and rejects browser internal schemes", () => {
  assert.equal(normalizeDomain("https://www.hdfilmcehennemi.nl/foo"), "hdfilmcehennemi.nl");
  assert.equal(normalizeDomain("http://m.dizipal.com"), "dizipal.com");
  assert.equal(normalizeDomain("chrome://extensions"), null);
});
