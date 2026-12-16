import test from "node:test";
import assert from "node:assert/strict";
import { generateKeyPair, schnorrSign, schnorrVerify, sha256Hex } from "../extension/core/crypto.js";
import {
  createDeleteEvent,
  createSignedChatBlock,
  deriveEpisodeRoom,
  orderChainBlocks,
  verifyChatBlock,
  verifyDeleteEvent
} from "../extension/core/chain.js";
import { EpisodeChatClient } from "../extension/core/nostr-chat.js";

test("BIP-340 Schnorr generates valid keypairs, signs, verifies, and rejects tampering", async () => {
  const alice = generateKeyPair();
  const bob = generateKeyPair();
  const msgHash = await sha256Hex("epmark-block-payload");

  const sig = await schnorrSign(msgHash, alice.privkey);
  assert.equal(await schnorrVerify(msgHash, sig, alice.pubkey), true);

  // Wrong public key must fail
  assert.equal(await schnorrVerify(msgHash, sig, bob.pubkey), false);

  // Tampered message hash must fail
  const tamperedHash = await sha256Hex("epmark-block-payload-tampered");
  assert.equal(await schnorrVerify(tamperedHash, sig, alice.pubkey), false);
});

test("deterministic room derivation produces identical roomHash for same canonical episode", async () => {
  const roomA = await deriveEpisodeRoom("tvmaze:27436", 1, 3);
  const roomB = await deriveEpisodeRoom("TVMAZE:27436", "1", "3");
  const roomOtherEp = await deriveEpisodeRoom("tvmaze:27436", 1, 4);

  assert.equal(roomA.roomHash, roomB.roomHash);
  assert.equal(roomA.genesisHash, roomB.genesisHash);
  assert.notEqual(roomA.roomHash, roomOtherEp.roomHash);
});

test("mines 8-bit PoW hash-chain blocks, verifies integrity, and deterministically merges concurrent forks", async () => {
  const alice = generateKeyPair();
  const bob = generateKeyPair();
  const carol = generateKeyPair();
  const room = await deriveEpisodeRoom("tvmaze:169", 1, 1);

  // Block 1 (Genesis child)
  const ev1 = await createSignedChatBlock({
    privkey: alice.privkey,
    pubkey: alice.pubkey,
    roomHash: room.roomHash,
    prevHash: room.genesisHash,
    height: 1,
    nick: "Alice",
    text: "Bu bolum efsane basladi!",
    createdAt: 1000
  });
  assert.ok(ev1.id.startsWith("00"), "Block ID must satisfy 8-bit PoW");

  const v1 = await verifyChatBlock(ev1, room.roomHash);
  assert.equal(v1.valid, true);

  // Concurrent blocks 2a (Bob) and 2b (Carol) both referencing Block 1!
  const ev2a = await createSignedChatBlock({
    privkey: bob.privkey,
    pubkey: bob.pubkey,
    roomHash: room.roomHash,
    prevHash: ev1.id,
    height: 2,
    nick: "Bob",
    text: "Katiliyorum!",
    createdAt: 1005
  });
  const ev2b = await createSignedChatBlock({
    privkey: carol.privkey,
    pubkey: carol.pubkey,
    roomHash: room.roomHash,
    prevHash: ev1.id,
    height: 2,
    nick: "Carol",
    text: "Son sahneye dikkat",
    spoiler: true,
    createdAt: 1006
  });

  const v2a = await verifyChatBlock(ev2a, room.roomHash);
  const v2b = await verifyChatBlock(ev2b, room.roomHash);
  assert.equal(v2a.valid, true);
  assert.equal(v2b.valid, true);

  // Tamper content -> must be rejected!
  const forged = { ...ev2a, content: JSON.stringify({ v: 1, nick: "Bob", text: "Hacked", prevHash: ev1.id, height: 2 }) };
  const vForged = await verifyChatBlock(forged, room.roomHash);
  assert.equal(vForged.valid, false);
  assert.equal(vForged.reason, "id_mismatch");

  // Order out-of-order arrivals deterministically
  const chainA = orderChainBlocks([v2b.block, v1.block, v2a.block], room.genesisHash);
  const chainB = orderChainBlocks([v2a.block, v2b.block, v1.block], room.genesisHash);

  assert.deepEqual(
    chainA.ordered.map((b) => b.id),
    chainB.ordered.map((b) => b.id)
  );
  assert.equal(chainA.ordered[0].id, ev1.id);
  assert.equal(chainA.ordered[0].linkStatus, "genesis");
  assert.equal(chainA.linkedCount, 3);
  assert.equal(chainA.nextHeight, 3);
});

