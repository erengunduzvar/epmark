/**
 * Pure Episode Tracking State Machine.
 * Implements:
 * - Auto-mark episode as "watching" (başlandı) on visit to tracked site
 * - Auto-mark previous watching episode(s) as "completed" (bitirildi) when advancing
 * - Safe backward navigation (never auto-completes a future episode)
 * - Absolute-to-season episode mapping via TVMaze catalog
 * - Reversible undo snapshots, manual overrides, show merging, and TVMaze re-matching
 */

import { mergeAliases } from "./dedup.js";
import { normalizeDomain } from "./normalize.js";
import { resolveEpisodeFromCatalog } from "./tvmaze.js";

const MAX_HISTORY_ITEMS = 120;

export function episodeKey(season, episode) {
  return `${season}:${episode}`;
}

export function formatEpisodeCode(season, episode) {
  const s = String(season).padStart(2, "0");
  const e = String(episode).padStart(2, "0");
  return `S${s}E${e}`;
}

export function formatEpisodeLabelTr(season, episode) {
  return `${season}. Sezon ${episode}. B\u00f6l\u00fcm`;
}

export function compareEpisodes(a, b) {
  if (a.season !== b.season) return a.season - b.season;
  return a.episode - b.episode;
}

/**
 * Picks the initial UI tab when the popup or side panel opens:
 * 1. If the user left the extension on the Chat tab, restore "chat".
 * 2. Otherwise, if the active browser tab has a detected movie or episode, match its tab.
 * 3. Otherwise, compare the most recently watched movie vs. series timestamp.
 */
export function resolveInitialTab({ lastUiTab = "", activeTab = null, shows = {}, movies = {} } = {}) {
  if (lastUiTab === "chat") return "chat";

  const det = activeTab?.detection;
  if (det?.detected) {
    return det.mediaType === "movie" ? "movies" : "shows";
  }

  let latestShowAt = 0;
  for (const s of Object.values(shows || {})) {
    const ts = Number(s?.lastWatchedAt) || 0;
    if (ts > latestShowAt) latestShowAt = ts;
  }

  let latestMovieAt = 0;
  for (const m of Object.values(movies || {})) {
    const ts = Number(m?.lastWatchedAt) || 0;
    if (ts > latestMovieAt) latestMovieAt = ts;
  }

  if (latestMovieAt > latestShowAt) return "movies";
  return "shows";
}

function cloneDeep(obj) {
  return obj === undefined ? undefined : JSON.parse(JSON.stringify(obj));
}

export function computeCurrentEpisode(episodesMap) {
  const entries = Object.values(episodesMap || {});
  if (entries.length === 0) return null;

  const watching = entries.filter((e) => e.status === "watching");
  if (watching.length > 0) {
    watching.sort((a, b) => compareEpisodes(b, a));
    return { season: watching[0].season, episode: watching[0].episode };
  }

  const completed = entries.filter((e) => e.status === "completed");
  if (completed.length > 0) {
    completed.sort((a, b) => compareEpisodes(b, a));
    return { season: completed[0].season, episode: completed[0].episode };
  }

  return null;
}

export function getShowStats(show) {
  const episodes = Object.values(show?.episodes || {});
  const completedCount = episodes.filter((e) => e.status === "completed").length;
  const watchingCount = episodes.filter((e) => e.status === "watching").length;
  const totalKnown = show?.totalEpisodes || 0;
  const isFinished =
    totalKnown > 0 &&
    completedCount >= totalKnown &&
    watchingCount === 0 &&
    show?.status === "Ended";

  return {
    completedCount,
    watchingCount,
    totalKnown,
    progressPct: totalKnown > 0 ? Math.min(100, Math.round((completedCount / totalKnown) * 100)) : 0,
    isFinished
  };
}

/**
 * Collects all known episodes strictly before (season, episode), or up to and including it when includeTarget=true.
 * Uses TVMaze episodeCatalog when available, plus any already-tracked episodes, and falls back to 1..(episode-1)
 * in the current season for offline/local shows without a catalog.
 */
