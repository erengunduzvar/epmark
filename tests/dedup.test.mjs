import test from "node:test";
import assert from "node:assert/strict";
import { resolveCanonicalShow } from "../extension/core/dedup.js";
import { applyEpisodeVisit } from "../extension/core/engine.js";

function createMockTvMazeFetch() {
  return async (url) => {
    const u = String(url).toLowerCase();
    if (u.includes("/search/shows?q=la%20casa%20de%20papel")) {
      return {
        ok: true,
        json: async () => [
          {
            score: 0.9,
            show: {
              id: 27436,
              name: "La Casa de Papel",
              weight: 99,
              premiered: "2017-05-02",
              status: "Ended",
              genres: ["Drama", "Crime"],
              externals: { imdb: "tt6468322", thetvdb: 327417 },
              image: { medium: "https://static.tvmaze.com/lcdp.jpg" }
            }
          }
        ]
      };
    }
    if (u.includes("/search/shows?q=money%20heist")) {
      return {
        ok: true,
        json: async () => [
          {
            score: 0.69,
            show: {
              id: 59307,
              name: "Money Heist: Korea - Joint Economic Area",
              weight: 51,
              premiered: "2022-06-24",
              status: "Ended",
              genres: ["Drama"],
              externals: { imdb: "tt13696452", thetvdb: 392647 }
            }
          },
          {
            score: 0.53,
            show: {
              id: 27436,
              name: "La Casa de Papel",
              weight: 99,
              premiered: "2017-05-02",
              status: "Ended",
              genres: ["Drama", "Crime"],
              externals: { imdb: "tt6468322", thetvdb: 327417 },
              image: { medium: "https://static.tvmaze.com/lcdp.jpg" }
            }
          }
        ]
      };
    }
    if (u.includes("/shows/27436/akas")) {
      return { ok: true, json: async () => [{ name: "Money Heist" }, { name: "Paper House" }] };
    }
    if (u.includes("/shows/59307/akas")) {
      return { ok: true, json: async () => [{ name: "Money Heist: Korea" }] };
    }
    if (u.includes("/shows/27436/episodes")) {
      return {
        ok: true,
        json: async () => [
          { season: 1, number: 1, name: "Efectuar lo acordado", airdate: "2017-05-02", runtime: 70 },
          { season: 1, number: 2, name: "Imprudencias letales", airdate: "2017-05-09", runtime: 70 },
          { season: 1, number: 3, name: "Errar al disparar", airdate: "2017-05-16", runtime: 70 }
        ]
      };
    }
    return { ok: true, json: async () => [] };
  };
}

test("same series watched as La Casa de Papel on site A and Money Heist on site B never duplicates", async () => {
  const mockFetch = createMockTvMazeFetch();
  let state = { shows: {}, history: [], settings: {} };

  // Site 1: Turkish streaming site calls it "La Casa de Papel"
  const res1 = await resolveCanonicalShow("La Casa de Papel", {
    showsMap: state.shows,
    fetchImpl: mockFetch
  });
  assert.equal(res1.canonicalId, "tvmaze:27436");

  const step1 = applyEpisodeVisit(
    state,
    { showTitle: "La Casa de Papel", season: 1, episode: 1, seasonExplicit: true, url: "https://dizibox.tv/la-casa-de-papel-1-sezon-1-bolum", hostname: "dizibox.tv" },
    res1,
    { now: 1000 }
  );
  state.shows = step1.shows;
  state.history = step1.history;

  // Site 2: Netflix calls it "Money Heist" — MUST hit Layer 1 exact alias (from TVMaze AKAs!) with ZERO duplicate!
  const res2 = await resolveCanonicalShow("Money Heist", {
    showsMap: state.shows,
    fetchImpl: mockFetch
  });
  assert.equal(res2.canonicalId, "tvmaze:27436");
  assert.equal(res2.resolvedVia, "local-exact");

  const step2 = applyEpisodeVisit(
    state,
    { showTitle: "Money Heist", season: 1, episode: 2, seasonExplicit: true, url: "https://netflix.com/watch/80192098", hostname: "netflix.com" },
    res2,
    { now: 2000 }
  );
  state.shows = step2.shows;

  assert.equal(Object.keys(state.shows).length, 1);
  const show = state.shows["tvmaze:27436"];
  assert.equal(show.episodes["1:1"].status, "completed");
  assert.equal(show.episodes["1:2"].status, "watching");
  assert.deepEqual(show.domainsSeen.sort(), ["dizibox.tv", "netflix.com"]);
});

test("Money Heist first (empty library) disambiguates to La Casa de Papel (27436) via AKA instead of Korea spinoff", async () => {
  const mockFetch = createMockTvMazeFetch();
  const res = await resolveCanonicalShow("Money Heist", {
    showsMap: {},
    fetchImpl: mockFetch
  });

  assert.equal(res.canonicalId, "tvmaze:27436");
  assert.equal(res.metadata.title, "La Casa de Papel");
});

test("offline local show upgrades seamlessly to tvmaze canonical ID without duplicating episodes", async () => {
  const mockFetch = createMockTvMazeFetch();
  let state = { shows: {}, history: [], settings: {} };

  // Visit 1 while offline
  const offlineRes = await resolveCanonicalShow("La Casa de Papel", {
    showsMap: state.shows,
    allowNetwork: false,
    now: 1000
  });
  assert.equal(offlineRes.canonicalId, "local:la-casa-de-papel");

  const step1 = applyEpisodeVisit(
    state,
    { showTitle: "La Casa de Papel", season: 1, episode: 1, seasonExplicit: true, url: "https://dizibox.tv/ep1", hostname: "dizibox.tv" },
    offlineRes,
    { now: 1000 }
  );
  state.shows = step1.shows;

  // Visit 2 when back online on another site
  const onlineRes = await resolveCanonicalShow("Money Heist", {
    showsMap: state.shows,
    fetchImpl: mockFetch,
    now: 2000
  });
  assert.equal(onlineRes.canonicalId, "tvmaze:27436");
  assert.equal(onlineRes.upgradeFromLocalId, "local:la-casa-de-papel");

  const step2 = applyEpisodeVisit(
    state,
    { showTitle: "Money Heist", season: 1, episode: 2, seasonExplicit: true, url: "https://dizipal.com/ep2", hostname: "dizipal.com" },
    onlineRes,
    { now: 2000 }
  );
  state.shows = step2.shows;

  // Still strictly ONE show, upgraded to tvmaze:27436, with ep 1 completed and ep 2 watching!
  assert.equal(Object.keys(state.shows).length, 1);
  assert.equal(state.shows["local:la-casa-de-papel"], undefined);
  assert.equal(state.shows["tvmaze:27436"].episodes["1:1"].status, "completed");
  assert.equal(state.shows["tvmaze:27436"].episodes["1:2"].status, "watching");
});