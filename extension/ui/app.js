/**
 * Epmark Shared UI Application Shell (drives both Popup and Side Panel).
 */

import {
  countUncompletedPriorEpisodes,
  episodeKey,
  formatEpisodeCode,
  getShowStats,
  resolveInitialTab
} from "../core/engine.js";
import { h, icon } from "./icons.js";
import { openSettingsDialog } from "./dialogs.js";
import {
  buildHistoryView,
  buildMovieCard,
  buildShowCard,
  buildSitesView,
  filterMovies,
  filterShows
} from "./views.js";
import { ChatController } from "./chat-view.js";

const isPopup = document.body.dataset.surface === "popup";
const LAST_TAB_STORAGE_KEY = "lastUiTab";

const uiState = {
  tab: "shows",
  initialTabResolved: false,
  filter: "all",
  searchQuery: "",
  movieFilter: "all",
  movieSearchQuery: "",
  expandedShows: new Set(),
  markUpToModeShows: new Set(),
  selectedSeasons: new Map(),
  editingSelectorDomain: null,
  banner: null,
  data: {
    sites: [],
    shows: {},
    movies: {},
    history: [],
    chatRelays: [],
    mutedPubkeys: [],
    blockedUsers: {},
    updateStatus: null,
    settings: {
      showInPageToast: true,
      autoCompleteGapEpisodes: false,
      autoMarkPriorEpisodes: false,
      chatMuted: false,
      trackingPaused: false
    }
  },
  activeTab: null
};

async function sendMsg(payload) {
  const res = await chrome.runtime.sendMessage(payload);
  if (!res?.ok) {
    throw new Error(res?.error || "\u0130\u015flem ba\u015far\u0131s\u0131z oldu.");
  }
  return res;
}

function setBanner(text, tone = "info") {
  uiState.banner = text ? { text, tone } : null;
  render();
}

const chatController = new ChatController({
  sendMsg,
  getShows: () => uiState.data.shows || {},
  getMovies: () => uiState.data.movies || {},
  getActiveTab: () => uiState.activeTab,
  getSettings: () => uiState.data.settings || {},
  getBlockedUsers: () => ({
    mutedPubkeys: uiState.data.mutedPubkeys || [],
    blockedUsers: uiState.data.blockedUsers || {}
  }),
  refreshData,
  setBanner,
  isPopup
});

function persistLastTab(tabId) {
  try {
    chrome.storage?.local?.set({ [LAST_TAB_STORAGE_KEY]: tabId });
  } catch {
    // Ignore transient storage errors
  }
}

function setActiveTab(nextTab, { skipRender = false } = {}) {
  if (uiState.tab === "chat" && nextTab !== "chat") {
    chatController.disconnect();
  }
  if (nextTab === "chat" && !chatController.target) {
    chatController.target = chatController.pickDefaultTarget();
  }
  uiState.tab = nextTab;
  uiState.banner = null;
  persistLastTab(nextTab);
  if (!skipRender) render();
}

function openChatFor(canonicalId, showTitle, season, episode, isMovie = false) {
  chatController.target = {
    canonicalId,
    showTitle,
    season: Number(season) || 1,
    episode: Number(episode) || 1,
    isMovie: Boolean(isMovie)
  };
  setActiveTab("chat");
}

