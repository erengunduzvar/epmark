/**
 * Decentralized Signed Hash-Chain + Nostr Episode Chat UI View.
 * Uses surgical DOM updates for incoming live messages and relay status
 * so typing in the composer is never interrupted.
 */

import { deriveEpisodeRoom } from "../core/chain.js";
import { EpisodeChatClient } from "../core/nostr-chat.js";
import { formatEpisodeCode } from "../core/engine.js";
import { formatRelativeTime, h, icon } from "./icons.js";

export class ChatController {
  constructor({
    sendMsg,
    getShows,
    getMovies = () => ({}),
    getActiveTab,
    getSettings = () => ({}),
    getBlockedUsers = () => ({ mutedPubkeys: [], blockedUsers: {} }),
    refreshData = async () => {},
    setBanner,
    isPopup
  }) {
    this.sendMsg = sendMsg;
    this.getShows = getShows;
    this.getMovies = getMovies;
    this.getActiveTab = getActiveTab;
    this.getSettings = getSettings;
    this.getBlockedUsers = getBlockedUsers;
    this.refreshData = refreshData;
    this.setBanner = setBanner;
    this.isPopup = isPopup;

    this.client = null;
    this.identity = null;
    this.relays = [];
    this.mutedPubkeys = new Set();
    this.blockedUsers = {};
    this.showBlockedPanel = false;
    this.revealedSpoilers = new Set();
    this.expandedBlockId = null;
    this.editingNick = false;
    this.spoilerDraft = false;
    this.isSending = false;

    // Selected episode target: { canonicalId, showTitle, season, episode }
    this.target = null;

    // Mounted DOM references for surgical live updates
    this.dom = {
      root: null,
      statusStrip: null,
      stream: null
    };
  }

  pickDefaultTarget() {
    const shows = this.getShows();
    const movies = this.getMovies();
    const activeTab = this.getActiveTab();
    const det = activeTab?.detection;

    if (det?.detected && det.mediaType === "movie" && det.canonicalId && movies[det.canonicalId]) {
      return {
        canonicalId: det.canonicalId,
        showTitle: movies[det.canonicalId].title,
        season: 1,
        episode: 1,
        isMovie: true
      };
    }

    if (det?.detected && det.canonicalId && shows[det.canonicalId]) {
      return {
        canonicalId: det.canonicalId,
        showTitle: shows[det.canonicalId].title,
        season: det.season,
        episode: det.episode,
        isMovie: false
      };
    }

    const sortedShows = Object.values(shows || {}).sort(
      (a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0)
    );
    const sortedMovies = Object.values(movies || {}).sort(
      (a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0)
    );

    const topShow = sortedShows[0] || null;
    const topMovie = sortedMovies[0] || null;

    if (topMovie && (!topShow || (topMovie.lastWatchedAt || 0) > (topShow.lastWatchedAt || 0))) {
      return {
        canonicalId: topMovie.canonicalId,
        showTitle: topMovie.title,
        season: 1,
        episode: 1,
        isMovie: true
      };
    }

    if (topShow) {
      const cur = topShow.currentEpisode || { season: 1, episode: 1 };
      return {
        canonicalId: topShow.canonicalId,
        showTitle: topShow.title,
        season: cur.season,
        episode: cur.episode,
        isMovie: false
      };
    }

    return null;
  }

  async openTarget(target) {
    this.target = target || this.target || this.pickDefaultTarget();
    if (!this.target) return;

    const derived = await deriveEpisodeRoom(
      this.target.canonicalId,
      this.target.season,
      this.target.episode
    );

    const cfg = await this.sendMsg({
      type: "GET_CHAT_CONFIG",
      roomHash: derived.roomHash
    });

    this.identity = cfg.identity;
    this.relays = cfg.relays;
    this.mutedPubkeys = new Set(cfg.mutedPubkeys || []);
    this.blockedUsers = cfg.blockedUsers || {};

    if (!this.client) {
      this.client = new EpisodeChatClient({
        relays: this.relays,
        identity: this.identity,
        onStateChange: (snapshot) => {
          this.updateLiveRegions(snapshot);
        },
        onCacheEvents: (roomHash, events) => {
          (async () => {
            try {
              await this.sendMsg({ type: "SAVE_CHAT_ROOM_CACHE", roomHash, events });
            } catch {
              // ignore transient storage close
            }
          })();
        }
      });
    } else {
      this.client.updateIdentity(this.identity);
    }

    await this.client.joinRoom(this.target, cfg.cachedEvents || []);
  }

