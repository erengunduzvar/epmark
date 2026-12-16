/**
 * Epmark Manifest V3 Service Worker (ES Module).
 * Zero persistent global state — all state lives in chrome.storage.local / session.
 * All listeners are registered synchronously at top level.
 */

import { buildOriginPatterns, domainMatches, normalizeDomain } from "../core/normalize.js";
import { extractMediaFromSignals } from "../core/parser.js";
import { resolveCanonicalMovie, resolveCanonicalShow } from "../core/dedup.js";
import { fetchShowById, searchTvMazeForUi } from "../core/tvmaze.js";
import { fetchMovieById, searchMoviesForUi } from "../core/movie-api.js";
import {
  UPDATE_CACHE_TTL_MS,
  fetchLatestRelease,
  isUpdateAvailable,
  normalizeVersion
} from "../core/updater.js";
import {
  advanceToNextEpisode,
  applyEpisodeVisit,
  applyMovieVisit,
  markEpisodeStatus,
  markMovieStatus,
  markPreviousEpisodesCompleted,
  mergeShows,
  rematchMovie,
  rematchShow,
  undoHistoryEntry
} from "../core/engine.js";
import {
  deleteMovie,
  deleteShow,
  ensureChatProfile,
  exportBackupData,
  getState,
  getTabSessionDetection,
  importBackupData,
  removeSite,
  runSerialized,
  saveChatRoomCache,
  saveStatePatch,
  setTabSessionDetection,
  toggleMutePubkey,
  updateChatNick,
  updateChatRelays,
  updateSettings,
  updateSiteConfig,
  upsertSite
} from "../core/storage.js";

const CONTENT_SCRIPT_ID = "epmark-site-tracker";
const MENU_OPEN_SIDEPANEL = "epmark-open-sidepanel";
const MENU_ADD_SITE = "epmark-add-site";

let updateCheckInFlight = false;

function buildUpdatePayload(cachedInfo) {
  const currentVersion = normalizeVersion(chrome.runtime.getManifest()?.version || "0.0.0");
  if (!cachedInfo?.latestVersion) {
    return {
      currentVersion,
      latestVersion: "",
      tagName: "",
      releaseName: "",
      releaseUrl: "",
      downloadUrl: "",
      checkedAt: 0,
      hasUpdate: false
    };
  }
  return {
    ...cachedInfo,
    currentVersion,
    hasUpdate: isUpdateAvailable(currentVersion, cachedInfo.latestVersion)
  };
}

async function checkForUpdates({ force = false } = {}) {
  const state = await getState();
  const cached = state.updateInfo;
  const now = Date.now();
  const isFresh = cached?.checkedAt && now - cached.checkedAt < UPDATE_CACHE_TTL_MS;

  if (!force && isFresh) {
    return buildUpdatePayload(cached);
  }
  if (updateCheckInFlight && !force) {
    return buildUpdatePayload(cached);
  }

  updateCheckInFlight = true;
  try {
    const latest = await fetchLatestRelease({ now });
    await saveStatePatch({ updateInfo: latest });
    return buildUpdatePayload(latest);
  } catch (err) {
    if (force) throw err;
    return buildUpdatePayload(cached);
  } finally {
    updateCheckInFlight = false;
  }
}

function formatBadgeText(season, episode) {
  const combined = `S${season}B${episode}`;
  if (combined.length <= 4) return combined;
  return `B${episode}`.slice(0, 4);
}

async function setTabBadge(tabId, text, color = "#D94E2A") {
  if (!Number.isInteger(tabId)) return;
  try {
    await chrome.action.setBadgeText({ tabId, text });
    if (text) {
      await chrome.action.setBadgeBackgroundColor({ tabId, color });
    }
  } catch {
    // Tab may have closed
  }
}

