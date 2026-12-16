import test from "node:test";
import assert from "node:assert/strict";
import {
  applyEpisodeVisit,
  advanceToNextEpisode,
  countUncompletedPriorEpisodes,
  markEpisodeStatus,
  markPreviousEpisodesCompleted,
  mergeShows,
  rematchShow,
  resolveInitialTab,
  undoHistoryEntry
} from "../extension/core/engine.js";

function makeResolution(id, title, catalog = {}) {
  return {
    canonicalId: id,
    existingShow: null,
    upgradeFromLocalId: null,
    resolvedVia: "tvmaze-api",
    metadata: {
      canonicalId: id,
      tvmazeId: Number(id.replace("tvmaze:", "")) || null,
      title,
      normalizedTitle: title.toLowerCase(),
      aliases: [title],
      posterUrl: null,
      episodeCatalog: catalog,
      totalSeasons: 2,
      totalEpisodes: Object.keys(catalog).length
    }
  };
}

test("marks first episode as watching, then auto-completes previous when moving to next episode and across season boundary", () => {
  const catalog = {
    "1:6": { name: "Ep 6", abs: 6 },
    "1:7": { name: "Season Finale", abs: 7 },
    "2:1": { name: "Season 2 Premiere", abs: 8 }
  };
  let state = { shows: {}, history: [], settings: {} };

  // Start S01E06
  const r1 = makeResolution("tvmaze:169", "Breaking Bad", catalog);
  const s1 = applyEpisodeVisit(
    state,
    { showTitle: "Breaking Bad", season: 1, episode: 6, seasonExplicit: true, url: "https://a.com/s1e6", hostname: "a.com" },
    r1,
    { now: 1000 }
  );
  state = { ...state, shows: s1.shows, history: s1.history };
  assert.equal(s1.event.changed, true);
  assert.equal(state.shows["tvmaze:169"].episodes["1:6"].status, "watching");
  assert.deepEqual(state.shows["tvmaze:169"].currentEpisode, { season: 1, episode: 6 });

  // Revisit S01E06 (refresh) -> no duplicate change!
  const s1b = applyEpisodeVisit(
    state,
    { showTitle: "Breaking Bad", season: 1, episode: 6, seasonExplicit: true, url: "https://a.com/s1e6", hostname: "a.com" },
    { ...r1, existingShow: state.shows["tvmaze:169"] },
    { now: 1500 }
  );
  assert.equal(s1b.event.changed, false);
  assert.equal(s1b.event.isRevisit, true);

  // Move to S01E07 -> S01E06 auto-completed, S01E07 watching!
  const s2 = applyEpisodeVisit(
    state,
    { showTitle: "Breaking Bad", season: 1, episode: 7, seasonExplicit: true, url: "https://b.com/s1e7", hostname: "b.com" },
    { ...r1, existingShow: state.shows["tvmaze:169"] },
    { now: 2000 }
  );
  state = { ...state, shows: s2.shows, history: s2.history };
  assert.equal(state.shows["tvmaze:169"].episodes["1:6"].status, "completed");
  assert.equal(state.shows["tvmaze:169"].episodes["1:7"].status, "watching");
  assert.deepEqual(s2.event.autoCompleted, [{ season: 1, episode: 6 }]);

  // Cross season boundary to S02E01 -> S01E07 auto-completed!
  const s3 = applyEpisodeVisit(
    state,
    { showTitle: "Breaking Bad", season: 2, episode: 1, seasonExplicit: true, url: "https://b.com/s2e1", hostname: "b.com" },
    { ...r1, existingShow: state.shows["tvmaze:169"] },
    { now: 3000 }
  );
  state = { ...state, shows: s3.shows, history: s3.history };
  assert.equal(state.shows["tvmaze:169"].episodes["1:7"].status, "completed");
  assert.equal(state.shows["tvmaze:169"].episodes["2:1"].status, "watching");
  assert.deepEqual(state.shows["tvmaze:169"].currentEpisode, { season: 2, episode: 1 });
});

