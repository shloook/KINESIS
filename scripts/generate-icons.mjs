import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const buildDir = path.join(rootDir, 'build');
const iconsDir = path.join(buildDir, 'icons');

fs.mkdirSync(iconsDir, { recursive: true });

// Preserve the custom raster logo assets when build/logo-source.png is present so CI never
// overwrites the brand icon with the legacy procedural fallback.
const customLogoPath = path.join(buildDir, 'logo-source.png');
const iconSizes = [16, 32, 48, 64, 128, 256, 512];
if (fs.existsSync(customLogoPath)) {
  const icon512 = path.join(buildDir, 'icon.png');
  const allPresent =
    fs.existsSync(icon512) &&
    iconSizes.every((s) => fs.existsSync(path.join(iconsDir, `${s}x${s}.png`)));
  if (allPresent) {
    console.log('Using committed custom Kinesis logo assets (build/icon.png, build/icon.ico, build/Kinesis.icns & build/icons/).');
    process.exit(0);
  }
}

// Pure-Node CRC32 for PNG encoding (zero native dependencies across OS/arch).
const crcTable = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[i] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  let t = lenSq === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / lenSq;
  t = Math.max(0, Math.min(1, t));
  const cx = x1 + t * dx;
  const cy = y1 + t * dy;
  return Math.hypot(px - cx, py - cy);
}

function roundedRectSdf(px, py, halfW, halfH, r) {
  const dx = Math.abs(px) - halfW + r;
  const dy = Math.abs(py) - halfH + r;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - r;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function clamp01(v) {
  return Math.max(0, Math.min(1, v));
}

function smoothstep(edge0, edge1, x) {
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

function renderIconPng(size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const aa = Math.max(1.25 / size, 0.004);

  for (let y = 0; y < size; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // filter: None
    const v = (y + 0.5) / size;

    for (let x = 0; x < size; x++) {
      const u = (x + 0.5) / size;
      const cx = u - 0.5;
      const cy = v - 0.5;

      // Squircle / rounded rect body
      const bodySdf = roundedRectSdf(cx, cy, 0.453, 0.453, 0.21);
      const bodyAlpha = 1 - smoothstep(-aa, aa, bodySdf);
      if (bodyAlpha <= 0) continue;

      // Background obsidian gradient
      const g = clamp01(u * 0.55 + v * 0.45);
      let r = lerp(11, 16, g);
      let gr = lerp(16, 20, g);
      let b = lerp(29, 38, g);

      // Subtle radial glow centered upper-right
      const glowDist = Math.hypot(u - 0.62, v - 0.32);
      const glow = Math.exp(-glowDist * glowDist * 7.5) * 0.22;
      r = lerp(r, 79, glow);
      gr = lerp(gr, 140, glow);
      b = lerp(b, 248, glow);

      // Soft inner border stroke
      const borderSdf = Math.abs(bodySdf + 0.008) - 0.005;
      const borderAlpha = (1 - smoothstep(-aa, aa, borderSdf)) * 0.32;
      const borderGrad = clamp01(u * 0.5 + v * 0.5);
      r = lerp(r, lerp(56, 168, borderGrad), borderAlpha);
      gr = lerp(gr, lerp(189, 85, borderGrad), borderAlpha);
      b = lerp(b, lerp(248, 247, borderGrad), borderAlpha);

      // Outer orbit ring
      const ringDist = Math.abs(Math.hypot(cx, cy) - 0.305) - 0.013;
      const ringAlpha = (1 - smoothstep(-aa, aa, ringDist)) * 0.26;
      const ringT = clamp01((u + v) * 0.5);
      r = lerp(r, lerp(56, 168, ringT), ringAlpha);
      gr = lerp(gr, lerp(189, 85, ringT), ringAlpha);
      b = lerp(b, lerp(248, 247, ringT), ringAlpha);

      // K stem (crisp platinum white)
      const stemDist = distToSegment(u, v, 0.328, 0.242, 0.328, 0.758) - 0.036;
      const stemAlpha = 1 - smoothstep(-aa, aa, stemDist);
      r = lerp(r, 232, stemAlpha);
      gr = lerp(gr, 238, stemAlpha);
      b = lerp(b, 248, stemAlpha);

      // K chevron (sky -> indigo -> violet gradient)
      const upperArm = distToSegment(u, v, 0.688, 0.262, 0.398, 0.5) - 0.036;
      const lowerArm = distToSegment(u, v, 0.398, 0.5, 0.688, 0.738) - 0.036;
      const chevDist = Math.min(upperArm, lowerArm);
      const chevAlpha = 1 - smoothstep(-aa, aa, chevDist);
      const chevT = clamp01((v - 0.24) / 0.52);
      const cr = chevT < 0.5 ? lerp(56, 99, chevT * 2) : lerp(99, 168, (chevT - 0.5) * 2);
      const cg = chevT < 0.5 ? lerp(189, 102, chevT * 2) : lerp(102, 85, (chevT - 0.5) * 2);
      const cb = chevT < 0.5 ? lerp(248, 241, chevT * 2) : lerp(241, 247, (chevT - 0.5) * 2);
      r = lerp(r, cr, chevAlpha);
      gr = lerp(gr, cg, chevAlpha);
      b = lerp(b, cb, chevAlpha);

      const idx = rowStart + 1 + x * 4;
      raw[idx] = Math.round(Math.max(0, Math.min(255, r)));
      raw[idx + 1] = Math.round(Math.max(0, Math.min(255, gr)));
      raw[idx + 2] = Math.round(Math.max(0, Math.min(255, b)));
      raw[idx + 3] = Math.round(bodyAlpha * 255);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0; // compression
  ihdr[11] = 0; // filter
  ihdr[12] = 0; // interlace

  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const compressed = zlib.deflateSync(raw, { level: 9 });
  return Buffer.concat([signature, chunk('IHDR', ihdr), chunk('IDAT', compressed), chunk('IEND', Buffer.alloc(0))]);
}

// Primary 512x512 icon (bundled into native Kinesis.app Resources/icon.png)
const png512 = renderIconPng(512);
fs.writeFileSync(path.join(buildDir, 'icon.png'), png512);

// Standard Linux hicolor sizes
for (const size of [16, 32, 48, 64, 128, 256, 512]) {
  const buf = size === 512 ? png512 : renderIconPng(size);
  fs.writeFileSync(path.join(iconsDir, `${size}x${size}.png`), buf);
}

console.log('Generated Kinesis icons in build/icon.png and build/icons/');
