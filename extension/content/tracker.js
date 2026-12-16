/**
 * Epmark Content Script — injected dynamically ONLY on user-tracked sites.
 * Lightweight DOM/JSON-LD/Meta/SPA scraper + isolated Shadow DOM notification toast.
 */
(() => {
  if (window.__EPMARK_TRACKER_LOADED__) return;
  window.__EPMARK_TRACKER_LOADED__ = true;

  let lastFingerprint = "";
  let customSelector = "";
  let scrapeTimer = null;
  let toastDismissTimer = null;

  function safeText(el) {
    if (!el) return "";
    return (el.textContent || "").replace(/\s+/g, " ").trim();
  }

  function collectJsonLd() {
    const blocks = [];
    const scripts = document.querySelectorAll('script[type="application/ld+json"]');
    const limit = Math.min(scripts.length, 6);
    for (let i = 0; i < limit; i++) {
      const raw = scripts[i].textContent;
      if (!raw || raw.length > 100000) continue;
      try {
        blocks.push(JSON.parse(raw));
      } catch {
        // Ignore malformed JSON-LD on host pages
      }
    }
    return blocks;
  }

  function collectBreadcrumbs() {
    const selectors = [
      'nav[aria-label*="breadcrumb" i] a, nav[aria-label*="breadcrumb" i] li, nav[aria-label*="breadcrumb" i] span',
      '[itemtype*="BreadcrumbList"] [itemprop="name"]',
      ".breadcrumb a, .breadcrumb li, .breadcrumbs a, .breadcrumbs li"
    ];
    const items = [];
    const seen = new Set();
    for (const sel of selectors) {
      const nodes = document.querySelectorAll(sel);
      if (nodes.length === 0) continue;
      for (const node of nodes) {
        const txt = safeText(node);
        if (!txt || txt.length > 120 || seen.has(txt)) continue;
        seen.add(txt);
        items.push(txt);
        if (items.length >= 10) break;
      }
      if (items.length > 0) break;
    }
    return items;
  }

  function collectHeadings() {
    const selectors = [
      '[data-uia="video-title"]',
      '[class*="video-title" i]',
      '[class*="episode-title" i]',
      '[class*="player-title" i]',
      "h1",
      "h2"
    ];
    const out = [];
    const seen = new Set();
    for (const sel of selectors) {
      const nodes = document.querySelectorAll(sel);
      for (const node of nodes) {
        const txt = safeText(node);
        if (!txt || txt.length > 160 || seen.has(txt)) continue;
        seen.add(txt);
        out.push(txt);
        if (out.length >= 10) return out;
      }
    }
    return out;
  }

  function collectActiveEpisodeText() {
    const selectors = [
      '[aria-current="page"]',
      '[class*="episode" i].active',
      '[class*="bolum" i].active',
      '[class*="ep-" i].active',
      '[class*="episode" i][aria-selected="true"]'
    ];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      const txt = safeText(el);
      if (txt && txt.length <= 140) return txt;
    }
    return "";
  }

  function collectHasVideoPlayer() {
    if (document.querySelector("video")) return true;
    const iframes = document.querySelectorAll("iframe");
    for (const frame of iframes) {
      if (frame.hasAttribute("allowfullscreen") || frame.hasAttribute("webkitallowfullscreen")) {
        return true;
      }
      const meta = `${frame.id || ""} ${frame.className || ""} ${frame.getAttribute("src") || ""}`;
      if (/(?:player|embed|video|stream|watch|vidmoly|ok\.ru|sibnet|moly|close|filemoon|streamtape|voe)/i.test(meta)) {
        return true;
      }
    }
    return Boolean(
      document.querySelector('[class*="video-player" i], [class*="movie-player" i], [id*="video-player" i], [data-uia="player"]')
    );
  }

  function collectSignals() {
    const ogTitle =
      document.querySelector('meta[property="og:title"]')?.getAttribute("content") ||
      document.querySelector('meta[name="twitter:title"]')?.getAttribute("content") ||
      "";
    const ogSiteName =
      document.querySelector('meta[property="og:site_name"]')?.getAttribute("content") || "";
    const ogType =
      document.querySelector('meta[property="og:type"]')?.getAttribute("content") || "";
    const ogImage =
      document.querySelector('meta[property="og:image"]')?.getAttribute("content") ||
      document.querySelector('meta[name="twitter:image"]')?.getAttribute("content") ||
      "";
    const h1 = safeText(document.querySelector("h1"));

    let customSelectorText = "";
    if (customSelector) {
      try {
        customSelectorText = safeText(document.querySelector(customSelector));
      } catch {
        customSelectorText = "";
      }
    }

    return {
      url: location.href,
      title: document.title || "",
      ogTitle: ogTitle.trim(),
      ogSiteName: ogSiteName.trim(),
      ogType: ogType.trim(),
      ogImage: ogImage.trim(),
      hasVideoPlayer: collectHasVideoPlayer(),
      h1,
      headings: collectHeadings(),
      breadcrumbs: collectBreadcrumbs(),
      jsonLd: collectJsonLd(),
      activeEpisodeText: collectActiveEpisodeText(),
      customSelectorText
    };
  }

  function formatEpCode(season, episode) {
    return `S${String(season).padStart(2, "0")}E${String(episode).padStart(2, "0")}`;
  }

  function showShadowToast({
    title,
    subtitle,
    badge,
    historyId = null,
    markPriorAction = null,
    completeMovieAction = null
  }) {
    const hostId = "epmark-toast-host";
    let host = document.getElementById(hostId);
    if (!host) {
      host = document.createElement("div");
      host.id = hostId;
      host.style.cssText =
        "position:fixed;right:18px;bottom:18px;z-index:2147483647;pointer-events:none;font-size:16px;";
      document.documentElement.appendChild(host);
    }

    const shadow = host.shadowRoot || host.attachShadow({ mode: "open" });
    if (toastDismissTimer) {
      clearTimeout(toastDismissTimer);
      toastDismissTimer = null;
    }

    const wrapper = document.createElement("div");
    wrapper.setAttribute("role", "region");
    wrapper.setAttribute("aria-label", "Epmark bildirimleri");

    const style = document.createElement("style");
    style.textContent = `
      :host { all: initial; }
      .toast {
        pointer-events: auto;
        font-family: ui-sans-serif, system-ui, -apple-system, sans-serif;
        display: flex;
        align-items: flex-start;
        gap: 11px;
        min-width: 268px;
        max-width: 348px;
        padding: 12px 14px;
        border-radius: 14px;
        background: oklch(15% 0.014 40 / 0.97);
        color: oklch(94% 0.02 80);
        border: 1px solid oklch(96% 0.01 80 / 0.14);
        box-shadow: 0 20px 44px -16px oklch(4% 0.01 40 / 0.72);
        opacity: 0;
        transform: translateY(8px);
        transition: opacity 200ms cubic-bezier(0.22, 1, 0.36, 1), transform 200ms cubic-bezier(0.22, 1, 0.36, 1);
      }
      .toast.visible {
        opacity: 1;
        transform: translateY(0);
      }
      @media (prefers-reduced-motion: reduce) {
        .toast { transition: none; transform: none; }
      }
      .mark {
        flex: 0 0 auto;
        width: 28px;
        height: 28px;
        border-radius: 8px;
        background: oklch(70% 0.2 45);
        display: grid;
        place-items: center;
        margin-top: 1px;
      }
      .body { flex: 1; min-width: 0; }
      .row {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-bottom: 2px;
      }
      .title {
        font-size: 13.5px;
        font-weight: 500;
        line-height: 1.3;
        color: oklch(94% 0.02 80);
        overflow: hidden;
        text-overflow: ellipsis;
        white-space: nowrap;
      }
      .pill {
        flex: 0 0 auto;
        font-family: ui-monospace, "Cascadia Code", Consolas, monospace;
        font-size: 11px;
        font-weight: 500;
        font-variant-numeric: tabular-nums;
        padding: 2px 7px;
        border-radius: 6px;
        background: oklch(22% 0.018 40);
        color: oklch(94% 0.02 80);
      }
      .sub {
        font-size: 12px;
        line-height: 1.4;
        color: oklch(72% 0.025 60);
      }
      .actions {
        display: flex;
        align-items: center;
        gap: 8px;
        margin-top: 8px;
      }
      button {
        font: inherit;
        font-size: 11.5px;
        font-weight: 500;
        border: 1px solid oklch(96% 0.01 80 / 0.14);
        border-radius: 999px;
        cursor: pointer;
        padding: 4px 10px;
      }
      button:focus-visible {
        outline: 2px solid oklch(76% 0.19 56);
        outline-offset: 2px;
      }
      .undo {
        background: oklch(22% 0.018 40);
        color: oklch(94% 0.02 80);
      }
      .undo:hover { background: oklch(27% 0.02 40); }
      .catchup {
        background: oklch(70% 0.2 45);
        border-color: oklch(70% 0.2 45);
        color: oklch(14% 0.02 40);
        font-weight: 600;
      }
      .catchup:hover { background: oklch(75% 0.2 45); }
      .actions { flex-wrap: wrap; }
      .close {
        flex: 0 0 auto;
        border-color: transparent;
        background: transparent;
        color: oklch(72% 0.025 60);
        padding: 2px 5px;
        font-size: 15px;
        line-height: 1;
      }
      .close:hover { color: oklch(94% 0.02 80); }
    `;

    const toast = document.createElement("div");
    toast.className = "toast";
    toast.setAttribute("aria-live", "polite");

    const mark = document.createElement("div");
    mark.className = "mark";
    mark.innerHTML =
      '<svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M3 2.5A1.5 1.5 0 0 1 4.5 1h7A1.5 1.5 0 0 1 13 2.5v12.1a.4.4 0 0 1-.66.3L8 11.2l-4.34 3.7a.4.4 0 0 1-.66-.3V2.5Z" fill="oklch(14% 0.02 40)"/></svg>';

    const body = document.createElement("div");
    body.className = "body";

    const row = document.createElement("div");
    row.className = "row";
    const titleEl = document.createElement("div");
    titleEl.className = "title";
    titleEl.textContent = title;
    row.appendChild(titleEl);

    if (badge) {
      const pill = document.createElement("span");
      pill.className = "pill";
      pill.textContent = badge;
      row.appendChild(pill);
    }

    const subEl = document.createElement("div");
    subEl.className = "sub";
    subEl.textContent = subtitle;

    body.appendChild(row);
    body.appendChild(subEl);

    const dismiss = () => {
      toast.classList.remove("visible");
      setTimeout(() => {
        if (host.shadowRoot) host.shadowRoot.replaceChildren();
      }, 220);
    };

    let activeHistoryId = historyId;
    const hasPriorAction = Boolean(markPriorAction && markPriorAction.count > 0);
    const hasMovieCompleteAction = Boolean(completeMovieAction && completeMovieAction.canonicalId);

    if (activeHistoryId || hasPriorAction || hasMovieCompleteAction) {
      const actions = document.createElement("div");
      actions.className = "actions";

      const renderUndoBtn = (targetHistoryId) => {
        const undoBtn = document.createElement("button");
        undoBtn.type = "button";
        undoBtn.className = "undo";
        undoBtn.textContent = "Geri Al";
        undoBtn.addEventListener("click", async () => {
          undoBtn.disabled = true;
          undoBtn.textContent = "Geri al\u0131n\u0131yor...";
          try {
            await chrome.runtime.sendMessage({ type: "UNDO_HISTORY", historyId: targetHistoryId });
            subEl.textContent = "\u0130\u015flem geri al\u0131nd\u0131.";
            actions.remove();
            setTimeout(dismiss, 1400);
          } catch {
            dismiss();
          }
        });
        return undoBtn;
      };

      if (hasMovieCompleteAction) {
        const completeBtn = document.createElement("button");
        completeBtn.type = "button";
        completeBtn.className = "catchup";
        completeBtn.textContent = "Bitirildi";
        completeBtn.addEventListener("click", async () => {
          completeBtn.disabled = true;
          completeBtn.textContent = "\u0130\u015faretleniyor...";
          try {
            const res = await chrome.runtime.sendMessage({
              type: "MARK_MOVIE_STATUS",
              canonicalId: completeMovieAction.canonicalId,
              status: "completed"
            });
            if (res?.ok && res.changed) {
              subEl.textContent = "Film bitirildi olarak i\u015faretlendi.";
              actions.replaceChildren();
              if (res.historyId) {
                activeHistoryId = res.historyId;
                actions.appendChild(renderUndoBtn(res.historyId));
              }
              scheduleDismiss();
            } else {
              completeBtn.remove();
            }
          } catch {
            dismiss();
          }
        });
        actions.appendChild(completeBtn);
      }

      if (hasPriorAction) {
        const priorBtn = document.createElement("button");
        priorBtn.type = "button";
        priorBtn.className = "catchup";
        priorBtn.textContent = `\u00d6ncekileri Bitir (${markPriorAction.count})`;
        priorBtn.addEventListener("click", async () => {
          priorBtn.disabled = true;
          priorBtn.textContent = "\u0130\u015faretleniyor...";
          try {
            const res = await chrome.runtime.sendMessage({
              type: "MARK_PRIOR_COMPLETED",
              canonicalId: markPriorAction.canonicalId,
              season: markPriorAction.season,
              episode: markPriorAction.episode,
              includeTarget: false
            });
            if (res?.ok && res.changed) {
              subEl.textContent = `${res.completedCount} \u00f6nceki b\u00f6l\u00fcm bitirildi i\u015faretlendi.`;
              actions.replaceChildren();
              if (res.historyId) {
                activeHistoryId = res.historyId;
                actions.appendChild(renderUndoBtn(res.historyId));
              }
              scheduleDismiss();
            } else {
              priorBtn.remove();
            }
          } catch {
            dismiss();
          }
        });
        actions.appendChild(priorBtn);
      }

      if (activeHistoryId) {
        actions.appendChild(renderUndoBtn(activeHistoryId));
      }

      body.appendChild(actions);
    }

    const closeBtn = document.createElement("button");
    closeBtn.type = "button";
    closeBtn.className = "close";
    closeBtn.setAttribute("aria-label", "Bildirimi kapat");
    closeBtn.textContent = "\u00d7";
    closeBtn.addEventListener("click", dismiss);

    toast.appendChild(mark);
    toast.appendChild(body);
    toast.appendChild(closeBtn);
    wrapper.appendChild(toast);

    shadow.replaceChildren(style, wrapper);

    requestAnimationFrame(() => {
      toast.classList.add("visible");
    });

    const dismissDelay = hasPriorAction || hasMovieCompleteAction ? 7200 : 4800;
    const scheduleDismiss = () => {
      if (toastDismissTimer) clearTimeout(toastDismissTimer);
      toastDismissTimer = setTimeout(dismiss, dismissDelay);
    };

    toast.addEventListener("mouseenter", () => {
      if (toastDismissTimer) clearTimeout(toastDismissTimer);
    });
    toast.addEventListener("mouseleave", scheduleDismiss);
    toast.addEventListener("focusin", () => {
      if (toastDismissTimer) clearTimeout(toastDismissTimer);
    });
    toast.addEventListener("focusout", scheduleDismiss);

    scheduleDismiss();
  }

  async function runScrape(force = false) {
    try {
      const signals = collectSignals();
      const fp = `${signals.url}|${signals.title}|${signals.h1}|${signals.activeEpisodeText}|${signals.customSelectorText}`;
      if (!force && fp === lastFingerprint) return;
      lastFingerprint = fp;

      const response = await chrome.runtime.sendMessage({
        type: "PAGE_SCRAPED",
        payload: signals
      });

      if (response?.ok && response.tracked && response.showToast && response.event) {
        const ev = response.event;
        if (ev.mediaType === "movie") {
          showShadowToast({
            title: ev.movieTitle || ev.showTitle,
            badge: ev.year ? `Film \u00b7 ${ev.year}` : "Film",
            subtitle: "Film izlemeye ba\u015fland\u0131 olarak i\u015faretlendi.",
            historyId: ev.historyId,
            completeMovieAction: { canonicalId: ev.canonicalId }
          });
        } else {
          const curCode = formatEpCode(ev.season, ev.episode);
          let subtitle = "Bu b\u00f6l\u00fcme ba\u015fland\u0131 olarak i\u015faretlendi.";
          if (Array.isArray(ev.autoCompleted) && ev.autoCompleted.length > 0) {
            const prev = ev.autoCompleted[ev.autoCompleted.length - 1];
            const prevCode = formatEpCode(prev.season, prev.episode);
            subtitle =
              ev.autoCompleted.length === 1
                ? `${prevCode} bitirildi \u2014 ${curCode} ba\u015fland\u0131`
                : `${ev.autoCompleted.length} \u00f6nceki b\u00f6l\u00fcm bitirildi \u2014 ${curCode} ba\u015fland\u0131`;
          }
          showShadowToast({
            title: ev.showTitle,
            badge: curCode,
            subtitle,
            historyId: ev.historyId,
            markPriorAction:
              ev.uncompletedPriorCount > 0
                ? {
                    canonicalId: ev.canonicalId,
                    season: ev.season,
                    episode: ev.episode,
                    count: ev.uncompletedPriorCount
                  }
                : null
          });
        }
      }
    } catch {
      // Extension context may reload during development
    }
  }

  function scheduleScrape(delayMs = 550, force = false) {
    if (scrapeTimer) clearTimeout(scrapeTimer);
    scrapeTimer = setTimeout(() => {
      runScrape(force);
    }, delayMs);
  }

  async function init() {
    try {
      const cfg = await chrome.runtime.sendMessage({
        type: "GET_SITE_CONFIG_FOR_TAB",
        url: location.href
      });
      if (!cfg?.ok || !cfg.tracked) return;
      customSelector = cfg.customSelector || "";
    } catch {
      return;
    }

    await runScrape(true);
    scheduleScrape(1400, false);

    const titleEl = document.querySelector("title");
    if (titleEl) {
      const titleObserver = new MutationObserver(() => scheduleScrape(650, false));
      titleObserver.observe(titleEl, { childList: true, characterData: true, subtree: true });
    }

    if (document.body) {
      let lastObservedUrl = location.href;
      const bodyObserver = new MutationObserver(() => {
        if (location.href !== lastObservedUrl) {
          lastObservedUrl = location.href;
          scheduleScrape(700, false);
        }
      });
      bodyObserver.observe(document.body, { childList: true, subtree: true });
    }

    window.addEventListener("popstate", () => scheduleScrape(550, false));
    window.addEventListener("hashchange", () => scheduleScrape(550, false));
    if (window.navigation?.addEventListener) {
      window.navigation.addEventListener("navigatesuccess", () => scheduleScrape(600, false));
    }
  }

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (message?.type === "RESCRAPE") {
      if (typeof message.customSelector === "string") {
        customSelector = message.customSelector;
      }
      scheduleScrape(250, Boolean(message.force));
      sendResponse({ ok: true });
      return false;
    }
    if (message?.type === "SHOW_INFO_TOAST") {
      showShadowToast({
        title: message.title || "Epmark",
        subtitle: message.subtitle || "",
        badge: "Epmark"
      });
      sendResponse({ ok: true });
      return false;
    }
    return false;
  });

  init();
})();