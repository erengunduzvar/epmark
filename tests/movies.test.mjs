import test from "node:test";
import assert from "node:assert/strict";

import { extractMediaFromSignals, extractMovieFromSignals } from "../extension/core/parser.js";
import { resolveCanonicalMovie } from "../extension/core/dedup.js";
import { applyMovieVisit, markMovieStatus, rematchMovie, undoHistoryEntry } from "../extension/core/engine.js";

test("detects JSON-LD Movie and prevents Bölüm/Episode false positives for multi-part films", () => {
  const hp = extractMediaFromSignals({
    url: "https://hdfilmcehennemi.com/film/harry-potter-ve-olum-yadigarlari-bolum-1",
    title: "Harry Potter ve Ölüm Yadigarları: Bölüm 1 İzle | HDFilmCehennemi",
    h1: "Harry Potter ve Ölüm Yadigarları: Bölüm 1",
    jsonLd: [
      {
        "@type": "Movie",
        name: "Harry Potter ve Ölüm Yadigarları: Bölüm 1",
        datePublished: "2010-11-19",
        image: "https://cdn.example/hp7-1.jpg"
      }
    ]
  });

  assert.equal(hp?.mediaType, "movie");
  assert.equal(hp?.movieTitle, "Harry Potter ve Ölüm Yadigarları: Bölüm 1");
  assert.equal(hp?.yearHint, 2010);
  assert.equal(hp?.posterUrl, "https://cdn.example/hp7-1.jpg");

  const sw = extractMediaFromSignals({
    url: "https://example.com/movie/star-wars-episode-4",
    title: "Star Wars: Episode 4 (1977) Watch Online",
    ogType: "video.movie",
    h1: "Star Wars: Episode 4 (1977)"
  });

  assert.equal(sw?.mediaType, "movie");
  assert.equal(sw?.movieTitle, "Star Wars: Episode 4");
  assert.equal(sw?.yearHint, 1977);
});

test("detects Turkish movie pages from /film/ URL and player+keywords", () => {
  const fromUrl = extractMediaFromSignals({
    url: "https://filmmodu.org/film/inception-2010-turkce-altyazili",
    title: "Inception (2010) Full HD Film İzle — FilmModu",
    h1: "Inception (2010) Türkçe Altyazılı İzle",
    ogImage: "https://filmmodu.org/posters/inception.jpg"
  });

  assert.equal(fromUrl?.mediaType, "movie");
  assert.equal(fromUrl?.movieTitle, "Inception");
  assert.equal(fromUrl?.yearHint, 2010);
  assert.equal(fromUrl?.posterUrl, "https://filmmodu.org/posters/inception.jpg");

  const fromPlayer = extractMediaFromSignals({
    url: "https://sinemasite.com/interstellar-izle",
    title: "Interstellar (2014) Türkçe Dublaj Full HD İzle | SinemaSite",
    h1: "Interstellar",
    hasVideoPlayer: true
  });

  assert.equal(fromPlayer?.mediaType, "movie");
  assert.equal(fromPlayer?.movieTitle, "Interstellar");
});

test("rejects movie listing, category, pagination, search, and series landing pages", () => {
  const cases = [
    { url: "https://filmmodu.org/", title: "FilmModu — HD Film İzle", hasVideoPlayer: false },
    { url: "https://filmmodu.org/filmler", title: "Tüm Filmler | FilmModu", h1: "Filmler" },
    { url: "https://filmmodu.org/film/aksiyon", title: "Aksiyon Filmleri İzle", h1: "Aksiyon Filmleri" },
    { url: "https://filmmodu.org/filmler/sayfa/2", title: "Filmler - Sayfa 2", h1: "Filmler" },
    { url: "https://filmmodu.org/?s=batman", title: "Batman Arama Sonuçları", h1: "Batman" },
    { url: "https://dizibox.tv/dizi/breaking-bad", title: "Breaking Bad İzle", h1: "Breaking Bad", hasVideoPlayer: true },
    {
      url: "https://example.com/watch/1234",
      title: "Stranger Things",
      jsonLd: [{ "@type": "TVSeries", name: "Stranger Things" }],
      hasVideoPlayer: true
    }
  ];

  for (const sig of cases) {
    assert.equal(extractMovieFromSignals(sig), null, `Expected null for ${sig.url}`);
  }
});

test("still detects TV episodes cleanly via extractMediaFromSignals", () => {
  const ep = extractMediaFromSignals({
    url: "https://dizibox.tv/breaking-bad-1-sezon-3-bolum-izle/",
    title: "Breaking Bad 1. Sezon 3. Bölüm İzle | Dizibox",
    h1: "Breaking Bad 1. Sezon 3. Bölüm",
    hasVideoPlayer: true
  });

  assert.equal(ep?.mediaType, "episode");
  assert.equal(ep?.showTitle, "Breaking Bad");
  assert.equal(ep?.season, 1);
  assert.equal(ep?.episode, 3);
});