export function listPriorEpisodes(show, season, episode, { includeTarget = false } = {}) {
  const target = { season, episode };
  const map = new Map();
  const matchesBound = (cand) => {
    const cmp = compareEpisodes(cand, target);
    return includeTarget ? cmp <= 0 : cmp < 0;
  };

  const catalog = show?.episodeCatalog || {};
  const hasCatalog = Object.keys(catalog).length > 0;

  for (const [key, meta] of Object.entries(catalog)) {
    const [cs, ce] = key.split(":").map(Number);
    if (!Number.isFinite(cs) || !Number.isFinite(ce)) continue;
    const item = { season: cs, episode: ce, name: meta?.name || "" };
    if (matchesBound(item)) map.set(key, item);
  }

  for (const [key, ep] of Object.entries(show?.episodes || {})) {
    const item = { season: ep.season, episode: ep.episode, name: ep.name || "" };
    if (matchesBound(item) && !map.has(key)) {
      map.set(key, item);
    }
  }

  if (!hasCatalog) {
    const maxEp = includeTarget ? episode : episode - 1;
    for (let e = 1; e <= maxEp; e++) {
      const key = episodeKey(season, e);
      if (!map.has(key)) {
        map.set(key, { season, episode: e, name: "" });
      }
    }
  }

  return Array.from(map.values()).sort(compareEpisodes);
}

/**
 * Counts how many known episodes strictly before (season, episode) are not yet completed.
 */
export function countUncompletedPriorEpisodes(show, season, episode) {
  if (!show) return 0;
  const priors = listPriorEpisodes(show, season, episode, { includeTarget: false });
  let count = 0;
  for (const item of priors) {
    const rec = show.episodes?.[episodeKey(item.season, item.episode)];
    if (rec?.status !== "completed") count++;
  }
  return count;
}

/**
 * Finds the next episode after (season, episode) using the TVMaze catalog when available,
 * automatically handling season finales (e.g. S01E07 -> S02E01).
 */
export function findNextEpisodeInCatalog(show, season, episode) {
  const catalog = show?.episodeCatalog || {};
  const entries = Object.entries(catalog)
    .map(([key, meta]) => {
      const [s, e] = key.split(":").map(Number);
      return { season: s, episode: e, abs: meta.abs || 0, name: meta.name || "" };
    })
    .sort(compareEpisodes);

  if (entries.length > 0) {
    const next = entries.find((item) => compareEpisodes(item, { season, episode }) > 0);
    if (next) return { season: next.season, episode: next.episode, name: next.name };
  }
  return { season, episode: episode + 1, name: "" };
}

function mergeEpisodeMaps(baseEpisodes = {}, incomingEpisodes = {}) {
  const merged = cloneDeep(baseEpisodes) || {};
  for (const [key, ep] of Object.entries(incomingEpisodes || {})) {
    const existing = merged[key];
    if (!existing) {
      merged[key] = cloneDeep(ep);
      continue;
    }
    // Completed always wins over watching
    const status =
      existing.status === "completed" || ep.status === "completed"
        ? "completed"
        : "watching";
    merged[key] = {
      ...existing,
      ...ep,
      status,
      startedAt: Math.min(existing.startedAt || Infinity, ep.startedAt || Infinity),
      completedAt:
        status === "completed"
          ? existing.completedAt || ep.completedAt || Date.now()
          : null
    };
  }
  return merged;
}

function addDomainUnique(list = [], domain) {
  const norm = normalizeDomain(domain);
  if (!norm) return [...list];
  if (list.includes(norm)) return [...list];
  return [...list, norm];
}

/**
 * Applies a newly detected episode visit to state.
 */