async function refreshData() {
  try {
    const [res, storedTab] = await Promise.all([
      sendMsg({ type: "GET_DASHBOARD_DATA" }),
      !uiState.initialTabResolved && chrome.storage?.local
        ? chrome.storage.local.get(LAST_TAB_STORAGE_KEY)
        : Promise.resolve(null)
    ]);
    const prevDet = uiState.activeTab?.detection;
    uiState.data = res.state;
    uiState.activeTab = res.activeTab;

    if (!uiState.initialTabResolved) {
      uiState.initialTabResolved = true;
      const initialTab = resolveInitialTab({
        lastUiTab: storedTab?.[LAST_TAB_STORAGE_KEY] || "",
        activeTab: res.activeTab,
        shows: res.state.shows,
        movies: res.state.movies
      });
      uiState.tab = initialTab;
      if (initialTab === "chat" && !chatController.target) {
        chatController.target = chatController.pickDefaultTarget();
      }
    }

    // If user is on the Chat tab and navigated to a new episode on the active tab,
    // automatically switch the chat room to the newly started episode!
    const nextDet = res.activeTab?.detection;
    if (
      uiState.tab === "chat" &&
      nextDet?.detected &&
      nextDet.canonicalId &&
      (prevDet?.canonicalId !== nextDet.canonicalId ||
        prevDet?.season !== nextDet.season ||
        prevDet?.episode !== nextDet.episode ||
        prevDet?.mediaType !== nextDet.mediaType)
    ) {
      if (nextDet.mediaType === "movie") {
        chatController.target = {
          canonicalId: nextDet.canonicalId,
          showTitle: nextDet.movieTitle || res.state.movies?.[nextDet.canonicalId]?.title || "",
          season: 1,
          episode: 1,
          isMovie: true
        };
      } else {
        chatController.target = {
          canonicalId: nextDet.canonicalId,
          showTitle: nextDet.showTitle || res.state.shows?.[nextDet.canonicalId]?.title || "",
          season: nextDet.season,
          episode: nextDet.episode,
          isMovie: false
        };
      }
    }

    render();
  } catch (err) {
    setBanner(err?.message || "Veriler y\u00fcklenemedi.", "error");
  }
}

function getSortedShows() {
  return Object.values(uiState.data.shows || {}).sort(
    (a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0)
  );
}

function getSortedMovies() {
  return Object.values(uiState.data.movies || {}).sort(
    (a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0)
  );
}

function getCtx() {
  return { uiState, sendMsg, refreshData, setBanner, render, openChatFor };
}

function buildHeader() {
  const paused = Boolean(uiState.data.settings.trackingPaused);
  const actions = [];

  actions.push(
    h(
      "button",
      {
        type: "button",
        className: "icon-btn",
        title: paused ? "Takibi devam ettir" : "Takibi duraklat",
        "aria-label": paused ? "Takibi devam ettir" : "Takibi duraklat",
        "aria-pressed": String(paused),
        onClick: async () => {
          await sendMsg({ type: "UPDATE_SETTINGS", patch: { trackingPaused: !paused } });
          await refreshData();
        }
      },
      icon(paused ? "play" : "pause", 15)
    )
  );

  if (isPopup && chrome.sidePanel?.open) {
    actions.push(
      h(
        "button",
        {
          type: "button",
          className: "icon-btn",
          title: "Yan panelde a\u00e7 (izlerken sohbet i\u00e7in ideal)",
          "aria-label": "Yan panelde a\u00e7",
          onClick: async () => {
            try {
              const winId = uiState.activeTab?.windowId;
              if (winId !== undefined) {
                await chrome.sidePanel.open({ windowId: winId });
                window.close();
              } else {
                const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
                if (tab?.windowId !== undefined) {
                  await chrome.sidePanel.open({ windowId: tab.windowId });
                  window.close();
                }
              }
            } catch (err) {
              setBanner(err?.message || "Yan panel a\u00e7\u0131lamad\u0131.", "error");
            }
          }
        },
        icon("panel", 15)
      )
    );
  }

  actions.push(
    h(
      "button",
      {
        type: "button",
        className: "icon-btn",
        title: "Ayarlar ve yedekleme",
        "aria-label": "Ayarlar ve yedekleme",
        onClick: () => {
          openSettingsDialog({
            settings: uiState.data.settings,
            relays: uiState.data.chatRelays || [],
            mutedPubkeys: uiState.data.mutedPubkeys || [],
            blockedUsers: uiState.data.blockedUsers || {},
            updateStatus: uiState.data.updateStatus || null,
            onCheckUpdates: async () => {
              const res = await sendMsg({ type: "CHECK_FOR_UPDATES", force: true });
              await refreshData();
              return res.updateStatus;
            },
            onUpdateSettings: async (patch) => {
              if (patch.chatMuted) {
                chatController.disconnect();
              }
              await sendMsg({ type: "UPDATE_SETTINGS", patch });
              await refreshData();
            },
            onUnblockUser: async (pubkey) => {
              const res = await sendMsg({ type: "TOGGLE_MUTE_PUBKEY", pubkey });
              chatController.syncBlockedState(res.mutedPubkeys, res.blockedUsers);
              await refreshData();
              return res;
            },
            onUpdateRelays: async (relayList) => {
              const res = await sendMsg({ type: "UPDATE_CHAT_RELAYS", relays: relayList });
              if (chatController.client) {
                chatController.client.setRelays(res.relays);
              }
              await refreshData();
              return res.relays;
            },
            onExport: async () => {
              const res = await sendMsg({ type: "EXPORT_BACKUP" });
              const blob = new Blob([JSON.stringify(res.data, null, 2)], {
                type: "application/json"
              });
              const url = URL.createObjectURL(blob);
              const a = document.createElement("a");
              a.href = url;
              a.download = `epmark-yedek-${new Date().toISOString().slice(0, 10)}.json`;
              a.click();
              setTimeout(() => URL.revokeObjectURL(url), 1000);
            },
            onImport: async (data) => {
              const res = await sendMsg({ type: "IMPORT_BACKUP", data });
              await refreshData();
              return res;
            }
          });
        }
      },
      icon("settings", 15)
    )
  );

  return h(
    "header",
    { className: "topbar" },
    h(
      "div",
      { className: "brand" },
      h("div", { className: "brand-mark" }, icon("bookmark", 15)),
      h(
        "div",
        {},
        h("h1", { className: "brand-title" }, "Epmark"),
        h("div", { className: "brand-sub" }, "Dizi & film takip\u00e7isi")
      )
    ),
    h("div", { className: "topbar-actions" }, ...actions)
  );
}

