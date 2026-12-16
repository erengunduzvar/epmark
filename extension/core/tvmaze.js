/**
 * Free TVMaze API client (no API key required, CORS-enabled).
 * Provides show search with multilingual AKA disambiguation, full episode catalog,
 * and absolute episode number mapping.
 */

import { canonicalKey, normalizeTitle, titleSimilarity } from "./normalize.js";

const TVMAZE_BASE = "https://api.tvmaze.com";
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
      throw new Error(`TVMaze HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

export async function searchShowsRaw(query, fetchImpl = globalThis.fetch) {
  if (!query || !query.trim()) return [];
  const url = `${TVMAZE_BASE}/search/shows?q=${encodeURIComponent(query.trim())}`;
  const results = await fetchJson(url, fetchImpl);
  return Array.isArray(results) ? results : [];
}

export async function fetchShowAkas(tvmazeId, fetchImpl = globalThis.fetch) {
  try {
    const akas = await fetchJson(`${TVMAZE_BASE}/shows/${tvmazeId}/akas`, fetchImpl);
    if (!Array.isArray(akas)) return [];
    return akas
      .map((a) => (typeof a?.name === "string" ? a.name.trim() : ""))
      .filter(Boolean);
  } catch {
    return [];
  }
}

export async function fetchShowEpisodes(tvmazeId, fetchImpl = globalThis.fetch) {
  try {
    const episodes = await fetchJson(`${TVMAZE_BASE}/shows/${tvmazeId}/episodes`, fetchImpl);
    if (!Array.isArray(episodes)) return [];
    return episodes
      .filter((ep) => Number.isInteger(ep?.season) && Number.isInteger(ep?.number) && ep.number > 0)
      .map((ep, idx) => ({
        season: ep.season,
        episode: ep.number,
        name: typeof ep.name === "string" ? ep.name.trim() : "",
        airdate: ep.airdate || "",
        runtime: ep.runtime || null,
        abs: idx + 1
      }));
  } catch {
    return [];
  }
}

export function buildEpisodeCatalog(episodesList) {
  const catalog = {};
  let maxSeason = 0;
  for (const ep of episodesList) {
    const key = `${ep.season}:${ep.episode}`;
    catalog[key] = {
      name: ep.name,
      airdate: ep.airdate,
      runtime: ep.runtime,
      abs: ep.abs
    };
    if (ep.season > maxSeason) maxSeason = ep.season;
  }
  return {
    episodeCatalog: catalog,
    totalSeasons: maxSeason,
    totalEpisodes: episodesList.length
  };
}

/**
 * Maps an absolute episode number (e.g., Attack on Titan Ep 28 when season was not stated)
 * to its canonical { season, episode } using the TVMaze episode catalog.
 */
export function resolveEpisodeFromCatalog(season, episode, seasonExplicit, episodeCatalog) {
  if (!episodeCatalog || Object.keys(episodeCatalog).length === 0) {
    return { season, episode, mappedFromAbsolute: null };
  }

  const directKey = `${season}:${episode}`;
  if (seasonExplicit || episodeCatalog[directKey]) {
    return { season, episode, mappedFromAbsolute: null };
  }

  // If season wasn't explicit and season=1 ep=N does not exist (e.g., anime ep 28),
  // look up by absolute episode index `abs === episode`
  if (season === 1) {
    for (const [key, meta] of Object.entries(episodeCatalog)) {
      if (meta.abs === episode) {
        const [s, e] = key.split(":").map(Number);
        return { season: s, episode: e, mappedFromAbsolute: episode };
      }
    }
  }

  return { season, episode, mappedFromAbsolute: null };
}

function scoreCandidate(query, show, tvScore, akas, yearHint) {
  const names = [show.name, ...(akas || [])].filter(Boolean);
  let bestSim = 0;
  let exactAliasHit = false;
  const queryKey = canonicalKey(query);

  for (const name of names) {
    const sim = titleSimilarity(query, name);
    if (sim > bestSim) bestSim = sim;
    if (canonicalKey(name) === queryKey) {
      exactAliasHit = true;
    }
  }

  // Popularity weight (0..100) gives a gentle disambiguation tie-breaker
  const weightBonus = Math.min(1, Math.max(0, (show.weight || 0) / 100)) * 0.16;

  // Year bonus/penalty if scraped title carried a year like "(2005)"
  let yearAdj = 0;
  if (yearHint && typeof show.premiered === "string" && show.premiered.length >= 4) {
    const showYear = Number(show.premiered.slice(0, 4));
    if (showYear === yearHint) yearAdj = 0.25;
    else if (Math.abs(showYear - yearHint) <= 1) yearAdj = 0.08;
    else yearAdj = -0.1;
  }

  const exactBonus = exactAliasHit ? 0.28 : 0;
  const tvScoreTerm = Math.min(1, Number(tvScore) || 0) * 0.22;

  return bestSim * 0.65 + tvScoreTerm + weightBonus + exactBonus + yearAdj;
}

export function formatShowSummary(show, akas = []) {
  const aliasSet = new Set();
  if (show.name) aliasSet.add(show.name.trim());
  for (const a of akas) {
    if (a && a.trim()) aliasSet.add(a.trim());
  }

  return {
    canonicalId: `tvmaze:${show.id}`,
    tvmazeId: show.id,
    imdbId: show.externals?.imdb || null,
    thetvdbId: show.externals?.thetvdb || null,
    title: show.name,
    normalizedTitle: normalizeTitle(show.name),
    aliases: Array.from(aliasSet),
    posterUrl: show.image?.medium || show.image?.original || null,
    premiered: show.premiered || null,
    status: show.status || null,
    genres: Array.isArray(show.genres) ? show.genres : []
  };
}

/**
 * Resolves a scraped show title against the free TVMaze API with multilingual AKA disambiguation.
 * Returns enriched show metadata + episode catalog, or null if no confident match exists.
 */
export async function resolveShowWithTvMaze(
  query,
  { yearHint = null, fetchImpl = globalThis.fetch, includeEpisodes = true } = {}
) {
  const cleaned = String(query || "").trim();
  if (cleaned.length < 2) return null;

  let rawResults;
  try {
    rawResults = await searchShowsRaw(cleaned, fetchImpl);
  } catch {
    return null;
  }

  if (!rawResults.length) return null;

  const topCandidates = rawResults.slice(0, 8).filter((r) => r?.show?.id && r?.show?.name);
  if (!topCandidates.length) return null;

  // Check if any candidate already has a near-exact primary name match
  const hasStrongPrimaryMatch = topCandidates.some(
    (c) => titleSimilarity(cleaned, c.show.name) >= 0.92 && (!yearHint || c.show.premiered?.startsWith(String(yearHint)))
  );

  // If no strong primary match (e.g., "Money Heist" -> primary name is "La Casa de Papel"),
  // fetch AKAs for the top 3 candidates in parallel to find exact localized/English aliases!
  const akaMap = new Map();
  if (!hasStrongPrimaryMatch) {
    const akaTargets = topCandidates.slice(0, 3);
    const akaLists = await Promise.all(
      akaTargets.map((c) => fetchShowAkas(c.show.id, fetchImpl))
    );
    akaTargets.forEach((c, i) => akaMap.set(c.show.id, akaLists[i]));
  }

  let bestEntry = null;
  let bestScore = -1;

  for (const item of topCandidates) {
    const akas = akaMap.get(item.show.id) || [];
    const totalScore = scoreCandidate(cleaned, item.show, item.score, akas, yearHint);
    if (totalScore > bestScore) {
      bestScore = totalScore;
      bestEntry = { show: item.show, akas, totalScore };
    }
  }

  // Require minimum confidence so totally unrelated queries don't bind to a random show
  if (!bestEntry || bestScore < 0.52) {
    return null;
  }

  // Ensure we have full AKAs + episode catalog for the winning show
  const [winnerAkas, episodesList] = await Promise.all([
    akaMap.has(bestEntry.show.id)
      ? Promise.resolve(akaMap.get(bestEntry.show.id))
      : fetchShowAkas(bestEntry.show.id, fetchImpl),
    includeEpisodes
      ? fetchShowEpisodes(bestEntry.show.id, fetchImpl)
      : Promise.resolve([])
  ]);

  const summary = formatShowSummary(bestEntry.show, winnerAkas);
  const catalogMeta = buildEpisodeCatalog(episodesList);

  return {
    ...summary,
    ...catalogMeta,
    matchScore: Number(bestScore.toFixed(3)),
    catalogFetchedAt: Date.now()
  };
}

/**
 * Interactive search helper for UI ("Diziyi Yeniden Eşleştir" modal).
 */
export async function searchTvMazeForUi(query, fetchImpl = globalThis.fetch) {
  const results = await searchShowsRaw(query, fetchImpl);
  return results.slice(0, 8).map((r) => ({
    tvmazeId: r.show.id,
    title: r.show.name,
    premiered: r.show.premiered || "",
    status: r.show.status || "",
    posterUrl: r.show.image?.medium || null,
    genres: Array.isArray(r.show.genres) ? r.show.genres.slice(0, 3) : [],
    language: r.show.language || ""
  }));
}

/**
 * Fetches complete metadata & catalog for a user-selected TVMaze show ID.
 */
export async function fetchShowById(tvmazeId, fetchImpl = globalThis.fetch) {
  const [show, akas, episodesList] = await Promise.all([
    fetchJson(`${TVMAZE_BASE}/shows/${tvmazeId}`, fetchImpl),
    fetchShowAkas(tvmazeId, fetchImpl),
    fetchShowEpisodes(tvmazeId, fetchImpl)
  ]);
  const summary = formatShowSummary(show, akas);
  const catalogMeta = buildEpisodeCatalog(episodesList);
  return {
    ...summary,
    ...catalogMeta,
    catalogFetchedAt: Date.now()
  };
}