export function applyEpisodeVisit(
  state,
  detection,
  resolution,
  { now = Date.now() } = {}
) {
  const nextShows = cloneDeep(state.shows || {});
  const nextHistory = cloneDeep(state.history || []);
  const settings = state.settings || {};

  const { canonicalId, existingShow, upgradeFromLocalId, metadata } = resolution;
  const wasNewShow = !existingShow;
  const previousShowSnapshot = existingShow ? cloneDeep(existingShow) : null;

  // Build or upgrade the show object
  let show;
  if (existingShow) {
    show = {
      ...cloneDeep(existingShow),
      ...metadata,
      canonicalId,
      aliases: mergeAliases(existingShow.aliases, metadata.aliases),
      episodes: cloneDeep(existingShow.episodes || {}),
      domainsSeen: [...(existingShow.domainsSeen || [])]
    };
    if (upgradeFromLocalId && upgradeFromLocalId !== canonicalId) {
      delete nextShows[upgradeFromLocalId];
    }
  } else {
    show = {
      ...metadata,
      canonicalId,
      episodes: {},
      currentEpisode: null,
      lastWatchedAt: now,
      lastUrl: detection.url || "",
      lastDomain: normalizeDomain(detection.hostname || detection.url) || "",
      domainsSeen: []
    };
  }

  // Resolve absolute episode numbers (e.g., anime Ep 28 -> S02E03) if TVMaze catalog exists
  const mapped = resolveEpisodeFromCatalog(
    detection.season,
    detection.episode,
    Boolean(detection.seasonExplicit),
    show.episodeCatalog
  );
  const season = mapped.season;
  const episode = mapped.episode;
  const epKey = episodeKey(season, episode);
  const domain = normalizeDomain(detection.hostname || detection.url) || "";

  show.domainsSeen = addDomainUnique(show.domainsSeen, domain);
  show.lastWatchedAt = now;
  if (detection.url) show.lastUrl = detection.url;
  if (domain) show.lastDomain = domain;

  const existingEp = show.episodes[epKey];
  const autoCompleted = [];

  // Revisit of same episode (already watching or already completed)
  if (existingEp) {
    existingEp.lastUrl = detection.url || existingEp.lastUrl;
    existingEp.lastDomain = domain || existingEp.lastDomain;
    existingEp.lastVisitedAt = now;
    show.currentEpisode = computeCurrentEpisode(show.episodes);
    nextShows[canonicalId] = show;

    return {
      shows: nextShows,
      history: nextHistory,
      event: {
        changed: false,
        isRevisit: true,
        canonicalId,
        showTitle: show.title,
        posterUrl: show.posterUrl,
        season,
        episode,
        status: existingEp.status,
        autoCompleted: [],
        uncompletedPriorCount: countUncompletedPriorEpisodes(show, season, episode),
        historyId: null,
        mappedFromAbsolute: mapped.mappedFromAbsolute
      }
    };
  }

  // New episode visit: mark as "watching" (başlandı)
  const catalogMeta = show.episodeCatalog?.[epKey];
  show.episodes[epKey] = {
    season,
    episode,
    name: catalogMeta?.name || detection.episodeTitle || "",
    status: "watching",
    startedAt: now,
    lastVisitedAt: now,
    completedAt: null,
    lastUrl: detection.url || "",
    lastDomain: domain
  };

  // Auto-complete any earlier "watching" episode(s) of this show!
  const earlierWatching = Object.values(show.episodes)
    .filter(
      (ep) =>
        ep.status === "watching" &&
        compareEpisodes(ep, { season, episode }) < 0
    )
    .sort(compareEpisodes);

  for (const prevEp of earlierWatching) {
    prevEp.status = "completed";
    prevEp.completedAt = now;
    prevEp.autoCompletedBy = epKey;
    autoCompleted.push({ season: prevEp.season, episode: prevEp.episode });
  }

  // Optional setting: mark ALL prior episodes (from S01E01 up to before this episode) as completed
  if (settings.autoMarkPriorEpisodes) {
    const priors = listPriorEpisodes(show, season, episode, { includeTarget: false });
    const alreadyAdded = new Set(autoCompleted.map((item) => episodeKey(item.season, item.episode)));
    for (const item of priors) {
      const pKey = episodeKey(item.season, item.episode);
      const existingPrior = show.episodes[pKey];
      if (existingPrior?.status === "completed") continue;
      show.episodes[pKey] = {
        season: item.season,
        episode: item.episode,
        name: existingPrior?.name || item.name || "",
        status: "completed",
        startedAt: existingPrior?.startedAt || now,
        lastVisitedAt: existingPrior?.lastVisitedAt || now,
        completedAt: now,
        autoCompletedBy: epKey,
        lastUrl: existingPrior?.lastUrl || "",
        lastDomain: existingPrior?.lastDomain || domain
      };
      if (!alreadyAdded.has(pKey)) {
        alreadyAdded.add(pKey);
        autoCompleted.push({ season: item.season, episode: item.episode });
      }
    }
    autoCompleted.sort(compareEpisodes);
  } else if (settings.autoCompleteGapEpisodes && show.episodeCatalog) {
    // Optional setting: also mark intermediate catalog episodes between last earlier episode & current
    const earlierAnchors = Object.values(show.episodes)
      .filter(
        (ep) =>
          ep.status === "completed" &&
          compareEpisodes(ep, { season, episode }) < 0
      )
      .sort(compareEpisodes);
    const anchor = earlierAnchors[earlierAnchors.length - 1];
    if (anchor) {
      for (const [catKey, catMeta] of Object.entries(show.episodeCatalog)) {
        const [cs, ce] = catKey.split(":").map(Number);
        if (
          compareEpisodes({ season: cs, episode: ce }, anchor) > 0 &&
          compareEpisodes({ season: cs, episode: ce }, { season, episode }) < 0 &&
          !show.episodes[catKey]
        ) {
          show.episodes[catKey] = {
            season: cs,
            episode: ce,
            name: catMeta.name || "",
            status: "completed",
            startedAt: now,
            lastVisitedAt: now,
            completedAt: now,
            autoCompletedBy: epKey,
            lastUrl: "",
            lastDomain: domain
          };
          autoCompleted.push({ season: cs, episode: ce });
        }
      }
      autoCompleted.sort(compareEpisodes);
    }
  }

  show.currentEpisode = computeCurrentEpisode(show.episodes);
  nextShows[canonicalId] = show;

  const historyId = `evt_${now}_${Math.random().toString(36).slice(2, 7)}`;
  const historyEntry = {
    id: historyId,
    timestamp: now,
    type: autoCompleted.length > 0 ? "episode_advanced" : "episode_started",
    canonicalId,
    showTitle: show.title,
    season,
    episode,
    autoCompleted,
    domain,
    url: detection.url || "",
    resolvedVia: resolution.resolvedVia || "unknown",
    undoSnapshot: {
      wasNewShow,
      upgradedFromLocalId: upgradeFromLocalId || null,
      previousShowSnapshot
    }
  };

  nextHistory.unshift(historyEntry);
  if (nextHistory.length > MAX_HISTORY_ITEMS) {
    nextHistory.length = MAX_HISTORY_ITEMS;
  }

  return {
    shows: nextShows,
    history: nextHistory,
    event: {
      changed: true,
      isRevisit: false,
      canonicalId,
      showTitle: show.title,
      posterUrl: show.posterUrl,
      season,
      episode,
      status: "watching",
      autoCompleted,
      uncompletedPriorCount: countUncompletedPriorEpisodes(show, season, episode),
      historyId,
      mappedFromAbsolute: mapped.mappedFromAbsolute
    }
  };
}

