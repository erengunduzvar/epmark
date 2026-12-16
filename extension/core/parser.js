/**
 * Multi-signal TV series and episode extraction engine.
 * Supports Turkish streaming sites, international sites, anime sites, JSON-LD, and SPAs.
 */

import { foldTurkish, normalizeTitle, getDomainStem } from "./normalize.js";

const GENERIC_NON_TITLES = new Set([
  "", "dizi", "diziler", "dizi izle", "yabanci dizi", "yerli dizi", "bolum",
  "sezon", "izle", "watch", "watch online", "series", "tv", "tv show", "tv shows",
  "episode", "episodes", "season", "anime", "film", "filmler", "film izle",
  "hd film", "hd film izle", "full film", "full hd film", "yerli film", "yabanci film",
  "yerli filmler", "yabanci filmler", "yeni filmler", "son filmler", "en iyi filmler",
  "movie", "movies", "watch movie", "watch movies", "full movie", "video",
  "player", "embed", "stream", "streaming", "home", "ana sayfa", "anasayfa",
  "search", "arama", "login", "giris", "register", "kayit", "profile", "profil",
  "browse", "explore", "kesfet", "catalog", "katalog", "archive", "arsiv",
  "son bolumler", "yeni bolumler", "populer", "trending", "netflix", "disney",
  "prime video", "crunchyroll", "blutv", "exxen", "gain", "hulu", "max", "hbomax"
]);

const MOVIE_NOISE_PATTERNS = [
  /(?<![\p{L}\p{N}])(?:yabanc[iıİI]\s+film|yerli\s+film|hd\s+film|full\s+film|film(?:i)?\s+[iıİI]zle|film(?:i)?)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:watch\s+movie|full\s+movie|movie\s+online|hd\s+movie)(?![\p{L}\p{N}])/giu
];

const NON_MOVIE_URL_SEGMENTS = new Set([
  "dizi", "diziler", "series", "tv", "tv-shows", "anime", "animes",
  "kategori", "kategoriler", "category", "categories", "tur", "turler", "genre", "genres",
  "yil", "yillar", "year", "years", "oyuncu", "oyuncular", "actor", "actors", "cast",
  "yonetmen", "director", "arama", "search", "sayfa", "page", "etiket", "tag", "tags",
  "liste", "list", "koleksiyon", "collection", "top", "en-iyi", "populer", "trending",
  "yeni", "son-eklenenler", "yerli-filmler", "yabanci-filmler", "film-izle", "hd-film-izle",
  "aksiyon", "komedi", "dram", "korku", "gerilim", "bilim-kurgu", "romantik", "animasyon",
  "belgesel", "fantastik", "macera", "suc", "savas", "aile", "gizem", "tarih",
  "action", "comedy", "drama", "horror", "thriller", "sci-fi", "romance", "animation",
  "documentary", "fantasy", "adventure", "crime", "war", "family", "mystery", "history",
  "login", "giris", "register", "kayit", "profil", "profile", "iletisim", "contact", "hakkimizda", "about"
]);

const MOVIE_PATH_PREFIXES = new Set([
  "film", "filmler", "film-izle", "movie", "movies", "watch-movie", "sinema"
]);

const RESOLUTION_PAIRS = new Set([
  "1920x1080", "1280x720", "3840x2160", "2560x1440", "854x480",
  "640x480", "640x360", "720x480", "720x576", "1024x768", "4x3", "16x9", "21x9"
]);

const NOISE_PATTERNS = [
  /(?<![\p{L}\p{N}])(?:t[uüUÜ]rk[cçCÇ]e\s+)?(?:dublaj(?:l[iıİI])?|altyaz[iıİI](?:l[iıİI])?)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:full|hd|uhd|fhd|4k|2k|1080p|720p|480p|360p|bluray|webrip|web-dl|hdtv)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:tek\s+par[cçCÇ]a|kesintisiz|[uüUÜ]cretsiz|donmadan|sans[uüUÜ]rs[uüUÜ]z|son\s+b[oöOÖ]l[uüUÜ]m|yeni\s+b[oöOÖ]l[uüUÜ]m|sezon\s+finali|dizi\s+finali)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:yabanc[iıİI]\s+dizi|yerli\s+dizi|dizi\s+[iıİI]zle|b[oöOÖ]l[uüUÜ]m\s+[iıİI]zle|[iıİI]zle)(?![\p{L}\p{N}])/giu,
  /(?<![\p{L}\p{N}])(?:watch\s+online|watch\s+free|watch|online\s+free|free\s+online|full\s+episode|eng(?:lish)?\s+sub(?:bed)?|subbed|dubbed|raw|streaming|stream|download|official)(?![\p{L}\p{N}])/giu
];

const URL_SEGMENT_NOISE = new Set([
  "dizi", "diziler", "dizisi", "series", "tv", "show", "shows", "watch", "izle",
  "episode", "episodes", "bolum", "bolumler", "sezon", "season", "anime", "animes",
  "video", "videos", "stream", "player", "tr", "en", "turkce-altyazili", "turkce-dublaj",
  "altyazili", "dublaj", "hd", "full", "online", "title", "detail", "details", "v", "p"
]);

function validSeasonEpisode(season, episode) {
  return (
    Number.isInteger(season) &&
    Number.isInteger(episode) &&
    season >= 1 &&
    season <= 60 &&
    episode >= 1 &&
    episode <= 2500
  );
}

/**
 * Extracts year hint (e.g., 2008) from title and returns cleaned text + year.
 */
