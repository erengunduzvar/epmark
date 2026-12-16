import test from "node:test";
import assert from "node:assert/strict";
import { extractEpisodeFromSignals, parseEpisodeMarker, cleanShowTitle } from "../extension/core/parser.js";

test("parses Turkish streaming site URL and title (Dizibox style)", () => {
  const res = extractEpisodeFromSignals({
    url: "https://www.dizibox.tv/breaking-bad-1-sezon-3-bolum-izle/",
    title: "Breaking Bad 1. Sezon 3. B\u00f6l\u00fcm \u0130zle | DiziBox",
    ogTitle: "Breaking Bad 1. Sezon 3. B\u00f6l\u00fcm",
    ogSiteName: "DiziBox",
    h1: "Breaking Bad 1. Sezon 3. B\u00f6l\u00fcm T\u00fcrk\u00e7e Altyaz\u0131l\u0131 \u0130zle"
  });

  assert.ok(res);
  assert.equal(res.showTitle, "Breaking Bad");
  assert.equal(res.season, 1);
  assert.equal(res.episode, 3);
  assert.equal(res.seasonExplicit, true);
});

test("parses English SxxExx format and strips site suffix", () => {
  const res = extractEpisodeFromSignals({
    url: "https://watchseries.mx/watch/severance-s02e04-hd",
    title: "Watch Severance S02E04 Online Free - WatchSeries",
    ogSiteName: "WatchSeries"
  });

  assert.ok(res);
  assert.equal(res.showTitle, "Severance");
  assert.equal(res.season, 2);
  assert.equal(res.episode, 4);
  assert.equal(res.seasonExplicit, true);
});

test("parses JSON-LD TVEpisode with highest priority", () => {
  const res = extractEpisodeFromSignals({
    url: "https://stream.example.com/watch/987654",
    title: "Watch Now | Stream",
    jsonLd: [
      {
        "@context": "https://schema.org",
        "@type": "TVEpisode",
        name: "Gray Matter",
        episodeNumber: 5,
        partOfSeason: { "@type": "TVSeason", seasonNumber: 1 },
        partOfSeries: { "@type": "TVSeries", name: "Breaking Bad" }
      }
    ]
  });

  assert.ok(res);
  assert.equal(res.showTitle, "Breaking Bad");
  assert.equal(res.season, 1);
  assert.equal(res.episode, 5);
  assert.equal(res.episodeTitle, "Gray Matter");
  assert.equal(res.source, "json-ld");
});

test("parses opaque SPA URL (Netflix style) using headings/title", () => {
  const res = extractEpisodeFromSignals({
    url: "https://www.netflix.com/watch/80192098",
    title: "Netflix",
    headings: ["Dark S2:E6 An Endless Cycle"]
  });

  assert.ok(res);
  assert.equal(res.showTitle, "Dark");
  assert.equal(res.season, 2);
  assert.equal(res.episode, 6);
  assert.equal(res.episodeTitle, "An Endless Cycle");
});

test("parses split Turkish URL path segments /dizi/the-boys/sezon-3/bolum-2", () => {
  const res = extractEpisodeFromSignals({
    url: "https://yabancidizi.org/dizi/the-boys/sezon-3/bolum-2",
    title: "Yabanc\u0131Dizi"
  });

  assert.ok(res);
  assert.equal(res.showTitle.toLowerCase(), "the boys");
  assert.equal(res.season, 3);
  assert.equal(res.episode, 2);
  assert.equal(res.seasonExplicit, true);
});

test("parses episode-only anime/Turkish format with seasonExplicit=false", () => {
  const res = extractEpisodeFromSignals({
    url: "https://animecix.net/attack-on-titan-28-bolum-izle",
    title: "Attack on Titan 28. B\u00f6l\u00fcm \u0130zle - AnimeCix"
  });

  assert.ok(res);
  assert.equal(res.showTitle, "Attack on Titan");
  assert.equal(res.season, 1);
  assert.equal(res.episode, 28);
  assert.equal(res.seasonExplicit, false);
});

test("parses show title from breadcrumbs when H1 only shows season & episode", () => {
  const res = extractEpisodeFromSignals({
    url: "https://dizipal.com/e/99214",
    title: "1. Sezon 4. B\u00f6l\u00fcm - DiziPal",
    h1: "1. Sezon 4. B\u00f6l\u00fcm",
    breadcrumbs: ["Ana Sayfa", "Diziler", "The Last of Us", "1. Sezon", "4. B\u00f6l\u00fcm"]
  });

  assert.ok(res);
  assert.equal(res.showTitle, "The Last of Us");
  assert.equal(res.season, 1);
  assert.equal(res.episode, 4);
});

test("ignores video resolutions like 1920x1080 or 1280x720 and non-episode pages", () => {
  assert.equal(parseEpisodeMarker("Breaking Bad 1920x1080 Full HD"), null);
  assert.equal(parseEpisodeMarker("Monitor 16x9 1280x720"), null);

  const homepage = extractEpisodeFromSignals({
    url: "https://dizibox.tv/",
    title: "DiziBox - Yabanc\u0131 Dizi \u0130zle",
    h1: "Pop\u00fcler Diziler"
  });
  assert.equal(homepage, null);

  const showLanding = extractEpisodeFromSignals({
    url: "https://dizibox.tv/diziler/breaking-bad/",
    title: "Breaking Bad T\u00fcm B\u00f6l\u00fcmleri \u0130zle | DiziBox",
    h1: "Breaking Bad"
  });
  assert.equal(showLanding, null);
});

test("extracts year hint cleanly for remakes", () => {
  const cleaned = cleanShowTitle("The Office (2005) HD \u0130zle", { hostname: "dizipal.com" });
  assert.equal(cleaned.title, "The Office");
  assert.equal(cleaned.yearHint, 2005);
});
test("parses Turkish originals and numeric-titled shows (Gibi, Behzat Ç., 1899, 9-1-1)", () => {
  const gibi = extractEpisodeFromSignals({
    url: "https://exxen.com/gibi-4-sezon-2-bolum-izle",
    title: "Gibi 4. Sezon 2. B\u00f6l\u00fcm \u0130zle | Exxen"
  });
  assert.equal(gibi?.showTitle, "Gibi");
  assert.equal(gibi?.season, 4);
  assert.equal(gibi?.episode, 2);

  const behzat = extractEpisodeFromSignals({
    url: "https://blutv.com/diziler/yerli/behzat-c-1-sezon-1-bolum",
    title: "Behzat \u00c7. 1. Sezon 1. B\u00f6l\u00fcm - BluTV"
  });
  assert.equal(behzat?.showTitle, "Behzat \u00c7");
  assert.equal(behzat?.season, 1);
  assert.equal(behzat?.episode, 1);

  const s1899 = extractEpisodeFromSignals({
    url: "https://dizipal.com/dizi/1899-1-sezon-3-bolum",
    title: "1899 1. Sezon 3. B\u00f6l\u00fcm T\u00fcrk\u00e7e Altyaz\u0131l\u0131 \u0130zle"
  });
  assert.equal(s1899?.showTitle, "1899");
  assert.equal(s1899?.season, 1);
  assert.equal(s1899?.episode, 3);
});