function buildUpdateStrip() {
  const upd = uiState.data.updateStatus;
  if (!upd?.hasUpdate || !upd.latestVersion) return null;

  return h(
    "div",
    { className: "update-strip", role: "status", "aria-live": "polite" },
    h(
      "div",
      { className: "context-info" },
      h("div", { className: "context-title" }, `Yeni s\u00fcr\u00fcm haz\u0131r: v${upd.latestVersion}`),
      h("div", { className: "context-meta" }, `Cihazdaki s\u00fcr\u00fcm: v${upd.currentVersion}`)
    ),
    h(
      "div",
      { className: "context-actions" },
      h(
        "button",
        {
          type: "button",
          className: "btn btn-primary btn-sm",
          title: `GitHub'dan v${upd.latestVersion} s\u00fcr\u00fcm\u00fcn\u00fc indir`,
          onClick: async () => {
            const targetUrl = upd.releaseUrl || upd.downloadUrl;
            if (targetUrl) {
              await chrome.tabs.create({ url: targetUrl, active: true });
            }
          }
        },
        icon("download", 13),
        "G\u00fcncelle"
      )
    )
  );
}

function buildContextStrip() {
  const paused = Boolean(uiState.data.settings.trackingPaused);
  if (paused) {
    return h(
      "div",
      { className: "context-strip is-paused" },
      h(
        "div",
        { className: "context-info" },
        h("div", { className: "context-title" }, "Otomatik takip duraklat\u0131ld\u0131"),
        h("div", { className: "context-meta" }, "Devam ettirmek i\u00e7in oynat butonuna t\u0131klay\u0131n.")
      ),
      h(
        "button",
        {
          type: "button",
          className: "btn btn-sm",
          onClick: async () => {
            await sendMsg({ type: "UPDATE_SETTINGS", patch: { trackingPaused: false } });
            await refreshData();
          }
        },
        "Devam Et"
      )
    );
  }

  const tab = uiState.activeTab;
  if (!tab?.domain) return null;

  if (!tab.isTracked) {
    return h(
      "div",
      { className: "context-strip" },
      h(
        "div",
        { className: "context-info" },
        h("div", { className: "context-title", title: tab.domain }, tab.domain),
        h("div", { className: "context-meta" }, "Bu site hen\u00fcz takip listesinde de\u011fil.")
      ),
      h(
        "div",
        { className: "context-actions" },
        h(
          "button",
          {
            type: "button",
            className: "btn btn-primary btn-sm",
            onClick: async () => {
              try {
                await sendMsg({
                  type: "ADD_SITE_WITH_PERMISSION",
                  domain: tab.domain,
                  tabId: tab.tabId
                });
                setBanner(`${tab.domain} takibe al\u0131nd\u0131.`, "success");
                await refreshData();
              } catch (err) {
                setBanner(err?.message || "Site eklenemedi.", "error");
              }
            }
          },
          icon("plus", 13),
          "Bu Siteyi Ekle"
        )
      )
    );
  }

  if (!tab.hasPermission) {
    return h(
      "div",
      { className: "context-strip is-paused" },
      h(
        "div",
        { className: "context-info" },
        h("div", { className: "context-title" }, `${tab.domain} i\u00e7in izin gerekli`),
        h("div", { className: "context-meta" }, "Otomatik alg\u0131lama i\u00e7in eri\u015fim izni verin.")
      ),
      h(
        "button",
        {
          type: "button",
          className: "btn btn-primary btn-sm",
          onClick: async () => {
            await sendMsg({ type: "REQUEST_SITE_PERMISSION", domain: tab.domain });
            await refreshData();
          }
        },
        "\u0130zin Ver"
      )
    );
  }

  const det = tab.detection;
  if (det?.detected && det.mediaType === "movie" && det.canonicalId && uiState.data.movies?.[det.canonicalId]) {
    const liveMovie = uiState.data.movies[det.canonicalId];
    const isCompleted = liveMovie.status === "completed";
    const titleWithYear = liveMovie.year ? `${liveMovie.title} (${liveMovie.year})` : liveMovie.title;

    return h(
      "div",
      { className: "context-strip is-detected" },
      h(
        "div",
        { className: "context-info" },
        h("div", { className: "context-title", title: titleWithYear }, titleWithYear),
        h(
          "div",
          { className: "context-meta" },
          isCompleted ? "Bu film bitirildi olarak i\u015faretli" : "Film izleniyor (ba\u015fland\u0131)"
        )
      ),
      h(
        "div",
        { className: "context-actions" },
        uiState.tab !== "chat"
          ? h(
              "button",
              {
                type: "button",
                className: "btn btn-sm",
                title: "Film sohbetine kat\u0131l",
                onClick: () => openChatFor(det.canonicalId, liveMovie.title, 1, 1, true)
              },
              icon("chat", 13),
              "Sohbet"
            )
          : null,
        h(
          "button",
          {
            type: "button",
            className: isCompleted ? "btn btn-sm" : "btn btn-success btn-sm",
            onClick: async () => {
              await sendMsg({
                type: "MARK_MOVIE_STATUS",
                canonicalId: det.canonicalId,
                status: isCompleted ? "watching" : "completed"
              });
              await refreshData();
            }
          },
          icon(isCompleted ? "play" : "check", 13),
          isCompleted ? "\u0130zleniyor" : "Bitir"
        )
      )
    );
  }

  if (det?.detected && det.canonicalId && uiState.data.shows[det.canonicalId]) {
    const epCode = formatEpisodeCode(det.season, det.episode);
    const liveShow = uiState.data.shows[det.canonicalId];
    const epRecord = liveShow.episodes?.[episodeKey(det.season, det.episode)];
    const isCompleted = epRecord?.status === "completed";
    const priorCount = countUncompletedPriorEpisodes(liveShow, det.season, det.episode);

    return h(
      "div",
      { className: "context-strip is-detected" },
      h(
        "div",
        { className: "context-info" },
        h(
          "div",
          { className: "context-title", title: `${liveShow.title} \u2014 ${epCode}` },
          `${liveShow.title} \u2014 ${epCode}`
        ),
        h(
          "div",
          { className: "context-meta" },
          isCompleted ? "Bu b\u00f6l\u00fcm bitirildi olarak i\u015faretli" : "\u015eu an izleniyor (ba\u015fland\u0131)"
        )
      ),
      h(
        "div",
        { className: "context-actions" },
        uiState.tab !== "chat"
          ? h(
              "button",
              {
                type: "button",
                className: "btn btn-sm",
                title: `${epCode} merkeziyetsiz b\u00f6l\u00fcm sohbetine kat\u0131l`,
                onClick: () => openChatFor(det.canonicalId, liveShow.title, det.season, det.episode)
              },
              icon("chat", 13),
              "Sohbet"
            )
          : null,
        priorCount > 0
          ? h(
              "button",
              {
                type: "button",
                className: "btn btn-sm",
                title: `${epCode} \u00f6ncesindeki ${priorCount} b\u00f6l\u00fcm\u00fc bitirildi i\u015faretle`,
                onClick: async () => {
                  const res = await sendMsg({
                    type: "MARK_PRIOR_COMPLETED",
                    canonicalId: det.canonicalId,
                    season: det.season,
                    episode: det.episode,
                    includeTarget: false
                  });
                  if (res.changed) {
                    setBanner(`${res.completedCount} \u00f6nceki b\u00f6l\u00fcm bitirildi i\u015faretlendi.`, "success");
                  }
                  await refreshData();
                }
              },
              `\u00d6ncekileri Bitir (${priorCount})`
            )
          : null,
        !isCompleted
          ? h(
              "button",
              {
                type: "button",
                className: "btn btn-success btn-sm",
                onClick: async () => {
                  await sendMsg({
                    type: "MARK_EPISODE_STATUS",
                    canonicalId: det.canonicalId,
                    season: det.season,
                    episode: det.episode,
                    status: "completed"
                  });
                  await refreshData();
                }
              },
              icon("check", 13),
              "Bitir"
            )
          : null
      )
    );
  }

  return h(
    "div",
    { className: "context-strip" },
    h(
      "div",
      { className: "context-info" },
      h("div", { className: "context-title" }, `${tab.domain} takip ediliyor`),
      h("div", { className: "context-meta" }, "Dizi b\u00f6l\u00fcm\u00fc veya film a\u00e7\u0131ld\u0131\u011f\u0131nda otomatik alg\u0131lan\u0131r.")
    ),
    h(
      "button",
      {
        type: "button",
        className: "btn btn-sm",
        title: "Sayfay\u0131 yeniden tara",
        onClick: async () => {
          await sendMsg({ type: "RESCRAPE_ACTIVE_TAB" });
          setTimeout(refreshData, 600);
        }
      },
      icon("refresh", 13),
      "Tara"
    )
  );
}

