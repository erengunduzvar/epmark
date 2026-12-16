/**
 * Native <dialog> modals for Epmark (Settings/Backup, TVMaze Re-match, Merge Shows, Delete Confirmation).
 * Follows Modern Web Guidance: native showModal(), closedby="any" + light-dismiss fallback,
 * returnValue reset on close, autofocus on safe action for destructive confirmations.
 */

import { h, icon } from "./icons.js";

function enableLightDismissFallback(dialog) {
  if ("closedBy" in HTMLDialogElement.prototype) return;
  const isOutside = (e) => {
    const r = dialog.getBoundingClientRect();
    return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
  };
  let pressedOutside = false;
  dialog.addEventListener("pointerdown", (e) => {
    pressedOutside = isOutside(e);
  });
  dialog.addEventListener("pointerup", (e) => {
    if (pressedOutside && isOutside(e)) dialog.close();
  });
}

function mountDialog(id, titleText, bodyContent) {
  const existing = document.getElementById(id);
  if (existing) existing.remove();

  const closeBtn = h(
    "button",
    {
      type: "button",
      className: "icon-btn",
      "aria-label": "Kapat",
      onClick: () => dialog.close("cancel")
    },
    icon("close", 15)
  );

  const headingId = `${id}-title`;
  const dialog = h(
    "dialog",
    { id, closedby: "any", "aria-labelledby": headingId },
    h(
      "div",
      { className: "dialog-inner" },
      h(
        "div",
        { className: "dialog-head" },
        h("h1", { id: headingId, className: "dialog-title" }, titleText),
        closeBtn
      ),
      bodyContent
    )
  );

  enableLightDismissFallback(dialog);
  document.body.appendChild(dialog);
  dialog.showModal();
  return dialog;
}

export function openConfirmDeleteDialog(itemTitle, kind = "show") {
  const isMovie = kind === "movie";
  return new Promise((resolve) => {
    const body = h(
      "form",
      { method: "dialog" },
      h(
        "p",
        { className: "setting-desc", style: "margin:0 0 14px;" },
        isMovie
          ? `"${itemTitle}" filmi k\u00fct\u00fcphaneden silinecek. Bu i\u015flem geri al\u0131namaz.`
          : `"${itemTitle}" dizisi ve t\u00fcm b\u00f6l\u00fcm ilerlemesi silinecek. Bu i\u015flem geri al\u0131namaz.`
      ),
      h(
        "div",
        { className: "dialog-footer" },
        h("button", { type: "submit", value: "cancel", className: "btn", autofocus: true }, "Vazge\u00e7"),
        h("button", { type: "submit", value: "delete", className: "btn btn-danger" }, isMovie ? "Filmi Sil" : "Diziyi Sil")
      )
    );

    const dialog = mountDialog("epmark-confirm-delete", isMovie ? "Filmi Sil" : "Diziyi Sil", body);
    dialog.addEventListener("close", () => {
      const val = dialog.returnValue;
      dialog.returnValue = "";
      dialog.remove();
      resolve(val === "delete");
    });
  });
}

