/**
 * Modular UI view builders for Shows (with Season/Episode matrix), Sites, and History tabs.
 */

import {
  countUncompletedPriorEpisodes,
  episodeKey,
  formatEpisodeCode,
  formatEpisodeLabelTr,
  getShowStats
} from "../core/engine.js";
import { normalizeDomain, normalizeTitle } from "../core/normalize.js";
import { formatRelativeTime, h, icon } from "./icons.js";
import { openConfirmDeleteDialog, openMergeDialog, openMovieRematchDialog, openRematchDialog } from "./dialogs.js";

function getSeasonStructure(show) {
  const seasonsMap = new Map();

  for (const [key, meta] of Object.entries(show.episodeCatalog || {})) {
    const [s, e] = key.split(":").map(Number);
    if (!seasonsMap.has(s)) seasonsMap.set(s, new Map());
    seasonsMap.get(s).set(e, { episode: e, name: meta.name || "" });
  }

  for (const ep of Object.values(show.episodes || {})) {
    if (!seasonsMap.has(ep.season)) seasonsMap.set(ep.season, new Map());
    if (!seasonsMap.get(ep.season).has(ep.episode)) {
      seasonsMap.get(ep.season).set(ep.episode, { episode: ep.episode, name: ep.name || "" });
    }
    if (Object.keys(show.episodeCatalog || {}).length === 0) {
      for (let i = 1; i <= ep.episode + 2; i++) {
        if (!seasonsMap.get(ep.season).has(i)) {
          seasonsMap.get(ep.season).set(i, { episode: i, name: "" });
        }
      }
    }
  }

  if (seasonsMap.size === 0) {
    const s1 = new Map();
    for (let i = 1; i <= 10; i++) s1.set(i, { episode: i, name: "" });
    seasonsMap.set(1, s1);
  }

  return Array.from(seasonsMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([season, epMap]) => ({
      season,
      episodes: Array.from(epMap.values()).sort((a, b) => a.episode - b.episode)
    }));
}

function nextCycleStatus(currentStatus) {
  if (!currentStatus) return "watching";
  if (currentStatus === "watching") return "completed";
  return "unwatched";
}

