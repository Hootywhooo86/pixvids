// The rules of an edit, used by the browser's preview and by the server's export, so both show the same thing.

/** @typedef {{t0:number,t1:number,w:string,i?:number}} Word */

export const ASPECTS = { '9:16': [9, 16], '1:1': [1, 1], '4:5': [4, 5], '16:9': [16, 9] };

/** Sizes are shares of the frame's shorter side. */
export const CAPTIONS = {
  chunky: { name: 'Chunky', font: 'Press Start 2P', size: 0.05, chars: 15, words: 4, color: '#ffffff', hot: '#facc15', box: '#0b0b16', upper: true },
  arcade: { name: 'Arcade', font: 'Press Start 2P', size: 0.054, chars: 14, words: 3, color: '#facc15', hot: '#ff9f1c', outline: '#1a0b3b', upper: true },
  karaoke: { name: 'Karaoke', font: 'Press Start 2P', size: 0.047, chars: 16, words: 5, color: '#ffffff', hot: '#4ade80', box: '#6d28d9', follow: true, upper: false },
  clean: { name: 'Clean', font: 'Inter', size: 0.066, chars: 22, words: 6, color: '#ffffff', hot: '#facc15', outline: '#000000', upper: false },
};

export const defaultEdit = () => ({ aspect: '9:16', fit: 'crop', focus: 0.5, tighten: false, captions: { style: 'chunky', y: 0.74, emphasis: [], fixes: {} }, hook: { text: '', on: false } });

/** The parts of the source that stay. Long pauses shrink to a short breath. */
export function keep(words, start, end, tighten) {
  if (!tighten) return [{ in: start, out: end }];
  const inside = words.filter((w) => w.t0 >= start - 0.01 && w.t1 <= end + 0.01);
  const parts = [];
  let from = start;
  for (let i = 1; i < inside.length; i++) {
    const a = inside[i - 1].t1, b = inside[i].t0;
    if (b - a < 0.8) continue;
    parts.push({ in: from, out: a + 0.18 });
    from = b - 0.12;
  }
  parts.push({ in: from, out: end });
  return parts;
}
export const lengthOf = (parts) => parts.reduce((s, p) => s + p.out - p.in, 0);

/** Source time to finished-video time, or null inside a cut. */
export function toOutput(parts, t) {
  let at = 0;
  for (const p of parts) {
    if (t >= p.in && t < p.out) return at + t - p.in;
    at += p.out - p.in;
  }
  return null;
}

/** Words as they are shown, on the finished video's clock, with the creator's corrections. */
export function wordsOut(words, parts, fixes = {}) {
  const out = [];
  words.forEach((w, i) => {
    const mid = (w.t0 + w.t1) / 2;
    if (toOutput(parts, mid) == null) return;
    const text = (fixes[i] ?? w.w).trim();
    if (!text) return;
    const part = parts.find((p) => mid >= p.in && mid < p.out);
    const base = toOutput(parts, mid) - mid;
    out.push({ i, w: text, t0: Math.max(w.t0, part.in) + base, t1: Math.min(w.t1, part.out) + base });
  });
  return out;
}

/** Words into captions of one or two short lines. */
export function captionsFrom(words, style) {
  const s = CAPTIONS[style];
  if (!s) return [];
  const groups = [];
  let g = [];
  const flush = () => { if (g.length) groups.push(g); g = []; };
  for (const w of words) {
    const chars = g.reduce((n, x) => n + x.w.length + 1, 0) + w.w.length;
    if (g.length && (g.length >= s.words || chars > s.chars * 2 || w.t0 - g.at(-1).t1 > 0.7 || /[.!?]$/.test(g.at(-1).w))) flush();
    g.push(w);
  }
  flush();
  return groups.map((words, i) => {
    const next = groups[i + 1]?.[0].t0 ?? Infinity;
    const lines = [[]];
    let n = 0;
    for (const w of words) {
      if (n && n + w.w.length > s.chars) (lines.push([]), (n = 0));
      lines.at(-1).push(w);
      n += w.w.length + 1;
    }
    return { start: words[0].t0, end: Math.min(next, Math.max(words.at(-1).t1 + 0.25, words[0].t0 + 0.4)), lines };
  });
}

const bare = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');
/** Whether a word is coloured at time `t`. */
export function isHot(style, word, t, emphasis) {
  return CAPTIONS[style].follow ? t >= word.t0 && t < word.t1 + 0.05 : emphasis.some((e) => bare(e) === bare(word.w));
}

/** Where to put the crop so a subject at `x` (0 left, 1 right) is in its middle, as far as the picture allows. */
export function focusFor(x, aspect, width, height) {
  const [w, h] = ASPECTS[aspect], seen = (w / h) / (width / height);
  if (typeof x !== 'number' || !(seen < 0.98)) return 0.5;
  return Math.round(Math.max(0, Math.min(1, (x - seen / 2) / (1 - seen))) * 100) / 100;
}
