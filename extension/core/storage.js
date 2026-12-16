/**
 * Persistent storage layer backed by chrome.storage.local (and chrome.storage.session for tab state).
 * Uses a serialized async mutation queue to prevent race conditions across concurrent tab events
 * while always reading fresh state from chrome.storage (zero persistent SW global state!).
 */

import { defaultNickFromPubkey, generateKeyPair, getPublicKey, isValidPrivKey } from "./crypto.js";
import { MAX_NICK_LENGTH } from "./chain.js";
import { DEFAULT_NOSTR_RELAYS } from "./nostr-chat.js";
import { normalizeDomain } from "./normalize.js";

export const DEFAULT_SETTINGS = {
  showInPageToast: true,
  autoCompleteGapEpisodes: false,
  autoMarkPriorEpisodes: false,
  chatMuted: false,
  trackingPaused: false
};

export const DEFAULT_STATE = {
  schemaVersion: 1,
  sites: [],
  shows: {},
  movies: {},
  history: [],
  apiCache: {},
  chatProfile: null,
  chatRelays: [...DEFAULT_NOSTR_RELAYS],
  mutedPubkeys: [],
  blockedUsers: {},
  chatCache: {},
  updateInfo: null,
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
    movies: raw.movies && typeof raw.movies === "object" ? raw.movies : {},
    history: Array.isArray(raw.history) ? raw.history : [],
    apiCache: raw.apiCache && typeof raw.apiCache === "object" ? raw.apiCache : {},
    chatProfile: raw.chatProfile && typeof raw.chatProfile === "object" ? raw.chatProfile : null,
    chatRelays:
      Array.isArray(raw.chatRelays) && raw.chatRelays.length > 0
        ? raw.chatRelays
        : [...DEFAULT_NOSTR_RELAYS],
    mutedPubkeys: Array.isArray(raw.mutedPubkeys) ? raw.mutedPubkeys : [],
    blockedUsers: raw.blockedUsers && typeof raw.blockedUsers === "object" ? raw.blockedUsers : {},
    chatCache: raw.chatCache && typeof raw.chatCache === "object" ? raw.chatCache : {},
    updateInfo: raw.updateInfo && typeof raw.updateInfo === "object" ? raw.updateInfo : null,
    settings: { ...DEFAULT_SETTINGS, ...(raw.settings || {}) }
  };
}

export async function saveStatePatch(patch) {
  await chrome.storage.local.set(patch);
}

export async function ensureChatProfile() {
  return runSerialized(async () => {
    const state = await getState();
    if (state.chatProfile?.privkey && isValidPrivKey(state.chatProfile.privkey)) {
      const pubkey = getPublicKey(state.chatProfile.privkey);
      if (state.chatProfile.pubkey !== pubkey) {
        const fixed = {
          privkey: state.chatProfile.privkey,
          pubkey,
          nick: state.chatProfile.nick || defaultNickFromPubkey(pubkey)
        };
        await saveStatePatch({ chatProfile: fixed });
        return fixed;
      }
      return state.chatProfile;
    }
    const pair = generateKeyPair();
    const profile = {
      privkey: pair.privkey,
      pubkey: pair.pubkey,
      nick: defaultNickFromPubkey(pair.pubkey)
    };
    await saveStatePatch({ chatProfile: profile });
    return profile;
  });
}

export async function updateChatNick(rawNick) {
  return runSerialized(async () => {
    const state = await getState();
    let profile = state.chatProfile;
    if (!profile?.privkey || !isValidPrivKey(profile.privkey)) {
      const pair = generateKeyPair();
      profile = { privkey: pair.privkey, pubkey: pair.pubkey, nick: "" };
    }
    const clean =
      String(rawNick || "").trim().slice(0, MAX_NICK_LENGTH) ||
      defaultNickFromPubkey(profile.pubkey);
    const updated = { ...profile, nick: clean };
    await saveStatePatch({ chatProfile: updated });
    return updated;
  });
}

export async function updateChatRelays(relaysList) {
  const cleaned = (Array.isArray(relaysList) ? relaysList : [])
    .map((r) => String(r || "").trim())
    .filter((r) => /^wss:\/\/[a-z0-9.-]+(?::\d+)?(?:\/.*)?$/i.test(r));
  const finalRelays = cleaned.length > 0 ? Array.from(new Set(cleaned)).slice(0, 8) : [...DEFAULT_NOSTR_RELAYS];

  return runSerialized(async () => {
    await saveStatePatch({ chatRelays: finalRelays });
    return finalRelays;
  });
}