export function buildShowCard(show, allShows, ctx) {
  const { uiState, sendMsg, refreshData, setBanner, render } = ctx;
  const stats = getShowStats(show);
  const cur = show.currentEpisode;
  const curEpRec = cur ? show.episodes?.[episodeKey(cur.season, cur.episode)] : null;
  const curStatus = curEpRec?.status || "watching";
  const isExpanded = uiState.expandedShows.has(show.canonicalId);

  const initials = (show.title || "?")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || "")
    .join("");

  const posterWrap = h("div", { className: "poster-wrap" });
  if (show.posterUrl) {
    const img = h("img", {
      src: show.posterUrl,
      alt: "",
      className: "poster-img",
      loading: "lazy",
      referrerpolicy: "no-referrer"
    });
    img.addEventListener("error", () => {
      posterWrap.replaceChildren(h("span", { className: "poster-fallback" }, initials));
    });
    posterWrap.appendChild(img);
  } else {
    posterWrap.appendChild(h("span", { className: "poster-fallback" }, initials));
  }

  const toggleExpand = () => {
    if (isExpanded) uiState.expandedShows.delete(show.canonicalId);
    else uiState.expandedShows.add(show.canonicalId);
    render();
  };

  const statusBadge =
    curStatus === "completed" || stats.isFinished
      ? h("span", { className: "badge badge-completed" }, stats.isFinished ? "Tamamland\u0131" : "Bitirildi")
      : h("span", { className: "badge badge-watching" }, "\u0130zleniyor");

  const epLine = cur
    ? h(
        "div",
        { className: "show-episode-line" },
        h("span", { className: "ep-code" }, formatEpisodeCode(cur.season, cur.episode)),
        h("span", {}, formatEpisodeLabelTr(cur.season, cur.episode)),
        curEpRec?.name ? h("span", { className: "brand-sub" }, `\u2014 ${curEpRec.name}`) : null
      )
    : h("div", { className: "show-episode-line" }, "Hen\u00fcz b\u00f6l\u00fcm kayd\u0131 yok");

  const metaItems = [];
  if (show.domainsSeen?.length) {
    metaItems.push(h("span", {}, show.domainsSeen.join(", ")));
  }
  if (show.lastWatchedAt) {
    metaItems.push(h("span", {}, formatRelativeTime(show.lastWatchedAt)));
  }
  if (!show.tvmazeId) {
    metaItems.push(h("span", { className: "badge badge-neutral" }, "Yerel"));
  }

  const progressBlock =
    stats.totalKnown > 0
      ? h(
          "div",
          { className: "progress-row" },
          h(
            "div",
            { className: "progress-track", "aria-hidden": "true" },
            h("div", { className: "progress-fill", style: `width:${stats.progressPct}%` })
          ),
          h("span", { className: "progress-label" }, `${stats.completedCount}/${stats.totalKnown} b\u00f6l\u00fcm`)
        )
      : h("div", { className: "progress-label" }, `${stats.completedCount} b\u00f6l\u00fcm bitirildi`);

  const actionRow = h(
    "div",
    { className: "show-actions" },
    show.lastUrl
      ? h(
          "button",
          {
            type: "button",
            className: "btn btn-primary btn-sm",
            onClick: async () => {
              await chrome.tabs.create({ url: show.lastUrl, active: true });
            }
          },
          icon("external", 13),
          "Devam Et"
        )
      : null,
    cur && curStatus === "watching"
      ? h(
          "button",
          {
            type: "button",
            className: "btn btn-success btn-sm",
            onClick: async () => {
              await sendMsg({
                type: "MARK_EPISODE_STATUS",
                canonicalId: show.canonicalId,
                season: cur.season,
                episode: cur.episode,
                status: "completed"
              });
              await refreshData();
            }
          },
          icon("check", 13),
          "Bitir"
        )
      : null,
    h(
      "button",
      {
        type: "button",
        className: "btn btn-sm",
        onClick: async () => {
          await sendMsg({ type: "ADVANCE_NEXT_EPISODE", canonicalId: show.canonicalId });
          await refreshData();
        }
      },
      icon("plus", 13),
      "Sonraki"
    ),
    cur && ctx.openChatFor
      ? h(
          "button",
          {
            type: "button",
            className: "btn btn-sm",
            title: `${formatEpisodeCode(cur.season, cur.episode)} b\u00f6l\u00fcm sohbetini a\u00e7`,
            onClick: () => ctx.openChatFor(show.canonicalId, show.title, cur.season, cur.episode)
          },
          icon("chat", 13),
          "Sohbet"
        )
      : null,
    h(
      "button",
      {
        type: "button",
        className: "btn btn-ghost btn-sm",
        "aria-expanded": String(isExpanded),
        style: "margin-inline-start:auto;",
        onClick: toggleExpand
      },
      "B\u00f6l\u00fcmler",
      icon("chevron", 13)
    )
  );

  let drawer = null;
  if (isExpanded) {
    const seasons = getSeasonStructure(show);
    const defaultSeason = cur?.season || seasons[0]?.season || 1;
    const activeSeasonNum = uiState.selectedSeasons.get(show.canonicalId) || defaultSeason;
    const activeSeasonObj = seasons.find((s) => s.season === activeSeasonNum) || seasons[0];

    const seasonTabs = h(
      "div",
      { className: "season-tabs" },
      ...seasons.map((sObj) =>
        h(
          "button",
          {
            type: "button",
            className: "season-tab",
            "aria-pressed": String(sObj.season === activeSeasonObj.season),
            onClick: () => {
              uiState.selectedSeasons.set(show.canonicalId, sObj.season);
              render();
            }
          },
          `${sObj.season}. Sezon`
        )
      )
    );

    const isMarkUpToMode = uiState.markUpToModeShows.has(show.canonicalId);
    const priorCount = cur ? countUncompletedPriorEpisodes(show, cur.season, cur.episode) : 0;

    const bulkRow = h(
      "div",
      { className: "drawer-bulk-row" },
      cur && priorCount > 0
        ? h(
            "button",
            {
              type: "button",
              className: "btn btn-success btn-sm",
              onClick: async () => {
                const res = await sendMsg({
                  type: "MARK_PRIOR_COMPLETED",
                  canonicalId: show.canonicalId,
                  season: cur.season,
                  episode: cur.episode,
                  includeTarget: false
                });
                if (res.changed) {
                  setBanner(
                    `${formatEpisodeCode(cur.season, cur.episode)} \u00f6ncesi ${res.completedCount} b\u00f6l\u00fcm bitirildi i\u015faretlendi.`,
                    "success"
                  );
                }
                await refreshData();
              }
            },
            icon("check", 13),
            `${formatEpisodeCode(cur.season, cur.episode)} \u00d6ncesini Bitir (${priorCount})`
          )
        : null,
      h(
        "button",
        {
          type: "button",
          className: "btn btn-sm",
          "aria-pressed": String(isMarkUpToMode),
          title: "Etkinle\u015ftirip herhangi bir b\u00f6l\u00fcme t\u0131klayarak o b\u00f6l\u00fcme kadar t\u00fcm\u00fcn\u00fc bitirildi say\u0131n",
          onClick: () => {
            if (isMarkUpToMode) uiState.markUpToModeShows.delete(show.canonicalId);
            else uiState.markUpToModeShows.add(show.canonicalId);
            render();
          }
        },
        isMarkUpToMode ? "B\u00f6l\u00fcm Se\u00e7in..." : "Buraya Kadar Bitir"
      )
    );

    const grid = h(
      "div",
      { className: "episode-grid" },
      ...activeSeasonObj.episodes.map((epItem) => {
        const key = episodeKey(activeSeasonObj.season, epItem.episode);
        const rec = show.episodes?.[key];
        const st = rec?.status || "";
        const label = epItem.name
          ? `${activeSeasonObj.season}. Sezon ${epItem.episode}. B\u00f6l\u00fcm: ${epItem.name}`
          : `${activeSeasonObj.season}. Sezon ${epItem.episode}. B\u00f6l\u00fcm`;
        return h(
          "button",
          {
            type: "button",
            className: "ep-cell",
            title: isMarkUpToMode
              ? `${label} (T\u0131kla: buraya kadar t\u00fcm b\u00f6l\u00fcmleri bitirildi say)`
              : `${label} (Shift+T\u0131kla: buraya kadar bitirildi say)`,
            "aria-label": `${label} (${st === "completed" ? "bitirildi" : st === "watching" ? "izleniyor" : "izlenmedi"})`,
            dataset: { status: st },
            onClick: async (e) => {
              if (isMarkUpToMode || e.shiftKey) {
                uiState.markUpToModeShows.delete(show.canonicalId);
                const res = await sendMsg({
                  type: "MARK_PRIOR_COMPLETED",
                  canonicalId: show.canonicalId,
                  season: activeSeasonObj.season,
                  episode: epItem.episode,
                  includeTarget: true
                });
                if (res.changed) {
                  setBanner(
                    `${formatEpisodeCode(activeSeasonObj.season, epItem.episode)} dahil ${res.completedCount} b\u00f6l\u00fcm bitirildi i\u015faretlendi.`,
                    "success"
                  );
                }
                await refreshData();
                return;
              }
              await sendMsg({
                type: "MARK_EPISODE_STATUS",
                canonicalId: show.canonicalId,
                season: activeSeasonObj.season,
                episode: epItem.episode,
                status: nextCycleStatus(st)
              });
              await refreshData();
            }
          },
          `B${epItem.episode}`
        );
      })
    );

    const otherShows = allShows.filter((s) => s.canonicalId !== show.canonicalId);

    drawer = h(
      "div",
      { className: "drawer" },
      seasonTabs,
      bulkRow,
      grid,
      h(
        "div",
        { className: "drawer-legend" },
        h(
          "span",
          {},
          isMarkUpToMode
            ? "Bir b\u00f6l\u00fcme t\u0131kla: 1. b\u00f6l\u00fcmden se\u00e7ti\u011fin yere kadar tamam\u0131 bitirildi say\u0131l\u0131r"
            : "T\u0131kla: \u0130zleniyor \u2192 Bitirildi \u2192 Temizle \u00b7 Shift+T\u0131kla: Buraya kadar bitir"
        )
      ),
      h(
        "div",
        { className: "drawer-tools" },
        h(
          "button",
          {
            type: "button",
            className: "btn btn-sm",
            onClick: () => {
              openRematchDialog({
                show,
                onSearch: async (q) => {
                  const res = await sendMsg({ type: "SEARCH_TVMAZE", query: q });
                  return res.results || [];
                },
                onSelect: async (tvmazeId) => {
                  const res = await sendMsg({
                    type: "REMATCH_SHOW",
                    oldCanonicalId: show.canonicalId,
                    tvmazeId
                  });
                  uiState.expandedShows.delete(show.canonicalId);
                  if (res.canonicalId) uiState.expandedShows.add(res.canonicalId);
                  setBanner(
                    res.merged
                      ? "Dizi mevcut TVMaze kayd\u0131yla otomatik birle\u015ftirildi."
                      : "Dizi TVMaze ile e\u015fle\u015ftirildi.",
                    "success"
                  );
                  await refreshData();
                }
              });
            }
          },
          "TVMaze E\u015fle\u015ftir"
        ),
        otherShows.length > 0
          ? h(
              "button",
              {
                type: "button",
                className: "btn btn-sm",
                onClick: () => {
                  openMergeDialog({
                    sourceShow: show,
                    otherShows,
                    onConfirm: async (targetId) => {
                      await sendMsg({
                        type: "MERGE_SHOWS",
                        sourceId: show.canonicalId,
                        targetId
                      });
                      uiState.expandedShows.delete(show.canonicalId);
                      setBanner("Diziler tek kay\u0131t alt\u0131nda birle\u015ftirildi.", "success");
                      await refreshData();
                    }
                  });
                }
              },
              "Birle\u015ftir"
            )
          : null,
        h(
          "button",
          {
            type: "button",
            className: "btn btn-danger btn-sm",
            style: "margin-inline-start:auto;",
            onClick: async () => {
              const confirmed = await openConfirmDeleteDialog(show.title);
              if (!confirmed) return;
              await sendMsg({ type: "DELETE_SHOW", canonicalId: show.canonicalId });
              uiState.expandedShows.delete(show.canonicalId);
              setBanner(`"${show.title}" silindi.`, "info");
              await refreshData();
            }
          },
          "Sil"
        )
      )
    );
  }

  return h(
    "article",
    { className: "show-card" },
    h(
      "div",
      { className: "show-main" },
      posterWrap,
      h(
        "div",
        { className: "show-body" },
        h(
          "div",
          { className: "show-head" },
          h("button", { type: "button", className: "show-title-btn", onClick: toggleExpand }, show.title),
          statusBadge
        ),
        epLine,
        progressBlock,
        h("div", { className: "show-meta-row" }, ...metaItems)
      )
    ),
    actionRow,
    drawer
  );
}

