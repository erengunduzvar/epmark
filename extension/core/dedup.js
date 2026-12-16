/**
 * 4-Layer Canonical Show Identity & Anti-Duplication Engine.
 * Guarantees that watching the same series across different streaming sites,
 * languages, or title formats always merges into ONE canonical show record.
 */

import { canonicalKey, normalizeTitle, slugify, titleSimilarity } from "./normalize.js";
import { resolveShowWithTvMaze } from "./tvmaze.js";
import { resolveMovieWithItunes } from "./movie-api.js";

const FUZZY_MATCH_THRESHOLD = 0.86;
const API_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days

/**
 * Adds a new alias to an existing list without case/diacritic duplicates.
 */
export function mergeAliases(existing = [], additions = []) {
  const byKey = new Map();
  for (const item of [...existing, ...additions]) {
    if (!item || typeof item !== "string") continue;
    const trimmed = item.trim();
    const key = normalizeTitle(trimmed);
    if (!key) continue;
    if (!byKey.has(key)) {
      byKey.set(key, trimmed);
    }
  }
  return Array.from(byKey.values());
}

/**
 * Layer 1: Check existing library for an exact canonical/alias match.
 */
export function findLocalExactMatch(showsMap, rawTitle) {
  const targetNorm = normalizeTitle(rawTitle);
  const targetKey = canonicalKey(rawTitle);
  if (!targetNorm) return null;

  for (const show of Object.values(showsMap || {})) {
    if (show.normalizedTitle === targetNorm || canonicalKey(show.title) === targetKey) {
      return show;
    }
    if (Array.isArray(show.aliases)) {
      for (const alias of show.aliases) {
        if (normalizeTitle(alias) === targetNorm || canonicalKey(alias) === targetKey) {
          return show;
        }
      }
    }
  }
  return null;
}

/**
 * Layer 3: Check existing library for high-similarity fuzzy match (handles minor typos/site quirks).
 */
export function findLocalFuzzyMatch(showsMap, rawTitle) {
  let bestShow = null;
  let bestSim = 0;

  for (const show of Object.values(showsMap || {})) {
    const names = [show.title, ...(show.aliases || [])];
    for (const name of names) {
      const sim = titleSimilarity(rawTitle, name);
      if (sim > bestSim) {
        bestSim = sim;
        bestShow = show;
      }
    }
  }

  return bestSim >= FUZZY_MATCH_THRESHOLD ? bestShow : null;
}

/**
 * Matches by external IDs (tvmazeId, imdbId, thetvdbId) across existing shows.
 */
export function findByExternalIds(showsMap, resolved) {
  if (!resolved) return null;
  if (resolved.canonicalId && showsMap[resolved.canonicalId]) {
    return showsMap[resolved.canonicalId];
  }
  for (const show of Object.values(showsMap || {})) {
    if (resolved.tvmazeId && show.tvmazeId === resolved.tvmazeId) return show;
    if (resolved.imdbId && show.imdbId && show.imdbId === resolved.imdbId) return show;
    if (resolved.thetvdbId && show.thetvdbId && show.thetvdbId === resolved.thetvdbId) return show;
  }
  return null;
}

/**
 * Resolves a scraped show title to a single canonical show identity without creating duplicates.
 *
 * Returns:
 * {
 *   canonicalId: string,
 *   existingShow: object | null,      // Matched existing show (if any)
 *   upgradeFromLocalId: string | null,// If a local:* show should be upgraded/merged into tvmaze:*
 *   metadata: object,                 // Canonical metadata (from TVMaze or local fallback)
 *   resolvedVia: "local-exact" | "tvmaze-cache" | "tvmaze-api" | "local-fuzzy" | "local-new",
 *   cacheUpdate: { key: string, entry: object } | null
 * }
 */