/**
 * Manually sets an episode's status ("watching" | "completed" | "unwatched").
 */
export function markEpisodeStatus(
  state,
  canonicalId,
  season,
  episode,
  status,
  { now = Date.now() } = {}
) {
  const nextShows = cloneDeep(state.shows || {});
  const nextHistory = cloneDeep(state.history || []);
  const show = nextShows[canonicalId];
  if (!show) return { shows: nextShows, history: nextHistory, changed: false };

  const previousShowSnapshot = cloneDeep(show);
  const key = episodeKey(season, episode);

  if (status === "unwatched") {
    delete show.episodes[key];
  } else {
    const existing = show.episodes[key];
    const catalogMeta = show.episodeCatalog?.[key];
    show.episodes[key] = {
      season,
      episode,
      name: existing?.name || catalogMeta?.name || "",
      status,
      startedAt: existing?.startedAt || now,
      lastVisitedAt: now,
      completedAt: status === "completed" ? now : null,
      lastUrl: existing?.lastUrl || "",
      lastDomain: existing?.lastDomain || ""
    };
  }

  show.currentEpisode = computeCurrentEpisode(show.episodes);
  show.lastWatchedAt = now;
  nextShows[canonicalId] = show;

  const historyId = `evt_${now}_${Math.random().toString(36).slice(2, 7)}`;
  nextHistory.unshift({
    id: historyId,
    timestamp: now,
    type: status === "completed" ? "manual_completed" : status === "watching" ? "manual_watching" : "manual_cleared",
    canonicalId,
    showTitle: show.title,
    season,
    episode,
    autoCompleted: [],
    domain: "manual",
    url: show.lastUrl || "",
    undoSnapshot: {
      wasNewShow: false,
      upgradedFromLocalId: null,
      previousShowSnapshot
    }
  });
  if (nextHistory.length > MAX_HISTORY_ITEMS) nextHistory.length = MAX_HISTORY_ITEMS;

  return { shows: nextShows, history: nextHistory, changed: true, historyId };
}