export function buildSitesView(ctx) {
  const { uiState, sendMsg, refreshData, setBanner, render } = ctx;
  const sites = uiState.data.sites || [];
  const shows = Object.values(uiState.data.shows || {});
  const movies = Object.values(uiState.data.movies || {});

  const domainInput = h("input", {
    type: "text",
    id: "site-domain-input",
    name: "domain",
    className: "input",
    placeholder: "dizibox.tv veya tam adres yap\u0131\u015ft\u0131r\u0131n",
    autocorrect: "off",
    autocapitalize: "none",
    spellcheck: "false",
    enterkeyhint: "done",
    required: true,
    "aria-describedby": "site-domain-hint site-domain-error"
  });
  const errorEl = h("div", {
    id: "site-domain-error",
    className: "field-error",
    role: "alert",
    "aria-live": "polite"
  });

  const validateInput = () => {
    const val = domainInput.value.trim();
    if (!val) {
      domainInput.setAttribute("aria-invalid", "true");
      errorEl.textContent = "L\u00fctfen bir site adresi girin.";
      return null;
    }
    const norm = normalizeDomain(val);
    if (!norm) {
      domainInput.setAttribute("aria-invalid", "true");
      errorEl.textContent = "Ge\u00e7erli bir alan ad\u0131 girin (\u00f6rn. dizipal.com).";
      return null;
    }
    domainInput.removeAttribute("aria-invalid");
    errorEl.textContent = "";
    return norm;
  };

  domainInput.addEventListener("input", () => {
    if (errorEl.textContent) {
      domainInput.removeAttribute("aria-invalid");
      errorEl.textContent = "";
    }
  });
  domainInput.addEventListener("blur", () => {
    if (domainInput.value.trim()) validateInput();
  });

  const form = h(
    "form",
    {
      className: "site-form",
      novalidate: true,
      onSubmit: async (e) => {
        e.preventDefault();
        const domain = validateInput();
        if (!domain) {
          domainInput.focus();
          return;
        }
        try {
          await sendMsg({ type: "ADD_SITE_WITH_PERMISSION", domain });
          domainInput.value = "";
          setBanner(`${domain} takip listesine eklendi.`, "success");
          await refreshData();
        } catch (err) {
          errorEl.textContent = err?.message || "Site eklenemedi.";
        }
      }
    },
    h("label", { className: "field-label", for: "site-domain-input" }, "Takip Edilecek Site Ekle"),
    h(
      "div",
      { className: "field-row" },
      domainInput,
      h("button", { type: "submit", className: "btn btn-primary" }, "Ekle")
    ),
    h(
      "div",
      { id: "site-domain-hint", className: "field-hint" },
      "Alt alan adlar\u0131 (www, m vb.) otomatik kapsan\u0131r. \u0130zin yaln\u0131zca ekledi\u011finiz siteler i\u00e7in istenir."
    ),
    errorEl
  );

  const list = h("div", { className: "site-list" });
  if (sites.length === 0) {
    list.appendChild(
      h(
        "div",
        { className: "empty-state" },
        h("h2", { className: "empty-title" }, "Takip edilen site yok"),
        h(
          "p",
          { className: "empty-text" },
          "Yukar\u0131dan alan ad\u0131 yazarak veya dizi izledi\u011finiz sekmede \u00fcstteki butona t\u0131klayarak ekleyin."
        )
      )
    );
  } else {
    for (const site of sites) {
      const showCount = shows.filter((s) => (s.domainsSeen || []).includes(site.domain)).length;
      const movieCount = movies.filter((m) => (m.domainsSeen || []).includes(site.domain)).length;
      const countText =
        movieCount > 0 ? `${showCount} dizi, ${movieCount} film` : `${showCount} dizi`;
      const isEditingSel = uiState.editingSelectorDomain === site.domain;

      const checkbox = h("input", {
        type: "checkbox",
        id: `site-toggle-${site.domain}`,
        checked: Boolean(site.enabled),
        onChange: async (e) => {
          await sendMsg({ type: "TOGGLE_SITE", domain: site.domain, enabled: e.target.checked });
          await refreshData();
        }
      });

      const selectorRow = isEditingSel
        ? (() => {
            const selInput = h("input", {
              type: "text",
              className: "input",
              value: site.customSelector || "",
              placeholder: "\u00d6zel CSS se\u00e7ici (\u00f6rn. .player-header h1)",
              autocorrect: "off",
              spellcheck: "false"
            });
            return h(
              "form",
              {
                className: "site-selector-row",
                onSubmit: async (e) => {
                  e.preventDefault();
                  await sendMsg({
                    type: "UPDATE_SITE_SELECTOR",
                    domain: site.domain,
                    customSelector: selInput.value
                  });
                  uiState.editingSelectorDomain = null;
                  setBanner(`${site.domain} se\u00e7icisi kaydedildi.`, "success");
                  await refreshData();
                }
              },
              selInput,
              h("button", { type: "submit", className: "btn btn-primary btn-sm" }, "Kaydet")
            );
          })()
        : null;

      list.appendChild(
        h(
          "div",
          { className: "site-row" },
          h(
            "div",
            { className: "site-row-top" },
            h(
              "label",
              { className: "site-check", for: `site-toggle-${site.domain}` },
              checkbox,
              h(
                "div",
                { style: "min-width:0;" },
                h("div", { className: "site-domain", title: site.domain }, site.domain),
                h(
                  "div",
                  { className: "field-hint" },
                  `${countText}${site.customSelector ? " \u2014 \u00f6zel se\u00e7ici" : ""}`
                )
              )
            ),
            h(
              "div",
              { className: "site-row-actions" },
              !site.hasPermission
                ? h(
                    "button",
                    {
                      type: "button",
                      className: "btn btn-primary btn-sm",
                      onClick: async () => {
                        await sendMsg({ type: "REQUEST_SITE_PERMISSION", domain: site.domain });
                        await refreshData();
                      }
                    },
                    "\u0130zin Ver"
                  )
                : null,
              h(
                "button",
                {
                  type: "button",
                  className: "btn btn-ghost btn-sm",
                  onClick: () => {
                    uiState.editingSelectorDomain = isEditingSel ? null : site.domain;
                    render();
                  }
                },
                "Se\u00e7ici"
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "btn btn-danger btn-sm",
                  onClick: async () => {
                    await sendMsg({
                      type: "REMOVE_SITE",
                      domain: site.domain,
                      revokePermission: true
                    });
                    setBanner(`${site.domain} listeden kald\u0131r\u0131ld\u0131.`, "info");
                    await refreshData();
                  }
                },
                "Kald\u0131r"
              )
            )
          ),
          selectorRow
        )
      );
    }
  }

  return h("section", { "aria-label": "Takip edilen siteler" }, form, list);
}

