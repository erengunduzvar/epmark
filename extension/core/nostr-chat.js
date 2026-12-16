/**
 * Multi-Relay Nostr P2P Client for Epmark Episode Hash-Chain Chat.
 * Connects directly from browser extension UI to public NIP-01 Nostr relays
 * with zero custom servers, automatic deduplication, signature + PoW + chain verification,
 * and ephemeral live-watcher presence heartbeats.
 */

import {
  CHAT_EVENT_KIND,
  DELETE_EVENT_KIND,
  PRESENCE_EVENT_KIND,
  createDeleteEvent,
  createPresenceEvent,
  createSignedChatBlock,
  deriveEpisodeRoom,
  orderChainBlocks,
  verifyChatBlock,
  verifyDeleteEvent,
  verifyPresenceEvent
} from "./chain.js";

export const DEFAULT_NOSTR_RELAYS = [
  "wss://nos.lol",
  "wss://relay.primal.net",
  "wss://nostr.mom",
  "wss://offchain.pub"
];

const PRESENCE_INTERVAL_MS = 25000;
const PRESENCE_TTL_SEC = 70;
const RECONNECT_DELAY_MS = 4500;

export class EpisodeChatClient {
  constructor({
    relays = DEFAULT_NOSTR_RELAYS,
    identity,
    WebSocketImpl = globalThis.WebSocket,
    onStateChange = () => {},
    onCacheEvents = () => {}
  }) {
    this.relays = Array.isArray(relays) && relays.length > 0 ? relays : DEFAULT_NOSTR_RELAYS;
    this.identity = identity; // { privkey, pubkey, nick }
    this.WebSocketImpl = WebSocketImpl;
    this.onStateChange = onStateChange;
    this.onCacheEvents = onCacheEvents;

    this.room = null;
    this.subId = null;
    this.sockets = new Map(); // url -> { ws, status: "connecting"|"connected"|"error"|"closed", eose: boolean, reconnectTimer }
    this.blocksById = new Map(); // eventId -> verified block
    this.deletionsByTargetId = new Map(); // targetEventId -> Map<pubkey, verifiedDelete>
    this.seenEventIds = new Set();
    this.eventRelayAcks = new Map(); // eventId -> Set<relayUrl>
    this.presenceByPubkey = new Map(); // pubkey -> { pubkey, nick, lastSeenSec }
    this.chainState = {
      ordered: [],
      tipHash: "",
      nextHeight: 1,
      totalBlocks: 0,
      linkedCount: 0,
      integrityOk: true
    };
    this.presenceTimer = null;
    this.destroyed = false;
  }

  updateIdentity(identity) {
    this.identity = identity;
    if (this.room) {
      this.broadcastPresence();
    }
  }

  setRelays(relays) {
    const clean = (relays || [])
      .map((r) => String(r || "").trim())
      .filter((r) => /^wss:\/\/.+/i.test(r));
    this.relays = clean.length > 0 ? clean : DEFAULT_NOSTR_RELAYS;
    if (this.room) {
      const currentRoom = { ...this.room };
      const cached = Array.from(this.blocksById.values()).map((b) => b.rawEvent);
      for (const delMap of this.deletionsByTargetId.values()) {
        for (const del of delMap.values()) {
          if (del?.rawEvent) cached.push(del.rawEvent);
        }
      }
      this.closeAllSockets();
      this.joinRoom(currentRoom, cached);
    }
  }

  getSnapshot() {
    const nowSec = Math.floor(Date.now() / 1000);
    const activePeers = [];

    // Always include self as active when connected to at least 1 relay
    let connectedRelays = 0;
    let connectingRelays = 0;
    const relayStatuses = [];

    for (const [url, info] of this.sockets.entries()) {
      if (info.status === "connected") connectedRelays++;
      else if (info.status === "connecting") connectingRelays++;
      relayStatuses.push({ url, status: info.status, eose: info.eose });
    }

    if (this.identity?.pubkey && this.room) {
      activePeers.push({
        pubkey: this.identity.pubkey,
        nick: this.identity.nick,
        isSelf: true
      });
    }

    for (const [pub, p] of this.presenceByPubkey.entries()) {
      if (pub === this.identity?.pubkey) continue;
      if (nowSec - p.lastSeenSec <= PRESENCE_TTL_SEC) {
        activePeers.push({ pubkey: pub, nick: p.nick, isSelf: false });
      }
    }

    const blocks = this.chainState.ordered.map((b) => ({
      ...b,
      deleted: this.isBlockDeleted(b),
      relayAckCount: this.eventRelayAcks.get(b.id)?.size || 0
    }));

    return {
      room: this.room,
      blocks,
      tipHash: this.chainState.tipHash,
      nextHeight: this.chainState.nextHeight,
      totalBlocks: this.chainState.totalBlocks,
      linkedCount: this.chainState.linkedCount,
      integrityOk: this.chainState.integrityOk,
      connectedRelays,
      connectingRelays,
      totalRelays: this.relays.length,
      relayStatuses,
      activePeers
    };
  }