function buildTabBar() {
  const showCount = Object.keys(uiState.data.shows || {}).length;
  const movieCount = Object.keys(uiState.data.movies || {}).length;
  const siteCount = (uiState.data.sites || []).length;
  const histCount = (uiState.data.history || []).length;

  const tabs = [
    { id: "shows", label: "Diziler", count: showCount },
    { id: "movies", label: "Filmler", count: movieCount },
    { id: "chat", label: "Sohbet", count: null },
    { id: "sites", label: "Siteler", count: siteCount },
    { id: "history", label: "Ge\u00e7mi\u015f", count: histCount }
  ];

  return h(
    "nav",
    { className: "tablist", role: "tablist", "aria-label": "Epmark b\u00f6l\u00fcmleri" },
    ...tabs.map((t) =>
      h(
        "button",
        {
          type: "button",
          role: "tab",
          className: "tab-btn",
          "aria-selected": String(uiState.tab === t.id),
          onClick: () => {
            setActiveTab(t.id);
          }
        },
        t.label,
        t.count !== null ? h("span", { className: "tab-count" }, String(t.count)) : null
      )
    )
  );
}

function renderShowsListInto(container, allShows, prefiltered) {
  const list = prefiltered || filterShows(allShows, uiState);
  const ctx = getCtx();

  if (list.length === 0) {
    const hasSites = (uiState.data.sites || []).length > 0;
    const empty =
      allShows.length === 0
        ? h(
            "div",
            { className: "empty-state" },
            h("h2", { className: "empty-title" }, "Hen\u00fcz dizi kaydedilmedi"),
            h(
              "p",
              { className: "empty-text" },
              hasSites
                ? "Takip listenizdeki bir sitede dizi b\u00f6l\u00fcm\u00fc a\u00e7t\u0131\u011f\u0131n\u0131zda burada otomatik g\u00f6r\u00fcnecek."
                : "\u00d6nce dizi izledi\u011finiz siteleri Siteler sekmesinden veya \u00fcstteki butondan ekleyin."
            ),
            !hasSites
              ? h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-primary btn-sm",
                    onClick: () => {
                      setActiveTab("sites");
                    }
                  },
                  "Site Ekle"
                )
              : null
          )
        : h(
            "div",
            { className: "empty-state" },
            h("h2", { className: "empty-title" }, "Sonu\u00e7 bulunamad\u0131"),
            h("p", { className: "empty-text" }, "Arama veya filtre kriterinizi de\u011fi\u015ftirip tekrar deneyin.")
          );
    container.replaceChildren(empty);
    return;
  }

  container.replaceChildren(...list.map((show) => buildShowCard(show, allShows, ctx)));
}