export function openSettingsDialog({
  settings,
  relays = [],
  mutedPubkeys = [],
  blockedUsers = {},
  updateStatus = null,
  onCheckUpdates,
  onUpdateSettings,
  onUpdateRelays,
  onUnblockUser,
  onExport,
  onImport
}) {
  const toastCheck = h("input", {
    type: "checkbox",
    id: "set-toast",
    checked: Boolean(settings.showInPageToast)
  });
  toastCheck.addEventListener("change", () => {
    onUpdateSettings({ showInPageToast: toastCheck.checked });
  });

  const gapCheck = h("input", {
    type: "checkbox",
    id: "set-gap",
    checked: Boolean(settings.autoCompleteGapEpisodes)
  });
  gapCheck.addEventListener("change", () => {
    onUpdateSettings({ autoCompleteGapEpisodes: gapCheck.checked });
  });

  const priorCheck = h("input", {
    type: "checkbox",
    id: "set-prior",
    checked: Boolean(settings.autoMarkPriorEpisodes)
  });
  priorCheck.addEventListener("change", () => {
    onUpdateSettings({ autoMarkPriorEpisodes: priorCheck.checked });
  });

  const chatMuteCheck = h("input", {
    type: "checkbox",
    id: "set-chat-mute",
    checked: Boolean(settings.chatMuted)
  });
  chatMuteCheck.addEventListener("change", () => {
    onUpdateSettings({ chatMuted: chatMuteCheck.checked });
  });

  const fileInput = h("input", {
    type: "file",
    accept: "application/json,.json",
    className: "visually-hidden",
    id: "epmark-import-file"
  });
  const importStatus = h("div", { className: "field-hint", role: "status", "aria-live": "polite" });

  fileInput.addEventListener("change", async () => {
    const file = fileInput.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const json = JSON.parse(text);
      const res = await onImport(json);
      importStatus.textContent = `Yedek y\u00fcklendi: ${res.showCount} dizi, ${res.movieCount || 0} film, ${res.siteCount} site.`;
    } catch (err) {
      importStatus.textContent = err?.message || "Dosya okunamad\u0131.";
    }
    fileInput.value = "";
  });

  const body = h(
    "div",
    {},
    h(
      "label",
      { className: "setting-row", for: "set-toast" },
      toastCheck,
      h(
        "div",
        {},
        h("div", { className: "setting-title" }, "Sayfa i\u00e7i bildirim g\u00f6ster"),
        h(
          "div",
          { className: "setting-desc" },
          "B\u00f6l\u00fcm alg\u0131land\u0131\u011f\u0131nda sa\u011f altta geri al\u0131nabilir k\u00fc\u00e7\u00fck bir bildirim g\u00f6sterir."
        )
      )
    ),
    h(
      "label",
      { className: "setting-row", for: "set-gap" },
      gapCheck,
      h(
        "div",
        {},
        h("div", { className: "setting-title" }, "Atlanan ara b\u00f6l\u00fcmleri de bitirildi say"),
        h(
          "div",
          { className: "setting-desc" },
          "\u00d6rne\u011fin 1. b\u00f6l\u00fcmden do\u011frudan 4. b\u00f6l\u00fcme ge\u00e7ti\u011finizde 2 ve 3. b\u00f6l\u00fcmleri de bitirildi i\u015faretler."
        )
      )
    ),
    h(
      "label",
      { className: "setting-row", for: "set-prior" },
      priorCheck,
      h(
        "div",
        {},
        h("div", { className: "setting-title" }, "\u00d6nceki t\u00fcm b\u00f6l\u00fcmleri otomatik bitirildi say"),
        h(
          "div",
          { className: "setting-desc" },
          "Bir diziyi ortas\u0131ndan a\u00e7t\u0131\u011f\u0131n\u0131zda (takip etmeyi unuttu\u011funuzda) o b\u00f6l\u00fcmden \u00f6nceki t\u00fcm b\u00f6l\u00fcmleri otomatik bitirildi i\u015faretler."
        )
      )
    ),
    h(
      "label",
      { className: "setting-row", for: "set-chat-mute" },
      chatMuteCheck,
      h(
        "div",
        {},
        h("div", { className: "setting-title" }, "B\u00f6l\u00fcm sohbetini sessize al"),
        h(
          "div",
          { className: "setting-desc" },
          "Nostr r\u00f6le ba\u011flant\u0131lar\u0131n\u0131 kapat\u0131r ve sohbeti devre d\u0131\u015f\u0131 b\u0131rak\u0131r. B\u00f6l\u00fcm takibi etkilenmez."
        )
      )
    ),
    (() => {
      const blockedWrap = h("div", {
        style: "padding-top:10px;padding-bottom:8px;border-bottom:var(--rule-hair) solid var(--color-rule);display:flex;flex-direction:column;gap:6px;"
      });
      const renderBlockedList = (pubkeys, metaMap) => {
        if (!pubkeys || pubkeys.length === 0) {
          blockedWrap.style.display = "none";
          blockedWrap.replaceChildren();
          return;
        }
        blockedWrap.style.display = "flex";
        blockedWrap.replaceChildren(
          h("div", { className: "setting-title" }, `Engellenen Kullan\u0131c\u0131lar (${pubkeys.length})`),
          ...pubkeys.map((pk) => {
            const nick = metaMap?.[pk]?.nick || `Kullan\u0131c\u0131`;
            return h(
              "div",
              { className: "blocked-user-row" },
              h(
                "span",
                { className: "field-hint", style: "color:var(--color-ink-2);" },
                `${nick} (#${pk.slice(0, 6)})`
              ),
              h(
                "button",
                {
                  type: "button",
                  className: "btn btn-sm",
                  onClick: async () => {
                    if (!onUnblockUser) return;
                    const res = await onUnblockUser(pk);
                    renderBlockedList(res.mutedPubkeys || [], res.blockedUsers || {});
                  }
                },
                "Engeli Kald\u0131r"
              )
            );
          })
        );
      };
      renderBlockedList(mutedPubkeys, blockedUsers);
      return blockedWrap;
    })(),
    h(
      "div",
      { style: "padding-top:10px;display:flex;flex-direction:column;gap:8px;" },
      h("label", { className: "setting-title", for: "epmark-relays-input" }, "Nostr R\u00f6le A\u011f\u0131 (her sat\u0131ra bir wss://)"),
      (() => {
        const relayBox = h("textarea", {
          id: "epmark-relays-input",
          className: "input",
          rows: "3",
          style: "font-family:var(--font-mono);font-size:11.5px;resize:vertical;",
          spellcheck: "false"
        }, (relays || []).join("\n"));
        const saveRelayBtn = h(
          "button",
          {
            type: "button",
            className: "btn btn-sm",
            style: "align-self:flex-start;",
            onClick: async () => {
              if (!onUpdateRelays) return;
              const list = relayBox.value.split(/[\r\n,]+/).map((s) => s.trim()).filter(Boolean);
              const saved = await onUpdateRelays(list);
              relayBox.value = saved.join("\n");
              importStatus.textContent = `${saved.length} Nostr r\u00f6lesi kaydedildi.`;
            }
          },
          "R\u00f6leleri Kaydet"
        );
        return h("div", { style: "display:flex;flex-direction:column;gap:6px;padding-bottom:8px;border-bottom:var(--rule-hair) solid var(--color-rule);" }, relayBox, saveRelayBtn);
      })(),
      h("div", { className: "setting-title" }, "Yedekleme (JSON)"),
      h(
        "div",
        { style: "display:flex;gap:8px;flex-wrap:wrap;" },
        h(
          "button",
          {
            type: "button",
            className: "btn",
            onClick: async () => {
              await onExport();
              importStatus.textContent = "Yedek dosyas\u0131 indirildi.";
            }
          },
          "D\u0131\u015fa Aktar"
        ),
        h(
          "button",
          {
            type: "button",
            className: "btn",
            onClick: () => fileInput.click()
          },
          "\u0130\u00e7e Aktar"
        ),
        fileInput
      ),
      importStatus,
      (() => {
        const versionBox = h("div", {
          style: "padding-top:10px;border-top:var(--rule-hair) solid var(--color-rule);display:flex;flex-direction:column;gap:6px;"
        });
        const renderVersionState = (upd, customMsg = "") => {
          const curVer = upd?.currentVersion || chrome.runtime.getManifest?.()?.version || "";
          const descText =
            customMsg ||
            (upd?.hasUpdate
              ? `Yeni s\u00fcr\u00fcm mevcut: v${upd.latestVersion} (cihazda v${curVer})`
              : upd?.latestVersion
                ? `G\u00fcncelsiniz (v${curVer})`
                : `Cihazdaki s\u00fcr\u00fcm: v${curVer}`);
          const checkBtn = h(
            "button",
            {
              type: "button",
              className: "btn btn-sm",
              onClick: async () => {
                if (!onCheckUpdates) return;
                checkBtn.disabled = true;
                checkBtn.textContent = "Kontrol ediliyor...";
                try {
                  const fresh = await onCheckUpdates();
                  renderVersionState(fresh);
                } catch (err) {
                  renderVersionState(upd, err?.message || "GitHub'a ula\u015f\u0131lamad\u0131.");
                }
              }
            },
            "G\u00fcncellemeyi Kontrol Et"
          );
          const actions = [checkBtn];
          if (upd?.hasUpdate && (upd.releaseUrl || upd.downloadUrl)) {
            actions.push(
              h(
                "button",
                {
                  type: "button",
                  className: "btn btn-primary btn-sm",
                  onClick: async () => {
                    await chrome.tabs.create({ url: upd.releaseUrl || upd.downloadUrl, active: true });
                  }
                },
                icon("download", 13),
                `G\u00fcncelle (v${upd.latestVersion})`
              )
            );
          }
          versionBox.replaceChildren(
            h("div", { className: "setting-title" }, "S\u00fcr\u00fcm ve G\u00fcncelleme"),
            h("div", { className: "field-hint", role: "status", "aria-live": "polite" }, descText),
            h("div", { style: "display:flex;gap:8px;flex-wrap:wrap;" }, ...actions)
          );
        };
        renderVersionState(updateStatus);
        return versionBox;
      })()
    )
  );

  const dialog = mountDialog("epmark-settings-dialog", "Ayarlar", body);
  dialog.addEventListener("close", () => {
    dialog.returnValue = "";
    dialog.remove();
  });
}