export function extractYearHint(text) {
  if (!text) return { text: "", yearHint: null };
  let yearHint = null;
  const cleaned = text.replace(/[\(\[\s]((?:19[5-9]\d|20[0-3]\d))[\)\]]/g, (match, yr) => {
    yearHint = Number(yr);
    return " ";
  });
  return { text: cleaned, yearHint };
}

/**
 * Strips site suffixes, streaming buzzwords, and punctuation from a candidate show title.
 */
export function cleanShowTitle(raw, { hostname = "", siteName = "" } = {}) {
  if (!raw || typeof raw !== "string") return { title: "", yearHint: null };

  let text = raw
    .replace(/\u00a0/g, " ")
    .replace(/[\r\n\t]+/g, " ")
    .trim();

  // Remove bracketed streaming tags like [HD], (Türkçe Altyazılı), (Eng Sub)
  text = text.replace(/[\(\[][^\)\]]*(?:altyaz|dublaj|izle|sub|dub|hd|1080|720|4k|final|sezon|b[oö]l[uü]m|episode|season)[^\)\]]*[\)\]]/gi, " ");

  const { text: withoutYear, yearHint } = extractYearHint(text);
  text = withoutYear;

  // Strip site name suffixes split by |, —, –, ::, •, or trailing " - SiteName"
  const domainStem = getDomainStem(hostname);
  const siteNorm = normalizeTitle(siteName);
  const stemNorm = normalizeTitle(domainStem);

  const segments = text.split(/\s*(?:\||::|•|—|–)\s*/);
  if (segments.length > 1) {
    const filtered = segments.filter((seg) => {
      const n = normalizeTitle(seg);
      if (!n) return false;
      if (siteNorm && (n === siteNorm || n.includes(siteNorm))) return false;
      if (stemNorm && stemNorm.length >= 3 && (n === stemNorm || n.includes(stemNorm))) return false;
      if (GENERIC_NON_TITLES.has(n)) return false;
      return true;
    });
    if (filtered.length > 0) {
      text = filtered[0];
    }
  }

  // Also strip trailing " - SiteName" if it matches domainStem/siteName or streaming keywords
  const dashParts = text.split(/\s+-\s+/);
  if (dashParts.length > 1) {
    const lastNorm = normalizeTitle(dashParts[dashParts.length - 1]);
    const isSiteTail =
      (siteNorm && (lastNorm === siteNorm || lastNorm.includes(siteNorm))) ||
      (stemNorm && stemNorm.length >= 3 && (lastNorm === stemNorm || lastNorm.includes(stemNorm))) ||
      /\b(?:izle|dizi|watch|online|tv|hd|sub|dub)\b/.test(lastNorm);
    if (isSiteTail) {
      dashParts.pop();
      text = dashParts.join(" - ");
    }
  }

  // Remove streaming noise words
  for (const pattern of NOISE_PATTERNS) {
    text = text.replace(pattern, " ");
  }

  // Strip leading/trailing separators and quotes
  text = text
    .replace(/^[\s\-–—:|/•,.»›"'“”]+/, "")
    .replace(/[\s\-–—:|/•,.«‹"'“”]+$/, "")
    .replace(/\s{2,}/g, " ")
    .trim();

  // Reject generic words or site's own name
  const norm = normalizeTitle(text);
  if (
    norm.length < 2 ||
    /^\d{5,}$/.test(norm) || /^\d$/.test(norm) ||
    GENERIC_NON_TITLES.has(norm) ||
    (siteNorm && norm === siteNorm) ||
    (stemNorm && stemNorm.length >= 3 && norm === stemNorm)
  ) {
    return { title: "", yearHint };
  }

  return { title: text, yearHint };
}

/**
 * Matches season & episode markers in arbitrary text (title, heading, URL slug, etc.).
 * Returns { season, episode, seasonExplicit, matchIndex, matchLength, patternName } or null.
 */
export function parseEpisodeMarker(rawText) {
  if (!rawText || typeof rawText !== "string") return null;

  // Work on a Turkish-folded copy of equal character length for reliable indices,
  // except keep original indices cleanly via ASCII folding of single codepoints
  const folded = foldTurkish(rawText);

  const matchers = [
    // 1. S01E03, S1:E3, S02-E14, S1 E04, S1.Ep04
    {
      name: "sxe",
      seasonExplicit: true,
      regex: /(?:^|[^a-z0-9])s(?:eason)?\s*[-._:\s]?0*(\d{1,2})\s*[-._:/,\s]*e(?:p(?:isode)?)?\s*[-._:\s]?0*(\d{1,4})(?=$|[^a-z0-9])/i,
      extract: (m) => ({ season: Number(m[1]), episode: Number(m[2]) })
    },
    // 2. Turkish: "1. Sezon 3. Bölüm", "2-sezon-10-bolum", "1 sezon 4 bolum"
    {
      name: "tr-num-sezon-num-bolum",
      seasonExplicit: true,
      regex: /(?:^|[^a-z0-9])0*(\d{1,2})\s*[.\-_\s]*sezon\s*[-._,/:\s]*0*(\d{1,4})\s*[.\-_\s]*bolum(?=$|[^a-z0-9])/i,
      extract: (m) => ({ season: Number(m[1]), episode: Number(m[2]) })
    },
    // 3. Turkish labeled: "Sezon 1 Bölüm 3", "sezon-2/bolum-5"
    {
      name: "tr-sezon-num-bolum-num",
      seasonExplicit: true,
      regex: /(?:^|[^a-z0-9])sezon\s*[-._:/\s]*0*(\d{1,2})\s*[-._,/:\s]*bolum\s*[-._:/\s]*0*(\d{1,4})(?=$|[^a-z0-9])/i,
      extract: (m) => ({ season: Number(m[1]), episode: Number(m[2]) })
    },
    // 4. Turkish mixed: "1. Sezon Bölüm 3" or "Sezon 1 3. Bölüm"
    {
      name: "tr-mixed",
      seasonExplicit: true,
      regex: /(?:^|[^a-z0-9])(?:0*(\d{1,2})\s*[.\-_\s]*sezon\s*[-._,/:\s]*bolum\s*[-._:\s]*0*(\d{1,4})|sezon\s*[-._:\s]*0*(\d{1,2})\s*[-._,/:\s]*0*(\d{1,4})\s*[.\-_\s]*bolum)(?=$|[^a-z0-9])/i,
      extract: (m) => ({
        season: Number(m[1] || m[3]),
        episode: Number(m[2] || m[4])
      })
    },
    // 5. English: "Season 2 Episode 5", "Season 2, Ep. 5", "season-2/episode-5"
    {
      name: "en-season-episode",
      seasonExplicit: true,
      regex: /(?:^|[^a-z0-9])season\s*[-._:/\s]*0*(\d{1,2})\s*[-._,/:\s]*(?:episode|ep\.?)\s*[-._:/\s]*0*(\d{1,4})(?=$|[^a-z0-9])/i,
      extract: (m) => ({ season: Number(m[1]), episode: Number(m[2]) })
    },
    // 6. Short Turkish: "1s 3b", "s1 b3", "1s-3b", "s01-b03"
    {
      name: "tr-short-sb",
      seasonExplicit: true,
      regex: /(?:^|[^a-z0-9])(?:0*(\d{1,2})s\s*[-._:\s]*0*(\d{1,4})b|s0*(\d{1,2})\s*[-._:\s]*b0*(\d{1,4}))(?=$|[^a-z0-9])/i,
      extract: (m) => ({
        season: Number(m[1] || m[3]),
        episode: Number(m[2] || m[4])
      })
    },
    // 7. Cross notation: "1x03", "02x14" (excluding resolutions)
    {
      name: "cross-x",
      seasonExplicit: true,
      regex: /(?:^|[^a-z0-9])0*(\d{1,2})\s*[x\u00d7]\s*0*(\d{1,3})(?=$|[^a-z0-9])/i,
      extract: (m) => {
        const pair = `${Number(m[1])}x${Number(m[2])}`;
        if (RESOLUTION_PAIRS.has(pair)) return null;
        return { season: Number(m[1]), episode: Number(m[2]) };
      }
    },
    // 8. Episode-only Turkish: "45. Bölüm", "45-bolum", "Bölüm 45"
    {
      name: "tr-bolum-only",
      seasonExplicit: false,
      regex: /(?:^|[^a-z0-9])(?:0*(\d{1,4})\s*[.\-_\s]*bolum|bolum\s*[-._:/\s]*0*(\d{1,4}))(?=$|[^a-z0-9])/i,
      extract: (m) => ({ season: 1, episode: Number(m[1] || m[2]) })
    },
    // 9. Episode-only English/Anime: "Episode 12", "Ep. 12", "ep-1071"
    {
      name: "en-episode-only",
      seasonExplicit: false,
      regex: /(?:^|[^a-z0-9])(?:episode|ep\.?)\s*[-._:/\s]*0*(\d{1,4})(?=$|[^a-z0-9])/i,
      extract: (m) => ({ season: 1, episode: Number(m[1]) })
    }
  ];

  for (const matcher of matchers) {
    const m = matcher.regex.exec(folded);
    if (!m) continue;
    const parsed = matcher.extract(m);
    if (!parsed) continue;
    if (!validSeasonEpisode(parsed.season, parsed.episode)) continue;

    // Adjust index if regex captured a leading delimiter char
    let idx = m.index;
    if (idx >= 0 && /[^a-z0-9]/i.test(m[0][0])) {
      idx += 1;
    }

    return {
      season: parsed.season,
      episode: parsed.episode,
      seasonExplicit: matcher.seasonExplicit,
      matchIndex: idx,
      matchLength: m[0].length,
      patternName: matcher.name
    };
  }

  return null;
}

/**
 * Extracts a standalone season marker (e.g., "2. Sezon" or "Season 2") when season and episode live in separate DOM nodes/URL segments.
 */
function parseSeasonOnly(text) {
  if (!text) return null;
  const folded = foldTurkish(text);
  const m =
    /(?:^|[^a-z0-9])(?:0*(\d{1,2})\s*[.\-_\s]*sezon|sezon\s*[-._:/\s]*0*(\d{1,2})|season\s*[-._:/\s]*0*(\d{1,2})|s0*(\d{1,2}))(?=$|[^a-z0-9])/i.exec(
      folded
    );
  if (!m) return null;
  const s = Number(m[1] || m[2] || m[3] || m[4]);
  return s >= 1 && s <= 60 ? s : null;
}

/**
 * Extracts episode info from JSON-LD structured data blocks.
 */
function extractFromJsonLd(jsonLdList, ctx) {
  if (!Array.isArray(jsonLdList) || jsonLdList.length === 0) return null;

  const queue = [...jsonLdList];
  while (queue.length > 0) {
    const item = queue.shift();
    if (!item || typeof item !== "object") continue;

    if (Array.isArray(item)) {
      queue.push(...item);
      continue;
    }
    if (Array.isArray(item["@graph"])) {
      queue.push(...item["@graph"]);
    }

    const types = Array.isArray(item["@type"]) ? item["@type"] : [item["@type"]];
    const isEpisode = types.some((t) => typeof t === "string" && /tvepisode|episode/i.test(t));

    if (isEpisode) {
      const epNum = Number(item.episodeNumber);
      const seasonNum = Number(
        item.partOfSeason?.seasonNumber ?? item.seasonNumber ?? 1
      );
      const rawSeries =
        item.partOfSeries?.name ??
        item.partOfTVSeries?.name ??
        (typeof item.partOfSeries === "string" ? item.partOfSeries : "");

      const { title: showTitle, yearHint } = cleanShowTitle(rawSeries, ctx);
      if (showTitle && validSeasonEpisode(seasonNum || 1, epNum)) {
        return {
          showTitle,
          season: seasonNum || 1,
          episode: epNum,
          seasonExplicit: Boolean(item.partOfSeason?.seasonNumber ?? item.seasonNumber),
          episodeTitle: typeof item.name === "string" ? item.name.trim() : "",
          yearHint,
          confidence: 0.98,
          source: "json-ld"
        };
      }
    }
  }
  return null;
}

/**
 * Extracts episode and show title from URL pathname and query parameters.
 */
function extractFromUrl(rawUrl, ctx) {
  if (!rawUrl || typeof rawUrl !== "string") return null;

  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl);
  } catch {
    return null;
  }

  const decodedPath = (() => {
    try {
      return decodeURIComponent(parsedUrl.pathname);
    } catch {
      return parsedUrl.pathname;
    }
  })();

  // 1. Check query parameters first for season/episode
  const qSeason = Number(
    parsedUrl.searchParams.get("season") ??
    parsedUrl.searchParams.get("sezon") ??
    parsedUrl.searchParams.get("s")
  );
  const qEpisode = Number(
    parsedUrl.searchParams.get("episode") ??
    parsedUrl.searchParams.get("bolum") ??
    parsedUrl.searchParams.get("ep") ??
    parsedUrl.searchParams.get("e")
  );

  // 2. Check full pathname for episode marker
  const fullMarker = parseEpisodeMarker(decodedPath);
  const segments = decodedPath.split("/").filter(Boolean);

  let season = null;
  let episode = null;
  let seasonExplicit = false;
  let titleCandidate = "";

  if (fullMarker) {
    season = fullMarker.season;
    episode = fullMarker.episode;
    seasonExplicit = fullMarker.seasonExplicit;

    // Extract title from the prefix before the marker in the matching segment or previous segment
    const beforeMarker = decodedPath.slice(0, fullMarker.matchIndex);
    const beforeSegments = beforeMarker.split("/").filter(Boolean);
    for (let i = beforeSegments.length - 1; i >= 0; i--) {
      const seg = beforeSegments[i]
        .replace(/\.[a-z0-9]{2,5}$/i, "")
        .replace(/[-_+]+/g, " ")
        .trim();
      const segNorm = normalizeTitle(seg);
      if (!segNorm || URL_SEGMENT_NOISE.has(segNorm) || /^\d+$/.test(segNorm)) continue;
      if (parseSeasonOnly(seg) !== null && segNorm.split(" ").length <= 2) continue;
      titleCandidate = seg;
      break;
    }
  } else if (validSeasonEpisode(Number.isInteger(qSeason) && qSeason > 0 ? qSeason : 1, qEpisode)) {
    season = Number.isInteger(qSeason) && qSeason > 0 ? qSeason : 1;
    episode = qEpisode;
    seasonExplicit = Number.isInteger(qSeason) && qSeason > 0;

    for (let i = segments.length - 1; i >= 0; i--) {
      const seg = segments[i]
        .replace(/\.[a-z0-9]{2,5}$/i, "")
        .replace(/[-_+]+/g, " ")
        .trim();
      const segNorm = normalizeTitle(seg);
      if (!segNorm || URL_SEGMENT_NOISE.has(segNorm) || /^\d+$/.test(segNorm)) continue;
      titleCandidate = seg;
      break;
    }
  } else {
    return null;
  }

  // If season wasn't explicit, see if an earlier URL segment specified the season
  if (!seasonExplicit) {
    for (const seg of segments) {
      const s = parseSeasonOnly(seg);
      if (s !== null) {
        season = s;
        seasonExplicit = true;
        break;
      }
    }
  }

  const { title: showTitle, yearHint } = cleanShowTitle(titleCandidate, ctx);
  return {
    showTitle,
    season,
    episode,
    seasonExplicit,
    episodeTitle: "",
    yearHint,
    confidence: showTitle ? 0.85 : 0.45,
    source: "url"
  };
}

/**
 * Extracts show title + episode marker from a text field (ogTitle, h1, title, etc.).
 */
function extractFromTextField(rawText, sourceName, baseWeight, ctx) {
  if (!rawText || typeof rawText !== "string") return null;
  const trimmed = rawText.trim();
  if (!trimmed) return null;

  const marker = parseEpisodeMarker(trimmed);
  if (!marker) return null;

  // Map folded matchIndex back cleanly: since foldTurkish is 1-to-1 for BMP chars
  // (except NFD stripping combining marks which rarely shift BMP Turkish chars),
  // compute prefix on the original string by matching up to marker.matchIndex safely.
  const prefixRaw = trimmed.slice(0, Math.min(marker.matchIndex, trimmed.length));
  const afterRaw = trimmed.slice(Math.min(marker.matchIndex + marker.matchLength, trimmed.length));

  let { title: showTitle, yearHint } = cleanShowTitle(prefixRaw, ctx);

  // Sometimes format is "S01E03 - Breaking Bad" (episode first, title second)
  if (!showTitle && afterRaw) {
    const afterClean = cleanShowTitle(afterRaw, ctx);
    if (afterClean.title) {
      showTitle = afterClean.title;
      yearHint = yearHint ?? afterClean.yearHint;
    }
  }

  // Extract episode subtitle if present after marker (e.g. "Breaking Bad S01E03 - ...And the Bag's in the River | Site")
  let episodeTitle = "";
  if (showTitle && afterRaw) {
    const subClean = cleanShowTitle(afterRaw, ctx);
    if (subClean.title && normalizeTitle(subClean.title) !== normalizeTitle(showTitle)) {
      episodeTitle = subClean.title;
    }
  }

  return {
    showTitle,
    season: marker.season,
    episode: marker.episode,
    seasonExplicit: marker.seasonExplicit,
    episodeTitle,
    yearHint,
    confidence: showTitle ? baseWeight : baseWeight * 0.55,
    source: sourceName
  };
}

/**
 * Extracts show title and/or season-episode from breadcrumbs & headings lists.
 */
function extractFromBreadcrumbs(breadcrumbs, ctx) {
  if (!Array.isArray(breadcrumbs) || breadcrumbs.length === 0) return null;

  let season = null;
  let episode = null;
  let seasonExplicit = false;
  let showTitle = "";
  let yearHint = null;

  for (let i = breadcrumbs.length - 1; i >= 0; i--) {
    const crumb = String(breadcrumbs[i] || "").trim();
    if (!crumb) continue;

    if (episode === null) {
      const m = parseEpisodeMarker(crumb);
      if (m) {
        season = m.season;
        episode = m.episode;
        seasonExplicit = m.seasonExplicit;
        const prefix = crumb.slice(0, m.matchIndex);
        const cleaned = cleanShowTitle(prefix, ctx);
        if (cleaned.title) {
          showTitle = cleaned.title;
          yearHint = cleaned.yearHint;
        }
        continue;
      }
    }

    if (!seasonExplicit) {
      const s = parseSeasonOnly(crumb);
      if (s !== null) {
        season = s;
        seasonExplicit = true;
        continue;
      }
    }

    if (!showTitle) {
      const cleaned = cleanShowTitle(crumb, ctx);
      if (cleaned.title) {
        showTitle = cleaned.title;
        yearHint = cleaned.yearHint;
      }
    }
  }

  if (episode === null) return null;
  return {
    showTitle,
    season: season ?? 1,
    episode,
    seasonExplicit,
    episodeTitle: "",
    yearHint,
    confidence: showTitle ? 0.84 : 0.4,
    source: "breadcrumbs"
  };
}

/**
 * Fallback show title finder from breadcrumbs, headings, ogTitle, or document title
 * when the episode number was found on a node that didn't repeat the show name.
 */
function findFallbackShowTitle(signals, ctx) {
  const candidates = [];

  if (Array.isArray(signals.breadcrumbs)) {
    for (let i = signals.breadcrumbs.length - 1; i >= 0; i--) {
      const crumb = String(signals.breadcrumbs[i] || "").trim();
      if (!crumb || parseEpisodeMarker(crumb) || parseSeasonOnly(crumb) !== null) continue;
      candidates.push(crumb);
    }
  }
  if (signals.ogTitle) candidates.push(signals.ogTitle);
  if (signals.h1) candidates.push(signals.h1);
  if (Array.isArray(signals.headings)) candidates.push(...signals.headings);
  if (signals.title) candidates.push(signals.title);

  for (const raw of candidates) {
    const marker = parseEpisodeMarker(raw);
    const slice = marker ? raw.slice(0, marker.matchIndex) : raw;
    const cleaned = cleanShowTitle(slice, ctx);
    if (cleaned.title) return cleaned;
  }
  return { title: "", yearHint: null };
}

/**
 * Main entry point: combines all scraped page signals into one structured episode detection
 * or returns null if the page is not a watchable TV episode page.
 */
export function extractEpisodeFromSignals(signals) {
  if (!signals || typeof signals !== "object") return null;

  let hostname = "";
  try {
    hostname = signals.url ? new URL(signals.url).hostname : "";
  } catch {
    hostname = "";
  }
  const ctx = { hostname, siteName: signals.ogSiteName || "" };

  // 1. JSON-LD TVEpisode is the gold standard
  const ldHit = extractFromJsonLd(signals.jsonLd, ctx);
  if (ldHit) {
    return {
      ...ldHit,
      url: signals.url || "",
      hostname
    };
  }

  // 2. Gather detections across every available signal
  const hits = [];

  if (signals.customSelectorText) {
    const h = extractFromTextField(signals.customSelectorText, "custom-selector", 0.96, ctx);
    if (h) hits.push(h);
  }
  if (signals.ogTitle) {
    const h = extractFromTextField(signals.ogTitle, "og:title", 0.91, ctx);
    if (h) hits.push(h);
  }
  if (signals.h1) {
    const h = extractFromTextField(signals.h1, "h1", 0.9, ctx);
    if (h) hits.push(h);
  }
  if (signals.title) {
    const h = extractFromTextField(signals.title, "document.title", 0.87, ctx);
    if (h) hits.push(h);
  }

  const urlHit = extractFromUrl(signals.url, ctx);
  if (urlHit) hits.push(urlHit);

  const crumbHit = extractFromBreadcrumbs(signals.breadcrumbs, ctx);
  if (crumbHit) hits.push(crumbHit);

  if (Array.isArray(signals.headings)) {
    for (const heading of signals.headings) {
      const h = extractFromTextField(heading, "heading", 0.82, ctx);
      if (h) {
        hits.push(h);
        break;
      }
    }
  }

  if (signals.activeEpisodeText) {
    const h = extractFromTextField(signals.activeEpisodeText, "active-episode", 0.78, ctx);
    if (h) hits.push(h);
  }

  if (hits.length === 0) return null;

  // 3. Consensus scoring: prefer explicit season + non-empty showTitle + cross-signal agreement
  for (const hit of hits) {
    let score = hit.confidence;
    if (hit.seasonExplicit) score += 0.08;
    if (hit.showTitle) score += 0.1;

    // Cross-signal agreement boost
    const agreeing = hits.filter(
      (other) => other !== hit && other.season === hit.season && other.episode === hit.episode
    );
    score += Math.min(agreeing.length * 0.05, 0.12);
    hit._score = score;
  }

  hits.sort((a, b) => b._score - a._score);
  const best = { ...hits[0] };

  // Upgrade season if another hit explicitly detected a season for the same episode
  if (!best.seasonExplicit) {
    const explicitHit = hits.find((h) => h.seasonExplicit && h.episode === best.episode);
    if (explicitHit) {
      best.season = explicitHit.season;
      best.seasonExplicit = true;
    } else if (Array.isArray(signals.breadcrumbs)) {
      for (const crumb of signals.breadcrumbs) {
        const s = parseSeasonOnly(crumb);
        if (s !== null) {
          best.season = s;
          best.seasonExplicit = true;
          break;
        }
      }
    }
  }

  // Upgrade showTitle if the best hit lacked one (e.g., h1 was "1. Sezon 3. Bölüm")
  if (!best.showTitle) {
    const titleHit = hits.find((h) => h.showTitle);
    if (titleHit) {
      best.showTitle = titleHit.showTitle;
      best.yearHint = best.yearHint ?? titleHit.yearHint;
    } else {
      const fb = findFallbackShowTitle(signals, ctx);
      best.showTitle = fb.title;
      best.yearHint = best.yearHint ?? fb.yearHint;
    }
  }

  // Prefer human-cased DOM title over lowercased URL slug if they normalize to the same show!
  if (best.source === "url" && best.showTitle) {
    const domTitleHit = hits.find(
      (h) => h.source !== "url" && h.showTitle && normalizeTitle(h.showTitle) === normalizeTitle(best.showTitle)
    );
    if (domTitleHit) {
      best.showTitle = domTitleHit.showTitle;
    }
  }

  if (!best.showTitle) return null;

  return {
    showTitle: best.showTitle,
    season: best.season,
    episode: best.episode,
    seasonExplicit: best.seasonExplicit,
    episodeTitle: best.episodeTitle || "",
    yearHint: best.yearHint ?? null,
    confidence: Math.min(0.99, Number(best.confidence.toFixed(2))),
    source: best.source,
    url: signals.url || "",
    hostname
  };
}

/**
 * Cleans a candidate movie title by stripping movie-specific streaming buzzwords,
 * site suffixes, and year hints.
 */
export function cleanMovieTitle(raw, ctx = {}) {
  if (!raw || typeof raw !== "string") return { title: "", yearHint: null };
  let pre = raw.replace(/\u00a0/g, " ").replace(/[\r\n\t]+/g, " ").trim();
  const { text: withoutYear, yearHint: rawYear } = extractYearHint(pre);
  pre = withoutYear;
  for (const pattern of MOVIE_NOISE_PATTERNS) {
    pre = pre.replace(pattern, " ");
  }
  const cleaned = cleanShowTitle(pre, ctx);
  const title = cleaned.title;
  const norm = normalizeTitle(title);
  if (!title || /\b(?:filmleri|movies)\b/.test(norm)) {
    return { title: "", yearHint: rawYear ?? cleaned.yearHint };
  }
  return {
    title,
    yearHint: rawYear ?? cleaned.yearHint
  };
}

function extractMovieImageFromJsonLd(imageField) {
  if (!imageField) return "";
  if (typeof imageField === "string") return imageField.trim();
  if (Array.isArray(imageField)) {
    for (const item of imageField) {
      const found = extractMovieImageFromJsonLd(item);
      if (found) return found;
    }
    return "";
  }
  if (typeof imageField === "object" && typeof imageField.url === "string") {
    return imageField.url.trim();
  }
  return "";
}

function hasJsonLdType(jsonLdList, regex) {
  if (!Array.isArray(jsonLdList) || jsonLdList.length === 0) return false;
  const queue = [...jsonLdList];
  while (queue.length > 0) {
    const item = queue.shift();
    if (!item || typeof item !== "object") continue;
    if (Array.isArray(item)) {
      queue.push(...item);
      continue;
    }
    if (Array.isArray(item["@graph"])) queue.push(...item["@graph"]);
    const types = Array.isArray(item["@type"]) ? item["@type"] : [item["@type"]];
    if (types.some((t) => typeof t === "string" && regex.test(t))) return true;
  }
  return false;
}

function extractMovieFromJsonLd(jsonLdList, ctx) {
  if (!Array.isArray(jsonLdList) || jsonLdList.length === 0) return null;
  const queue = [...jsonLdList];
  while (queue.length > 0) {
    const item = queue.shift();
    if (!item || typeof item !== "object") continue;
    if (Array.isArray(item)) {
      queue.push(...item);
      continue;
    }
    if (Array.isArray(item["@graph"])) {
      queue.push(...item["@graph"]);
    }
    const types = Array.isArray(item["@type"]) ? item["@type"] : [item["@type"]];
    const isMovie = types.some((t) => typeof t === "string" && /^movie$/i.test(t.trim()));
    if (!isMovie) continue;

    const rawName = typeof item.name === "string" ? item.name.trim() : "";
    const { title, yearHint: titleYear } = cleanMovieTitle(rawName, ctx);
    let yearHint = titleYear;
    if (!yearHint && typeof item.datePublished === "string") {
      const ym = /(19[5-9]\d|20[0-3]\d)/.exec(item.datePublished);
      if (ym) yearHint = Number(ym[1]);
    }
    if (title) {
      return {
        movieTitle: title,
        yearHint: yearHint ?? null,
        posterUrl: extractMovieImageFromJsonLd(item.image),
        confidence: 0.98,
        source: "json-ld-movie"
      };
    }
  }
  return null;
}

function analyzeMovieUrl(rawUrl, ctx) {
  if (!rawUrl || typeof rawUrl !== "string") return { isExplicitMoviePath: false, isListingOrNonMovie: false, slugTitle: "", yearHint: null };
  let parsed;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return { isExplicitMoviePath: false, isListingOrNonMovie: true, slugTitle: "", yearHint: null };
  }

  // Reject search or pagination query URLs
  for (const key of ["s", "q", "search", "query", "page", "sayfa", "genre", "tur", "kategori"]) {
    if (parsed.searchParams.has(key)) {
      return { isExplicitMoviePath: false, isListingOrNonMovie: true, slugTitle: "", yearHint: null };
    }
  }

  let decodedPath = parsed.pathname;
  try {
    decodedPath = decodeURIComponent(parsed.pathname);
  } catch {
    // keep raw pathname
  }

  const segments = decodedPath.split("/").filter(Boolean);
  if (segments.length === 0) {
    return { isExplicitMoviePath: false, isListingOrNonMovie: true, slugTitle: "", yearHint: null };
  }

  const foldedSegs = segments.map((s) => foldTurkish(s).toLowerCase().replace(/\.[a-z0-9]{2,5}$/i, ""));

  // If any segment indicates a series, category, actor, search, or pagination page, reject
  for (const seg of foldedSegs) {
    if (NON_MOVIE_URL_SEGMENTS.has(seg)) {
      return { isExplicitMoviePath: false, isListingOrNonMovie: true, slugTitle: "", yearHint: null };
    }
  }

  // Explicit movie prefix followed by a real slug (e.g., /film/inception-2010 or /movie/dune)
  let isExplicitMoviePath = false;
  let candidateSlug = "";

  if (segments.length >= 2 && MOVIE_PATH_PREFIXES.has(foldedSegs[0])) {
    const rest = segments[1].replace(/\.[a-z0-9]{2,5}$/i, "");
    const restFolded = foldTurkish(rest).toLowerCase();
    if (!NON_MOVIE_URL_SEGMENTS.has(restFolded) && !/^\d+$/.test(restFolded) && restFolded.length >= 2) {
      isExplicitMoviePath = true;
      candidateSlug = rest;
    } else {
      return { isExplicitMoviePath: false, isListingOrNonMovie: true, slugTitle: "", yearHint: null };
    }
  } else if (segments.length === 1 && MOVIE_PATH_PREFIXES.has(foldedSegs[0])) {
    // Bare /filmler or /movies listing page
    return { isExplicitMoviePath: false, isListingOrNonMovie: true, slugTitle: "", yearHint: null };
  } else {
    const lastSeg = foldedSegs[foldedSegs.length - 1];
    if (/(?:-film-izle|-filmi-izle|-full-hd-izle|-hd-izle|-turkce-dublaj|-turkce-altyazili|-full-izle|-izle)$/i.test(lastSeg)) {
      candidateSlug = segments[segments.length - 1].replace(/\.[a-z0-9]{2,5}$/i, "");
    }
  }

  let slugTitle = "";
  let yearHint = null;
  if (candidateSlug) {
    const spaced = candidateSlug.replace(/[-_+]+/g, " ").trim();
    const cleaned = cleanMovieTitle(spaced, ctx);
    slugTitle = cleaned.title;
    yearHint = cleaned.yearHint;
    if (!yearHint) {
      const ym = /(?:^|\s)(19[5-9]\d|20[0-3]\d)(?:$|\s)/.exec(spaced);
      if (ym) {
        yearHint = Number(ym[1]);
        slugTitle = cleanMovieTitle(spaced.replace(ym[0], " "), ctx).title;
      }
    }
  }

  return {
    isExplicitMoviePath,
    isListingOrNonMovie: false,
    slugTitle,
    yearHint
  };
}