test("maps absolute anime episode number to canonical season/episode via catalog", () => {
  const catalog = {
    "1:1": { name: "Ep 1", abs: 1 },
    "1:25": { name: "S1 Finale", abs: 25 },
    "2:1": { name: "S2E1", abs: 26 },
    "2:2": { name: "S2E2", abs: 27 },
    "2:3": { name: "S2E3", abs: 28 }
  };
  let state = { shows: {}, history: [], settings: {} };
  const r1 = makeResolution("tvmaze:919", "Attack on Titan", catalog);

  // User watches "Attack on Titan 28. Bölüm" (seasonExplicit=false)
  const s1 = applyEpisodeVisit(
    state,
    { showTitle: "Attack on Titan", season: 1, episode: 28, seasonExplicit: false, url: "https://anime.tr/aot-28", hostname: "anime.tr" },
    r1,
    { now: 1000 }
  );
  assert.equal(s1.event.season, 2);
  assert.equal(s1.event.episode, 3);
  assert.equal(s1.event.mappedFromAbsolute, 28);
  assert.equal(s1.shows["tvmaze:919"].episodes["2:3"].status, "watching");
});

test("navigating backward does NOT mark a later watching episode as completed", () => {
  let state = { shows: {}, history: [], settings: {} };
  const r1 = makeResolution("tvmaze:1", "Severance");
  const s1 = applyEpisodeVisit(
    state,
    { showTitle: "Severance", season: 1, episode: 5, seasonExplicit: true, url: "https://a.com/5", hostname: "a.com" },
    r1,
    { now: 1000 }
  );
  state = { ...state, shows: s1.shows, history: s1.history };

  const s2 = applyEpisodeVisit(
    state,
    { showTitle: "Severance", season: 1, episode: 2, seasonExplicit: true, url: "https://a.com/2", hostname: "a.com" },
    { ...r1, existingShow: state.shows["tvmaze:1"] },
    { now: 2000 }
  );
  assert.equal(s2.shows["tvmaze:1"].episodes["1:5"].status, "watching");
  assert.equal(s2.shows["tvmaze:1"].episodes["1:2"].status, "watching");
  assert.deepEqual(s2.event.autoCompleted, []);
});

test("undo restores exact prior state cleanly", () => {
  let state = { shows: {}, history: [], settings: {} };
  const r1 = makeResolution("tvmaze:1", "Dark");
  const s1 = applyEpisodeVisit(
    state,
    { showTitle: "Dark", season: 1, episode: 1, seasonExplicit: true, url: "https://a.com/1", hostname: "a.com" },
    r1,
    { now: 1000 }
  );
  state = { ...state, shows: s1.shows, history: s1.history };

  const s2 = applyEpisodeVisit(
    state,
    { showTitle: "Dark", season: 1, episode: 2, seasonExplicit: true, url: "https://a.com/2", hostname: "a.com" },
    { ...r1, existingShow: state.shows["tvmaze:1"] },
    { now: 2000 }
  );
  state = { ...state, shows: s2.shows, history: s2.history };
  assert.equal(state.shows["tvmaze:1"].episodes["1:1"].status, "completed");

  const undone = undoHistoryEntry(state, s2.event.historyId);
  assert.equal(undone.undone, true);
  assert.equal(undone.shows["tvmaze:1"].episodes["1:1"].status, "watching");
  assert.equal(undone.shows["tvmaze:1"].episodes["1:2"], undefined);
});