async function setupContextMenus() {
  try {
    await chrome.contextMenus.removeAll();
    chrome.contextMenus.create({
      id: MENU_OPEN_SIDEPANEL,
      title: "Epmark Yan Panelini A\u00e7",
      contexts: ["page", "action"]
    });
    chrome.contextMenus.create({
      id: MENU_ADD_SITE,
      title: "Bu Siteyi Epmark Takibine Ekle",
      contexts: ["page"]
    });
  } catch (err) {
    console.warn("[Epmark] Context menu setup skipped:", err?.message);
  }
}

async function syncContentScripts() {
  try {
    const state = await getState();
    const matchSet = new Set();

    for (const site of state.sites) {
      if (!site.enabled) continue;
      const patterns = buildOriginPatterns(site.domain);
      if (patterns.length === 0) continue;
      const granted = await chrome.permissions.contains({ origins: patterns });
      if (granted) {
        for (const p of patterns) matchSet.add(p);
      }
    }

    const matches = Array.from(matchSet);
    const existing = await chrome.scripting.getRegisteredContentScripts({
      ids: [CONTENT_SCRIPT_ID]
    });

    if (matches.length === 0) {
      if (existing.length > 0) {
        await chrome.scripting.unregisterContentScripts({ ids: [CONTENT_SCRIPT_ID] });
      }
      return;
    }

    const scriptDef = {
      id: CONTENT_SCRIPT_ID,
      matches,
      js: ["content/tracker.js"],
      runAt: "document_idle",
      allFrames: false,
      persistAcrossSessions: true
    };

    if (existing.length > 0) {
      await chrome.scripting.updateContentScripts([scriptDef]);
    } else {
      await chrome.scripting.registerContentScripts([scriptDef]);
    }
  } catch (err) {
    console.error("[Epmark] syncContentScripts error:", err);
  }
}

async function injectIntoTabIfPermitted(tabId, url) {
  if (!Number.isInteger(tabId) || !url) return false;
  const domain = normalizeDomain(url);
  if (!domain) return false;

  const patterns = buildOriginPatterns(domain);
  const granted = await chrome.permissions.contains({ origins: patterns });
  if (!granted) return false;

  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      files: ["content/tracker.js"]
    });
    return true;
  } catch {
    return false;
  }
}

async function injectIntoMatchingOpenTabs(domain) {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (!tab.id || !tab.url) continue;
      if (domainMatches(tab.url, domain)) {
        const injected = await injectIntoTabIfPermitted(tab.id, tab.url);
        if (injected) {
          try {
            await chrome.tabs.sendMessage(tab.id, { type: "RESCRAPE", force: true });
          } catch {
            // Newly injected script scrapes on init
          }
        }
      }
    }
  } catch (err) {
    console.warn("[Epmark] Could not inject open tabs:", err?.message);
  }
}

async function findMatchingTrackedSite(url, sites) {
  const host = normalizeDomain(url);
  if (!host) return null;
  for (const site of sites) {
    if (site.enabled && domainMatches(host, site.domain)) {
      return site;
    }
  }
  return null;
}