function describeHistoryItem(item) {
  if (item.mediaType === "movie") {
    const yearTag = item.year ? ` (${item.year})` : "";
    if (item.type === "movie_started") return `Film${yearTag} izlemeye ba\u015fland\u0131`;
    if (item.type === "movie_completed") return `Film${yearTag} bitirildi i\u015faretlendi`;
    if (item.type === "movie_watching") return `Film${yearTag} tekrar izleniyor i\u015faretlendi`;
    return `Film${yearTag}`;
  }
  const code = formatEpisodeCode(item.season, item.episode);
  if (item.type === "episode_advanced" && item.autoCompleted?.length) {
    const prev = item.autoCompleted[item.autoCompleted.length - 1];
    const prevCode = formatEpisodeCode(prev.season, prev.episode);
    return item.autoCompleted.length === 1
      ? `${prevCode} otomatik bitirildi \u2192 ${code} ba\u015fland\u0131`
      : `${item.autoCompleted.length} \u00f6nceki b\u00f6l\u00fcm bitirildi \u2192 ${code} ba\u015fland\u0131`;
  }
  if (item.type === "episode_started") return `${code} izlemeye ba\u015fland\u0131`;
  if (item.type === "manual_completed") return `${code} elle bitirildi i\u015faretlendi`;
  if (item.type === "manual_watching") return `${code} elle izleniyor i\u015faretlendi`;
  if (item.type === "manual_cleared") return `${code} kayd\u0131 temizlendi`;
  if (item.type === "bulk_completed_prior") {
    return item.includeTarget
      ? `${code} dahil ${item.completedCount || item.autoCompleted?.length || 0} b\u00f6l\u00fcm bitirildi i\u015faretlendi`
      : `${code} \u00f6ncesi ${item.completedCount || item.autoCompleted?.length || 0} b\u00f6l\u00fcm bitirildi i\u015faretlendi`;
  }
  if (item.type === "shows_merged") return `"${item.mergedFromTitle || ""}" kayd\u0131yla birle\u015ftirildi`;
  return code;
}

