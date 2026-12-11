#!/usr/bin/env node
/**
 * Генерация иконок PWA из знака продукта (дизайн: два залитых и два контурных квадрата 2×2,
 * синий акцент --acc, лавандовый --ai на графитовом --bg). Цвета берутся из src/ds/tokens.json (тёмная тема).
 * Выход: public/icons/icon-{192,512}.png, maskable-{192,512}.png, apple-touch-icon.png, public/favicon.svg.
 * Без внешних зависимостей: растеризация с 4×4 суперсэмплингом, PNG через zlib.
 *   node scripts/gen-pwa-icons.mjs
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tokens = JSON.parse(readFileSync(path.join(root, 'src/ds/tokens.json'), 'utf8'));
const C = tokens.color.dark;
const hex = (h) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
const BG = hex(C.bg);
const ACC = hex(C.acc);
const AI = hex(C.ai);
const LINE = hex(C.line2);

/** Знак в единицах 18×18: залитые и контурные квадраты (контур 1.5). */
const MARK = [
  { x: 1, y: 1, w: 7, h: 7, fill: ACC },
  { x: 10, y: 1, w: 7, h: 7, stroke: ACC, sw: 1.5 },
  { x: 1, y: 10, w: 7, h: 7, stroke: ACC, sw: 1.5 },
  { x: 10, y: 10, w: 7, h: 7, fill: AI },
];

function inRect(px, py, r) {
  return px >= r.x && px < r.x + r.w && py >= r.y && py < r.y + r.h;
}

/** Цвет в точке (u, v) в единицах знака или null. */
function markColor(u, v) {
  for (const r of MARK) {
    if (!inRect(u, v, r)) continue;
    if (r.fill) return r.fill;
    const inner = { x: r.x + r.sw, y: r.y + r.sw, w: r.w - 2 * r.sw, h: r.h - 2 * r.sw };
    if (!inRect(u, v, inner)) return r.stroke;
  }
  return null;
}

function roundedInside(x, y, size, radius) {
  if (x < 0 || y < 0 || x > size || y > size) return false;
  const rx = Math.min(x, size - x);
  const ry = Math.min(y, size - y);
  if (rx >= radius || ry >= radius) return true;
  const dx = radius - rx;
  const dy = radius - ry;
  return dx * dx + dy * dy <= radius * radius;
}

/**
 * size — сторона, markFrac — доля стороны под знак, radiusFrac — скругление фона (0 — полный квадрат),
 * border — тонкая рамка фона (для обычной иконки на светлых панелях).
 */
function render(size, { markFrac, radiusFrac, border }) {
  const S = 4;
  const px = Buffer.alloc(size * size * 4);
  const markSize = size * markFrac;
  const off = (size - markSize) / 2;
  const radius = size * radiusFrac;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const fx = x + (sx + 0.5) / S;
          const fy = y + (sy + 0.5) / S;
          if (radiusFrac > 0 && !roundedInside(fx, fy, size, radius)) continue;
          let col = BG;
          if (border && radiusFrac > 0 && !roundedInside(fx - size * 0.012, fy - size * 0.012, size * 0.976, radius * 0.976)) col = LINE;
          const u = ((fx - off) / markSize) * 18;
          const v = ((fy - off) / markSize) * 18;
          const m = u >= 0 && v >= 0 && u < 18 && v < 18 ? markColor(u, v) : null;
          if (m) col = m;
          r += col[0]; g += col[1]; b += col[2]; a += 255;
        }
      }
      const n = S * S;
      const i = (y * size + x) * 4;
      const cov = a / 255;
      px[i] = cov ? Math.round(r / cov) : 0;
      px[i + 1] = cov ? Math.round(g / cov) : 0;
      px[i + 2] = cov ? Math.round(b / cov) : 0;
      px[i + 3] = Math.round(a / n);
    }
  }
  return encodePng(size, size, px);
}

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePng(w, h, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 6; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const raw = Buffer.alloc((w * 4 + 1) * h);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 4 + 1)] = 0;
    rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

const out = path.join(root, 'public', 'icons');
mkdirSync(out, { recursive: true });
const any = { markFrac: 0.62, radiusFrac: 0.2, border: true };
const maskable = { markFrac: 0.5, radiusFrac: 0, border: false }; // знак внутри безопасной зоны 80 %
writeFileSync(path.join(out, 'icon-192.png'), render(192, any));
writeFileSync(path.join(out, 'icon-512.png'), render(512, any));
writeFileSync(path.join(out, 'maskable-192.png'), render(192, maskable));
writeFileSync(path.join(out, 'maskable-512.png'), render(512, maskable));
writeFileSync(path.join(out, 'apple-touch-icon.png'), render(180, { markFrac: 0.56, radiusFrac: 0, border: false }));

const favicon = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 18 18"><rect width="18" height="18" rx="3.5" fill="${C.bg}"/><g transform="translate(1.8 1.8) scale(.8)"><rect x="1" y="1" width="7" height="7" fill="${C.acc}"/><rect x="10.75" y="1.75" width="5.5" height="5.5" fill="none" stroke="${C.acc}" stroke-width="1.5"/><rect x="1.75" y="10.75" width="5.5" height="5.5" fill="none" stroke="${C.acc}" stroke-width="1.5"/><rect x="10" y="10" width="7" height="7" fill="${C.ai}"/></g></svg>\n`;
writeFileSync(path.join(root, 'public', 'favicon.svg'), favicon);
console.log('Иконки PWA:', path.relative(root, out));