async function handlePageScraped(signals, tabId) {
  const state = await getState();
  if (state.settings.trackingPaused) {
    return { tracked: false, reason: "paused" };
  }

  const matchedSite = await findMatchingTrackedSite(signals?.url, state.sites);
  if (!matchedSite) {
    return { tracked: false, reason: "site_not_tracked" };
  }

  const detection = extractMediaFromSignals(signals);
  if (!detection) {
    if (Number.isInteger(tabId)) {
      await setTabSessionDetection(tabId, {
        siteDomain: matchedSite.domain,
        url: signals?.url || "",
        detected: false,
        checkedAt: Date.now()
      });
      await setTabBadge(tabId, "");
    }
    return { tracked: false, reason: "no_episode_detected" };
  }

  if (detection.mediaType === "movie") {
    const preState = await getState();
    const resolution = await resolveCanonicalMovie(detection.movieTitle, {
      moviesMap: preState.movies,
      apiCache: preState.apiCache,
      yearHint: detection.yearHint,
      posterUrl: detection.posterUrl || ""
    });

    const commit = await runSerialized(async () => {
      const freshState = await getState();
      const freshExisting =
        freshState.movies[resolution.canonicalId] ||
        (resolution.upgradeFromLocalId ? freshState.movies[resolution.upgradeFromLocalId] : null);

      const safeResolution = {
        ...resolution,
        existingMovie: freshExisting || resolution.existingMovie
      };

      const result = applyMovieVisit(freshState, detection, safeResolution);
      const patch = {
        movies: result.movies,
        history: result.history
      };

      if (resolution.cacheUpdate) {
        const nextCache = { ...freshState.apiCache };
        nextCache[resolution.cacheUpdate.key] = resolution.cacheUpdate.entry;
        const keys = Object.keys(nextCache);
        if (keys.length > 250) {
          keys
            .sort((a, b) => (nextCache[a]?.cachedAt || 0) - (nextCache[b]?.cachedAt || 0))
            .slice(0, keys.length - 250)
            .forEach((k) => delete nextCache[k]);
        }
        patch.apiCache = nextCache;
      }

      await saveStatePatch(patch);
      return {
        event: result.event,
        showInPageToast: freshState.settings.showInPageToast
      };
    });

    if (Number.isInteger(tabId)) {
      await setTabSessionDetection(tabId, {
        siteDomain: matchedSite.domain,
        url: signals?.url || "",
        detected: true,
        mediaType: "movie",
        canonicalId: commit.event.canonicalId,
        movieTitle: commit.event.movieTitle,
        year: commit.event.year,
        status: commit.event.status,
        checkedAt: Date.now()
      });
      const badgeColor = commit.event.status === "completed" ? "#1F8A5B" : "#D94E2A";
      await setTabBadge(tabId, "FILM", badgeColor);
    }

    return {
      tracked: true,
      showToast: commit.showInPageToast && commit.event.changed,
      event: commit.event
    };
  }

  const preState = await getState();
  const resolution = await resolveCanonicalShow(detection.showTitle, {
    showsMap: preState.shows,
    apiCache: preState.apiCache,
    yearHint: detection.yearHint
  });

  const commit = await runSerialized(async () => {
    const freshState = await getState();
    const freshExisting =
      freshState.shows[resolution.canonicalId] ||
      (resolution.upgradeFromLocalId ? freshState.shows[resolution.upgradeFromLocalId] : null);

    const safeResolution = {
      ...resolution,
      existingShow: freshExisting || resolution.existingShow
    };

    const result = applyEpisodeVisit(freshState, detection, safeResolution);
    const patch = {
      shows: result.shows,
      history: result.history
    };

    if (resolution.cacheUpdate) {
      const nextCache = { ...freshState.apiCache };
      nextCache[resolution.cacheUpdate.key] = resolution.cacheUpdate.entry;
      const keys = Object.keys(nextCache);
      if (keys.length > 250) {
        keys
          .sort((a, b) => (nextCache[a]?.cachedAt || 0) - (nextCache[b]?.cachedAt || 0))
          .slice(0, keys.length - 250)
          .forEach((k) => delete nextCache[k]);
      }
      patch.apiCache = nextCache;
    }

    await saveStatePatch(patch);
    return {
      event: result.event,
      showInPageToast: freshState.settings.showInPageToast
    };
  });

  if (Number.isInteger(tabId)) {
    await setTabSessionDetection(tabId, {
      siteDomain: matchedSite.domain,
      url: signals?.url || "",
      detected: true,
      mediaType: "episode",
      canonicalId: commit.event.canonicalId,
      showTitle: commit.event.showTitle,
      season: commit.event.season,
      episode: commit.event.episode,
      status: commit.event.status,
      checkedAt: Date.now()
    });
    const badgeColor = commit.event.status === "completed" ? "#1F8A5B" : "#D94E2A";
    await setTabBadge(tabId, formatBadgeText(commit.event.season, commit.event.episode), badgeColor);
  }

  return {
    tracked: true,
    showToast: commit.showInPageToast && commit.event.changed,
    event: commit.event
  };
}

