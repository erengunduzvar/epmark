import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function makeChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, "ascii");
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePNG(width, height, rgba) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([
    signature,
    makeChunk("IHDR", ihdr),
    makeChunk("IDAT", compressed),
    makeChunk("IEND", Buffer.alloc(0))
  ]);
}

function insideRoundedRect(x, y, rx, ry, rw, rh, radius) {
  const cx = Math.max(rx + radius, Math.min(x, rx + rw - radius));
  const cy = Math.max(ry + radius, Math.min(y, ry + rh - radius));
  const dx = x - cx;
  const dy = y - cy;
  return dx * dx + dy * dy <= radius * radius;
}

function insideTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const v0x = cx - ax;
  const v0y = cy - ay;
  const v1x = bx - ax;
  const v1y = by - ay;
  const v2x = px - ax;
  const v2y = py - ay;
  const dot00 = v0x * v0x + v0y * v0y;
  const dot01 = v0x * v1x + v0y * v1y;
  const dot02 = v0x * v2x + v0y * v2y;
  const dot11 = v1x * v1x + v1y * v1y;
  const dot12 = v1x * v2x + v1y * v2y;
  const inv = 1 / (dot00 * dot11 - dot01 * dot01);
  const u = (dot11 * dot02 - dot01 * dot12) * inv;
  const v = (dot00 * dot12 - dot01 * dot02) * inv;
  return u >= 0 && v >= 0 && u + v <= 1;
}

function sampleIcon(u, v) {
  const pad = 0.04;
  if (!insideRoundedRect(u, v, pad, pad, 1 - 2 * pad, 1 - 2 * pad, 0.24)) {
    return [0, 0, 0, 0];
  }

  const bgR = Math.round(29 - v * 12);
  const bgG = Math.round(32 - v * 13);
  const bgB = Math.round(43 - v * 18);
  let color = [bgR, bgG, bgB, 255];

  const border = 0.032;
  if (!insideRoundedRect(u, v, pad + border, pad + border, 1 - 2 * (pad + border), 1 - 2 * (pad + border), 0.21)) {
    color = [52, 56, 74, 255];
  }

  const bmLeft = 0.24;
  const bmRight = 0.76;
  const bmTop = 0.16;
  const bmBottom = 0.85;
  const notchPeakY = 0.68;

  if (insideRoundedRect(u, v, bmLeft, bmTop, bmRight - bmLeft, bmBottom - bmTop, 0.09)) {
    const inNotch = insideTriangle(u, v, bmLeft + 0.02, bmBottom + 0.02, bmRight - 0.02, bmBottom + 0.02, 0.5, notchPeakY);
    if (!inNotch) {
      const t = Math.max(0, Math.min(1, (v - bmTop) / (bmBottom - bmTop)));
      color = [
        Math.round(240 - t * 24),
        Math.round(98 - t * 34),
        Math.round(62 - t * 24),
        255
      ];
      if (insideTriangle(u, v, 0.42, 0.31, 0.42, 0.57, 0.64, 0.44)) {
        color = [250, 247, 242, 255];
      }
    }
  }

  return color;
}

function renderIcon(size) {
  const ss = 4;
  const rgba = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const u = (x + (sx + 0.5) / ss) / size;
          const v = (y + (sy + 0.5) / ss) / size;
          const [sr, sg, sb, sa] = sampleIcon(u, v);
          const alpha = sa / 255;
          r += sr * alpha;
          g += sg * alpha;
          b += sb * alpha;
          a += sa;
        }
      }
      const totalA = a / (ss * ss);
      const idx = (y * size + x) * 4;
      if (totalA > 0) {
        const norm = (totalA / 255) * (ss * ss);
        rgba[idx] = Math.round(r / norm);
        rgba[idx + 1] = Math.round(g / norm);
        rgba[idx + 2] = Math.round(b / norm);
        rgba[idx + 3] = Math.round(totalA);
      }
    }
  }
  return encodePNG(size, size, rgba);
}

const outDir = path.resolve("extension/icons");
fs.mkdirSync(outDir, { recursive: true });

for (const size of [16, 32, 48, 128]) {
  const png = renderIcon(size);
  const filePath = path.join(outDir, `icon-${size}.png`);
  fs.writeFileSync(filePath, png);
  console.log(`Generated ${filePath} (${size}x${size}, ${png.length} bytes)`);
}