export function buildHistoryView(ctx) {
  const { uiState, sendMsg, refreshData, setBanner } = ctx;
  const items = uiState.data.history || [];
  if (items.length === 0) {
    return h(
      "div",
      { className: "empty-state" },
      h("h2", { className: "empty-title" }, "Hen\u00fcz ge\u00e7mi\u015f kayd\u0131 yok"),
      h("p", { className: "empty-text" }, "Otomatik b\u00f6l\u00fcm ge\u00e7i\u015fleriniz burada kronolojik olarak listelenir.")
    );
  }

  return h(
    "div",
    { className: "history-list" },
    ...items.map((item) => {
      const sourceText =
        item.domain && item.domain !== "manual" ? item.domain : "Elle g\u00fcncelleme";
      return h(
        "div",
        { className: "history-item" },
        h(
          "div",
          { className: "history-body" },
          h("div", { className: "history-title" }, item.showTitle),
          h("div", { className: "history-desc" }, describeHistoryItem(item)),
          h(
            "div",
            { className: "field-hint", style: "margin-top:3px;" },
            `${sourceText} \u2014 ${formatRelativeTime(item.timestamp)}`
          )
        ),
        item.undoSnapshot
          ? h(
              "button",
              {
                type: "button",
                className: "btn btn-sm",
                title: "Bu i\u015flemi geri al",
                onClick: async () => {
                  const res = await sendMsg({ type: "UNDO_HISTORY", historyId: item.id });
                  if (res.undone) {
                    setBanner("\u0130\u015flem geri al\u0131nd\u0131.", "success");
                    await refreshData();
                  }
                }
              },
              icon("undo", 13),
              "Geri Al"
            )
          : null
      );
    })
  );
}