export function openRematchDialog({ show, onSearch, onSelect }) {
  const input = h("input", {
    type: "search",
    id: "rematch-query",
    name: "query",
    className: "input",
    value: show.title,
    placeholder: "Dizi ad\u0131 ara (\u00f6rn. Breaking Bad)",
    autocorrect: "off",
    spellcheck: "false",
    required: true,
    autofocus: true
  });

  const statusLine = h("div", { className: "field-hint", role: "status", "aria-live": "polite" });
  const listEl = h("div", { className: "tvmaze-results" });

  let dialog;

  async function runSearch(query) {
    const q = query.trim();
    if (q.length < 2) return;
    statusLine.textContent = "TVMaze \u00fczerinde aran\u0131yor...";
    listEl.replaceChildren();
    try {
      const results = await onSearch(q);
      if (!results.length) {
        statusLine.textContent = "E\u015fle\u015fen dizi bulunamad\u0131.";
        return;
      }
      statusLine.textContent = `${results.length} sonu\u00e7 bulundu. Do\u011fru diziyi se\u00e7in:`;
      for (const item of results) {
        const year = item.premiered ? item.premiered.slice(0, 4) : "";
        const meta = [year, item.language, ...(item.genres || [])].filter(Boolean).join(", ");
        const thumb = item.posterUrl
          ? h("img", {
              src: item.posterUrl,
              alt: "",
              className: "tvmaze-thumb",
              loading: "lazy",
              referrerpolicy: "no-referrer"
            })
          : h("div", { className: "tvmaze-thumb" });

        const btn = h(
          "button",
          {
            type: "button",
            className: "tvmaze-item",
            onClick: async () => {
              btn.disabled = true;
              statusLine.textContent = "B\u00f6l\u00fcm katalo\u011fu y\u00fckleniyor...";
              await onSelect(item.tvmazeId);
              dialog.close("selected");
            }
          },
          thumb,
          h(
            "div",
            { style: "min-width:0;flex:1;" },
            h("div", { style: "font-weight:650;font-size:13px;" }, item.title),
            h("div", { className: "field-hint" }, meta || "TVMaze")
          )
        );
        listEl.appendChild(btn);
      }
    } catch (err) {
      statusLine.textContent = err?.message || "Arama ba\u015far\u0131s\u0131z oldu.";
    }
  }

  const form = h(
    "form",
    {
      onSubmit: async (e) => {
        e.preventDefault();
        await runSearch(input.value);
      }
    },
    h("label", { className: "field-label", for: "rematch-query" }, "TVMaze Dizi Ad\u0131"),
    h(
      "div",
      { className: "field-row" },
      input,
      h("button", { type: "submit", className: "btn btn-primary" }, "Ara")
    )
  );

  const body = h(
    "div",
    { style: "display:flex;flex-direction:column;gap:10px;" },
    form,
    statusLine,
    listEl
  );

  dialog = mountDialog("epmark-rematch-dialog", "TVMaze ile E\u015fle\u015ftir", body);
  dialog.addEventListener("close", () => {
    dialog.returnValue = "";
    dialog.remove();
  });

  runSearch(show.title);
}

