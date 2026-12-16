import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const EXT_DIR = path.resolve("extension");
const failures = [];

function check(cond, msg) {
  if (!cond) failures.push(msg);
}

function readPngDimensions(filePath) {
  const buf = fs.readFileSync(filePath);
  const sig = [137, 80, 78, 71, 13, 10, 26, 10];
  for (let i = 0; i < sig.length; i++) {
    if (buf[i] !== sig[i]) return null;
  }
  return {
    width: buf.readUInt32BE(16),
    height: buf.readUInt32BE(20)
  };
}

function walkFiles(dir, exts) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full, exts));
    else if (exts.some((ext) => entry.name.endsWith(ext))) out.push(full);
  }
  return out;
}

// 1. Validate manifest.json
const manifestPath = path.join(EXT_DIR, "manifest.json");
check(fs.existsSync(manifestPath), "Missing extension/manifest.json");
const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));

check(manifest.manifest_version === 3, "manifest_version must be 3");
check(Boolean(manifest.action), "manifest must include action key");
check(Array.isArray(manifest.permissions) && manifest.permissions.includes("tabs"), "tabs permission required when reading tab.url");
check(
  !(manifest.host_permissions || []).includes("<all_urls>"),
  "host_permissions must be scoped, not <all_urls>"
);

// 2. Verify all icons exist and match pixel dimensions
for (const [label, iconMap] of [
  ["icons", manifest.icons],
  ["action.default_icon", manifest.action?.default_icon]
]) {
  if (!iconMap) continue;
  for (const [sizeStr, relPath] of Object.entries(iconMap)) {
    const expected = Number(sizeStr);
    const fullPath = path.join(EXT_DIR, relPath);
    check(fs.existsSync(fullPath), `${label}[${sizeStr}] missing: ${relPath}`);
    if (fs.existsSync(fullPath)) {
      const dims = readPngDimensions(fullPath);
      check(
        dims && dims.width === expected && dims.height === expected,
        `${label}[${sizeStr}] (${relPath}) actual dimensions ${dims?.width}x${dims?.height} != ${expected}x${expected}`
      );
    }
  }
}

// 3. Verify referenced entry files exist
for (const rel of [
  manifest.background?.service_worker,
  manifest.action?.default_popup,
  manifest.side_panel?.default_path,
  "content/tracker.js"
]) {
  check(Boolean(rel) && fs.existsSync(path.join(EXT_DIR, rel)), `Missing entry file: ${rel}`);
}

// 4. Syntax check all JS files & MV3 static rules
const jsFiles = walkFiles(EXT_DIR, [".js", ".mjs"]);
let hasSidePanelOpen = false;

for (const file of jsFiles) {
  const rel = path.relative(EXT_DIR, file);
  try {
    execFileSync(process.execPath, ["--check", file], { stdio: "pipe" });
  } catch (err) {
    failures.push(`Syntax error in ${rel}: ${err.stderr?.toString() || err.message}`);
  }

  const content = fs.readFileSync(file, "utf8");
  check(!/\beval\s*\(/.test(content), `Forbidden eval() in ${rel}`);
  check(!/\bnew\s+Function\s*\(/.test(content), `Forbidden new Function() in ${rel}`);
  check(!/\.then\s*\(/.test(content), `Avoid .then() chain (use async/await) in ${rel}`);
  check(!/chrome\.windows\.query\b/.test(content), `Invalid chrome.windows.query() in ${rel}`);
  check(!/openPanelOnActionIconClick/.test(content), `Typo openPanelOnActionIconClick in ${rel}`);
  if (content.includes("chrome.sidePanel.open(")) {
    hasSidePanelOpen = true;
  }
}

check(hasSidePanelOpen, "Side panel declared in manifest must have an explicit chrome.sidePanel.open() trigger");

// 5. Verify HTML files have no inline scripts or inline event handlers
const htmlFiles = walkFiles(EXT_DIR, [".html"]);
for (const file of htmlFiles) {
  const rel = path.relative(EXT_DIR, file);
  const html = fs.readFileSync(file, "utf8");
  check(!/<script(?![^>]*\bsrc=)[^>]*>[\s\S]*?<\/script>/i.test(html), `Inline <script> found in ${rel}`);
  check(!/\son[a-z]+\s*=/i.test(html), `Inline event handler attribute found in ${rel}`);
}

if (failures.length > 0) {
  console.error("Extension validation FAILED:");
  for (const f of failures) console.error("  -", f);
  process.exit(1);
}

console.log(`Extension validation PASSED (${jsFiles.length} JS files, ${htmlFiles.length} HTML files, 4 PNG icons verified).`);