async function finalizeAddSite(domainInput, tabId, customSelector = "") {
  const { domain, sites } = await upsertSite(domainInput, { customSelector, enabled: true });
  await syncContentScripts();

  if (Number.isInteger(tabId)) {
    try {
      const tab = await chrome.tabs.get(tabId);
      if (tab?.url && domainMatches(tab.url, domain)) {
        await injectIntoTabIfPermitted(tabId, tab.url);
        try {
          await chrome.tabs.sendMessage(tabId, { type: "RESCRAPE", force: true });
        } catch {
          // Fresh injection scrapes automatically
        }
      }
    } catch {
      // Tab may have closed
    }
  } else {
    await injectIntoMatchingOpenTabs(domain);
  }

  return { domain, sites };
}

async function getActiveTabContext() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab || !tab.url) {
    return { tabId: null, url: "", domain: null, isTracked: false, hasPermission: false, detection: null };
  }
  const domain = normalizeDomain(tab.url);
  if (!domain) {
    return { tabId: tab.id, url: tab.url, domain: null, isTracked: false, hasPermission: false, detection: null };
  }

  const state = await getState();
  const matchedSite = await findMatchingTrackedSite(tab.url, state.sites);
  const patterns = buildOriginPatterns(domain);
  const hasPermission = patterns.length > 0 ? await chrome.permissions.contains({ origins: patterns }) : false;
  const detection = await getTabSessionDetection(tab.id);

  return {
    tabId: tab.id,
    windowId: tab.windowId,
    url: tab.url,
    title: tab.title || "",
    domain,
    matchedSite,
    isTracked: Boolean(matchedSite),
    hasPermission,
    detection
  };
}

chrome.runtime.onInstalled.addListener(async () => {
  await setupContextMenus();
  await syncContentScripts();
});

chrome.runtime.onStartup.addListener(async () => {
  await setupContextMenus();
  await syncContentScripts();
});

chrome.permissions.onRemoved.addListener(async () => {
  await syncContentScripts();
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  await setTabSessionDetection(tabId, null);
});

chrome.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  if (!tab?.url) return;
  if (!changeInfo.url && changeInfo.status !== "complete") return;

  const state = await getState();
  if (state.settings.trackingPaused) return;

  const matchedSite = await findMatchingTrackedSite(tab.url, state.sites);
  if (!matchedSite) {
    await setTabBadge(tabId, "");
    return;
  }

  try {
    await chrome.tabs.sendMessage(tabId, {
      type: "RESCRAPE",
      customSelector: matchedSite.customSelector || ""
    });
  } catch {
    await injectIntoTabIfPermitted(tabId, tab.url);
  }
});