export function openMergeDialog({ sourceShow, otherShows, onConfirm }) {
  const select = h(
    "select",
    { id: "merge-target-select", name: "targetId", className: "select", required: true },
    ...otherShows.map((s) =>
      h("option", { value: s.canonicalId }, `${s.title}${s.tvmazeId ? " (TVMaze)" : ""}`)
    )
  );

  let dialog;
  const form = h(
    "form",
    {
      onSubmit: async (e) => {
        e.preventDefault();
        if (!select.value) return;
        await onConfirm(select.value);
        dialog.close("merged");
      }
    },
    h(
      "p",
      { className: "setting-desc", style: "margin:0 0 10px;" },
      `"${sourceShow.title}" dizisinin t\u00fcm b\u00f6l\u00fcmleri ve takma adlar\u0131 se\u00e7ti\u011finiz hedef diziye aktar\u0131lacak, b\u00f6ylece art\u0131k tek kay\u0131t olarak tutulacak.`
    ),
    h("label", { className: "field-label", for: "merge-target-select" }, "Hedef Dizi"),
    select,
    h(
      "div",
      { className: "dialog-footer", style: "margin-top:14px;" },
      h("button", { type: "button", className: "btn", onClick: () => dialog.close("cancel") }, "Vazge\u00e7"),
      h("button", { type: "submit", className: "btn btn-primary" }, "Birle\u015ftir")
    )
  );

  dialog = mountDialog("epmark-merge-dialog", "Dizileri Birle\u015ftir", form);
  dialog.addEventListener("close", () => {
    dialog.returnValue = "";
    dialog.remove();
  });
}