export async function toggleMutePubkey(pubkey, nick = "") {
  const clean = String(pubkey || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(clean)) return { mutedPubkeys: [], blockedUsers: {}, blocked: false };

  return runSerialized(async () => {
    const state = await getState();
    const set = new Set(state.mutedPubkeys);
    const blockedUsers = { ...(state.blockedUsers || {}) };
    let blocked = false;
    if (set.has(clean)) {
      set.delete(clean);
      delete blockedUsers[clean];
    } else {
      set.add(clean);
      blocked = true;
      blockedUsers[clean] = {
        nick: String(nick || "").trim().slice(0, MAX_NICK_LENGTH) || defaultNickFromPubkey(clean),
        blockedAt: Date.now()
      };
    }
    const mutedPubkeys = Array.from(set);
    await saveStatePatch({ mutedPubkeys, blockedUsers });
    return { mutedPubkeys, blockedUsers, blocked };
  });
}

export async function saveChatRoomCache(roomHash, rawEvents) {
  if (!roomHash || !Array.isArray(rawEvents)) return;
  return runSerialized(async () => {
    const state = await getState();
    const nextCache = { ...state.chatCache };
    nextCache[roomHash] = {
      updatedAt: Date.now(),
      events: rawEvents.slice(-120)
    };
    const keys = Object.keys(nextCache);
    if (keys.length > 25) {
      keys
        .sort((a, b) => (nextCache[a]?.updatedAt || 0) - (nextCache[b]?.updatedAt || 0))
        .slice(0, keys.length - 25)
        .forEach((k) => delete nextCache[k]);
    }
    await saveStatePatch({ chatCache: nextCache });
  });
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

export async function deleteMovie(canonicalId) {
  return runSerialized(async () => {
    const state = await getState();
    delete state.movies[canonicalId];
    await saveStatePatch({ movies: state.movies });
    return { movies: state.movies };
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
    movies: state.movies,
    history: state.history,
    chatProfile: state.chatProfile,
    chatRelays: state.chatRelays,
    mutedPubkeys: state.mutedPubkeys,
    blockedUsers: state.blockedUsers,
    settings: state.settings
  };
}

export async function importBackupData(payload) {
  if (!payload || typeof payload !== "object" || payload.app !== "epmark") {
    throw new Error("Ge\u00e7erli bir Epmark yedek dosyas\u0131 de\u011fil.");
  }

  return runSerialized(async () => {
    const state = await getState();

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

    const mergedShows = { ...state.shows };
    if (payload.shows && typeof payload.shows === "object") {
      for (const [id, incomingShow] of Object.entries(payload.shows)) {
        if (!incomingShow || typeof incomingShow !== "object" || !incomingShow.title) continue;
        if (!mergedShows[id]) {
          mergedShows[id] = incomingShow;
        } else {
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

    const mergedMovies = { ...state.movies };
    if (payload.movies && typeof payload.movies === "object") {
      for (const [id, incomingMovie] of Object.entries(payload.movies)) {
        if (!incomingMovie || typeof incomingMovie !== "object" || !incomingMovie.title) continue;
        if (!mergedMovies[id]) {
          mergedMovies[id] = incomingMovie;
        } else {
          const existing = mergedMovies[id];
          const finalStatus =
            existing.status === "completed" || incomingMovie.status === "completed"
              ? "completed"
              : "watching";
          mergedMovies[id] = {
            ...existing,
            ...incomingMovie,
            status: finalStatus,
            lastWatchedAt: Math.max(existing.lastWatchedAt || 0, incomingMovie.lastWatchedAt || 0)
          };
        }
      }
    }

    const mergedSettings = {
      ...DEFAULT_SETTINGS,
      ...state.settings,
      ...(payload.settings && typeof payload.settings === "object" ? payload.settings : {})
    };

    const patch = {
      sites: Array.from(siteMap.values()),
      shows: mergedShows,
      movies: mergedMovies,
      settings: mergedSettings
    };

    if (!state.chatProfile && payload.chatProfile?.privkey && isValidPrivKey(payload.chatProfile.privkey)) {
      const pubkey = getPublicKey(payload.chatProfile.privkey);
      patch.chatProfile = {
        privkey: payload.chatProfile.privkey,
        pubkey,
        nick: payload.chatProfile.nick || defaultNickFromPubkey(pubkey)
      };
    }

    await saveStatePatch(patch);

    return {
      siteCount: patch.sites.length,
      showCount: Object.keys(mergedShows).length,
      movieCount: Object.keys(mergedMovies).length
    };
  });
}