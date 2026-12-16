/**
 * Persistent storage layer backed by chrome.storage.local (and chrome.storage.session for tab state).
 * Uses a serialized async mutation queue to prevent race conditions across concurrent tab events
 * while always reading fresh state from chrome.storage (zero persistent SW global state!).
 */

import { normalizeDomain } from "./normalize.js";

export const DEFAULT_SETTINGS = {
  showInPageToast: true,
  autoCompleteGapEpisodes: false,
  autoMarkPriorEpisodes: false,
  trackingPaused: false
};

export const DEFAULT_STATE = {
  schemaVersion: 1,
  sites: [],
  shows: {},
  history: [],
  apiCache: {},
  settings: { ...DEFAULT_SETTINGS }
};

let tailPromise = Promise.resolve();

export function runSerialized(fn) {
  const prev = tailPromise;
  const current = (async () => {
    try {
      await prev;
    } catch {
      // ignore prior mutation error
    }
    return await fn();
  })();
  tailPromise = (async () => {
    try {
      await current;
    } catch {
      // isolate failures so queue continues
    }
  })();
  return current;
}

export async function getState() {
  const raw = await chrome.storage.local.get(DEFAULT_STATE);
  return {
    schemaVersion: raw.schemaVersion || 1,
    sites: Array.isArray(raw.sites) ? raw.sites : [],
    shows: raw.shows && typeof raw.shows === "object" ? raw.shows : {},
    history: Array.isArray(raw.history) ? raw.history : [],
    apiCache: raw.apiCache && typeof raw.apiCache === "object" ? raw.apiCache : {},
    settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) }
  };
}

export async function saveStatePatch(patch) {
  await chrome.storage.local.set(patch);
}

export async function upsertSite(domainInput, { customSelector = "", enabled = true } = {}) {
  const domain = normalizeDomain(domainInput);
  if (!domain) throw new Error("Ge\u00e7ersiz site adresi.");

  return runSerialized(async () => {
    const state = await getState();
    const existingIdx = state.sites.findIndex((s) => s.domain === domain);
    const now = Date.now();

    if (existingIdx >= 0) {
      state.sites[existingIdx] = {
        ...state.sites[existingIdx],
        enabled,
        customSelector: customSelector !== undefined ? customSelector : state.sites[existingIdx].customSelector
      };
    } else {
      state.sites.unshift({
        domain,
        enabled,
        customSelector: customSelector || "",
        addedAt: now
      });
    }

    await saveStatePatch({ sites: state.sites });
    return { domain, sites: state.sites };
  });
}

export async function updateSiteConfig(domain, patch) {
  const normalized = normalizeDomain(domain);
  return runSerialized(async () => {
    const state = await getState();
    const idx = state.sites.findIndex((s) => s.domain === normalized);
    if (idx === -1) return { sites: state.sites, updated: false };
    state.sites[idx] = { ...state.sites[idx], ...patch };
    await saveStatePatch({ sites: state.sites });
    return { sites: state.sites, updated: true };
  });
}

export async function removeSite(domain) {
  const normalized = normalizeDomain(domain);
  return runSerialized(async () => {
    const state = await getState();
    const sites = state.sites.filter((s) => s.domain !== normalized);
    await saveStatePatch({ sites });
    return { sites };
  });
}

export async function deleteShow(canonicalId) {
  return runSerialized(async () => {
    const state = await getState();
    delete state.shows[canonicalId];
    await saveStatePatch({ shows: state.shows });
    return { shows: state.shows };
  });
}

export async function updateSettings(patch) {
  return runSerialized(async () => {
    const state = await getState();
    const settings = { ...state.settings, ...patch };
    await saveStatePatch({ settings });
    return { settings };
  });
}

export async function setTabSessionDetection(tabId, info) {
  if (!chrome.storage?.session || !Number.isInteger(tabId)) return;
  const key = `tab_${tabId}`;
  if (!info) {
    await chrome.storage.session.remove(key);
  } else {
    await chrome.storage.session.set({ [key]: info });
  }
}

export async function getTabSessionDetection(tabId) {
  if (!chrome.storage?.session || !Number.isInteger(tabId)) return null;
  const key = `tab_${tabId}`;
  const res = await chrome.storage.session.get(key);
  return res[key] || null;
}

export async function exportBackupData() {
  const state = await getState();
  return {
    app: "epmark",
    schemaVersion: state.schemaVersion,
    exportedAt: new Date().toISOString(),
    sites: state.sites,
    shows: state.shows,
    history: state.history,
    settings: state.settings
  };
}

export async function importBackupData(payload) {
  if (!payload || typeof payload !== "object" || payload.app !== "epmark") {
    throw new Error("Ge\u00e7erli bir Epmark yedek dosyas\u0131 de\u011fil.");
  }

  return runSerialized(async () => {
    const state = await getState();

    // Merge sites without duplicates
    const siteMap = new Map(state.sites.map((s) => [s.domain, s]));
    if (Array.isArray(payload.sites)) {
      for (const s of payload.sites) {
        const d = normalizeDomain(s?.domain);
        if (d && !siteMap.has(d)) {
          siteMap.set(d, {
            domain: d,
            enabled: s.enabled !== false,
            customSelector: typeof s.customSelector === "string" ? s.customSelector : "",
            addedAt: Number(s.addedAt) || Date.now()
          });
        }
      }
    }

    // Merge shows by canonicalId
    const mergedShows = { ...state.shows };
    if (payload.shows && typeof payload.shows === "object") {
      for (const [id, incomingShow] of Object.entries(payload.shows)) {
        if (!incomingShow || typeof incomingShow !== "object" || !incomingShow.title) continue;
        if (!mergedShows[id]) {
          mergedShows[id] = incomingShow;
        } else {
          // Keep combined episodes & higher timestamp
          const existing = mergedShows[id];
          const combinedEpisodes = { ...(existing.episodes || {}) };
          for (const [ek, ev] of Object.entries(incomingShow.episodes || {})) {
            if (!combinedEpisodes[ek] || ev.status === "completed") {
              combinedEpisodes[ek] = ev;
            }
          }
          mergedShows[id] = {
            ...existing,
            ...incomingShow,
            episodes: combinedEpisodes,
            lastWatchedAt: Math.max(existing.lastWatchedAt || 0, incomingShow.lastWatchedAt || 0)
          };
        }
      }
    }

    const mergedSettings = {
      ...DEFAULT_SETTINGS,
      ...state.settings,
      ...(payload.settings && typeof payload.settings === "object" ? payload.settings : {})
    };

    const nextSites = Array.from(siteMap.values());
    await saveStatePatch({
      sites: nextSites,
      shows: mergedShows,
      settings: mergedSettings
    });

    return {
      siteCount: nextSites.length,
      showCount: Object.keys(mergedShows).length
    };
  });
}