function hasMovieWatchKeywords(text) {
  if (!text) return false;
  const folded = foldTurkish(text).toLowerCase();
  return /\b(?:film\s+izle|filmi\s+izle|full\s+film|hd\s+film|full\s+hd\s+izle|turkce\s+dublaj|turkce\s+altyazili|watch\s+movie|full\s+movie|watch\s+online)\b/.test(
    folded
  );
}

/**
 * Extracts movie detection from scraped page signals, or returns null if the page
 * is not a watchable movie page.
 */
export function extractMovieFromSignals(signals) {
  if (!signals || typeof signals !== "object") return null;

  let hostname = "";
  try {
    hostname = signals.url ? new URL(signals.url).hostname : "";
  } catch {
    hostname = "";
  }
  const ctx = { hostname, siteName: signals.ogSiteName || "" };

  // Never misclassify JSON-LD TVEpisode or TVSeries landing pages as movies
  if (hasJsonLdType(signals.jsonLd, /tvepisode|episode/i)) return null;

  // 1. JSON-LD Movie is the gold standard
  const ldMovie = extractMovieFromJsonLd(signals.jsonLd, ctx);
  if (ldMovie) {
    return {
      ...ldMovie,
      posterUrl: ldMovie.posterUrl || signals.ogImage || "",
      url: signals.url || "",
      hostname
    };
  }

  if (hasJsonLdType(signals.jsonLd, /tvseries/i)) return null;

  const urlInfo = analyzeMovieUrl(signals.url, ctx);
  if (urlInfo.isListingOrNonMovie) return null;

  const isOgMovie = /^video\.movie$/i.test(String(signals.ogType || "").trim());
  const hasPlayer = Boolean(signals.hasVideoPlayer);
  const titleSignals = [signals.customSelectorText, signals.h1, signals.ogTitle, signals.title].filter(Boolean);
  const keywordHit = titleSignals.some((t) => hasMovieWatchKeywords(t));

  // Require a strong movie watch signal so homepages/category/article pages are never logged
  const hasStrongMovieSignal =
    isOgMovie ||
    urlInfo.isExplicitMoviePath ||
    (hasPlayer && (keywordHit || Boolean(urlInfo.slugTitle)));

  if (!hasStrongMovieSignal) return null;

  // Pick the cleanest human-cased movie title
  let bestTitle = "";
  let bestYear = urlInfo.yearHint ?? null;
  let source = isOgMovie ? "og:type" : urlInfo.isExplicitMoviePath ? "url-movie" : "player-movie";

  for (const [raw, srcName] of [
    [signals.customSelectorText, "custom-selector"],
    [signals.h1, "h1"],
    [signals.ogTitle, "og:title"],
    [signals.title, "document.title"]
  ]) {
    if (!raw) continue;
    const cleaned = cleanMovieTitle(raw, ctx);
    if (cleaned.title) {
      bestTitle = cleaned.title;
      bestYear = cleaned.yearHint ?? bestYear;
      if (source === "player-movie") source = srcName;
      break;
    }
  }

  if (!bestTitle && urlInfo.slugTitle) {
    bestTitle = urlInfo.slugTitle;
  }

  if (!bestTitle) return null;

  return {
    movieTitle: bestTitle,
    yearHint: bestYear,
    posterUrl: signals.ogImage || "",
    confidence: isOgMovie ? 0.94 : urlInfo.isExplicitMoviePath ? 0.88 : 0.8,
    source,
    url: signals.url || "",
    hostname
  };
}