test("resolves and deduplicates movies via iTunes API and upgrades local movie records", async () => {
  const fakeFetch = async () => ({
    ok: true,
    json: async () => ({
      results: [
        {
          trackId: 400763833,
          trackName: "Inception",
          releaseDate: "2010-07-16T07:00:00Z",
          trackTimeMillis: 8880000,
          primaryGenreName: "Sci-Fi & Fantasy",
          artistName: "Christopher Nolan",
          artworkUrl100: "https://is1-ssl.mzstatic.com/image/thumb/100x100bb.jpg"
        }
      ]
    })
  });

  // First visit offline -> local movie
  const offlineRes = await resolveCanonicalMovie("Inception", {
    moviesMap: {},
    apiCache: {},
    yearHint: 2010,
    posterUrl: "https://site-a.com/poster.jpg",
    allowNetwork: false
  });
  assert.equal(offlineRes.canonicalId, "local-movie:inception-2010");
  assert.equal(offlineRes.metadata.posterUrl, "https://site-a.com/poster.jpg");

  let state = { shows: {}, movies: {}, history: [], settings: {} };
  const visit1 = applyMovieVisit(
    state,
    { url: "https://site-a.com/film/inception", hostname: "site-a.com" },
    offlineRes,
    { now: 1000 }
  );
  state.movies = visit1.movies;
  state.history = visit1.history;
  assert.equal(visit1.event.changed, true);
  assert.equal(state.movies["local-movie:inception-2010"].status, "watching");

  // Second visit online on Site B -> upgrades local record to canonical iTunes ID without duplicating!
  const onlineRes = await resolveCanonicalMovie("Inception", {
    moviesMap: state.movies,
    apiCache: {},
    yearHint: 2010,
    fetchImpl: fakeFetch,
    allowNetwork: true
  });
  assert.equal(onlineRes.canonicalId, "itunes:400763833");
  assert.equal(onlineRes.upgradeFromLocalId, "local-movie:inception-2010");
  assert.equal(onlineRes.metadata.runtimeMinutes, 148);
  assert.equal(onlineRes.metadata.posterUrl, "https://is1-ssl.mzstatic.com/image/thumb/400x400bb.jpg");

  const visit2 = applyMovieVisit(
    state,
    { url: "https://site-b.com/movie/inception", hostname: "site-b.com" },
    onlineRes,
    { now: 2000 }
  );
  assert.equal(Object.keys(visit2.movies).length, 1);
  assert.equal(visit2.movies["itunes:400763833"].domainsSeen.length, 2);
  assert.equal(visit2.event.isRevisit, true);
});

test("movie state machine supports watching -> completed -> undo and rematchMovie merge", () => {
  let state = { shows: {}, movies: {}, history: [], settings: {} };
  const resolution = {
    canonicalId: "itunes:1001",
    existingMovie: null,
    upgradeFromLocalId: null,
    metadata: {
      canonicalId: "itunes:1001",
      itunesId: 1001,
      title: "Interstellar",
      normalizedTitle: "interstellar",
      aliases: ["Interstellar"],
      posterUrl: null,
      year: 2014,
      runtimeMinutes: 169,
      genres: ["Sci-Fi"],
      director: "Christopher Nolan"
    },
    resolvedVia: "itunes-api"
  };

  const started = applyMovieVisit(
    state,
    { url: "https://site.com/film/interstellar", hostname: "site.com" },
    resolution,
    { now: 1000 }
  );
  state = { ...state, movies: started.movies, history: started.history };
  assert.equal(state.movies["itunes:1001"].status, "watching");

  // Mark completed
  const done = markMovieStatus(state, "itunes:1001", "completed", { now: 2000 });
  state = { ...state, movies: done.movies, history: done.history };
  assert.equal(done.changed, true);
  assert.equal(state.movies["itunes:1001"].status, "completed");
  assert.equal(state.movies["itunes:1001"].completedAt, 2000);

  // Undo completion -> back to watching
  const undoneDone = undoHistoryEntry(state, done.historyId);
  state = { ...state, movies: undoneDone.movies, history: undoneDone.history };
  assert.equal(undoneDone.undone, true);
  assert.equal(state.movies["itunes:1001"].status, "watching");

  // Undo initial start -> removes movie completely
  const undoneStart = undoHistoryEntry(state, started.event.historyId);
  assert.equal(undoneStart.undone, true);
  assert.equal(undoneStart.movies["itunes:1001"], undefined);

  // Rematch merge test
  const stateWithTwo = {
    shows: {},
    movies: {
      "local-movie:interstellar": {
        canonicalId: "local-movie:interstellar",
        title: "Yıldızlararası",
        status: "completed",
        aliases: ["Yıldızlararası"],
        domainsSeen: ["site-a.com"],
        startedAt: 500,
        completedAt: 900,
        lastWatchedAt: 900
      },
      "itunes:1001": {
        canonicalId: "itunes:1001",
        itunesId: 1001,
        title: "Interstellar",
        status: "watching",
        aliases: ["Interstellar"],
        domainsSeen: ["site-b.com"],
        startedAt: 1000,
        completedAt: null,
        lastWatchedAt: 1000
      }
    },
    history: []
  };

  const rematched = rematchMovie(stateWithTwo, "local-movie:interstellar", {
    canonicalId: "itunes:1001",
    itunesId: 1001,
    title: "Interstellar",
    aliases: ["Interstellar"]
  });
  assert.equal(rematched.merged, true);
  assert.equal(Object.keys(rematched.movies).length, 1);
  assert.equal(rematched.movies["itunes:1001"].status, "completed");
  assert.deepEqual(rematched.movies["itunes:1001"].domainsSeen.sort(), ["site-a.com", "site-b.com"]);
});