export async function resolveCanonicalShow(
  rawTitle,
  {
    showsMap = {},
    apiCache = {},
    yearHint = null,
    fetchImpl = globalThis.fetch,
    allowNetwork = true,
    now = Date.now()
  } = {}
) {
  const cleanedTitle = String(rawTitle || "").trim();
  const norm = normalizeTitle(cleanedTitle);

  // Layer 1: Instant local exact/alias hit (zero network calls!)
  const localExact = findLocalExactMatch(showsMap, cleanedTitle);
  if (localExact && localExact.tvmazeId) {
    return {
      canonicalId: localExact.canonicalId,
      existingShow: localExact,
      upgradeFromLocalId: null,
      metadata: {
        ...localExact,
        aliases: mergeAliases(localExact.aliases, [cleanedTitle])
      },
      resolvedVia: "local-exact",
      cacheUpdate: null
    };
  }

  // Layer 2: TVMaze canonical lookup (check API cache first, then live API)
  const cacheKey = yearHint ? `${norm}::${yearHint}` : norm;
  let tvMeta = null;
  let resolvedVia = null;
  let cacheUpdate = null;

  const cached = apiCache?.[cacheKey];
  if (cached && now - cached.cachedAt < API_CACHE_TTL_MS) {
    tvMeta = cached.data; // may be null (negative cache)
    if (tvMeta) resolvedVia = "tvmaze-cache";
  } else if (allowNetwork && norm.length >= 2) {
    tvMeta = await resolveShowWithTvMaze(cleanedTitle, { yearHint, fetchImpl });
    if (tvMeta) {
      resolvedVia = "tvmaze-api";
      cacheUpdate = {
        key: cacheKey,
        entry: { cachedAt: now, data: tvMeta }
      };
    }
  }

  if (tvMeta) {
    // Does this canonical TVMaze show ALREADY exist in the user's library (under another alias/site)?
    const existingById = findByExternalIds(showsMap, tvMeta);
    if (existingById) {
      return {
        canonicalId: existingById.canonicalId,
        existingShow: existingById,
        upgradeFromLocalId: null,
        metadata: {
          ...existingById,
          ...tvMeta,
          canonicalId: existingById.canonicalId,
          aliases: mergeAliases(existingById.aliases, [...tvMeta.aliases, cleanedTitle])
        },
        resolvedVia,
        cacheUpdate
      };
    }

    // Was it previously saved offline as a `local:*` show? Upgrade seamlessly without duplicating!
    const localToUpgrade = localExact || findLocalFuzzyMatch(showsMap, tvMeta.title) || findLocalFuzzyMatch(showsMap, cleanedTitle);
    if (localToUpgrade && !localToUpgrade.tvmazeId) {
      return {
        canonicalId: tvMeta.canonicalId,
        existingShow: localToUpgrade,
        upgradeFromLocalId: localToUpgrade.canonicalId,
        metadata: {
          ...tvMeta,
          aliases: mergeAliases(localToUpgrade.aliases, [...tvMeta.aliases, localToUpgrade.title, cleanedTitle])
        },
        resolvedVia,
        cacheUpdate
      };
    }

    return {
      canonicalId: tvMeta.canonicalId,
      existingShow: null,
      upgradeFromLocalId: null,
      metadata: {
        ...tvMeta,
        aliases: mergeAliases(tvMeta.aliases, [cleanedTitle])
      },
      resolvedVia,
      cacheUpdate
    };
  }

  // Layer 3: Offline / non-TVMaze show — reuse local exact or fuzzy match
  if (localExact) {
    return {
      canonicalId: localExact.canonicalId,
      existingShow: localExact,
      upgradeFromLocalId: null,
      metadata: {
        ...localExact,
        aliases: mergeAliases(localExact.aliases, [cleanedTitle])
      },
      resolvedVia: "local-exact",
      cacheUpdate
    };
  }

  const localFuzzy = findLocalFuzzyMatch(showsMap, cleanedTitle);
  if (localFuzzy) {
    return {
      canonicalId: localFuzzy.canonicalId,
      existingShow: localFuzzy,
      upgradeFromLocalId: null,
      metadata: {
        ...localFuzzy,
        aliases: mergeAliases(localFuzzy.aliases, [cleanedTitle])
      },
      resolvedVia: "local-fuzzy",
      cacheUpdate
    };
  }

  // Layer 4: Create a clean local canonical entry
  const localSlug = slugify(cleanedTitle) || `show-${now}`;
  const canonicalId = `local:${localSlug}`;
  return {
    canonicalId,
    existingShow: null,
    upgradeFromLocalId: null,
    metadata: {
      canonicalId,
      tvmazeId: null,
      imdbId: null,
      thetvdbId: null,
      title: cleanedTitle,
      normalizedTitle: norm,
      aliases: [cleanedTitle],
      posterUrl: null,
      premiered: null,
      status: null,
      genres: [],
      totalSeasons: 0,
      totalEpisodes: 0,
      episodeCatalog: {},
      catalogFetchedAt: null
    },
    resolvedVia: "local-new",
    cacheUpdate
  };
}

/**
 * 4-Layer Canonical Movie Identity & Anti-Duplication resolver.
 * Uses local exact/alias -> iTunes API cache -> iTunes Search API -> local fuzzy -> local-movie fallback.
 */