/**
 * Bulk-marks all episodes prior to (season, episode) as "completed" (and optionally the target episode too).
 * Fully reversible via a single undo snapshot in history.
 */
export function markPreviousEpisodesCompleted(
  state,
  canonicalId,
  season,
  episode,
  { includeTarget = false, now = Date.now() } = {}
) {
  const nextShows = cloneDeep(state.shows || {});
  const nextHistory = cloneDeep(state.history || []);
  const show = nextShows[canonicalId];
  if (!show) {
    return {
      shows: nextShows,
      history: nextHistory,
      changed: false,
      completedCount: 0,
      markedEpisodes: [],
      historyId: null
    };
  }

  const previousShowSnapshot = cloneDeep(show);
  const candidates = listPriorEpisodes(show, season, episode, { includeTarget });
  const targetKey = episodeKey(season, episode);
  const markedEpisodes = [];

  for (const item of candidates) {
    const key = episodeKey(item.season, item.episode);
    const existing = show.episodes[key];
    if (existing?.status === "completed") continue;

    show.episodes[key] = {
      season: item.season,
      episode: item.episode,
      name: existing?.name || item.name || "",
      status: "completed",
      startedAt: existing?.startedAt || now,
      lastVisitedAt: existing?.lastVisitedAt || now,
      completedAt: now,
      bulkCompletedBy: targetKey,
      lastUrl: existing?.lastUrl || "",
      lastDomain: existing?.lastDomain || ""
    };
    markedEpisodes.push({ season: item.season, episode: item.episode });
  }

  if (markedEpisodes.length === 0) {
    return {
      shows: nextShows,
      history: nextHistory,
      changed: false,
      completedCount: 0,
      markedEpisodes: [],
      historyId: null
    };
  }

  show.currentEpisode = computeCurrentEpisode(show.episodes);
  show.lastWatchedAt = now;
  nextShows[canonicalId] = show;

  const historyId = `evt_${now}_${Math.random().toString(36).slice(2, 7)}`;
  nextHistory.unshift({
    id: historyId,
    timestamp: now,
    type: "bulk_completed_prior",
    canonicalId,
    showTitle: show.title,
    season,
    episode,
    includeTarget: Boolean(includeTarget),
    completedCount: markedEpisodes.length,
    autoCompleted: markedEpisodes,
    domain: "manual",
    url: show.lastUrl || "",
    undoSnapshot: {
      wasNewShow: false,
      upgradedFromLocalId: null,
      previousShowSnapshot
    }
  });
  if (nextHistory.length > MAX_HISTORY_ITEMS) nextHistory.length = MAX_HISTORY_ITEMS;

  return {
    shows: nextShows,
    history: nextHistory,
    changed: true,
    completedCount: markedEpisodes.length,
    markedEpisodes,
    historyId
  };
}

/**
 * Advances a show manually to its next episode (completing current watching episode).
 */
export function advanceToNextEpisode(state, canonicalId, { now = Date.now() } = {}) {
  const show = state.shows?.[canonicalId];
  if (!show) return { shows: state.shows || {}, history: state.history || [], changed: false };

  const cur = show.currentEpisode || { season: 1, episode: 0 };
  const next = findNextEpisodeInCatalog(show, cur.season, cur.episode);

  return applyEpisodeVisit(
    state,
    {
      showTitle: show.title,
      season: next.season,
      episode: next.episode,
      seasonExplicit: true,
      episodeTitle: next.name || "",
      url: show.lastUrl || "",
      hostname: show.lastDomain || ""
    },
    {
      canonicalId,
      existingShow: show,
      upgradeFromLocalId: null,
      metadata: show,
      resolvedVia: "manual-next"
    },
    { now }
  );
}

/**
 * Merges a duplicate source show cleanly into target show without losing episodes or aliases.
 */