export function filterShows(shows, uiState) {
  const q = normalizeTitle(uiState.searchQuery);
  return shows.filter((show) => {
    const stats = getShowStats(show);
    const curEp = show.currentEpisode
      ? show.episodes?.[episodeKey(show.currentEpisode.season, show.currentEpisode.episode)]
      : null;

    if (uiState.filter === "watching") {
      if (stats.isFinished || (curEp && curEp.status !== "watching" && stats.watchingCount === 0)) {
        return false;
      }
    } else if (uiState.filter === "completed") {
      if (!stats.isFinished && !(curEp && curEp.status === "completed" && stats.watchingCount === 0)) {
        return false;
      }
    }

    if (!q) return true;
    const hay = [show.title, ...(show.aliases || []), ...(show.domainsSeen || [])]
      .map(normalizeTitle)
      .join(" ");
    return hay.includes(q);
  });
}

export function filterMovies(movies, uiState) {
  const q = normalizeTitle(uiState.movieSearchQuery || "");
  const filter = uiState.movieFilter || "all";
  return movies.filter((movie) => {
    const st = movie.status || "watching";
    if (filter === "watching" && st !== "watching") return false;
    if (filter === "completed" && st !== "completed") return false;
    if (!q) return true;
    const hay = [
      movie.title,
      movie.director || "",
      movie.year ? String(movie.year) : "",
      ...(movie.genres || []),
      ...(movie.aliases || []),
      ...(movie.domainsSeen || [])
    ]
      .map(normalizeTitle)
      .join(" ");
    return hay.includes(q);
  });
}

