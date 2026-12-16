/**
 * Crisp inline SVG icon helpers and safe DOM construction utility (zero XSS risk).
 */

const SVG_NS = "http://www.w3.org/2000/svg";

const ICON_PATHS = {
  bookmark: '<path d="M4 2.5A1.5 1.5 0 0 1 5.5 1h5A1.5 1.5 0 0 1 12 2.5v12.1a.4.4 0 0 1-.66.3L8 12l-3.34 2.9a.4.4 0 0 1-.66-.3V2.5Z" fill="currentColor"/>',
  play: '<path d="M5 3.5 12.5 8 5 12.5V3.5Z" fill="currentColor"/>',
  check: '<path d="M3.2 8.4 6.5 11.7 13 4.8" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  plus: '<path d="M8 3.2v9.6M3.2 8h9.6" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" fill="none"/>',
  search: '<circle cx="7.2" cy="7.2" r="4.5" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="m10.7 10.7 2.8 2.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/>',
  settings: '<path d="M7.1 1.9h1.8l.4 1.5 1.4.8 1.5-.4.9 1.6-1 1.1v3l1 1.1-.9 1.6-1.5-.4-1.4.8-.4 1.5H7.1l-.4-1.5-1.4-.8-1.5.4-.9-1.6 1-1.1v-3l-1-1.1.9-1.6 1.5.4 1.4-.8.4-1.5Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round" fill="none"/><circle cx="8" cy="8" r="2.1" stroke="currentColor" stroke-width="1.35" fill="none"/>',
  panel: '<rect x="2" y="2.5" width="12" height="11" rx="2" stroke="currentColor" stroke-width="1.5" fill="none"/><path d="M9.5 2.5v11" stroke="currentColor" stroke-width="1.5"/>',
  pause: '<path d="M5.5 3.5v9M10.5 3.5v9" stroke="currentColor" stroke-width="2" stroke-linecap="round"/>',
  refresh: '<path d="M13 8a5 5 0 1 1-1.3-3.4M13 2.8v2.6h-2.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  external: '<path d="M9.5 2.5h4v4M13.5 2.5 7.5 8.5M6.5 4H4a1.5 1.5 0 0 0-1.5 1.5v6.5A1.5 1.5 0 0 0 4 13.5h6.5A1.5 1.5 0 0 0 12 12V9.5" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  chevron: '<path d="m4.5 6.2 3.5 3.6 3.5-3.6" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  undo: '<path d="M4.5 6.5H10a3.5 3.5 0 1 1 0 7H7M4.5 6.5 7 4M4.5 6.5 7 9" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  chat: '<path d="M2.5 3.5A1.5 1.5 0 0 1 4 2h8a1.5 1.5 0 0 1 1.5 1.5v5.5A1.5 1.5 0 0 1 12 10.5H6.6L3.3 13.3a.5.5 0 0 1-.8-.4V3.5Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" fill="none"/>',
  shield: '<path d="M8 1.8 13 3.7v4.1c0 3.1-2.1 5.4-5 6.4-2.9-1-5-3.3-5-6.4V3.7L8 1.8Z" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" fill="none"/><path d="m5.8 8 1.5 1.5 3-3.1" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  send: '<path d="M13.8 2.2 7.2 8.8M13.8 2.2l-4.2 11.6-2.4-5-5-2.4 11.6-4.2Z" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  chain: '<path d="M6.6 9.4 9.4 6.6M5.2 11.5l-1.1 1.1a2.2 2.2 0 1 1-3.1-3.1l1.8-1.8a2.2 2.2 0 0 1 3.1 0M10.8 4.5l1.1-1.1a2.2 2.2 0 1 1 3.1 3.1l-1.8 1.8a2.2 2.2 0 0 1-3.1 0" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" fill="none"/>',
  trash: '<path d="M3 4.5h10M6 4.5V3a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v1.5M4.5 4.5l.6 8.2A1.3 1.3 0 0 0 6.4 14h3.2a1.3 1.3 0 0 0 1.3-1.3l.6-8.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  ban: '<circle cx="8" cy="8" r="5.5" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="m4.2 11.8 7.6-7.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
  mute: '<path d="M3 6.2h2.4L9 3.2v9.6L5.4 9.8H3a.8.8 0 0 1-.8-.8V7a.8.8 0 0 1 .8-.8Z" stroke="currentColor" stroke-width="1.4" stroke-linejoin="round" fill="none"/><path d="m11.2 6 3 4m0-4-3 4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
  film: '<rect x="2" y="3" width="12" height="10" rx="1.6" stroke="currentColor" stroke-width="1.4" fill="none"/><path d="M5 3v10M11 3v10M2 6h3M11 6h3M2 10h3M11 10h3" stroke="currentColor" stroke-width="1.3"/>',
  download: '<path d="M8 2.5v7.2m0 0-3-3m3 3 3-3M3 12.5h10" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" fill="none"/>',
  close: '<path d="m4.2 4.2 7.6 7.6M11.8 4.2l-7.6 7.6" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>'
};

export function icon(name, size = 15) {
  const svg = document.createElementNS(SVG_NS, "svg");
  svg.setAttribute("width", String(size));
  svg.setAttribute("height", String(size));
  svg.setAttribute("viewBox", "0 0 16 16");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = ICON_PATHS[name] || "";
  return svg;
}

export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, val] of Object.entries(attrs || {})) {
    if (val === undefined || val === null || val === false) continue;
    if (key === "className") {
      el.className = val;
    } else if (key === "dataset") {
      for (const [dk, dv] of Object.entries(val)) {
        if (dv !== undefined && dv !== null) el.dataset[dk] = String(dv);
      }
    } else if (key.startsWith("on") && typeof val === "function") {
      el.addEventListener(key.slice(2).toLowerCase(), val);
    } else if (key in el && typeof val === "boolean") {
      el[key] = val;
    } else {
      el.setAttribute(key, String(val));
    }
  }
  for (const child of children.flat()) {
    if (child === undefined || child === null || child === false) continue;
    if (typeof child === "string" || typeof child === "number") {
      el.appendChild(document.createTextNode(String(child)));
    } else {
      el.appendChild(child);
    }
  }
  return el;
}

export function formatRelativeTime(timestamp) {
  if (!timestamp) return "";
  const diffSec = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (diffSec < 45) return "Az \u00f6nce";
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} dk \u00f6nce`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} sa \u00f6nce`;
  const diffDay = Math.floor(diffHr / 24);
  if (diffDay < 30) return `${diffDay} g\u00fcn \u00f6nce`;
  return new Date(timestamp).toLocaleDateString("tr-TR", { day: "numeric", month: "short" });
}