function buildShowsView() {
  const allShows = getSortedShows();
  const visibleShows = filterShows(allShows, uiState);
  const totalCompleted = allShows.reduce((acc, s) => acc + getShowStats(s).completedCount, 0);

  const searchInput = h("input", {
    type: "search",
    id: "show-search",
    name: "q",
    className: "input",
    placeholder: "Dizi veya site ara...",
    value: uiState.searchQuery,
    autocorrect: "off",
    spellcheck: "false",
    onInput: (e) => {
      uiState.searchQuery = e.target.value;
      const listContainer = document.getElementById("epmark-show-list");
      if (listContainer) {
        renderShowsListInto(listContainer, allShows);
      }
    }
  });

  const filters = [
    { id: "all", label: "T\u00fcm\u00fc" },
    { id: "watching", label: "\u0130zleniyor" },
    { id: "completed", label: "Bitti" }
  ];

  const toolbar = h(
    "div",
    { className: "toolbar" },
    h(
      "search",
      {},
      h("label", { className: "visually-hidden", for: "show-search" }, "Dizilerde ara"),
      h("div", { className: "search-box" }, h("span", { className: "search-icon" }, icon("search", 14)), searchInput)
    ),
    h(
      "div",
      { className: "filter-row" },
      h(
        "div",
        { className: "filter-pills", role: "group", "aria-label": "Dizi filtresi" },
        ...filters.map((f) =>
          h(
            "button",
            {
              type: "button",
              className: "filter-pill",
              "aria-pressed": String(uiState.filter === f.id),
              onClick: () => {
                uiState.filter = f.id;
                render();
              }
            },
            f.label
          )
        )
      ),
      h("span", { className: "summary-caption" }, `${totalCompleted} b\u00f6l\u00fcm bitti`)
    )
  );

  const listEl = h("div", { id: "epmark-show-list", className: "show-list" });
  renderShowsListInto(listEl, allShows, visibleShows);

  return h("section", { "aria-label": "Takip edilen diziler" }, toolbar, listEl);
}

