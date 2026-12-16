import test from "node:test";
import assert from "node:assert/strict";
import { resolveShowWithTvMaze } from "../extension/core/tvmaze.js";

test("live TVMaze: Money Heist and La Casa de Papel resolve to the exact same canonical ID (27436)", async () => {
  const [mh, lcdp] = await Promise.all([
    resolveShowWithTvMaze("Money Heist", { includeEpisodes: false }),
    resolveShowWithTvMaze("La Casa de Papel", { includeEpisodes: false })
  ]);
  assert.ok(mh, "Money Heist should resolve");
  assert.ok(lcdp, "La Casa de Papel should resolve");
  assert.equal(mh.canonicalId, "tvmaze:27436");
  assert.equal(lcdp.canonicalId, "tvmaze:27436");
});

test("live TVMaze: Shingeki no Kyojin and Attack on Titan resolve to same canonical ID (919)", async () => {
  const [snk, aot] = await Promise.all([
    resolveShowWithTvMaze("Shingeki no Kyojin", { includeEpisodes: false }),
    resolveShowWithTvMaze("Attack on Titan", { includeEpisodes: false })
  ]);
  assert.ok(snk);
  assert.ok(aot);
  assert.equal(snk.canonicalId, aot.canonicalId);
  assert.equal(aot.canonicalId, "tvmaze:919");
});

test("live TVMaze: The Office with yearHint disambiguates US (2005) vs UK (2001)", async () => {
  const [us, uk] = await Promise.all([
    resolveShowWithTvMaze("The Office", { yearHint: 2005, includeEpisodes: false }),
    resolveShowWithTvMaze("The Office", { yearHint: 2001, includeEpisodes: false })
  ]);
  assert.ok(us);
  assert.ok(uk);
  assert.notEqual(us.canonicalId, uk.canonicalId);
  assert.ok(us.premiered.startsWith("2005"));
  assert.ok(uk.premiered.startsWith("2001"));
});

test("live TVMaze: Turkish series Behzat Ç. resolves cleanly with episode catalog", async () => {
  const res = await resolveShowWithTvMaze("Behzat \u00c7.", { includeEpisodes: true });
  assert.ok(res);
  assert.equal(res.tvmazeId, 17856);
  assert.ok(res.totalEpisodes > 50);
});