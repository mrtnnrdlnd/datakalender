#!/usr/bin/env node
/**
 * Genererar PWA-ikonerna (PNG) och faviconen utan externa beroenden.
 * Årshjulet ritas med supersampling: mörk bakgrund, himmelsblå ring med de sju
 * dygnsringarna och några datapunkter i appens färger.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const publicDir = resolve(root, 'public');

const BG = [6, 11, 20];
const RING = [56, 189, 248];
const RING_EDGE = [14, 165, 233];
const HUB = [15, 23, 42];
const DOTS = [
  { angle: -Math.PI / 2, color: [251, 146, 60] },
  { angle: Math.PI / 6, color: [163, 230, 53] },
  { angle: (5 * Math.PI) / 6, color: [192, 132, 252] },
];

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i++) {
    crc = crcTable[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(size, rgba) {
  const stride = size * 4;
  const raw = Buffer.alloc((stride + 1) * size);
  for (let y = 0; y < size; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bitdjup
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw, { level: 9 })),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function sample(px, py, size, scale) {
  const cx = size / 2;
  const cy = size / 2;
  const distance = Math.hypot(px - cx, py - cy);

  const outer = size * 0.36 * scale;
  const inner = size * 0.22 * scale;
  const ringWidth = outer - inner;

  let color = BG;

  if (distance <= outer && distance >= inner) {
    color = RING;

    // Sju dygnsringar: tunna skiljelinjer i bakgrundsfärgen.
    const t = (distance - inner) / ringWidth;
    for (let i = 1; i <= 6; i++) {
      if (Math.abs(t - i / 7) < 0.008) {
        color = BG;
        break;
      }
    }

    if (color !== BG && (distance > outer - size * 0.006 || distance < inner + size * 0.006)) {
      color = RING_EDGE;
    }
  }

  if (distance <= inner * 0.62) color = HUB;

  const dotRadius = size * 0.035 * scale;
  const ringMid = (inner + outer) / 2;
  for (const dot of DOTS) {
    const x = cx + ringMid * Math.cos(dot.angle);
    const y = cy + ringMid * Math.sin(dot.angle);
    if (Math.hypot(px - x, py - y) <= dotRadius) color = dot.color;
  }

  return color;
}

function renderIcon(size, scale) {
  const rgba = Buffer.alloc(size * size * 4);
  const samples = 3;
  const step = 1 / samples;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0;
      let g = 0;
      let b = 0;

      for (let sy = 0; sy < samples; sy++) {
        for (let sx = 0; sx < samples; sx++) {
          const [cr, cg, cb] = sample(
            x + (sx + 0.5) * step,
            y + (sy + 0.5) * step,
            size,
            scale
          );
          r += cr;
          g += cg;
          b += cb;
        }
      }

      const count = samples * samples;
      const offset = (y * size + x) * 4;
      rgba[offset] = Math.round(r / count);
      rgba[offset + 1] = Math.round(g / count);
      rgba[offset + 2] = Math.round(b / count);
      rgba[offset + 3] = 255;
    }
  }

  return rgba;
}

function writeIcon(path, size, scale) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, encodePng(size, renderIcon(size, scale)));
  console.log(`  ${path.replace(root, '.')} (${size}×${size})`);
}

const faviconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64">
  <rect width="64" height="64" rx="14" fill="#060b14"/>
  <circle cx="32" cy="32" r="20" fill="none" stroke="#38bdf8" stroke-width="9"/>
  <circle cx="32" cy="32" r="12" fill="none" stroke="#0ea5e9" stroke-width="1"/>
  <circle cx="32" cy="32" r="7" fill="#0f172a"/>
  <circle cx="32" cy="12" r="3.4" fill="#fb923c"/>
  <circle cx="49.3" cy="42" r="3.4" fill="#a3e635"/>
  <circle cx="14.7" cy="42" r="3.4" fill="#c084fc"/>
</svg>
`;

console.log('Genererar PWA-ikoner:');
writeIcon(resolve(publicDir, 'icons/icon-192.png'), 192, 1);
writeIcon(resolve(publicDir, 'icons/icon-512.png'), 512, 1);
// Maskable: håll innehållet inom säker zonen så att Android får beskärningsmån.
writeIcon(resolve(publicDir, 'icons/maskable-512.png'), 512, 0.82);
writeIcon(resolve(publicDir, 'apple-touch-icon.png'), 180, 1);

writeFileSync(resolve(publicDir, 'favicon.svg'), faviconSvg);
console.log('  ./public/favicon.svg');