export function buildMovieCard(movie, ctx) {
  const { sendMsg, refreshData, setBanner } = ctx;
  const isCompleted = movie.status === "completed";

  const initials = (movie.title || "?")
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || "")
    .join("");

  const posterWrap = h("div", { className: "poster-wrap" });
  if (movie.posterUrl) {
    const img = h("img", {
      src: movie.posterUrl,
      alt: "",
      className: "poster-img",
      loading: "lazy",
      referrerpolicy: "no-referrer"
    });
    img.addEventListener("error", () => {
      posterWrap.replaceChildren(h("span", { className: "poster-fallback" }, initials));
    });
    posterWrap.appendChild(img);
  } else {
    posterWrap.appendChild(h("span", { className: "poster-fallback" }, initials));
  }

  const statusBadge = isCompleted
    ? h("span", { className: "badge badge-completed" }, "Bitirildi")
    : h("span", { className: "badge badge-watching" }, "\u0130zleniyor");

  const detailParts = [];
  if (movie.year) detailParts.push(String(movie.year));
  if (movie.runtimeMinutes) detailParts.push(`${movie.runtimeMinutes} dk`);
  if (movie.genres?.length) detailParts.push(movie.genres[0]);
  if (movie.director) detailParts.push(movie.director);

  const infoLine = h(
    "div",
    { className: "show-episode-line" },
    h("span", { className: "ep-code" }, "F\u0130LM"),
    h("span", {}, detailParts.length ? detailParts.join(" \u00b7 ") : "Film")
  );

  const metaItems = [];
  if (movie.domainsSeen?.length) {
    metaItems.push(h("span", {}, movie.domainsSeen.join(", ")));
  }
  if (movie.lastWatchedAt) {
    metaItems.push(h("span", {}, formatRelativeTime(movie.lastWatchedAt)));
  }
  if (!movie.itunesId) {
    metaItems.push(h("span", { className: "badge badge-neutral" }, "Yerel"));
  }

  const actionRow = h(
    "div",
    { className: "show-actions" },
    movie.lastUrl
      ? h(
          "button",
          {
            type: "button",
            className: "btn btn-primary btn-sm",
            onClick: async () => {
              await chrome.tabs.create({ url: movie.lastUrl, active: true });
            }
          },
          icon("external", 13),
          isCompleted ? "Tekrar A\u00e7" : "Devam Et"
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
            canonicalId: movie.canonicalId,
            status: isCompleted ? "watching" : "completed"
          });
          await refreshData();
        }
      },
      icon(isCompleted ? "play" : "check", 13),
      isCompleted ? "\u0130zleniyor Yap" : "Bitir"
    ),
    ctx.openChatFor
      ? h(
          "button",
          {
            type: "button",
            className: "btn btn-sm",
            title: `${movie.title} film sohbetini a\u00e7`,
            onClick: () => ctx.openChatFor(movie.canonicalId, movie.title, 1, 1, true)
          },
          icon("chat", 13),
          "Sohbet"
        )
      : null,
    h(
      "button",
      {
        type: "button",
        className: "btn btn-ghost btn-sm",
        title: "Film bilgilerini e\u015fle\u015ftir",
        onClick: () => {
          openMovieRematchDialog({
            movie,
            onSearch: async (q) => {
              const res = await sendMsg({ type: "SEARCH_MOVIES", query: q });
              return res.results || [];
            },
            onSelect: async (itunesId) => {
              const res = await sendMsg({
                type: "REMATCH_MOVIE",
                oldCanonicalId: movie.canonicalId,
                itunesId
              });
              setBanner(
                res.merged
                  ? "Film mevcut kay\u0131tla otomatik birle\u015ftirildi."
                  : "Film bilgileri e\u015fle\u015ftirildi.",
                "success"
              );
              await refreshData();
            }
          });
        }
      },
      "E\u015fle\u015ftir"
    ),
    h(
      "button",
      {
        type: "button",
        className: "btn btn-danger btn-sm",
        style: "margin-inline-start:auto;",
        title: "Filmi sil",
        onClick: async () => {
          const confirmed = await openConfirmDeleteDialog(movie.title, "movie");
          if (!confirmed) return;
          await sendMsg({ type: "DELETE_MOVIE", canonicalId: movie.canonicalId });
          setBanner(`"${movie.title}" silindi.`, "info");
          await refreshData();
        }
      },
      icon("trash", 13)
    )
  );

  return h(
    "article",
    { className: "show-card" },
    h(
      "div",
      { className: "show-main" },
      posterWrap,
      h(
        "div",
        { className: "show-body" },
        h(
          "div",
          { className: "show-head" },
          h("div", { className: "show-title-btn", style: "cursor:default;" }, movie.title),
          statusBadge
        ),
        infoLine,
        h("div", { className: "show-meta-row" }, ...metaItems)
      )
    ),
    actionRow
  );
}