chrome.contextMenus.onClicked.addListener((info, tab) => {
  if (info.menuItemId === MENU_OPEN_SIDEPANEL && tab?.windowId !== undefined) {
    const openPromise = chrome.sidePanel.open({ windowId: tab.windowId });
    (async () => {
      try {
        await openPromise;
      } catch (err) {
        console.warn("[Epmark] Could not open side panel:", err?.message);
      }
    })();
    return;
  }

  if (info.menuItemId === MENU_ADD_SITE && tab?.url) {
    const domain = normalizeDomain(tab.url);
    if (!domain) return;
    const origins = buildOriginPatterns(domain);
    const permPromise = chrome.permissions.request({ origins });
    (async () => {
      try {
        const granted = await permPromise;
        if (!granted) return;
        await finalizeAddSite(domain, tab.id);
        await setTabBadge(tab.id, "OK", "#1F8A5B");
        try {
          await chrome.tabs.sendMessage(tab.id, {
            type: "SHOW_INFO_TOAST",
            title: `${domain} takibe al\u0131nd\u0131`,
            subtitle: "Bu sitedeki diziler art\u0131k otomatik kaydedilecek."
          });
        } catch {
          // Content script may still be initializing
        }
      } catch (err) {
        console.error("[Epmark] Context menu add site error:", err);
      }
    })();
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false;

  // MV3 Rule #20: invoke chrome.permissions.request synchronously before any await
  if (message.type === "ADD_SITE_WITH_PERMISSION") {
    const domain = normalizeDomain(message.domain);
    if (!domain) {
      sendResponse({ ok: false, error: "Ge\u00e7erli bir alan ad\u0131 girin (\u00f6rn. dizibox.tv)." });
      return false;
    }
    const origins = buildOriginPatterns(domain);
    const permissionPromise = chrome.permissions.request({ origins });

    (async () => {
      try {
        const granted = await permissionPromise;
        if (!granted) {
          sendResponse({ ok: false, error: "Site eri\u015fim izni verilmedi." });
          return;
        }
        const res = await finalizeAddSite(domain, message.tabId, message.customSelector || "");
        sendResponse({ ok: true, ...res });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message || "Site eklenemedi." });
      }
    })();
    return true;
  }

  if (message.type === "REQUEST_SITE_PERMISSION") {
    const domain = normalizeDomain(message.domain);
    if (!domain) {
      sendResponse({ ok: false, error: "Ge\u00e7ersiz alan ad\u0131." });
      return false;
    }
    const origins = buildOriginPatterns(domain);
    const permissionPromise = chrome.permissions.request({ origins });

    (async () => {
      try {
        const granted = await permissionPromise;
        if (granted) {
          await syncContentScripts();
          await injectIntoMatchingOpenTabs(domain);
        }
        sendResponse({ ok: granted });
      } catch (err) {
        sendResponse({ ok: false, error: err?.message });
      }
    })();
    return true;
  }

  (async () => {
    try {
      switch (message.type) {
        case "GET_SITE_CONFIG_FOR_TAB": {
          const url = sender.tab?.url || message.url || "";
          const state = await getState();
          const site = await findMatchingTrackedSite(url, state.sites);
          sendResponse({
            ok: true,
            tracked: Boolean(site) && !state.settings.trackingPaused,
            customSelector: site?.customSelector || ""
          });
          return;
        }

        case "PAGE_SCRAPED": {
          const tabId = sender.tab?.id;
          const result = await handlePageScraped(message.payload, tabId);
          sendResponse({ ok: true, ...result });
          return;
        }

        case "GET_DASHBOARD_DATA": {
          const [state, activeTab] = await Promise.all([getState(), getActiveTabContext()]);
          const sitesWithPerms = await Promise.all(
            state.sites.map(async (site) => {
              const patterns = buildOriginPatterns(site.domain);
              const hasPermission = patterns.length
                ? await chrome.permissions.contains({ origins: patterns })
                : false;
              return { ...site, hasPermission };
            })
          );
          const updateStatus = buildUpdatePayload(state.updateInfo);
          const isUpdateCacheStale =
            !state.updateInfo?.checkedAt ||
            Date.now() - state.updateInfo.checkedAt >= UPDATE_CACHE_TTL_MS;
          if (isUpdateCacheStale && !updateCheckInFlight) {
            // Non-blocking background refresh; storage.onChanged notifies UI when done
            (async () => {
              try {
                await checkForUpdates({ force: false });
              } catch {
                // Ignore offline errors
              }
            })();
          }
          sendResponse({
            ok: true,
            state: {
              sites: sitesWithPerms,
              shows: state.shows,
              movies: state.movies,
              history: state.history,
              chatRelays: state.chatRelays,
              mutedPubkeys: state.mutedPubkeys,
              blockedUsers: state.blockedUsers,
              updateStatus,
              settings: state.settings
            },
            activeTab
          });
          return;
        }

        case "CHECK_FOR_UPDATES": {
          const updateStatus = await checkForUpdates({ force: Boolean(message.force) });
          sendResponse({ ok: true, updateStatus });
          return;
        }

        case "TOGGLE_SITE": {
          const res = await updateSiteConfig(message.domain, { enabled: Boolean(message.enabled) });
          await syncContentScripts();
          sendResponse({ ok: true, sites: res.sites });
          return;
        }

        case "UPDATE_SITE_SELECTOR": {
          const res = await updateSiteConfig(message.domain, {
            customSelector: String(message.customSelector || "").trim()
          });
          sendResponse({ ok: true, sites: res.sites });
          return;
        }

        case "REMOVE_SITE": {
          const domain = normalizeDomain(message.domain);
          const res = await removeSite(domain);
          await syncContentScripts();
          if (message.revokePermission && domain) {
            try {
              const patterns = buildOriginPatterns(domain);
              await chrome.permissions.remove({ origins: patterns });
            } catch {
              // Ignore if already revoked
            }
          }
          sendResponse({ ok: true, sites: res.sites });
          return;
        }

        case "MARK_EPISODE_STATUS": {
          const updated = await runSerialized(async () => {
            const state = await getState();
            const res = markEpisodeStatus(
              state,
              message.canonicalId,
              Number(message.season),
              Number(message.episode),
              message.status
            );
            await saveStatePatch({ shows: res.shows, history: res.history });
            return res;
          });
          sendResponse({ ok: true, ...updated });
          return;
        }

        case "MARK_PRIOR_COMPLETED": {
          const updated = await runSerialized(async () => {
            const state = await getState();
            const res = markPreviousEpisodesCompleted(
              state,
              message.canonicalId,
              Number(message.season),
              Number(message.episode),
              { includeTarget: Boolean(message.includeTarget) }
            );
            if (res.changed) {
              await saveStatePatch({ shows: res.shows, history: res.history });
            }
            return res;
          });
          sendResponse({ ok: true, ...updated });
          return;
        }

        case "ADVANCE_NEXT_EPISODE": {
          const updated = await runSerialized(async () => {
            const state = await getState();
            const res = advanceToNextEpisode(state, message.canonicalId);
            await saveStatePatch({ shows: res.shows, history: res.history });
            return res;
          });
          sendResponse({ ok: true, ...updated });
          return;
        }

        case "DELETE_SHOW": {
          await deleteShow(message.canonicalId);
          sendResponse({ ok: true });
          return;
        }

        case "MARK_MOVIE_STATUS": {
          const updated = await runSerialized(async () => {
            const state = await getState();
            const res = markMovieStatus(state, message.canonicalId, message.status);
            if (res.changed) {
              await saveStatePatch({ movies: res.movies, history: res.history });
            }
            return res;
          });
          if (sender.tab?.id && updated.changed) {
            const badgeColor = message.status === "completed" ? "#1F8A5B" : "#D94E2A";
            await setTabBadge(sender.tab.id, "FILM", badgeColor);
          }
          sendResponse({ ok: true, ...updated });
          return;
        }

        case "DELETE_MOVIE": {
          await deleteMovie(message.canonicalId);
          sendResponse({ ok: true });
          return;
        }

        case "SEARCH_MOVIES": {
          const results = await searchMoviesForUi(message.query);
          sendResponse({ ok: true, results });
          return;
        }

        case "REMATCH_MOVIE": {
          const newMeta = await fetchMovieById(Number(message.itunesId));
          const updated = await runSerialized(async () => {
            const state = await getState();
            const res = rematchMovie(state, message.oldCanonicalId, newMeta);
            await saveStatePatch({ movies: res.movies, history: res.history });
            return res;
          });
          sendResponse({ ok: true, canonicalId: updated.canonicalId, merged: updated.merged });
          return;
        }

        case "MERGE_SHOWS": {
          const updated = await runSerialized(async () => {
            const state = await getState();
            const res = mergeShows(state, message.sourceId, message.targetId);
            await saveStatePatch({ shows: res.shows, history: res.history });
            return res;
          });
          sendResponse({ ok: true, merged: updated.merged });
          return;
        }

        case "SEARCH_TVMAZE": {
          const results = await searchTvMazeForUi(message.query);
          sendResponse({ ok: true, results });
          return;
        }

        case "REMATCH_SHOW": {
          const newMeta = await fetchShowById(Number(message.tvmazeId));
          const updated = await runSerialized(async () => {
            const state = await getState();
            const res = rematchShow(state, message.oldCanonicalId, newMeta);
            await saveStatePatch({ shows: res.shows, history: res.history });
            return res;
          });
          sendResponse({ ok: true, canonicalId: updated.canonicalId, merged: updated.merged });
          return;
        }

        case "UNDO_HISTORY": {
          const updated = await runSerialized(async () => {
            const state = await getState();
            const res = undoHistoryEntry(state, message.historyId);
            if (res.undone) {
              await saveStatePatch({ shows: res.shows, movies: res.movies, history: res.history });
            }
            return res;
          });
          sendResponse({ ok: true, undone: updated.undone });
          return;
        }

        case "UPDATE_SETTINGS": {
          const res = await updateSettings(message.patch || {});
          sendResponse({ ok: true, settings: res.settings });
          return;
        }

        case "EXPORT_BACKUP": {
          const data = await exportBackupData();
          sendResponse({ ok: true, data });
          return;
        }

        case "IMPORT_BACKUP": {
          const res = await importBackupData(message.data);
          await syncContentScripts();
          sendResponse({ ok: true, ...res });
          return;
        }

        case "GET_CHAT_CONFIG": {
          const [identity, state] = await Promise.all([ensureChatProfile(), getState()]);
          const cachedEvents =
            message.roomHash && state.chatCache?.[message.roomHash]?.events
              ? state.chatCache[message.roomHash].events
              : [];
          sendResponse({
            ok: true,
            identity,
            relays: state.chatRelays,
            mutedPubkeys: state.mutedPubkeys,
            blockedUsers: state.blockedUsers,
            cachedEvents
          });
          return;
        }

        case "UPDATE_CHAT_NICK": {
          const identity = await updateChatNick(message.nick);
          sendResponse({ ok: true, identity });
          return;
        }

        case "UPDATE_CHAT_RELAYS": {
          const relays = await updateChatRelays(message.relays);
          sendResponse({ ok: true, relays });
          return;
        }

        case "TOGGLE_MUTE_PUBKEY": {
          const res = await toggleMutePubkey(message.pubkey, message.nick || "");
          sendResponse({
            ok: true,
            mutedPubkeys: res.mutedPubkeys,
            blockedUsers: res.blockedUsers,
            blocked: res.blocked
          });
          return;
        }

        case "SAVE_CHAT_ROOM_CACHE": {
          await saveChatRoomCache(message.roomHash, message.events);
          sendResponse({ ok: true });
          return;
        }

        case "RESCRAPE_ACTIVE_TAB": {
          const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (tab?.id && tab.url) {
            try {
              await chrome.tabs.sendMessage(tab.id, { type: "RESCRAPE", force: true });
            } catch {
              await injectIntoTabIfPermitted(tab.id, tab.url);
            }
          }
          sendResponse({ ok: true });
          return;
        }

        default:
          sendResponse({ ok: false, error: `Unknown message type: ${message.type}` });
      }
    } catch (err) {
      console.error("[Epmark] Message error:", message.type, err);
      sendResponse({ ok: false, error: err?.message || "Beklenmeyen bir hata olu\u015ftu." });
    }
  })();

  return true;
});