  emitChange() {
    if (!this.destroyed) {
      this.onStateChange(this.getSnapshot());
    }
  }

  isBlockDeleted(block) {
    if (!block?.id || !block?.pubkey) return false;
    return Boolean(this.deletionsByTargetId.get(block.id)?.has(block.pubkey));
  }

  recordDeletion(del) {
    for (const targetId of del.targetIds) {
      if (!this.deletionsByTargetId.has(targetId)) {
        this.deletionsByTargetId.set(targetId, new Map());
      }
      this.deletionsByTargetId.get(targetId).set(del.pubkey, del);
    }
  }

  recomputeChain() {
    if (!this.room) return;
    this.chainState = orderChainBlocks(
      Array.from(this.blocksById.values()),
      this.room.genesisHash
    );
  }

  async joinRoom({ canonicalId, showTitle, season, episode }, cachedRawEvents = []) {
    this.destroyed = false;
    const derived = await deriveEpisodeRoom(canonicalId, season, episode);

    const isSameRoom = this.room?.roomHash === derived.roomHash && this.sockets.size > 0;
    if (isSameRoom) {
      this.emitChange();
      return this.getSnapshot();
    }

    this.leaveRoom();
    this.destroyed = false;
    this.room = {
      ...derived,
      canonicalId,
      showTitle
    };
    this.subId = `epm_${derived.roomHash.slice(4, 16)}`;
    this.chainState = orderChainBlocks([], derived.genesisHash);

    // Preload and verify cached raw events immediately (chat blocks + NIP-09 deletions)
    if (Array.isArray(cachedRawEvents) && cachedRawEvents.length > 0) {
      for (const rawEv of cachedRawEvents) {
        if (!rawEv?.id || this.seenEventIds.has(rawEv.id)) continue;
        this.seenEventIds.add(rawEv.id);
        if (rawEv.kind === DELETE_EVENT_KIND) {
          const del = await verifyDeleteEvent(rawEv, derived.roomHash);
          if (del) this.recordDeletion(del);
        } else {
          const res = await verifyChatBlock(rawEv, derived.roomHash);
          if (res.valid) {
            this.blocksById.set(res.block.id, res.block);
          }
        }
      }
      this.recomputeChain();
    }

    for (const url of this.relays) {
      this.connectRelay(url, derived.roomHash);
    }

    this.presenceTimer = setInterval(() => {
      this.broadcastPresence();
      this.emitChange();
    }, PRESENCE_INTERVAL_MS);

    this.emitChange();
    return this.getSnapshot();
  }

  connectRelay(url, expectedRoomHash) {
    if (this.destroyed || !this.room || this.room.roomHash !== expectedRoomHash) return;

    let ws;
    try {
      ws = new this.WebSocketImpl(url);
    } catch {
      this.sockets.set(url, { ws: null, status: "error", eose: false, reconnectTimer: null });
      this.emitChange();
      return;
    }

    const entry = { ws, status: "connecting", eose: false, reconnectTimer: null };
    this.sockets.set(url, entry);

    ws.addEventListener("open", () => {
      if (this.destroyed || !this.room || this.room.roomHash !== expectedRoomHash) {
        try { ws.close(); } catch { /* ignore */ }
        return;
      }
      entry.status = "connected";
      const reqFrame = JSON.stringify([
        "REQ",
        this.subId,
        {
          kinds: [CHAT_EVENT_KIND, PRESENCE_EVENT_KIND, DELETE_EVENT_KIND],
          "#t": [expectedRoomHash],
          limit: 120
        }
      ]);
      try {
        ws.send(reqFrame);
      } catch {
        // Socket closed mid-open
      }
      this.broadcastPresenceToSocket(ws);
      this.emitChange();
    });

    ws.addEventListener("message", (msgEvent) => {
      this.handleRelayFrame(url, expectedRoomHash, msgEvent.data);
    });

    ws.addEventListener("error", () => {
      entry.status = "error";
      this.emitChange();
    });

    ws.addEventListener("close", () => {
      entry.status = "closed";
      entry.eose = false;
      this.emitChange();
      if (!this.destroyed && this.room?.roomHash === expectedRoomHash) {
        entry.reconnectTimer = setTimeout(() => {
          this.connectRelay(url, expectedRoomHash);
        }, RECONNECT_DELAY_MS);
      }
    });
  }

