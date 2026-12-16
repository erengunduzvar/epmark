/**
 * Turkish-safe normalization, slugification, domain utilities, and string similarity.
 */

const TURKISH_MAP = {
  "\u0130": "i", // İ
  "I": "i",
  "\u0131": "i", // ı
  "\u00c7": "c", // Ç
  "\u00e7": "c", // ç
  "\u011e": "g", // Ğ
  "\u011f": "g", // ğ
  "\u00d6": "o", // Ö
  "\u00f6": "o", // ö
  "\u015e": "s", // Ş
  "\u015f": "s", // ş
  "\u00dc": "u", // Ü
  "\u00fc": "u"  // ü
};

export function foldTurkish(input) {
  if (!input || typeof input !== "string") return "";
  let out = "";
  for (const ch of input) {
    out += TURKISH_MAP[ch] ?? ch;
  }
  return out
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "");
}

export function normalizeTitle(input) {
  if (!input || typeof input !== "string") return "";
  return foldTurkish(input)
    .replace(/&/g, " and ")
    .replace(/['’`]/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function canonicalKey(input) {
  const norm = normalizeTitle(input);
  const stripped = norm.replace(/^(?:the|a|an)\s+/, "");
  return stripped.length >= 2 ? stripped : norm;
}

export function slugify(input) {
  return normalizeTitle(input).replace(/\s+/g, "-");
}

export function normalizeDomain(input) {
  if (!input || typeof input !== "string") return null;
  let raw = input.trim();
  if (!raw) return null;

  // Reject non-web schemes explicitly
  if (/^(?:chrome|chrome-extension|edge|about|file|javascript|data|mailto):/i.test(raw)) {
    return null;
  }

  if (!/^[a-z]+:\/\//i.test(raw)) {
    raw = `https://${raw}`;
  }

  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      return null;
    }
    let host = parsed.hostname.toLowerCase().replace(/\.$/, "");
    if (!host) return null;

    // Strip common mobile/www prefix unless it leaves no TLD
    const stripped = host.replace(/^(?:www|m)\./, "");
    if (stripped.includes(".") || stripped === "localhost") {
      host = stripped;
    }

    const isLocalhost = host === "localhost";
    const isIpv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host);
    const isValidDomain = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/.test(host);

    if (!isLocalhost && !isIpv4 && !isValidDomain) {
      return null;
    }

    return host;
  } catch {
    return null;
  }
}

export function buildOriginPatterns(domain) {
  const normalized = normalizeDomain(domain);
  if (!normalized) return [];
  const isLocalhost = normalized === "localhost";
  const isIpv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(normalized);
  if (isLocalhost || isIpv4) {
    return [`https://${normalized}/*`, `http://${normalized}/*`];
  }
  return [`https://*.${normalized}/*`, `http://*.${normalized}/*`];
}

export function domainMatches(hostname, siteDomain) {
  const host = normalizeDomain(hostname);
  const site = normalizeDomain(siteDomain);
  if (!host || !site) return false;
  return host === site || host.endsWith(`.${site}`);
}

export function getDomainStem(hostname) {
  const domain = normalizeDomain(hostname);
  if (!domain) return "";
  const parts = domain.split(".");
  if (parts.length <= 1) return domain;
  // Drop common TLD (or co.uk / com.tr two-part TLD)
  const lastTwo = parts.slice(-2).join(".");
  if (/^(?:com|net|org|co|gov|edu)\.[a-z]{2}$/.test(lastTwo) && parts.length >= 3) {
    return parts[parts.length - 3];
  }
  return parts[parts.length - 2];
}

export function levenshtein(a, b) {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;

  const prev = new Array(b.length + 1);
  const curr = new Array(b.length + 1);
  for (let j = 0; j <= b.length; j++) prev[j] = j;

  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min(
        prev[j] + 1,
        curr[j - 1] + 1,
        prev[j - 1] + cost
      );
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j];
  }
  return prev[b.length];
}

export function titleSimilarity(rawA, rawB) {
  const a = canonicalKey(rawA);
  const b = canonicalKey(rawB);
  if (!a || !b) return 0;
  if (a === b) return 1;

  const maxLen = Math.max(a.length, b.length);
  const editSim = 1 - levenshtein(a, b) / maxLen;

  const tokensA = new Set(a.split(" ").filter(Boolean));
  const tokensB = new Set(b.split(" ").filter(Boolean));
  let inter = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) inter++;
  }
  const union = tokensA.size + tokensB.size - inter;
  const jaccard = union > 0 ? inter / union : 0;

  // Controlled prefix containment floor for official titles with subtitles
  // (e.g., "Behzat Ç." -> "Behzat Ç. Bir Ankara Polisiyesi", "Arcane" -> "Arcane: League of Legends")
  // Kept strictly below exact match (1.0) so exact AKAs (e.g. "Money Heist" -> "La Casa de Papel") always win.
  const isCleanPrefix =
    (b.startsWith(`${a} `) && a.length >= 4) ||
    (a.startsWith(`${b} `) && b.length >= 4);
  const prefixFloor = isCleanPrefix ? 0.78 : 0;

  // Weighted blend: both character proximity and token overlap matter
  return Math.max(editSim * 0.65 + jaccard * 0.35, jaccard === 1 ? 0.98 : 0, prefixFloor);
}