function renderMoviesListInto(container, allMovies, prefiltered) {
  const list = prefiltered || filterMovies(allMovies, uiState);
  const ctx = getCtx();

  if (list.length === 0) {
    const hasSites = (uiState.data.sites || []).length > 0;
    const empty =
      allMovies.length === 0
        ? h(
            "div",
            { className: "empty-state" },
            h("h2", { className: "empty-title" }, "Hen\u00fcz film kaydedilmedi"),
            h(
              "p",
              { className: "empty-text" },
              hasSites
                ? "Takip listenizdeki bir sitede bir film sayfas\u0131 a\u00e7t\u0131\u011f\u0131n\u0131zda burada otomatik g\u00f6r\u00fcnecek."
                : "\u00d6nce film izledi\u011finiz siteleri Siteler sekmesinden veya \u00fcstteki butondan ekleyin."
            ),
            !hasSites
              ? h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-primary btn-sm",
                    onClick: () => {
                      setActiveTab("sites");
                    }
                  },
                  "Site Ekle"
                )
              : null
          )
        : h(
            "div",
            { className: "empty-state" },
            h("h2", { className: "empty-title" }, "Sonu\u00e7 bulunamad\u0131"),
            h("p", { className: "empty-text" }, "Arama veya filtre kriterinizi de\u011fi\u015ftirip tekrar deneyin.")
          );
    container.replaceChildren(empty);
    return;
  }

  container.replaceChildren(...list.map((movie) => buildMovieCard(movie, ctx)));
}

