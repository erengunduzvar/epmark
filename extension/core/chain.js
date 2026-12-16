/**
 * Epmark Cryptographic Episode Hash-Chain (NIP-01 + NIP-13 PoW + prevHash DAG).
 *
 * Every chat message in an episode room is a cryptographically signed block:
 * - Linked to the previous tip block via `prevHash` (forming an immutable hash-chain/DAG)
 * - Protected against spam with 8-bit SHA-256 Proof-of-Work (`id` starts with "00")
 * - Signed with the author's secp256k1 BIP-340 Schnorr keypair
 * - Canonical room hash hides which streaming site domain the viewer is on
 */

import { schnorrSign, schnorrVerify, sha256Hex } from "./crypto.js";

export const CHAT_EVENT_KIND = 8642;      // Regular persistent Nostr event kind
export const PRESENCE_EVENT_KIND = 28642; // Ephemeral NIP-01 presence heartbeat (20000..29999)
export const DELETE_EVENT_KIND = 5;       // Standard NIP-09 Event Deletion Request
export const POW_HEX_PREFIX = "00";       // 8-bit Proof-of-Work (~256 hashes, ~2-5ms in JS)
export const MAX_MESSAGE_LENGTH = 600;
export const MAX_NICK_LENGTH = 28;

export async function deriveEpisodeRoom(canonicalId, season, episode) {
  const cleanId = String(canonicalId || "").trim().toLowerCase();
  const s = Number(season) || 1;
  const e = Number(episode) || 1;
  const seed = `epmark:v1:room:${cleanId}:S${s}:E${e}`;
  const fullHash = await sha256Hex(seed);
  const roomHash = `epm_${fullHash.slice(0, 28)}`;
  const genesisHash = await sha256Hex(`epmark:v1:genesis:${roomHash}`);
  return {
    roomKey: `${cleanId}:${s}:${e}`,
    roomHash,
    genesisHash,
    season: s,
    episode: e
  };
}

export function serializeNostrEvent(ev) {
  return JSON.stringify([
    0,
    ev.pubkey,
    ev.created_at,
    ev.kind,
    ev.tags,
    ev.content
  ]);
}

export async function computeEventId(ev) {
  return sha256Hex(serializeNostrEvent(ev));
}

function countLeadingZeroBits(hex) {
  let bits = 0;
  for (let i = 0; i < hex.length; i++) {
    const nibble = parseInt(hex[i], 16);
    if (nibble === 0) {
      bits += 4;
    } else {
      if (nibble < 2) bits += 3;
      else if (nibble < 4) bits += 2;
      else if (nibble < 8) bits += 1;
      break;
    }
  }
  return bits;
}

/**
 * Mines an 8-bit Proof-of-Work block linked to `prevHash` and signs it with BIP-340 Schnorr.
 */
export async function createSignedChatBlock({
  privkey,
  pubkey,
  roomHash,
  prevHash,
  height = 1,
  nick,
  text,
  spoiler = false,
  createdAt = Math.floor(Date.now() / 1000),
  requirePow = true
}) {
  const cleanText = String(text || "").trim().slice(0, MAX_MESSAGE_LENGTH);
  if (!cleanText) throw new Error("Mesaj bo\u015f olamaz.");
  const cleanNick = String(nick || "\u0130zleyici").trim().slice(0, MAX_NICK_LENGTH) || "\u0130zleyici";

  const content = JSON.stringify({
    v: 1,
    nick: cleanNick,
    text: cleanText,
    spoiler: Boolean(spoiler),
    prevHash,
    height: Number(height) || 1
  });

  let nonce = 0;
  let id = "";
  let tags = [];

  while (true) {
    tags = [
      ["t", roomHash],
      ["prev", prevHash, String(height)],
      ["nonce", String(nonce), "8"]
    ];
    const draft = {
      pubkey: pubkey.toLowerCase(),
      created_at: createdAt,
      kind: CHAT_EVENT_KIND,
      tags,
      content
    };
    id = await computeEventId(draft);
    if (!requirePow || id.startsWith(POW_HEX_PREFIX)) {
      const sig = await schnorrSign(id, privkey);
      return {
        ...draft,
        id,
        sig
      };
    }
    nonce++;
    // Yield occasionally so UI thread never stutters even on slow devices
    if (nonce % 200 === 0) {
      await new Promise((r) => setTimeout(r, 0));
    }
  }
}

/**
 * Creates a lightweight ephemeral NIP-01 presence heartbeat event (no PoW needed).
 */