  disconnect() {
    if (this.client) {
      this.client.leaveRoom();
    }
  }

  isChatMuted() {
    return Boolean(this.getSettings()?.chatMuted);
  }

  syncBlockedState(mutedPubkeys = [], blockedUsers = {}) {
    this.mutedPubkeys = new Set(mutedPubkeys || []);
    this.blockedUsers = blockedUsers || {};
    if (this.mutedPubkeys.size === 0) {
      this.showBlockedPanel = false;
    }
    if (this.client) {
      this.updateLiveRegions(this.client.getSnapshot());
    }
  }

  getEpisodeOptionsForShow(show) {
    const options = [];
    const seen = new Set();

    for (const [key, meta] of Object.entries(show.episodeCatalog || {})) {
      const [s, e] = key.split(":").map(Number);
      seen.add(key);
      options.push({ season: s, episode: e, name: meta.name || "" });
    }
    for (const ep of Object.values(show.episodes || {})) {
      const key = `${ep.season}:${ep.episode}`;
      if (!seen.has(key)) {
        seen.add(key);
        options.push({ season: ep.season, episode: ep.episode, name: ep.name || "" });
      }
    }
    if (this.target && show.canonicalId === this.target.canonicalId) {
      const tKey = `${this.target.season}:${this.target.episode}`;
      if (!seen.has(tKey)) {
        options.push({ season: this.target.season, episode: this.target.episode, name: "" });
      }
    }
    if (options.length === 0) {
      for (let i = 1; i <= 12; i++) options.push({ season: 1, episode: i, name: "" });
    }

    options.sort((a, b) => (a.season !== b.season ? a.season - b.season : a.episode - b.episode));
    return options;
  }

  updateLiveRegions(snapshot) {
    if (this.dom.statusStrip) {
      this.renderStatusStripInto(this.dom.statusStrip, snapshot);
    }
    if (this.dom.stream) {
      const nearBottom =
        this.dom.stream.scrollHeight - this.dom.stream.scrollTop - this.dom.stream.clientHeight < 64;
      this.renderMessagesInto(this.dom.stream, snapshot);
      if (nearBottom) {
        this.dom.stream.scrollTop = this.dom.stream.scrollHeight;
      }
    }
  }

  renderStatusStripInto(container, snapshot) {
    if (!snapshot?.room) {
      container.replaceChildren();
      return;
    }

    const relayText =
      snapshot.connectedRelays > 0
        ? `${snapshot.connectedRelays}/${snapshot.totalRelays} r\u00f6le ba\u011fl\u0131`
        : snapshot.connectingRelays > 0
          ? "R\u00f6lelere ba\u011flan\u0131l\u0131yor..."
          : "R\u00f6le ba\u011flant\u0131s\u0131 bekleniyor";

    const relayTone =
      snapshot.connectedRelays > 0 ? "badge-completed" : "badge-warn";

    const visiblePeers = snapshot.activePeers.filter((p) => !this.mutedPubkeys.has(p.pubkey));
    const peerNames = visiblePeers
      .map((p) => (p.isSelf ? `${p.nick} (sen)` : p.nick))
      .join(", ");

    const tipShort = snapshot.tipHash ? `#${snapshot.tipHash.slice(0, 8)}` : "";

    container.replaceChildren(
      h(
        "div",
        { className: "chat-telemetry-row" },
        h("span", { className: `badge ${relayTone}` }, relayText),
        h(
          "span",
          { className: "badge badge-watching", title: peerNames },
          `${visiblePeers.length} aktif izleyici`
        ),
        h(
          "span",
          {
            className: "badge badge-neutral",
            title: `Oda karmas\u0131: ${snapshot.room.roomHash} \u2014 Son blok: ${snapshot.tipHash}`
          },
          icon("chain", 12),
          ` ${snapshot.totalBlocks} blok ${tipShort}`
        )
      )
    );
  }

