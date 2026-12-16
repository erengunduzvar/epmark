/**
 * GitHub Releases Update Checker for Epmark.
 * Compares installed extension manifest version against the latest GitHub Release
 * with 6-hour caching and zero external dependencies.
 */

export const GITHUB_REPO = "erengunduzvar/epmark";
export const UPDATE_CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
const REQUEST_TIMEOUT_MS = 6000;

export function normalizeVersion(raw) {
  const cleaned = String(raw || "").trim().replace(/^v/i, "");
  const match = cleaned.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?/);
  if (!match) return "";
  return `${Number(match[1])}.${Number(match[2] || 0)}.${Number(match[3] || 0)}`;
}

export function parseSemver(raw) {
  const norm = normalizeVersion(raw);
  if (!norm) return null;
  const [major, minor, patch] = norm.split(".").map(Number);
  return { major, minor, patch };
}

/**
 * Returns -1 if a < b, 0 if equal, 1 if a > b.
 * Returns 0 if either version cannot be parsed.
 */
export function compareVersions(a, b) {
  const pa = parseSemver(a);
  const pb = parseSemver(b);
  if (!pa || !pb) return 0;
  if (pa.major !== pb.major) return pa.major < pb.major ? -1 : 1;
  if (pa.minor !== pb.minor) return pa.minor < pb.minor ? -1 : 1;
  if (pa.patch !== pb.patch) return pa.patch < pb.patch ? -1 : 1;
  return 0;
}

export function isUpdateAvailable(currentVersion, latestVersion) {
  return compareVersions(currentVersion, latestVersion) < 0;
}

export async function fetchLatestRelease({
  repo = GITHUB_REPO,
  fetchImpl = globalThis.fetch,
  now = Date.now()
} = {}) {
  const url = `https://api.github.com/repos/${repo}/releases/latest`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        Accept: "application/vnd.github+json"
      }
    });
    if (!res.ok) {
      throw new Error(`GitHub HTTP ${res.status}`);
    }
    const data = await res.json();
    const tagName = String(data?.tag_name || "").trim();
    const latestVersion = normalizeVersion(tagName);
    if (!latestVersion) {
      throw new Error("Ge\u00e7ersiz s\u00fcr\u00fcm etiketi.");
    }

    const assets = Array.isArray(data?.assets) ? data.assets : [];
    const zipAsset = assets.find((a) =>
      String(a?.name || "").toLowerCase().endsWith(".zip")
    );
    const releaseUrl =
      String(data?.html_url || "").trim() ||
      `https://github.com/${repo}/releases/tag/${tagName}`;
    const downloadUrl =
      String(zipAsset?.browser_download_url || "").trim() || releaseUrl;

    return {
      tagName,
      latestVersion,
      releaseName: String(data?.name || tagName).trim(),
      releaseUrl,
      downloadUrl,
      publishedAt: String(data?.published_at || ""),
      checkedAt: now
    };
  } finally {
    clearTimeout(timer);
  }
}