export function mergeShows(state, sourceCanonicalId, targetCanonicalId, { now = Date.now() } = {}) {
  const nextShows = cloneDeep(state.shows || {});
  const nextHistory = cloneDeep(state.history || []);

  if (!sourceCanonicalId || !targetCanonicalId || sourceCanonicalId === targetCanonicalId) {
    return { shows: nextShows, history: nextHistory, merged: false };
  }
  const source = nextShows[sourceCanonicalId];
  const target = nextShows[targetCanonicalId];
  if (!source || !target) {
    return { shows: nextShows, history: nextHistory, merged: false };
  }

  target.aliases = mergeAliases(target.aliases, [source.title, ...(source.aliases || [])]);
  target.episodes = mergeEpisodeMaps(target.episodes, source.episodes);
  target.domainsSeen = Array.from(new Set([...(target.domainsSeen || []), ...(source.domainsSeen || [])]));
  if ((source.lastWatchedAt || 0) > (target.lastWatchedAt || 0)) {
    target.lastWatchedAt = source.lastWatchedAt;
    if (source.lastUrl) target.lastUrl = source.lastUrl;
    if (source.lastDomain) target.lastDomain = source.lastDomain;
  }
  target.currentEpisode = computeCurrentEpisode(target.episodes);
  delete nextShows[sourceCanonicalId];

  nextHistory.unshift({
    id: `evt_${now}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: now,
    type: "shows_merged",
    canonicalId: targetCanonicalId,
    showTitle: target.title,
    mergedFromTitle: source.title,
    season: target.currentEpisode?.season || 1,
    episode: target.currentEpisode?.episode || 1,
    autoCompleted: [],
    domain: "manual",
    url: ""
  });
  if (nextHistory.length > MAX_HISTORY_ITEMS) nextHistory.length = MAX_HISTORY_ITEMS;

  return { shows: nextShows, history: nextHistory, merged: true };
}

/**
 * Re-binds a show to a user-selected TVMaze show record (auto-merging if that canonicalId already exists!).
 */
export function rematchShow(state, oldCanonicalId, newTvMeta, { now = Date.now() } = {}) {
  const nextShows = cloneDeep(state.shows || {});
  const nextHistory = cloneDeep(state.history || []);
  const oldShow = nextShows[oldCanonicalId];
  if (!oldShow || !newTvMeta?.canonicalId) {
    return { shows: nextShows, history: nextHistory, canonicalId: oldCanonicalId };
  }

  const newId = newTvMeta.canonicalId;
  if (newId !== oldCanonicalId && nextShows[newId]) {
    // Target canonical TVMaze show already exists — merge into it to avoid duplicates!
    const existingTarget = nextShows[newId];
    nextShows[newId] = {
      ...existingTarget,
      ...newTvMeta,
      canonicalId: newId,
      aliases: mergeAliases(existingTarget.aliases, [oldShow.title, ...(oldShow.aliases || []), ...(newTvMeta.aliases || [])]),
      episodes: mergeEpisodeMaps(existingTarget.episodes, oldShow.episodes),
      domainsSeen: Array.from(new Set([...(existingTarget.domainsSeen || []), ...(oldShow.domainsSeen || [])]))
    };
    nextShows[newId].currentEpisode = computeCurrentEpisode(nextShows[newId].episodes);
    delete nextShows[oldCanonicalId];
    return { shows: nextShows, history: nextHistory, canonicalId: newId, merged: true };
  }

  const migrated = {
    ...oldShow,
    ...newTvMeta,
    canonicalId: newId,
    aliases: mergeAliases(oldShow.aliases, [oldShow.title, ...(newTvMeta.aliases || [])]),
    episodes: cloneDeep(oldShow.episodes || {}),
    domainsSeen: [...(oldShow.domainsSeen || [])]
  };
  migrated.currentEpisode = computeCurrentEpisode(migrated.episodes);
  if (newId !== oldCanonicalId) {
    delete nextShows[oldCanonicalId];
  }
  nextShows[newId] = migrated;
  return { shows: nextShows, history: nextHistory, canonicalId: newId, merged: false };
}

/**
 * Reverts a tracked action using its stored undo snapshot (supports both shows and movies).
 */
export function undoHistoryEntry(state, historyId) {
  const nextShows = cloneDeep(state.shows || {});
  const nextMovies = cloneDeep(state.movies || {});
  const nextHistory = cloneDeep(state.history || []);
  const idx = nextHistory.findIndex((h) => h.id === historyId);
  if (idx === -1) return { shows: nextShows, movies: nextMovies, history: nextHistory, undone: false };

  const entry = nextHistory[idx];
  const snap = entry.undoSnapshot;
  if (!snap) return { shows: nextShows, movies: nextMovies, history: nextHistory, undone: false };

  if (entry.mediaType === "movie") {
    if (snap.wasNewMovie) {
      delete nextMovies[entry.canonicalId];
    } else if (snap.previousMovieSnapshot) {
      if (snap.upgradedFromLocalId && snap.upgradedFromLocalId !== entry.canonicalId) {
        delete nextMovies[entry.canonicalId];
        nextMovies[snap.upgradedFromLocalId] = cloneDeep(snap.previousMovieSnapshot);
      } else {
        nextMovies[entry.canonicalId] = cloneDeep(snap.previousMovieSnapshot);
      }
    }
    nextHistory.splice(idx, 1);
    return { shows: nextShows, movies: nextMovies, history: nextHistory, undone: true, canonicalId: entry.canonicalId, mediaType: "movie" };
  }

  if (snap.wasNewShow) {
    delete nextShows[entry.canonicalId];
  } else if (snap.previousShowSnapshot) {
    if (snap.upgradedFromLocalId && snap.upgradedFromLocalId !== entry.canonicalId) {
      delete nextShows[entry.canonicalId];
      nextShows[snap.upgradedFromLocalId] = cloneDeep(snap.previousShowSnapshot);
    } else {
      nextShows[entry.canonicalId] = cloneDeep(snap.previousShowSnapshot);
    }
  }

  nextHistory.splice(idx, 1);
  return { shows: nextShows, movies: nextMovies, history: nextHistory, undone: true, canonicalId: entry.canonicalId, mediaType: "episode" };
}

/**
 * Applies a newly detected movie visit to state.
 * New movies are marked as "watching"; revisits update lastWatchedAt/lastUrl/domainsSeen without spamming history.
 */
export function applyMovieVisit(
  state,
  detection,
  resolution,
  { now = Date.now() } = {}
) {
  const nextMovies = cloneDeep(state.movies || {});
  const nextHistory = cloneDeep(state.history || []);

  const { canonicalId, existingMovie, upgradeFromLocalId, metadata } = resolution;
  const wasNewMovie = !existingMovie;
  const previousMovieSnapshot = existingMovie ? cloneDeep(existingMovie) : null;
  const domain = normalizeDomain(detection.hostname || detection.url) || "";

  if (existingMovie) {
    const updated = {
      ...cloneDeep(existingMovie),
      ...metadata,
      canonicalId,
      aliases: mergeAliases(existingMovie.aliases, metadata.aliases),
      domainsSeen: addDomainUnique(existingMovie.domainsSeen || [], domain),
      lastWatchedAt: now,
      lastUrl: detection.url || existingMovie.lastUrl || "",
      lastDomain: domain || existingMovie.lastDomain || "",
      status: existingMovie.status || "watching",
      startedAt: existingMovie.startedAt || now,
      completedAt: existingMovie.completedAt || null
    };
    if (upgradeFromLocalId && upgradeFromLocalId !== canonicalId) {
      delete nextMovies[upgradeFromLocalId];
    }
    nextMovies[canonicalId] = updated;

    return {
      movies: nextMovies,
      history: nextHistory,
      event: {
        mediaType: "movie",
        changed: false,
        isRevisit: true,
        canonicalId,
        movieTitle: updated.title,
        year: updated.year || null,
        posterUrl: updated.posterUrl || null,
        status: updated.status,
        historyId: null
      }
    };
  }

  const movie = {
    ...metadata,
    canonicalId,
    status: "watching",
    startedAt: now,
    completedAt: null,
    lastWatchedAt: now,
    lastUrl: detection.url || "",
    lastDomain: domain,
    domainsSeen: addDomainUnique([], domain)
  };
  nextMovies[canonicalId] = movie;

  const historyId = `evt_${now}_${Math.random().toString(36).slice(2, 7)}`;
  nextHistory.unshift({
    id: historyId,
    timestamp: now,
    mediaType: "movie",
    type: "movie_started",
    canonicalId,
    showTitle: movie.title,
    year: movie.year || null,
    domain,
    url: detection.url || "",
    resolvedVia: resolution.resolvedVia || "unknown",
    undoSnapshot: {
      wasNewMovie,
      upgradedFromLocalId: upgradeFromLocalId || null,
      previousMovieSnapshot
    }
  });
  if (nextHistory.length > MAX_HISTORY_ITEMS) {
    nextHistory.length = MAX_HISTORY_ITEMS;
  }

  return {
    movies: nextMovies,
    history: nextHistory,
    event: {
      mediaType: "movie",
      changed: true,
      isRevisit: false,
      canonicalId,
      movieTitle: movie.title,
      year: movie.year || null,
      posterUrl: movie.posterUrl || null,
      status: "watching",
      historyId
    }
  };
}

/**
 * Manually sets a movie's status ("watching" | "completed").
 */
export function markMovieStatus(
  state,
  canonicalId,
  status,
  { now = Date.now() } = {}
) {
  const nextMovies = cloneDeep(state.movies || {});
  const nextHistory = cloneDeep(state.history || []);
  const movie = nextMovies[canonicalId];
  if (!movie) return { movies: nextMovies, history: nextHistory, changed: false, historyId: null };

  const cleanStatus = status === "completed" ? "completed" : "watching";
  if (movie.status === cleanStatus) {
    return { movies: nextMovies, history: nextHistory, changed: false, historyId: null };
  }

  const previousMovieSnapshot = cloneDeep(movie);
  movie.status = cleanStatus;
  movie.lastWatchedAt = now;
  movie.completedAt = cleanStatus === "completed" ? now : null;
  if (!movie.startedAt) movie.startedAt = now;
  nextMovies[canonicalId] = movie;

  const historyId = `evt_${now}_${Math.random().toString(36).slice(2, 7)}`;
  nextHistory.unshift({
    id: historyId,
    timestamp: now,
    mediaType: "movie",
    type: cleanStatus === "completed" ? "movie_completed" : "movie_watching",
    canonicalId,
    showTitle: movie.title,
    year: movie.year || null,
    domain: "manual",
    url: movie.lastUrl || "",
    undoSnapshot: {
      wasNewMovie: false,
      upgradedFromLocalId: null,
      previousMovieSnapshot
    }
  });
  if (nextHistory.length > MAX_HISTORY_ITEMS) nextHistory.length = MAX_HISTORY_ITEMS;

  return { movies: nextMovies, history: nextHistory, changed: true, historyId };
}

/**
 * Re-binds a movie to a user-selected iTunes movie record (auto-merging if already tracked).
 */
export function rematchMovie(state, oldCanonicalId, newMovieMeta) {
  const nextMovies = cloneDeep(state.movies || {});
  const nextHistory = cloneDeep(state.history || []);
  const oldMovie = nextMovies[oldCanonicalId];
  if (!oldMovie || !newMovieMeta?.canonicalId) {
    return { movies: nextMovies, history: nextHistory, canonicalId: oldCanonicalId, merged: false };
  }

  const newId = newMovieMeta.canonicalId;
  if (newId !== oldCanonicalId && nextMovies[newId]) {
    const existingTarget = nextMovies[newId];
    const finalStatus =
      existingTarget.status === "completed" || oldMovie.status === "completed"
        ? "completed"
        : "watching";
    nextMovies[newId] = {
      ...existingTarget,
      ...newMovieMeta,
      canonicalId: newId,
      status: finalStatus,
      startedAt: Math.min(existingTarget.startedAt || Infinity, oldMovie.startedAt || Infinity),
      completedAt:
        finalStatus === "completed"
          ? existingTarget.completedAt || oldMovie.completedAt || Date.now()
          : null,
      lastWatchedAt: Math.max(existingTarget.lastWatchedAt || 0, oldMovie.lastWatchedAt || 0),
      aliases: mergeAliases(existingTarget.aliases, [
        oldMovie.title,
        ...(oldMovie.aliases || []),
        ...(newMovieMeta.aliases || [])
      ]),
      domainsSeen: Array.from(new Set([...(existingTarget.domainsSeen || []), ...(oldMovie.domainsSeen || [])]))
    };
    delete nextMovies[oldCanonicalId];
    return { movies: nextMovies, history: nextHistory, canonicalId: newId, merged: true };
  }

  const migrated = {
    ...oldMovie,
    ...newMovieMeta,
    canonicalId: newId,
    aliases: mergeAliases(oldMovie.aliases, [oldMovie.title, ...(newMovieMeta.aliases || [])]),
    domainsSeen: [...(oldMovie.domainsSeen || [])]
  };
  if (newId !== oldCanonicalId) {
    delete nextMovies[oldCanonicalId];
  }
  nextMovies[newId] = migrated;
  return { movies: nextMovies, history: nextHistory, canonicalId: newId, merged: false };
}