  async handleRelayFrame(relayUrl, expectedRoomHash, rawData) {
    if (this.destroyed || !this.room || this.room.roomHash !== expectedRoomHash) return;

    let frame;
    try {
      frame = JSON.parse(typeof rawData === "string" ? rawData : String(rawData));
    } catch {
      return;
    }
    if (!Array.isArray(frame) || frame.length < 2) return;

    const type = frame[0];

    if (type === "EOSE") {
      const sock = this.sockets.get(relayUrl);
      if (sock) {
        sock.eose = true;
        this.emitChange();
      }
      return;
    }

    if (type === "OK") {
      const [, eventId, accepted] = frame;
      if (accepted && eventId) {
        if (!this.eventRelayAcks.has(eventId)) {
          this.eventRelayAcks.set(eventId, new Set());
        }
        this.eventRelayAcks.get(eventId).add(relayUrl);
        this.emitChange();
      }
      return;
    }

    if (type === "EVENT" && frame[2]) {
      const ev = frame[2];
      if (!ev || typeof ev.id !== "string") return;

      if (ev.kind === PRESENCE_EVENT_KIND) {
        const pres = await verifyPresenceEvent(ev, expectedRoomHash);
        if (pres) {
          const existing = this.presenceByPubkey.get(pres.pubkey);
          const nowSec = Math.floor(Date.now() / 1000);
          if (!existing || pres.createdAt >= existing.createdAt) {
            this.presenceByPubkey.set(pres.pubkey, {
              pubkey: pres.pubkey,
              nick: pres.nick,
              createdAt: pres.createdAt,
              lastSeenSec: nowSec
            });
            this.emitChange();
          }
        }
        return;
      }

      if (ev.kind === DELETE_EVENT_KIND) {
        if (this.seenEventIds.has(ev.id)) return;
        this.seenEventIds.add(ev.id);

        const del = await verifyDeleteEvent(ev, expectedRoomHash);
        if (!del) return;
        if (!this.room || this.room.roomHash !== expectedRoomHash) return;

        this.recordDeletion(del);
        this.persistRoomCache();
        this.emitChange();
        return;
      }

      if (ev.kind === CHAT_EVENT_KIND) {
        // Track relay receipt even for already-seen blocks
        if (!this.eventRelayAcks.has(ev.id)) {
          this.eventRelayAcks.set(ev.id, new Set());
        }
        this.eventRelayAcks.get(ev.id).add(relayUrl);

        if (this.seenEventIds.has(ev.id)) {
          this.emitChange();
          return;
        }
        this.seenEventIds.add(ev.id);

        const verified = await verifyChatBlock(ev, expectedRoomHash);
        if (!verified.valid) return;

        // Guard against room switching during async crypto verification
        if (!this.room || this.room.roomHash !== expectedRoomHash) return;

        this.blocksById.set(verified.block.id, verified.block);
        // Sender of a recent block (<70s) is also clearly online!
        const nowSec = Math.floor(Date.now() / 1000);
        if (nowSec - verified.block.createdAt <= PRESENCE_TTL_SEC) {
          this.presenceByPubkey.set(verified.block.pubkey, {
            pubkey: verified.block.pubkey,
            nick: verified.block.nick,
            createdAt: verified.block.createdAt,
            lastSeenSec: nowSec
          });
        }

        this.recomputeChain();
        this.persistRoomCache();
        this.emitChange();
      }
    }
  }

  persistRoomCache() {
    if (!this.room) return;
    const recentBlocks = this.chainState.ordered.slice(-80);
    const rawEvents = recentBlocks.map((b) => b.rawEvent);
    const seenDeleteIds = new Set();
    for (const b of recentBlocks) {
      const del = this.deletionsByTargetId.get(b.id)?.get(b.pubkey);
      if (del?.rawEvent && !seenDeleteIds.has(del.id)) {
        seenDeleteIds.add(del.id);
        rawEvents.push(del.rawEvent);
      }
    }
    this.onCacheEvents(this.room.roomHash, rawEvents);
  }

  async broadcastPresenceToSocket(ws) {
    if (!this.room || !this.identity?.privkey || ws.readyState !== 1) return;
    try {
      const ev = await createPresenceEvent({
        privkey: this.identity.privkey,
        pubkey: this.identity.pubkey,
        roomHash: this.room.roomHash,
        nick: this.identity.nick
      });
      if (ws.readyState === 1) {
        ws.send(JSON.stringify(["EVENT", ev]));
      }
    } catch {
      // Ignore transient socket close
    }
  }