/**
 * Unified media extractor: detects either a TV episode or a movie from page signals.
 * Returns { mediaType: "episode", ... } | { mediaType: "movie", ... } | null.
 */
export function extractMediaFromSignals(signals) {
  if (!signals || typeof signals !== "object") return null;

  let hostname = "";
  try {
    hostname = signals.url ? new URL(signals.url).hostname : "";
  } catch {
    hostname = "";
  }
  const ctx = { hostname, siteName: signals.ogSiteName || "" };

  // 1. JSON-LD TVEpisode always wins
  const ldEp = extractFromJsonLd(signals.jsonLd, ctx);
  if (ldEp) {
    return {
      mediaType: "episode",
      ...ldEp,
      url: signals.url || "",
      hostname
    };
  }

  // 2. JSON-LD Movie wins over regex (prevents "Harry Potter: Bölüm 1" or "Star Wars: Episode IV" false positives!)
  const ldMovie = extractMovieFromJsonLd(signals.jsonLd, ctx);
  if (ldMovie) {
    return {
      mediaType: "movie",
      ...ldMovie,
      posterUrl: ldMovie.posterUrl || signals.ogImage || "",
      url: signals.url || "",
      hostname
    };
  }

  // 3. Explicit og:type="video.movie" or explicit /film/<slug> or /movie/<slug> URL without explicit season marker
  const isOgMovie = /^video\.movie$/i.test(String(signals.ogType || "").trim());
  const urlInfo = analyzeMovieUrl(signals.url, ctx);
  if (isOgMovie || urlInfo.isExplicitMoviePath) {
    const epCandidate = extractEpisodeFromSignals(signals);
    // Only treat as episode if an explicit season+episode marker (like S01E02 or 1. Sezon 2. Bölüm) was found
    if (epCandidate && epCandidate.seasonExplicit) {
      return { mediaType: "episode", ...epCandidate };
    }
    const movie = extractMovieFromSignals(signals);
    if (movie) return { mediaType: "movie", ...movie };
  }

  // 4. Standard episode extraction
  const ep = extractEpisodeFromSignals(signals);
  if (ep) {
    return { mediaType: "episode", ...ep };
  }

  // 5. Fallback movie extraction (e.g., player + movie keywords)
  const movie = extractMovieFromSignals(signals);
  if (movie) {
    return { mediaType: "movie", ...movie };
  }

  return null;
}