// The app icon, drawn from the same rows of characters as the mascot. Writes PNG and ICO without any image library.
import { readFile } from 'node:fs/promises';
import { crc32, deflateSync } from 'node:zlib';
import { REPO } from './stage.mjs';

const src = await readFile(`${REPO}/public/js/pixels.js`, 'utf8');
const { ART, INK } = await import(`data:text/javascript,${encodeURIComponent(src.replace('const INK', 'export const INK').replace('const ART', 'export const ART'))}`);
const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

/** 32 by 32 art pixels. `plain` leaves the background out, for Android, which cuts its own shape. */
export function art(plain = false) {
  const px = new Uint8Array(32 * 32 * 4), set = (x, y, c) => px.set([...rgb(c), 255], (y * 32 + x) * 4);
  if (!plain) for (let y = 0; y < 32; y++) for (let x = 0; x < 32; x++) {
    const edge = Math.min(x, 31 - x) + Math.min(y, 31 - y);
    if (edge < 3) continue;
    const rim = edge < 5 || x === 0 || y === 0 || x === 31 || y === 31;
    set(x, y, rim ? '#0b0b16' : y < 3 ? '#ffd08a' : y > 28 ? '#b45309' : (x + y) % 2 && y > 20 ? '#e07f10' : '#ff9f1c');
  }
  ART.clapper.forEach((r, y) => [...r].forEach((c, x) => c !== '.' && set(x + 6, y + 6, INK[c])));
  return px;
}

export function png(px, size, from = 32) {
  const rows = Buffer.alloc(size * (size * 4 + 1));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (Math.floor(((y + 0.5) * from) / size) * from + Math.floor(((x + 0.5) * from) / size)) * 4;
    rows.set(px.subarray(i, i + 4), y * (size * 4 + 1) + 1 + x * 4);
  }
  const chunk = (type, data) => { const b = Buffer.concat([Buffer.from(type), data]), n = Buffer.alloc(4), c = Buffer.alloc(4); n.writeUInt32BE(data.length); c.writeUInt32BE(crc32(b)); return Buffer.concat([n, b, c]); };
  const head = Buffer.alloc(13); head.writeUInt32BE(size, 0); head.writeUInt32BE(size, 4); head.set([8, 6], 8);
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head), chunk('IDAT', deflateSync(rows, { level: 9 })), chunk('IEND', Buffer.alloc(0))]);
}

export function ico(px) {
  const list = [256, 128, 64, 48, 32, 16].map((s) => [s, png(px, s)]), head = Buffer.alloc(6 + 16 * list.length);
  head.writeUInt16LE(1, 2); head.writeUInt16LE(list.length, 4);
  let at = head.length;
  list.forEach(([s, b], i) => { const o = 6 + i * 16; head[o] = head[o + 1] = s % 256; head.writeUInt16LE(1, o + 4); head.writeUInt16LE(32, o + 6); head.writeUInt32LE(b.length, o + 8); head.writeUInt32LE(at, o + 12); at += b.length; });
  return Buffer.concat([head, ...list.map((l) => l[1])]);
}