export async function createPresenceEvent({
  privkey,
  pubkey,
  roomHash,
  nick,
  createdAt = Math.floor(Date.now() / 1000)
}) {
  const draft = {
    pubkey: pubkey.toLowerCase(),
    created_at: createdAt,
    kind: PRESENCE_EVENT_KIND,
    tags: [["t", roomHash]],
    content: JSON.stringify({
      v: 1,
      type: "presence",
      nick: String(nick || "\u0130zleyici").trim().slice(0, MAX_NICK_LENGTH)
    })
  };
  const id = await computeEventId(draft);
  const sig = await schnorrSign(id, privkey);
  return { ...draft, id, sig };
}

/**
 * Creates a standard NIP-09 (kind: 5) Event Deletion Request signed by the message author.
 * Includes the room's `t` tag so active room subscribers receive deletions in real time.
 */
export async function createDeleteEvent({
  privkey,
  pubkey,
  roomHash,
  targetEventId,
  reason = "",
  createdAt = Math.floor(Date.now() / 1000)
}) {
  const cleanTarget = String(targetEventId || "").trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleanTarget)) {
    throw new Error("Ge\u00e7ersiz mesaj kimli\u011fi.");
  }
  const draft = {
    pubkey: pubkey.toLowerCase(),
    created_at: createdAt,
    kind: DELETE_EVENT_KIND,
    tags: [
      ["e", cleanTarget],
      ["k", String(CHAT_EVENT_KIND)],
      ["t", roomHash]
    ],
    content: String(reason || "").trim().slice(0, 120)
  };
  const id = await computeEventId(draft);
  const sig = await schnorrSign(id, privkey);
  return { ...draft, id, sig };
}

/**
 * Cryptographically verifies a Nostr chat block:
 * 1. Event structure & room tag match
 * 2. Canonical SHA-256 event ID matches payload
 * 3. Proof-of-Work difficulty check (8 bits)
 * 4. BIP-340 Schnorr signature check
 */
export async function verifyChatBlock(event, expectedRoomHash, { requirePow = true } = {}) {
  try {
    if (!event || typeof event !== "object") return { valid: false, reason: "malformed" };
    if (event.kind !== CHAT_EVENT_KIND) return { valid: false, reason: "wrong_kind" };
    if (typeof event.pubkey !== "string" || !/^[0-9a-f]{64}$/.test(event.pubkey)) {
      return { valid: false, reason: "bad_pubkey" };
    }
    if (!Number.isInteger(event.created_at) || !Array.isArray(event.tags)) {
      return { valid: false, reason: "bad_fields" };
    }

    const roomTag = event.tags.find((t) => Array.isArray(t) && t[0] === "t")?.[1];
    if (expectedRoomHash && roomTag !== expectedRoomHash) {
      return { valid: false, reason: "wrong_room" };
    }

    if (requirePow && !String(event.id || "").startsWith(POW_HEX_PREFIX)) {
      return { valid: false, reason: "insufficient_pow" };
    }

    const computedId = await computeEventId(event);
    if (computedId !== event.id) {
      return { valid: false, reason: "id_mismatch" };
    }

    const sigOk = await schnorrVerify(event.id, event.sig, event.pubkey);
    if (!sigOk) {
      return { valid: false, reason: "invalid_signature" };
    }

    const parsed = JSON.parse(event.content);
    if (!parsed || typeof parsed.text !== "string" || !parsed.text.trim()) {
      return { valid: false, reason: "empty_content" };
    }
    const prevTag = event.tags.find((t) => Array.isArray(t) && t[0] === "prev");
    const prevHash = parsed.prevHash || prevTag?.[1] || "";
    const height = Number(parsed.height || prevTag?.[2] || 1);
    if (!/^[0-9a-f]{64}$/.test(prevHash)) {
      return { valid: false, reason: "bad_prev_hash" };
    }

    return {
      valid: true,
      block: {
        id: event.id,
        prevHash,
        height: Number.isInteger(height) && height >= 1 ? height : 1,
        pubkey: event.pubkey,
        sig: event.sig,
        createdAt: event.created_at,
        roomHash: roomTag,
        nick: String(parsed.nick || "\u0130zleyici").slice(0, MAX_NICK_LENGTH),
        text: parsed.text.trim().slice(0, MAX_MESSAGE_LENGTH),
        spoiler: Boolean(parsed.spoiler),
        powBits: countLeadingZeroBits(event.id),
        rawEvent: event
      }
    };
  } catch {
    return { valid: false, reason: "parse_error" };
  }
}