export async function resolveCanonicalMovie(
  rawTitle,
  {
    moviesMap = {},
    apiCache = {},
    yearHint = null,
    posterUrl = "",
    fetchImpl = globalThis.fetch,
    allowNetwork = true,
    now = Date.now()
  } = {}
) {
  const cleanedTitle = String(rawTitle || "").trim();
  const norm = normalizeTitle(cleanedTitle);

  // Layer 1: Local exact/alias hit
  const localExact = findLocalExactMatch(moviesMap, cleanedTitle);
  if (localExact && localExact.itunesId) {
    return {
      canonicalId: localExact.canonicalId,
      existingMovie: localExact,
      upgradeFromLocalId: null,
      metadata: {
        ...localExact,
        posterUrl: localExact.posterUrl || posterUrl || null,
        aliases: mergeAliases(localExact.aliases, [cleanedTitle])
      },
      resolvedVia: "local-exact",
      cacheUpdate: null
    };
  }

  // Layer 2: iTunes cache or live search
  const cacheKey = `movie:${yearHint ? `${norm}:${yearHint}` : norm}`;
  const cached = apiCache?.[cacheKey];
  let itunesMeta = null;
  let resolvedVia = "local-new";
  let cacheUpdate = null;

  if (cached && now - (cached.cachedAt || 0) < API_CACHE_TTL_MS) {
    itunesMeta = cached.data || null;
    if (itunesMeta) resolvedVia = "itunes-cache";
  } else if (allowNetwork && norm) {
    try {
      itunesMeta = await resolveMovieWithItunes(cleanedTitle, { yearHint, fetchImpl });
      cacheUpdate = {
        key: cacheKey,
        entry: {
          cachedAt: now,
          data: itunesMeta
        }
      };
      if (itunesMeta) resolvedVia = "itunes-api";
    } catch {
      itunesMeta = null;
    }
  }

  if (itunesMeta) {
    const existingById =
      moviesMap[itunesMeta.canonicalId] ||
      Object.values(moviesMap).find((m) => m.itunesId && m.itunesId === itunesMeta.itunesId) ||
      null;

    if (existingById) {
      return {
        canonicalId: existingById.canonicalId,
        existingMovie: existingById,
        upgradeFromLocalId: null,
        metadata: {
          ...existingById,
          ...itunesMeta,
          posterUrl: itunesMeta.posterUrl || existingById.posterUrl || posterUrl || null,
          aliases: mergeAliases(existingById.aliases, [...itunesMeta.aliases, cleanedTitle])
        },
        resolvedVia,
        cacheUpdate
      };
    }

    const localToUpgrade =
      (localExact && !localExact.itunesId ? localExact : null) ||
      findLocalFuzzyMatch(moviesMap, itunesMeta.title);

    if (localToUpgrade && !localToUpgrade.itunesId) {
      return {
        canonicalId: itunesMeta.canonicalId,
        existingMovie: localToUpgrade,
        upgradeFromLocalId: localToUpgrade.canonicalId,
        metadata: {
          ...itunesMeta,
          posterUrl: itunesMeta.posterUrl || localToUpgrade.posterUrl || posterUrl || null,
          aliases: mergeAliases(localToUpgrade.aliases, [...itunesMeta.aliases, localToUpgrade.title, cleanedTitle])
        },
        resolvedVia,
        cacheUpdate
      };
    }

    return {
      canonicalId: itunesMeta.canonicalId,
      existingMovie: null,
      upgradeFromLocalId: null,
      metadata: {
        ...itunesMeta,
        posterUrl: itunesMeta.posterUrl || posterUrl || null,
        aliases: mergeAliases(itunesMeta.aliases, [cleanedTitle])
      },
      resolvedVia,
      cacheUpdate
    };
  }

  // Layer 3: Local exact or fuzzy match
  if (localExact) {
    return {
      canonicalId: localExact.canonicalId,
      existingMovie: localExact,
      upgradeFromLocalId: null,
      metadata: {
        ...localExact,
        posterUrl: localExact.posterUrl || posterUrl || null,
        aliases: mergeAliases(localExact.aliases, [cleanedTitle])
      },
      resolvedVia: "local-exact",
      cacheUpdate
    };
  }

  const localFuzzy = findLocalFuzzyMatch(moviesMap, cleanedTitle);
  if (localFuzzy) {
    return {
      canonicalId: localFuzzy.canonicalId,
      existingMovie: localFuzzy,
      upgradeFromLocalId: null,
      metadata: {
        ...localFuzzy,
        posterUrl: localFuzzy.posterUrl || posterUrl || null,
        aliases: mergeAliases(localFuzzy.aliases, [cleanedTitle])
      },
      resolvedVia: "local-fuzzy",
      cacheUpdate
    };
  }

  // Layer 4: Clean local movie record
  const localSlug = slugify(cleanedTitle) || `movie-${now}`;
  const canonicalId = `local-movie:${localSlug}${yearHint ? `-${yearHint}` : ""}`;
  return {
    canonicalId,
    existingMovie: null,
    upgradeFromLocalId: null,
    metadata: {
      canonicalId,
      itunesId: null,
      title: cleanedTitle,
      normalizedTitle: norm,
      aliases: [cleanedTitle],
      posterUrl: posterUrl || null,
      year: yearHint ?? null,
      runtimeMinutes: null,
      genres: [],
      director: ""
    },
    resolvedVia: "local-new",
    cacheUpdate
  };
}