export function openMovieRematchDialog({ movie, onSearch, onSelect }) {
  const input = h("input", {
    type: "search",
    id: "rematch-movie-query",
    name: "query",
    className: "input",
    value: movie.title,
    placeholder: "Film ad\u0131 ara (\u00f6rn. Inception)",
    autocorrect: "off",
    spellcheck: "false",
    required: true,
    autofocus: true
  });

  const statusLine = h("div", { className: "field-hint", role: "status", "aria-live": "polite" });
  const listEl = h("div", { className: "tvmaze-results" });

  let dialog;

  async function runSearch(query) {
    const q = query.trim();
    if (q.length < 2) return;
    statusLine.textContent = "Filmler aran\u0131yor...";
    listEl.replaceChildren();
    try {
      const results = await onSearch(q);
      if (!results.length) {
        statusLine.textContent = "E\u015fle\u015fen film bulunamad\u0131.";
        return;
      }
      statusLine.textContent = `${results.length} sonu\u00e7 bulundu. Do\u011fru filmi se\u00e7in:`;
      for (const item of results) {
        const meta = [
          item.year,
          item.runtimeMinutes ? `${item.runtimeMinutes} dk` : "",
          item.director,
          ...(item.genres || [])
        ]
          .filter(Boolean)
          .join(" \u00b7 ");
        const thumb = item.posterUrl
          ? h("img", {
              src: item.posterUrl,
              alt: "",
              className: "tvmaze-thumb",
              loading: "lazy",
              referrerpolicy: "no-referrer"
            })
          : h("div", { className: "tvmaze-thumb" });

        const btn = h(
          "button",
          {
            type: "button",
            className: "tvmaze-item",
            onClick: async () => {
              btn.disabled = true;
              statusLine.textContent = "Film bilgileri kaydediliyor...";
              await onSelect(item.itunesId);
              dialog.close("selected");
            }
          },
          thumb,
          h(
            "div",
            { style: "min-width:0;flex:1;" },
            h("div", { style: "font-weight:650;font-size:13px;" }, item.title),
            h("div", { className: "field-hint" }, meta || "Film")
          )
        );
        listEl.appendChild(btn);
      }
    } catch (err) {
      statusLine.textContent = err?.message || "Arama ba\u015far\u0131s\u0131z oldu.";
    }
  }

  const form = h(
    "form",
    {
      onSubmit: async (e) => {
        e.preventDefault();
        await runSearch(input.value);
      }
    },
    h("label", { className: "field-label", for: "rematch-movie-query" }, "Film Ad\u0131"),
    h(
      "div",
      { className: "field-row" },
      input,
      h("button", { type: "submit", className: "btn btn-primary" }, "Ara")
    )
  );

  const body = h(
    "div",
    { style: "display:flex;flex-direction:column;gap:10px;" },
    form,
    statusLine,
    listEl
  );

  dialog = mountDialog("epmark-movie-rematch-dialog", "Film E\u015fle\u015ftir", body);
  dialog.addEventListener("close", () => {
    dialog.returnValue = "";
    dialog.remove();
  });

  runSearch(movie.title);
}