test("live Nostr relays: two browsers chat in real time AND a late third browser retrieves persistent hash-chain after both leave", async () => {
  const uniqueEpisodeSeed = `tvmaze:epmark-e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const testRelays = ["wss://nos.lol", "wss://relay.primal.net"];

  const aliceKey = generateKeyPair();
  const bobKey = generateKeyPair();
  const carolKey = generateKeyPair();

  const waitFor = (predicate, timeoutMs = 6500) =>
    new Promise((resolve, reject) => {
      const start = Date.now();
      const timer = setInterval(() => {
        if (predicate()) {
          clearInterval(timer);
          resolve();
        } else if (Date.now() - start > timeoutMs) {
          clearInterval(timer);
          reject(new Error("Timed out waiting for relay sync"));
        }
      }, 80);
    });

  const clientA = new EpisodeChatClient({
    relays: testRelays,
    identity: { ...aliceKey, nick: "Eren" }
  });
  const clientB = new EpisodeChatClient({
    relays: testRelays,
    identity: { ...bobKey, nick: "Mert" }
  });

  try {
    await Promise.all([
      clientA.joinRoom({ canonicalId: uniqueEpisodeSeed, showTitle: "Breaking Bad", season: 1, episode: 3 }),
      clientB.joinRoom({ canonicalId: uniqueEpisodeSeed, showTitle: "Breaking Bad", season: 1, episode: 3 })
    ]);

    await waitFor(() => clientA.getSnapshot().connectedRelays >= 1 && clientB.getSnapshot().connectedRelays >= 1);

    // Browser A sends Block #1 (Genesis -> Block #1)
    const sent1 = await clientA.sendMessage({ text: "S01E03 bodrum sahnesi cok iyi!" });
    assert.ok(sent1.sentToRelays >= 1);

    // Browser B receives Block #1 live!
    await waitFor(() => clientB.getSnapshot().totalBlocks >= 1);
    const snapB1 = clientB.getSnapshot();
    assert.equal(snapB1.blocks[0].text, "S01E03 bodrum sahnesi cok iyi!");
    assert.equal(snapB1.blocks[0].linkStatus, "genesis");

    // Browser B replies with Block #2 (prevHash automatically links to Block #1!)
    await clientB.sendMessage({ text: "Tabak kirigi detayi inanilmazdi", spoiler: true });

    // Browser A receives Block #2 live and verifies 2-block chain!
    await waitFor(() => clientA.getSnapshot().totalBlocks >= 2);
    const snapA2 = clientA.getSnapshot();
    assert.equal(snapA2.totalBlocks, 2);
    assert.equal(snapA2.blocks[1].prevHash, snapA2.blocks[0].id);
    assert.equal(snapA2.blocks[1].linkStatus, "linked");
    assert.equal(snapA2.blocks[1].spoiler, true);
  } finally {
    // BOTH Browser A and Browser B disconnect completely!
    clientA.destroy();
    clientB.destroy();
  }

  // Now Browser C opens the same episode later when nobody else is online!
  const clientC = new EpisodeChatClient({
    relays: testRelays,
    identity: { ...carolKey, nick: "Zeynep" }
  });

  try {
    await clientC.joinRoom({ canonicalId: uniqueEpisodeSeed, showTitle: "Breaking Bad", season: 1, episode: 3 });
    await waitFor(() => clientC.getSnapshot().totalBlocks >= 2);

    const snapC = clientC.getSnapshot();
    assert.equal(snapC.totalBlocks, 2);
    assert.equal(snapC.linkedCount, 2);
    assert.equal(snapC.blocks[0].nick, "Eren");
    assert.equal(snapC.blocks[1].nick, "Mert");
    assert.equal(snapC.blocks[1].prevHash, snapC.blocks[0].id);
  } finally {
    clientC.destroy();
  }
});

test("NIP-09 delete event verifies author-only deletion and preserves hash-chain linkage", async () => {
  const alice = generateKeyPair();
  const bob = generateKeyPair();
  const room = await deriveEpisodeRoom("tvmaze:777", 2, 1);

  const ev1 = await createSignedChatBlock({
    privkey: alice.privkey,
    pubkey: alice.pubkey,
    roomHash: room.roomHash,
    prevHash: room.genesisHash,
    height: 1,
    nick: "Alice",
    text: "Yanlislikla yazdim",
    createdAt: 1000
  });
  const ev2 = await createSignedChatBlock({
    privkey: bob.privkey,
    pubkey: bob.pubkey,
    roomHash: room.roomHash,
    prevHash: ev1.id,
    height: 2,
    nick: "Bob",
    text: "Cevap verdim",
    createdAt: 1005
  });

  // Bob attempts to delete Alice's message -> valid Nostr event, but MUST NOT delete Alice's block
  const bobFakeDelete = await createDeleteEvent({
    privkey: bob.privkey,
    pubkey: bob.pubkey,
    roomHash: room.roomHash,
    targetEventId: ev1.id,
    createdAt: 1010
  });
  assert.ok(await verifyDeleteEvent(bobFakeDelete, room.roomHash));

  // Alice deletes her own message -> valid and matches author pubkey
  const aliceDelete = await createDeleteEvent({
    privkey: alice.privkey,
    pubkey: alice.pubkey,
    roomHash: room.roomHash,
    targetEventId: ev1.id,
    createdAt: 1015
  });
  assert.ok(await verifyDeleteEvent(aliceDelete, room.roomHash));
  assert.equal(await verifyDeleteEvent({ ...aliceDelete, content: "tampered" }, room.roomHash), null);

  // Offline client using dummy WebSocket checks cached preload + author-only enforcement
  class DummyWS {
    constructor() { this.readyState = 0; }
    addEventListener() {}
    send() {}
    close() {}
  }

  const client = new EpisodeChatClient({
    relays: ["wss://offline.local"],
    identity: { ...bob, nick: "Bob" },
    WebSocketImpl: DummyWS
  });

  try {
    // Load ev1, ev2, and Bob's unauthorized delete -> ev1 must NOT be deleted
    await client.joinRoom(
      { canonicalId: "tvmaze:777", showTitle: "Test", season: 2, episode: 1 },
      [ev1, ev2, bobFakeDelete]
    );
    let snap = client.getSnapshot();
    assert.equal(snap.blocks.length, 2);
    assert.equal(snap.blocks[0].deleted, false);
    assert.equal(snap.blocks[1].deleted, false);

    // Bob calling deleteMessage on Alice's block must reject
    await assert.rejects(() => client.deleteMessage(ev1.id), /kendi mesajlar/);

    // Receiving Alice's signed NIP-09 delete marks ev1 deleted while keeping ev2 linked!
    await client.handleRelayFrame("wss://offline.local", room.roomHash, JSON.stringify(["EVENT", "sub", aliceDelete]));
    snap = client.getSnapshot();
    assert.equal(snap.blocks[0].id, ev1.id);
    assert.equal(snap.blocks[0].deleted, true);
    assert.equal(snap.blocks[1].id, ev2.id);
    assert.equal(snap.blocks[1].deleted, false);
    assert.equal(snap.blocks[1].prevHash, ev1.id);
    assert.equal(snap.blocks[1].linkStatus, "linked");
  } finally {
    client.destroy();
  }
});