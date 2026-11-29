/**
 * Genererar PWA-ikonerna utan externa beroenden.
 * Kör: npm run icons
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const iconDir = resolve(here, '../public/icons');

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (let i = 0; i < buffer.length; i += 1) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crcBuffer = Buffer.alloc(4);
  crcBuffer.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crcBuffer]);
}

function writePng(path, width, height, rgba) {
  const signature = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }

  const png = Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
  writeFileSync(path, png);
}

function clamp01(value) {
  return Math.min(1, Math.max(0, value));
}

function mix(a, b, t) {
  return [
    a[0] + (b[0] - a[0]) * t,
    a[1] + (b[1] - a[1]) * t,
    a[2] + (b[2] - a[2]) * t,
  ];
}

function roundedRectInside(u, v, x, y, w, h, r) {
  if (u < x || u > x + w || v < y || v > y + h) return false;
  const nx = Math.max(x + r, Math.min(u, x + w - r));
  const ny = Math.max(y + r, Math.min(v, y + h - r));
  const dx = u - nx;
  const dy = v - ny;
  return dx * dx + dy * dy <= r * r;
}

const DARK_TOP = [0.055, 0.09, 0.157];
const DARK_BOTTOM = [0.086, 0.137, 0.243];
const WHITE = [0.973, 0.98, 0.988];
const CYAN = [0.133, 0.827, 0.933];
const VIOLET = [0.545, 0.361, 0.965];
const PINK = [0.937, 0.286, 0.6];
const SLATE = [0.09, 0.13, 0.22];

function render(size, maskable) {
  const scale = 3;
  const big = size * scale;
  const out = Buffer.alloc(size * size * 4);

  const cardX = maskable ? 0.21 : 0.19;
  const cardY = maskable ? 0.305 : 0.275;
  const cardW = 1 - cardX * 2;
  const cardH = maskable ? 0.41 : 0.44;
  const bandH = cardH * 0.29;
  const baseline = cardY + cardH * 0.86;
  const bars = [
    { x: cardX + cardW * 0.13, w: cardW * 0.18, h: cardH * 0.3, color: CYAN },
    { x: cardX + cardW * 0.41, w: cardW * 0.18, h: cardH * 0.52, color: VIOLET },
    { x: cardX + cardW * 0.69, w: cardW * 0.18, h: cardH * 0.4, color: PINK },
  ];

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let sumR = 0;
      let sumG = 0;
      let sumB = 0;
      let sumA = 0;

      for (let sy = 0; sy < scale; sy += 1) {
        for (let sx = 0; sx < scale; sx += 1) {
          const u = (px * scale + sx + 0.5) / big;
          const v = (py * scale + sy + 0.5) / big;

          let pr = 0;
          let pg = 0;
          let pb = 0;
          let pa = 0;

          const paint = (color, alpha = 1) => {
            pr = color[0] * alpha + pr * (1 - alpha);
            pg = color[1] * alpha + pg * (1 - alpha);
            pb = color[2] * alpha + pb * (1 - alpha);
            pa = alpha + pa * (1 - alpha);
          };

          const bgRadius = maskable ? 0 : 0.225;
          if (maskable || roundedRectInside(u, v, 0, 0, 1, 1, bgRadius)) {
            let background = mix(DARK_TOP, DARK_BOTTOM, clamp01(v * 0.9 + u * 0.1));
            const glowA = Math.max(0, 1 - Math.hypot(u - 0.18, v - 0.1) / 0.62);
            background = mix(background, CYAN, glowA * 0.16);
            const glowB = Math.max(0, 1 - Math.hypot(u - 0.9, v - 0.94) / 0.68);
            background = mix(background, VIOLET, glowB * 0.2);
            paint(background, 1);
          }

          const inCard = roundedRectInside(u, v, cardX, cardY, cardW, cardH, 0.075);
          if (inCard) {
            if (v <= cardY + bandH) {
              paint(mix(CYAN, VIOLET, clamp01((u - cardX) / cardW)), 1);
            } else {
              paint(WHITE, 1);
            }
          }

          if (
            inCard &&
            v > cardY + cardH * 0.35 &&
            (Math.abs(v - (cardY + cardH * 0.52)) < 0.0018 ||
              Math.abs(v - (cardY + cardH * 0.68)) < 0.0018)
          ) {
            paint(SLATE, 0.16);
          }

          for (const bar of bars) {
            if (roundedRectInside(u, v, bar.x, baseline - bar.h, bar.w, bar.h, 0.022)) {
              paint(bar.color, 1);
            }
          }

          if (
            roundedRectInside(u, v, 0.315, cardY - 0.065, 0.045, 0.1, 0.022) ||
            roundedRectInside(u, v, 0.64, cardY - 0.065, 0.045, 0.1, 0.022)
          ) {
            paint([0.886, 0.91, 0.941], 1);
          }

          sumR += pr;
          sumG += pg;
          sumB += pb;
          sumA += pa;
        }
      }

      const samples = scale * scale;
      const index = (py * size + px) * 4;
      const alpha = sumA / samples;
      if (alpha <= 0) {
        out[index] = 0;
        out[index + 1] = 0;
        out[index + 2] = 0;
        out[index + 3] = 0;
      } else {
        out[index] = Math.round(clamp01(sumR / sumA) * 255);
        out[index + 1] = Math.round(clamp01(sumG / sumA) * 255);
        out[index + 2] = Math.round(clamp01(sumB / sumA) * 255);
        out[index + 3] = Math.round(clamp01(alpha) * 255);
      }
    }
  }

  return out;
}

mkdirSync(iconDir, { recursive: true });
for (const [name, size, maskable] of [
  ['icon-192.png', 192, false],
  ['icon-512.png', 512, false],
  ['maskable-512.png', 512, true],
  ['apple-touch-icon.png', 180, true],
]) {
  const pixels = render(size, maskable);
  writePng(resolve(iconDir, name), size, size, pixels);
  console.log(`✓ public/icons/${name} (${size}x${size})`);
}
