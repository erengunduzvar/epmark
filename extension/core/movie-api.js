/**
 * Free iTunes Search API client for movie metadata (no API key required, CORS-enabled).
 * Provides canonical movie IDs, high-res posters, release year, runtime, and genre.
 */

import { canonicalKey, normalizeTitle, titleSimilarity } from "./normalize.js";

const ITUNES_BASE = "https://itunes.apple.com";
const REQUEST_TIMEOUT_MS = 6500;

async function fetchJson(url, fetchImpl = globalThis.fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: { Accept: "application/json" }
    });
    if (!res.ok) {
      throw new Error(`iTunes HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

function upgradeArtworkUrl(url) {
  if (!url || typeof url !== "string") return "";
  return url.replace(/\/\d+x\d+bb\./i, "/400x400bb.");
}

function parseReleaseYear(releaseDate) {
  if (!releaseDate || typeof releaseDate !== "string") return null;
  const m = /^(\d{4})/.exec(releaseDate);
  return m ? Number(m[1]) : null;
}

function buildMovieRecord(item) {
  const year = parseReleaseYear(item.releaseDate);
  const runtimeMinutes =
    Number.isFinite(item.trackTimeMillis) && item.trackTimeMillis > 0
      ? Math.round(item.trackTimeMillis / 60000)
      : null;

  return {
    canonicalId: `itunes:${item.trackId}`,
    itunesId: item.trackId,
    title: item.trackName || "",
    normalizedTitle: normalizeTitle(item.trackName || ""),
    aliases: item.trackName ? [item.trackName] : [],
    posterUrl: upgradeArtworkUrl(item.artworkUrl100 || item.artworkUrl60 || ""),
    year,
    runtimeMinutes,
    genres: item.primaryGenreName ? [item.primaryGenreName] : [],
    director: item.artistName || ""
  };
}

function scoreMovieCandidate(query, item, yearHint) {
  const name = item?.trackName || "";
  if (!name) return 0;

  const sim = titleSimilarity(query, name);
  const exactHit = canonicalKey(query) === canonicalKey(name);
  let score = sim * 0.85;
  if (exactHit) score += 0.28;

  const year = parseReleaseYear(item.releaseDate);
  if (yearHint && year) {
    if (year === yearHint) score += 0.16;
    else if (Math.abs(year - yearHint) === 1) score += 0.06;
    else if (Math.abs(year - yearHint) > 3) score -= 0.14;
  }

  return score;
}

export async function searchMoviesRaw(query, fetchImpl = globalThis.fetch) {
  if (!query || !query.trim()) return [];
  const url = `${ITUNES_BASE}/search?term=${encodeURIComponent(query.trim())}&media=movie&entity=movie&limit=8`;
  const data = await fetchJson(url, fetchImpl);
  const results = Array.isArray(data?.results) ? data.results : [];
  return results.filter((r) => r && Number.isInteger(r.trackId) && typeof r.trackName === "string");
}

export async function resolveMovieWithItunes(
  rawTitle,
  { yearHint = null, fetchImpl = globalThis.fetch } = {}
) {
  const results = await searchMoviesRaw(rawTitle, fetchImpl);
  if (results.length === 0) return null;

  const scored = results
    .map((item) => ({
      item,
      score: scoreMovieCandidate(rawTitle, item, yearHint)
    }))
    .sort((a, b) => b.score - a.score);

  const winner = scored[0];
  if (!winner || winner.score < 0.62) return null;
  return buildMovieRecord(winner.item);
}

export async function fetchMovieById(itunesId, fetchImpl = globalThis.fetch) {
  const data = await fetchJson(`${ITUNES_BASE}/lookup?id=${encodeURIComponent(itunesId)}&entity=movie`, fetchImpl);
  const item = Array.isArray(data?.results)
    ? data.results.find((r) => r && Number.isInteger(r.trackId) && r.trackName)
    : null;
  if (!item) throw new Error("Film bulunamad\u0131.");
  return buildMovieRecord(item);
}

export async function searchMoviesForUi(query, fetchImpl = globalThis.fetch) {
  const results = await searchMoviesRaw(query, fetchImpl);
  return results.slice(0, 8).map((item) => {
    const rec = buildMovieRecord(item);
    return {
      itunesId: rec.itunesId,
      title: rec.title,
      year: rec.year ? String(rec.year) : "",
      posterUrl: rec.posterUrl,
      genres: rec.genres,
      director: rec.director,
      runtimeMinutes: rec.runtimeMinutes
    };
  });
}