function buildMoviesView() {
  const allMovies = getSortedMovies();
  const visibleMovies = filterMovies(allMovies, uiState);
  const totalCompleted = allMovies.filter((m) => m.status === "completed").length;

  const searchInput = h("input", {
    type: "search",
    id: "movie-search",
    name: "mq",
    className: "input",
    placeholder: "Film, y\u00f6netmen veya site ara...",
    value: uiState.movieSearchQuery,
    autocorrect: "off",
    spellcheck: "false",
    onInput: (e) => {
      uiState.movieSearchQuery = e.target.value;
      const listContainer = document.getElementById("epmark-movie-list");
      if (listContainer) {
        renderMoviesListInto(listContainer, allMovies);
      }
    }
  });

  const filters = [
    { id: "all", label: "T\u00fcm\u00fc" },
    { id: "watching", label: "\u0130zleniyor" },
    { id: "completed", label: "Bitti" }
  ];

  const toolbar = h(
    "div",
    { className: "toolbar" },
    h(
      "search",
      {},
      h("label", { className: "visually-hidden", for: "movie-search" }, "Filmlerde ara"),
      h("div", { className: "search-box" }, h("span", { className: "search-icon" }, icon("search", 14)), searchInput)
    ),
    h(
      "div",
      { className: "filter-row" },
      h(
        "div",
        { className: "filter-pills", role: "group", "aria-label": "Film filtresi" },
        ...filters.map((f) =>
          h(
            "button",
            {
              type: "button",
              className: "filter-pill",
              "aria-pressed": String(uiState.movieFilter === f.id),
              onClick: () => {
                uiState.movieFilter = f.id;
                render();
              }
            },
            f.label
          )
        )
      ),
      h("span", { className: "summary-caption" }, `${totalCompleted} film bitti`)
    )
  );

  const listEl = h("div", { id: "epmark-movie-list", className: "show-list" });
  renderMoviesListInto(listEl, allMovies, visibleMovies);

  return h("section", { "aria-label": "Takip edilen filmler" }, toolbar, listEl);
}

function render() {
  const root = document.getElementById("app");
  if (!root) return;

  const ctx = getCtx();
  const mainChildren = [];

  if (uiState.banner) {
    mainChildren.push(
      h(
        "div",
        {
          className: "status-banner",
          role: "status",
          "aria-live": "polite",
          dataset: { tone: uiState.banner.tone }
        },
        h("span", {}, uiState.banner.text),
        h(
          "button",
          {
            type: "button",
            className: "icon-btn",
            "aria-label": "Mesaj\u0131 kapat",
            onClick: () => setBanner(null)
          },
          icon("close", 13)
        )
      )
    );
  }

  if (uiState.tab === "shows") mainChildren.push(buildShowsView());
  else if (uiState.tab === "movies") mainChildren.push(buildMoviesView());
  else if (uiState.tab === "chat") mainChildren.push(chatController.buildView(render));
  else if (uiState.tab === "sites") mainChildren.push(buildSitesView(ctx));
  else mainChildren.push(buildHistoryView(ctx));

  const shellNodes = [
    buildHeader(),
    buildUpdateStrip(),
    buildContextStrip(),
    buildTabBar(),
    h(
      "main",
      { className: `main-content ${uiState.tab === "chat" ? "is-chat-tab" : ""}` },
      ...mainChildren
    )
  ].filter(Boolean);

  root.replaceChildren(...shellNodes);
}

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === "local") {
    const keys = Object.keys(changes);
    if (keys.every((k) => k === LAST_TAB_STORAGE_KEY)) {
      return;
    }
    // Do not wipe focused chat composer when only room message cache persisted!
    if (uiState.tab === "chat" && keys.length === 1 && keys[0] === "chatCache") {
      return;
    }
    refreshData();
  } else if (areaName === "session") {
    refreshData();
  }
});

chrome.tabs.onActivated.addListener(() => {
  refreshData();
});

window.addEventListener("pagehide", () => {
  chatController.disconnect();
});

document.addEventListener("DOMContentLoaded", () => {
  refreshData();
});