test("manual advance, manual mark, mergeShows, and rematchShow work cleanly", () => {
  let state = { shows: {}, history: [], settings: {} };
  const r1 = makeResolution("local:show-a", "Show A", { "1:1": { abs: 1 }, "1:2": { abs: 2 } });
  const r2 = makeResolution("tvmaze:99", "Show A Official", { "1:1": { abs: 1 }, "1:2": { abs: 2 }, "1:3": { abs: 3 } });

  const s1 = applyEpisodeVisit(state, { showTitle: "Show A", season: 1, episode: 1, seasonExplicit: true, url: "https://a.com/1", hostname: "a.com" }, r1, { now: 1000 });
  state = { ...state, shows: s1.shows, history: s1.history };
  const s2 = applyEpisodeVisit(state, { showTitle: "Show A Official", season: 1, episode: 2, seasonExplicit: true, url: "https://b.com/2", hostname: "b.com" }, r2, { now: 2000 });
  state = { ...state, shows: s2.shows, history: s2.history };

  // Merge local duplicate into official TVMaze record
  const merged = mergeShows(state, "local:show-a", "tvmaze:99", { now: 3000 });
  state = { ...state, shows: merged.shows, history: merged.history };
  assert.equal(Object.keys(state.shows).length, 1);
  assert.ok(state.shows["tvmaze:99"].episodes["1:1"]);
  assert.ok(state.shows["tvmaze:99"].episodes["1:2"]);

  // Advance manually to next episode
  const adv = advanceToNextEpisode(state, "tvmaze:99", { now: 4000 });
  state = { ...state, shows: adv.shows, history: adv.history };
  assert.equal(state.shows["tvmaze:99"].episodes["1:2"].status, "completed");
  assert.equal(state.shows["tvmaze:99"].episodes["1:3"].status, "watching");

  // Manual toggle to completed
  const done = markEpisodeStatus(state, "tvmaze:99", 1, 3, "completed", { now: 5000 });
  assert.equal(done.shows["tvmaze:99"].episodes["1:3"].status, "completed");

  // Rematch to a different ID migrates cleanly
  const rem = rematchShow(done, "tvmaze:99", {
    canonicalId: "tvmaze:100",
    tvmazeId: 100,
    title: "Show A Remastered",
    normalizedTitle: "show a remastered",
    aliases: ["Show A Remastered"]
  });
  assert.equal(rem.shows["tvmaze:99"], undefined);
  assert.equal(rem.shows["tvmaze:100"].episodes["1:3"].status, "completed");
});

test("mid-series visit reports uncompletedPriorCount and markPreviousEpisodesCompleted catches up cleanly with undo", () => {
  const catalog = {
    "1:1": { name: "Pilot", abs: 1 },
    "1:2": { name: "Ep 2", abs: 2 },
    "1:3": { name: "S1 Finale", abs: 3 },
    "2:1": { name: "S2 Premiere", abs: 4 },
    "2:2": { name: "S2E2", abs: 5 },
    "2:3": { name: "S2E3", abs: 6 }
  };
  let state = { shows: {}, history: [], settings: {} };
  const r1 = makeResolution("tvmaze:500", "Lost", catalog);

  // User forgot to track earlier episodes and opens S02E02 directly
  const visit = applyEpisodeVisit(
    state,
    { showTitle: "Lost", season: 2, episode: 2, seasonExplicit: true, url: "https://a.com/s2e2", hostname: "a.com" },
    r1,
    { now: 1000 }
  );
  state = { ...state, shows: visit.shows, history: visit.history };
  assert.equal(visit.event.uncompletedPriorCount, 4);
  assert.equal(countUncompletedPriorEpisodes(state.shows["tvmaze:500"], 2, 2), 4);

  // One-click "Öncekileri Bitir" marks S01E01..S02E01 completed, keeps S02E02 watching
  const bulk = markPreviousEpisodesCompleted(state, "tvmaze:500", 2, 2, { includeTarget: false, now: 2000 });
  state = { ...state, shows: bulk.shows, history: bulk.history };
  assert.equal(bulk.changed, true);
  assert.equal(bulk.completedCount, 4);
  assert.equal(state.shows["tvmaze:500"].episodes["1:1"].status, "completed");
  assert.equal(state.shows["tvmaze:500"].episodes["1:2"].status, "completed");
  assert.equal(state.shows["tvmaze:500"].episodes["1:3"].status, "completed");
  assert.equal(state.shows["tvmaze:500"].episodes["2:1"].status, "completed");
  assert.equal(state.shows["tvmaze:500"].episodes["2:2"].status, "watching");
  assert.equal(state.shows["tvmaze:500"].episodes["2:3"], undefined);
  assert.equal(countUncompletedPriorEpisodes(state.shows["tvmaze:500"], 2, 2), 0);

  // Undo reverts all 4 bulk-completed episodes cleanly
  const undone = undoHistoryEntry(state, bulk.historyId);
  assert.equal(undone.undone, true);
  assert.equal(undone.shows["tvmaze:500"].episodes["1:1"], undefined);
  assert.equal(undone.shows["tvmaze:500"].episodes["2:1"], undefined);
  assert.equal(undone.shows["tvmaze:500"].episodes["2:2"].status, "watching");

  // "Buraya Kadar Bitir" (includeTarget=true) marks S01E01..S02E02 including S02E02
  const upTo = markPreviousEpisodesCompleted(undone, "tvmaze:500", 2, 2, { includeTarget: true, now: 3000 });
  assert.equal(upTo.changed, true);
  assert.equal(upTo.completedCount, 5);
  assert.equal(upTo.shows["tvmaze:500"].episodes["2:2"].status, "completed");
});