  renderMessagesInto(container, snapshot) {
    if (!snapshot?.room) {
      container.replaceChildren();
      return;
    }

    const visibleBlocks = snapshot.blocks.filter((b) => !this.mutedPubkeys.has(b.pubkey));

    if (visibleBlocks.length === 0) {
      container.replaceChildren(
        h(
          "div",
          { className: "chat-empty" },
          h("div", { className: "chat-empty-title" }, "Bu b\u00f6l\u00fcm zincirinde hen\u00fcz mesaj yok"),
          h(
            "p",
            { className: "chat-empty-desc" },
            "\u0130lk imzal\u0131 blo\u011fu sen ba\u015flat. Ayn\u0131 dizinin bu b\u00f6l\u00fcm\u00fcn\u00fc hangi siteden olursa olsun a\u00e7an herkes mesaj\u0131n\u0131 g\u00f6recek ve yan\u0131tlayabilecek."
          )
        )
      );
      return;
    }

    const myPub = this.identity?.pubkey || "";

    const items = visibleBlocks.map((block) => {
      const isMine = block.pubkey === myPub;
      const shortKey = block.pubkey.slice(0, 6);
      const shortId = block.id.slice(0, 8);
      const shortPrev = block.prevHash.slice(0, 8);
      const isInspected = this.expandedBlockId === block.id;
      const isDeleted = Boolean(block.deleted);
      const isHiddenSpoiler = !isDeleted && block.spoiler && !this.revealedSpoilers.has(block.id);

      const linkLabel =
        block.linkStatus === "genesis"
          ? "Genesis #1"
          : `Blok #${block.height}`;

      const handleDelete = async (btnEl) => {
        if (!this.client || isDeleted) return;
        if (btnEl) btnEl.disabled = true;
        try {
          await this.client.deleteMessage(block.id);
          if (this.expandedBlockId === block.id) this.expandedBlockId = null;
        } catch (err) {
          if (btnEl) btnEl.disabled = false;
          this.setBanner(err?.message || "Mesaj silinemedi.", "error");
        }
      };

      const handleBlockUser = async (btnEl) => {
        if (btnEl) btnEl.disabled = true;
        try {
          const res = await this.sendMsg({
            type: "TOGGLE_MUTE_PUBKEY",
            pubkey: block.pubkey,
            nick: block.nick
          });
          this.syncBlockedState(res.mutedPubkeys, res.blockedUsers);
          this.expandedBlockId = null;
          this.setBanner(`${block.nick} engellendi.`, "info");
          await this.refreshData();
        } catch (err) {
          if (btnEl) btnEl.disabled = false;
          this.setBanner(err?.message || "Kullan\u0131c\u0131 engellenemedi.", "error");
        }
      };

      const msgBody = isDeleted
        ? h("p", { className: "chat-msg-deleted" }, "Bu mesaj yazar taraf\u0131ndan silindi (NIP-09)")
        : isHiddenSpoiler
          ? h(
              "button",
              {
                type: "button",
                className: "chat-spoiler-cover",
                onClick: () => {
                  this.revealedSpoilers.add(block.id);
                  this.renderMessagesInto(container, this.client.getSnapshot());
                }
              },
              "Spoiler i\u00e7erik \u2014 g\u00f6rmek i\u00e7in t\u0131kla"
            )
          : h("p", { className: "chat-msg-text" }, block.text);

      const inspectPanel = isInspected
        ? h(
            "div",
            { className: "chat-block-proof" },
            h("div", {}, `Blok Hash: ${block.id.slice(0, 24)}... (${block.powBits}-bit PoW)`),
            h("div", {}, `\u00d6nceki Blok: ${block.prevHash.slice(0, 24)}...`),
            h("div", {}, `Yazar Anahtar\u0131: ${block.pubkey.slice(0, 24)}... (Schnorr do\u011fruland\u0131)`),
            isMine && !isDeleted
              ? h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-danger btn-sm",
                    style: "margin-top:4px;",
                    onClick: (e) => handleDelete(e.currentTarget)
                  },
                  icon("trash", 12),
                  "Mesaj\u0131 Sil (NIP-09)"
                )
              : null,
            !isMine
              ? h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-danger btn-sm",
                    style: "margin-top:4px;",
                    onClick: (e) => handleBlockUser(e.currentTarget)
                  },
                  icon("ban", 12),
                  "Kullan\u0131c\u0131y\u0131 Engelle"
                )
              : null
          )
        : null;

      return h(
        "article",
        {
          className: `chat-msg ${isMine ? "is-mine" : ""} ${isDeleted ? "is-deleted" : ""}`
        },
        h(
          "div",
          { className: "chat-msg-head" },
          h(
            "div",
            { className: "chat-author" },
            h("span", { className: "chat-nick" }, block.nick),
            h("span", { className: "chat-pubkey" }, `#${shortKey}`)
          ),
          h(
            "div",
            { className: "chat-msg-meta" },
            isMine && !isDeleted
              ? h(
                  "button",
                  {
                    type: "button",
                    className: "chat-del-btn",
                    title: "Bu mesaj\u0131 sil (NIP-09)",
                    "aria-label": "Bu mesaj\u0131 sil",
                    onClick: (e) => handleDelete(e.currentTarget)
                  },
                  icon("trash", 12)
                )
              : null,
            !isMine
              ? h(
                  "button",
                  {
                    type: "button",
                    className: "chat-del-btn",
                    title: `${block.nick} kullan\u0131c\u0131s\u0131n\u0131 engelle`,
                    "aria-label": `${block.nick} kullan\u0131c\u0131s\u0131n\u0131 engelle`,
                    onClick: (e) => handleBlockUser(e.currentTarget)
                  },
                  icon("ban", 12)
                )
              : null,
            h(
              "button",
              {
                type: "button",
                className: "chat-hash-btn",
                title: `Kriptografik blok detay\u0131 (#${shortId} \u2190 #${shortPrev})`,
                onClick: () => {
                  this.expandedBlockId = isInspected ? null : block.id;
                  this.renderMessagesInto(container, this.client.getSnapshot());
                }
              },
              icon("shield", 11),
              ` ${linkLabel}`
            ),
            h("span", {}, formatRelativeTime(block.createdAt * 1000))
          )
        ),
        msgBody,
        inspectPanel
      );
    });

    container.replaceChildren(...items);
  }

  buildView(rerenderShell) {
    const blockedSnapshot = this.getBlockedUsers();
    this.mutedPubkeys = new Set(blockedSnapshot.mutedPubkeys || []);
    this.blockedUsers = blockedSnapshot.blockedUsers || {};

    if (this.isChatMuted()) {
      this.disconnect();
      return h(
        "div",
        { className: "empty-state" },
        h("h2", { className: "empty-title" }, "B\u00f6l\u00fcm sohbeti sessize al\u0131nd\u0131"),
        h(
          "p",
          { className: "empty-text" },
          "Nostr r\u00f6le ba\u011flant\u0131lar\u0131 kapal\u0131. Dizi ve b\u00f6l\u00fcm takibiniz arka planda normal \u015fekilde devam eder."
        ),
        h(
          "button",
          {
            type: "button",
            className: "btn btn-primary btn-sm",
            onClick: async () => {
              await this.sendMsg({ type: "UPDATE_SETTINGS", patch: { chatMuted: false } });
              await this.refreshData();
            }
          },
          "Sohbeti A\u00e7"
        )
      );
    }

    const showsMap = this.getShows();
    const moviesMap = this.getMovies();
    const showsList = Object.values(showsMap || {}).sort(
      (a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0)
    );
    const moviesList = Object.values(moviesMap || {}).sort(
      (a, b) => (b.lastWatchedAt || 0) - (a.lastWatchedAt || 0)
    );

    if (!this.target) {
      this.target = this.pickDefaultTarget();
    }

    if ((showsList.length === 0 && moviesList.length === 0) || !this.target) {
      return h(
        "div",
        { className: "empty-state" },
        h("h2", { className: "empty-title" }, "Sohbet i\u00e7in \u00f6nce bir i\u00e7erik a\u00e7\u0131n"),
        h(
          "p",
          { className: "empty-text" },
          "Takip etti\u011finiz herhangi bir sitede bir dizi b\u00f6l\u00fcm\u00fc veya film a\u00e7t\u0131\u011f\u0131n\u0131zda merkeziyetsiz sohbet odas\u0131 otomatik haz\u0131rlan\u0131r."
        )
      );
    }

    // Kick off room join asynchronously if not already in this room
    (async () => {
      try {
        await this.openTarget(this.target);
      } catch (err) {
        this.setBanner(err?.message || "Sohbet a\u011f\u0131na ba\u011flan\u0131lamad\u0131.", "error");
      }
    })();

    const isMovieTarget = Boolean(this.target.isMovie && moviesMap[this.target.canonicalId]);
    const activeShow = !isMovieTarget ? showsMap[this.target.canonicalId] || showsList[0] || null : null;
    const epOptions = activeShow ? this.getEpisodeOptionsForShow(activeShow) : [];

    const showSelect = h(
      "select",
      {
        className: "select chat-select-show",
        "aria-label": "Sohbet dizisi veya filmi se\u00e7",
        onChange: (e) => {
          const val = e.target.value;
          if (val.startsWith("movie:")) {
            const cid = val.slice(6);
            const nextMovie = moviesMap[cid];
            if (!nextMovie) return;
            this.target = {
              canonicalId: nextMovie.canonicalId,
              showTitle: nextMovie.title,
              season: 1,
              episode: 1,
              isMovie: true
            };
            rerenderShell();
            return;
          }
          const nextShow = showsMap[val];
          if (!nextShow) return;
          const cur = nextShow.currentEpisode || { season: 1, episode: 1 };
          this.target = {
            canonicalId: nextShow.canonicalId,
            showTitle: nextShow.title,
            season: cur.season,
            episode: cur.episode,
            isMovie: false
          };
          rerenderShell();
        }
      },
      ...showsList.map((s) =>
        h(
          "option",
          {
            value: s.canonicalId,
            selected: !isMovieTarget && activeShow && s.canonicalId === activeShow.canonicalId
          },
          s.title
        )
      ),
      ...moviesList.map((m) =>
        h(
          "option",
          {
            value: `movie:${m.canonicalId}`,
            selected: isMovieTarget && m.canonicalId === this.target.canonicalId
          },
          `[Film] ${m.title}`
        )
      )
    );

    const currentEpVal = `${this.target.season}:${this.target.episode}`;
    const epSelect = isMovieTarget
      ? h("span", { className: "badge badge-neutral", style: "align-self:center;padding:6px 10px;" }, "Film Odas\u0131")
      : h(
          "select",
          {
            className: "select chat-select-ep",
            "aria-label": "Sohbet b\u00f6l\u00fcm\u00fc se\u00e7",
            onChange: (e) => {
              if (!activeShow) return;
              const [s, ep] = e.target.value.split(":").map(Number);
              this.target = {
                canonicalId: activeShow.canonicalId,
                showTitle: activeShow.title,
                season: s,
                episode: ep,
                isMovie: false
              };
              rerenderShell();
            }
          },
          ...epOptions.map((o) => {
            const val = `${o.season}:${o.episode}`;
            const code = formatEpisodeCode(o.season, o.episode);
            return h(
              "option",
              { value: val, selected: val === currentEpVal },
              o.name ? `${code} \u2014 ${o.name}` : code
            );
          })
        );

    // Identity bar (nickname + short cryptographic pubkey)
    const pubShort = this.identity?.pubkey ? `#${this.identity.pubkey.slice(0, 8)}` : "";
    const identityRow = this.editingNick
      ? (() => {
          const nickInput = h("input", {
            type: "text",
            className: "input chat-nick-input",
            value: this.identity?.nick || "",
            maxlength: "28",
            placeholder: "Takma ad\u0131n\u0131z",
            autofocus: true
          });
          return h(
            "form",
            {
              className: "chat-identity-bar",
              onSubmit: async (e) => {
                e.preventDefault();
                const res = await this.sendMsg({
                  type: "UPDATE_CHAT_NICK",
                  nick: nickInput.value
                });
                this.identity = res.identity;
                if (this.client) this.client.updateIdentity(this.identity);
                this.editingNick = false;
                rerenderShell();
              }
            },
            nickInput,
            h("button", { type: "submit", className: "btn btn-primary btn-sm" }, "Kaydet"),
            h(
              "button",
              {
                type: "button",
                className: "btn btn-ghost btn-sm",
                onClick: () => {
                  this.editingNick = false;
                  rerenderShell();
                }
              },
              "Vazge\u00e7"
            )
          );
        })()
      : h(
          "div",
          { className: "chat-identity-bar" },
          h(
            "span",
            { className: "field-hint", style: "overflow:hidden;text-overflow:ellipsis;white-space:nowrap;" },
            `Kimlik: ${this.identity?.nick || "..."} (${pubShort})`
          ),
          h(
            "div",
            { className: "chat-identity-actions" },
            h(
              "button",
              {
                type: "button",
                className: "btn btn-ghost btn-sm",
                onClick: () => {
                  this.editingNick = true;
                  rerenderShell();
                }
              },
              "Ad\u0131 D\u00fczenle"
            ),
            this.mutedPubkeys.size > 0
              ? h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-ghost btn-sm",
                    "aria-pressed": String(this.showBlockedPanel),
                    title: "Engellenen kullan\u0131c\u0131lar\u0131 y\u00f6net",
                    onClick: () => {
                      this.showBlockedPanel = !this.showBlockedPanel;
                      rerenderShell();
                    }
                  },
                  icon("ban", 12),
                  `${this.mutedPubkeys.size}`
                )
              : null,
            h(
              "button",
              {
                type: "button",
                className: "btn btn-ghost btn-sm",
                title: "Sohbeti sessize al ve r\u00f6le ba\u011flant\u0131s\u0131n\u0131 kapat",
                onClick: async () => {
                  this.disconnect();
                  await this.sendMsg({ type: "UPDATE_SETTINGS", patch: { chatMuted: true } });
                  await this.refreshData();
                }
              },
              icon("mute", 13),
              "Sessize Al"
            )
          )
        );

    const blockedPanel =
      this.showBlockedPanel && this.mutedPubkeys.size > 0
        ? h(
            "div",
            { className: "chat-blocked-panel" },
            h("div", { className: "field-label", style: "margin:0;" }, "Engellenen Kullan\u0131c\u0131lar"),
            ...Array.from(this.mutedPubkeys).map((pk) => {
              const nick = this.blockedUsers?.[pk]?.nick || "Kullan\u0131c\u0131";
              return h(
                "div",
                { className: "blocked-user-row" },
                h("span", { className: "field-hint", style: "color:var(--color-ink-2);" }, `${nick} (#${pk.slice(0, 6)})`),
                h(
                  "button",
                  {
                    type: "button",
                    className: "btn btn-sm",
                    onClick: async () => {
                      const res = await this.sendMsg({ type: "TOGGLE_MUTE_PUBKEY", pubkey: pk });
                      this.syncBlockedState(res.mutedPubkeys, res.blockedUsers);
                      this.setBanner(`${nick} engeli kald\u0131r\u0131ld\u0131.`, "info");
                      await this.refreshData();
                    }
                  },
                  "Engeli Kald\u0131r"
                )
              );
            })
          )
        : null;

    const statusStrip = h("div", { className: "chat-status-wrap" });
    const stream = h("div", {
      className: "chat-stream",
      role: "log",
      "aria-live": "polite",
      "aria-label": "B\u00f6l\u00fcm sohbet mesajlar\u0131"
    });

    this.dom.statusStrip = statusStrip;
    this.dom.stream = stream;

    if (this.client) {
      const snap = this.client.getSnapshot();
      this.renderStatusStripInto(statusStrip, snap);
      this.renderMessagesInto(stream, snap);
      queueMicrotask(() => {
        stream.scrollTop = stream.scrollHeight;
      });
    }

    // Composer form
    const msgInput = h("input", {
      type: "text",
      name: "message",
      className: "input chat-input",
      placeholder: `${formatEpisodeCode(this.target.season, this.target.episode)} odas\u0131na imzal\u0131 mesaj yaz...`,
      maxlength: "600",
      autocomplete: "off",
      enterkeyhint: "send"
    });

    const spoilerBtn = h(
      "button",
      {
        type: "button",
        className: "btn btn-sm",
        "aria-pressed": String(this.spoilerDraft),
        title: "Mesaj\u0131 spoiler olarak bulan\u0131k g\u00f6nder",
        onClick: () => {
          this.spoilerDraft = !this.spoilerDraft;
          spoilerBtn.setAttribute("aria-pressed", String(this.spoilerDraft));
        }
      },
      "Spoiler"
    );

    const sendBtn = h(
      "button",
      { type: "submit", className: "btn btn-primary btn-sm" },
      icon("send", 13),
      "G\u00f6nder"
    );

    const composer = h(
      "form",
      {
        className: "chat-composer",
        onSubmit: async (e) => {
          e.preventDefault();
          const text = msgInput.value.trim();
          if (!text || this.isSending || !this.client) return;
          this.isSending = true;
          sendBtn.disabled = true;
          try {
            await this.client.sendMessage({
              text,
              spoiler: this.spoilerDraft
            });
            msgInput.value = "";
            if (this.spoilerDraft) {
              this.spoilerDraft = false;
              spoilerBtn.setAttribute("aria-pressed", "false");
            }
            stream.scrollTop = stream.scrollHeight;
            msgInput.focus();
          } catch (err) {
            this.setBanner(err?.message || "Mesaj g\u00f6nderilemedi.", "error");
          } finally {
            this.isSending = false;
            sendBtn.disabled = false;
          }
        }
      },
      msgInput,
      spoilerBtn,
      sendBtn
    );

    const root = h(
      "section",
      { className: "chat-shell", "aria-label": "Merkeziyetsiz b\u00f6l\u00fcm sohbeti" },
      h(
        "div",
        { className: "chat-room-picker" },
        showSelect,
        epSelect
      ),
      statusStrip,
      identityRow,
      blockedPanel,
      stream,
      composer
    );

    this.dom.root = root;
    return root;
  }
}