export async function verifyPresenceEvent(event, expectedRoomHash) {
  try {
    if (!event || event.kind !== PRESENCE_EVENT_KIND) return null;
    if (typeof event.pubkey !== "string" || !/^[0-9a-f]{64}$/.test(event.pubkey)) return null;
    const roomTag = event.tags?.find((t) => Array.isArray(t) && t[0] === "t")?.[1];
    if (expectedRoomHash && roomTag !== expectedRoomHash) return null;
    const computedId = await computeEventId(event);
    if (computedId !== event.id) return null;
    const sigOk = await schnorrVerify(event.id, event.sig, event.pubkey);
    if (!sigOk) return null;
    const parsed = JSON.parse(event.content || "{}");
    return {
      pubkey: event.pubkey,
      nick: String(parsed.nick || "\u0130zleyici").slice(0, MAX_NICK_LENGTH),
      createdAt: event.created_at
    };
  } catch {
    return null;
  }
}

/**
 * Cryptographically verifies a NIP-09 (kind: 5) Event Deletion Request.
 * Caller must still verify `deletion.pubkey === targetBlock.pubkey` before applying!
 */
export async function verifyDeleteEvent(event, expectedRoomHash) {
  try {
    if (!event || event.kind !== DELETE_EVENT_KIND) return null;
    if (typeof event.pubkey !== "string" || !/^[0-9a-f]{64}$/.test(event.pubkey)) return null;
    if (!Number.isInteger(event.created_at) || !Array.isArray(event.tags)) return null;
    const roomTag = event.tags.find((t) => Array.isArray(t) && t[0] === "t")?.[1];
    if (expectedRoomHash && roomTag !== expectedRoomHash) return null;

    const targetIds = event.tags
      .filter((t) => Array.isArray(t) && t[0] === "e" && typeof t[1] === "string" && /^[0-9a-f]{64}$/.test(t[1]))
      .map((t) => t[1].toLowerCase());
    if (targetIds.length === 0) return null;

    const computedId = await computeEventId(event);
    if (computedId !== event.id) return null;
    const sigOk = await schnorrVerify(event.id, event.sig, event.pubkey);
    if (!sigOk) return null;

    return {
      id: event.id,
      pubkey: event.pubkey,
      targetIds: Array.from(new Set(targetIds)),
      createdAt: event.created_at,
      rawEvent: event
    };
  } catch {
    return null;
  }
}

/**
 * Topologically orders verified blocks into a deterministic hash-chain/DAG sequence
 * and computes chain integrity metadata + next tip hash for new blocks.
 */
export function orderChainBlocks(blocks, genesisHash) {
  const byId = new Map();
  for (const b of blocks) {
    if (b?.id && !byId.has(b.id)) {
      byId.set(b.id, { ...b });
    }
  }

  const childrenMap = new Map();
  const roots = [];

  const cmpDeterministic = (a, b) => {
    if (a.createdAt !== b.createdAt) return a.createdAt - b.createdAt;
    return a.id.localeCompare(b.id);
  };

  for (const b of byId.values()) {
    if (b.prevHash === genesisHash) {
      b.linkStatus = "genesis";
      roots.push(b);
    } else if (byId.has(b.prevHash)) {
      b.linkStatus = "linked";
      if (!childrenMap.has(b.prevHash)) childrenMap.set(b.prevHash, []);
      childrenMap.get(b.prevHash).push(b);
    } else {
      // Parent precedes relay history window
      b.linkStatus = "partial-root";
      roots.push(b);
    }
  }

  roots.sort(cmpDeterministic);
  for (const kids of childrenMap.values()) {
    kids.sort(cmpDeterministic);
    if (kids.length > 1) {
      // Mark concurrent branches merged deterministically
      for (let i = 1; i < kids.length; i++) {
        kids[i].linkStatus = "branch-merged";
      }
    }
  }

  // Causal topological traversal (Kahn's priority order by timestamp, id)
  const ordered = [];
  const ready = [...roots];
  const visited = new Set();

  while (ready.length > 0) {
    ready.sort(cmpDeterministic);
    const current = ready.shift();
    if (visited.has(current.id)) continue;
    visited.add(current.id);
    ordered.push(current);

    const kids = childrenMap.get(current.id) || [];
    for (const child of kids) {
      if (!visited.has(child.id)) {
        ready.push(child);
      }
    }
  }

  // Safety catch for any cycle anomaly (cryptographically impossible with SHA-256)
  for (const b of Array.from(byId.values()).sort(cmpDeterministic)) {
    if (!visited.has(b.id)) ordered.push(b);
  }

  const tipBlock = ordered.length > 0 ? ordered[ordered.length - 1] : null;
  const tipHash = tipBlock ? tipBlock.id : genesisHash;
  const nextHeight = tipBlock ? tipBlock.height + 1 : 1;
  const linkedCount = ordered.filter(
    (b) => b.linkStatus === "genesis" || b.linkStatus === "linked" || b.linkStatus === "branch-merged"
  ).length;

  return {
    ordered,
    tipHash,
    nextHeight,
    totalBlocks: ordered.length,
    linkedCount,
    integrityOk: ordered.length === 0 || linkedCount > 0
  };
}