  async broadcastPresence() {
    if (!this.room || !this.identity?.privkey) return;
    try {
      const ev = await createPresenceEvent({
        privkey: this.identity.privkey,
        pubkey: this.identity.pubkey,
        roomHash: this.room.roomHash,
        nick: this.identity.nick
      });
      const frame = JSON.stringify(["EVENT", ev]);
      for (const { ws, status } of this.sockets.values()) {
        if (status === "connected" && ws?.readyState === 1) {
          try { ws.send(frame); } catch { /* ignore */ }
        }
      }
    } catch {
      // Ignore
    }
  }

  async sendMessage({ text, spoiler = false }) {
    if (!this.room) throw new Error("Aktif bir b\u00f6l\u00fcm odas\u0131 se\u00e7ili de\u011fil.");
    if (!this.identity?.privkey || !this.identity?.pubkey) {
      throw new Error("Kriptografik sohbet kimli\u011fi haz\u0131r de\u011fil.");
    }

    const prevHash = this.chainState.tipHash || this.room.genesisHash;
    const height = this.chainState.nextHeight || 1;

    const signedEvent = await createSignedChatBlock({
      privkey: this.identity.privkey,
      pubkey: this.identity.pubkey,
      roomHash: this.room.roomHash,
      prevHash,
      height,
      nick: this.identity.nick,
      text,
      spoiler
    });

    const verified = await verifyChatBlock(signedEvent, this.room.roomHash);
    if (!verified.valid) {
      throw new Error("Blok do\u011frulanamad\u0131.");
    }

    this.seenEventIds.add(signedEvent.id);
    this.blocksById.set(signedEvent.id, verified.block);
    this.recomputeChain();
    this.persistRoomCache();
    this.emitChange();

    const frame = JSON.stringify(["EVENT", signedEvent]);
    let sentCount = 0;
    for (const { ws, status } of this.sockets.values()) {
      if (status === "connected" && ws?.readyState === 1) {
        try {
          ws.send(frame);
          sentCount++;
        } catch {
          // Ignore closed relay
        }
      }
    }

    return {
      block: verified.block,
      sentToRelays: sentCount
    };
  }

  async deleteMessage(targetEventId) {
    if (!this.room) throw new Error("Aktif bir b\u00f6l\u00fcm odas\u0131 se\u00e7ili de\u011fil.");
    if (!this.identity?.privkey || !this.identity?.pubkey) {
      throw new Error("Kriptografik sohbet kimli\u011fi haz\u0131r de\u011fil.");
    }

    const block = this.blocksById.get(targetEventId);
    if (!block) {
      throw new Error("Silinecek mesaj bulunamad\u0131.");
    }
    if (block.pubkey !== this.identity.pubkey) {
      throw new Error("Yaln\u0131zca kendi mesajlar\u0131n\u0131z\u0131 silebilirsiniz.");
    }

    const deleteEvent = await createDeleteEvent({
      privkey: this.identity.privkey,
      pubkey: this.identity.pubkey,
      roomHash: this.room.roomHash,
      targetEventId
    });

    const verified = await verifyDeleteEvent(deleteEvent, this.room.roomHash);
    if (!verified) {
      throw new Error("Silme iste\u011fi do\u011frulanamad\u0131.");
    }

    this.seenEventIds.add(deleteEvent.id);
    this.recordDeletion(verified);
    this.persistRoomCache();
    this.emitChange();

    const frame = JSON.stringify(["EVENT", deleteEvent]);
    let sentCount = 0;
    for (const { ws, status } of this.sockets.values()) {
      if (status === "connected" && ws?.readyState === 1) {
        try {
          ws.send(frame);
          sentCount++;
        } catch {
          // Ignore closed relay
        }
      }
    }

    return {
      deleteEvent,
      sentToRelays: sentCount
    };
  }

  closeAllSockets() {
    for (const info of this.sockets.values()) {
      if (info.reconnectTimer) clearTimeout(info.reconnectTimer);
      if (info.ws) {
        try {
          if (info.ws.readyState === 1 && this.subId) {
            info.ws.send(JSON.stringify(["CLOSE", this.subId]));
          }
          info.ws.close();
        } catch {
          // Ignore
        }
      }
    }
    this.sockets.clear();
  }

  leaveRoom() {
    if (this.presenceTimer) {
      clearInterval(this.presenceTimer);
      this.presenceTimer = null;
    }
    this.closeAllSockets();
    this.room = null;
    this.subId = null;
    this.blocksById.clear();
    this.deletionsByTargetId.clear();
    this.seenEventIds.clear();
    this.eventRelayAcks.clear();
    this.presenceByPubkey.clear();
    this.chainState = {
      ordered: [],
      tipHash: "",
      nextHeight: 1,
      totalBlocks: 0,
      linkedCount: 0,
      integrityOk: true
    };
  }

  destroy() {
    this.destroyed = true;
    this.leaveRoom();
  }
}