test("autoMarkPriorEpisodes setting automatically completes all prior episodes on first mid-series visit", () => {
  const catalog = {
    "1:1": { name: "Ep 1", abs: 1 },
    "1:2": { name: "Ep 2", abs: 2 },
    "2:1": { name: "S2E1", abs: 3 },
    "2:2": { name: "S2E2", abs: 4 }
  };
  const state = { shows: {}, history: [], settings: { autoMarkPriorEpisodes: true } };
  const r1 = makeResolution("tvmaze:501", "Dark", catalog);

  const visit = applyEpisodeVisit(
    state,
    { showTitle: "Dark", season: 2, episode: 2, seasonExplicit: true, url: "https://a.com/s2e2", hostname: "a.com" },
    r1,
    { now: 1000 }
  );
  assert.equal(visit.event.uncompletedPriorCount, 0);
  assert.equal(visit.event.autoCompleted.length, 3);
  assert.equal(visit.shows["tvmaze:501"].episodes["1:1"].status, "completed");
  assert.equal(visit.shows["tvmaze:501"].episodes["1:2"].status, "completed");
  assert.equal(visit.shows["tvmaze:501"].episodes["2:1"].status, "completed");
  assert.equal(visit.shows["tvmaze:501"].episodes["2:2"].status, "watching");
});

test("markPreviousEpisodesCompleted falls back to 1..(episode-1) for offline shows without catalog", () => {
  let state = { shows: {}, history: [], settings: {} };
  const r1 = makeResolution("local:offline-show", "Offline Show", {});
  const visit = applyEpisodeVisit(
    state,
    { showTitle: "Offline Show", season: 1, episode: 4, seasonExplicit: true, url: "https://a.com/4", hostname: "a.com" },
    r1,
    { now: 1000 }
  );
  state = { ...state, shows: visit.shows, history: visit.history };
  assert.equal(visit.event.uncompletedPriorCount, 3);

  const bulk = markPreviousEpisodesCompleted(state, "local:offline-show", 1, 4, { includeTarget: false, now: 2000 });
  assert.equal(bulk.completedCount, 3);
  assert.equal(bulk.shows["local:offline-show"].episodes["1:1"].status, "completed");
  assert.equal(bulk.shows["local:offline-show"].episodes["1:2"].status, "completed");
  assert.equal(bulk.shows["local:offline-show"].episodes["1:3"].status, "completed");
  assert.equal(bulk.shows["local:offline-show"].episodes["1:4"].status, "watching");
});

test("resolveInitialTab restores chat when last on chat, otherwise picks most recently watched movie or show", () => {
  const shows = { "tvmaze:1": { lastWatchedAt: 1000 } };
  const movies = { "itunes:2": { lastWatchedAt: 2000 } };

  // Last left on Chat -> always reopen Chat
  assert.equal(
    resolveInitialTab({ lastUiTab: "chat", shows, movies }),
    "chat"
  );

  // Not on Chat, most recent media is a movie -> Movies tab
  assert.equal(
    resolveInitialTab({ lastUiTab: "shows", shows, movies }),
    "movies"
  );

  // Not on Chat, most recent media is a show -> Shows tab
  assert.equal(
    resolveInitialTab({
      lastUiTab: "movies",
      shows: { "tvmaze:1": { lastWatchedAt: 5000 } },
      movies
    }),
    "shows"
  );

  // Active tab currently playing a movie overrides older show timestamp
  assert.equal(
    resolveInitialTab({
      lastUiTab: "shows",
      activeTab: { detection: { detected: true, mediaType: "movie" } },
      shows: { "tvmaze:1": { lastWatchedAt: 9000 } },
      movies
    }),
    "movies"
  );

  // Empty library defaults to shows
  assert.equal(resolveInitialTab({}), "shows");
});