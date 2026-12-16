import test from "node:test";
import assert from "node:assert/strict";
import {
  compareVersions,
  fetchLatestRelease,
  isUpdateAvailable,
  normalizeVersion
} from "../extension/core/updater.js";

test("normalizeVersion and compareVersions handle semver strings and v-prefixes accurately", () => {
  assert.equal(normalizeVersion("v1.3.1"), "1.3.1");
  assert.equal(normalizeVersion("1.4"), "1.4.0");
  assert.equal(normalizeVersion("invalid"), "");

  assert.equal(compareVersions("1.3.1", "1.3.1"), 0);
  assert.equal(compareVersions("1.3.1", "v1.3.2"), -1);
  assert.equal(compareVersions("1.3.1", "v1.10.0"), -1);
  assert.equal(compareVersions("1.4.0", "1.3.9"), 1);

  assert.equal(isUpdateAvailable("1.3.1", "v1.4.0"), true);
  assert.equal(isUpdateAvailable("1.4.0", "v1.4.0"), false);
  assert.equal(isUpdateAvailable("1.5.0", "v1.4.0"), false);
  assert.equal(isUpdateAvailable("1.3.1", ""), false);
});

test("fetchLatestRelease parses GitHub Releases payload and extracts zip asset URL", async () => {
  const fakeFetch = async () => ({
    ok: true,
    status: 200,
    json: async () => ({
      tag_name: "v1.4.0",
      name: "Epmark v1.4.0",
      html_url: "https://github.com/erengunduzvar/epmark/releases/tag/v1.4.0",
      published_at: "2026-12-16T12:00:00Z",
      assets: [
        {
          name: "epmark-v1.4.0.zip",
          browser_download_url:
            "https://github.com/erengunduzvar/epmark/releases/download/v1.4.0/epmark-v1.4.0.zip"
        }
      ]
    })
  });

  const info = await fetchLatestRelease({ fetchImpl: fakeFetch, now: 123456 });
  assert.equal(info.tagName, "v1.4.0");
  assert.equal(info.latestVersion, "1.4.0");
  assert.equal(info.releaseUrl, "https://github.com/erengunduzvar/epmark/releases/tag/v1.4.0");
  assert.equal(
    info.downloadUrl,
    "https://github.com/erengunduzvar/epmark/releases/download/v1.4.0/epmark-v1.4.0.zip"
  );
  assert.equal(info.checkedAt, 123456);
});

test("fetchLatestRelease throws on HTTP error", async () => {
  const failingFetch = async () => ({ ok: false, status: 403 });
  await assert.rejects(() => fetchLatestRelease({ fetchImpl: failingFetch }), /GitHub HTTP 403/);
});
