// The rules of an edit, used by the browser's preview and by the server's export, so both show the same thing.

/** @typedef {{t0:number,t1:number,w:string,um?:boolean,i?:number}} Word */

export const ASPECTS = { '9:16': [9, 16], '1:1': [1, 1], '4:5': [4, 5], '16:9': [16, 9] };

/** Sizes are shares of the frame's shorter side. */
export const CAPTIONS = {
  chunky: { name: 'Chunky', font: 'Press Start 2P', size: 0.05, chars: 15, words: 4, color: '#ffffff', hot: '#facc15', box: '#0b0b16', upper: true },
  arcade: { name: 'Arcade', font: 'Press Start 2P', size: 0.054, chars: 14, words: 3, color: '#facc15', hot: '#ff9f1c', outline: '#1a0b3b', upper: true },
  karaoke: { name: 'Karaoke', font: 'Press Start 2P', size: 0.047, chars: 16, words: 5, color: '#ffffff', hot: '#4ade80', box: '#6d28d9', follow: true, upper: false },
  clean: { name: 'Clean', font: 'Inter', size: 0.066, chars: 22, words: 6, color: '#ffffff', hot: '#facc15', outline: '#000000', upper: false },
};

export const defaultEdit = () => ({ aspect: '9:16', fit: 'crop', focus: 0.5, follow: false, tighten: false, fillers: false, spare: [], captions: { style: 'chunky', y: 0.74, emphasis: [], fixes: {} }, hook: { text: '', on: false } });

/**
 * What a clean-up would take out, in order: silences (by the sound itself, so no transcript is needed) and filler words.
 * `src`: { words (`um` marks a filler), levels (one per 0.1 s), heard (laughter and such) }. A silence next to a reaction is a reaction's own beat, and stays.
 * `edit.spare` holds times the creator put back; a cut around one of them has `off`.
 * @returns {{in:number,out:number,kind:'pause'|'filler',text:string|null,off:boolean}[]}
 */
export function cutsIn(src, start, end, edit) {
  const { words = [], levels = [], heard = [] } = src, found = [];
  if (edit.tighten && levels.length) {
    const from = Math.max(0, Math.floor(start * 10)), to = Math.min(levels.length, Math.ceil(end * 10));
    const sorted = levels.slice(from, to).sort((a, b) => a - b), usual = sorted[Math.floor(sorted.length * 0.8)], floor = sorted[Math.floor(sorted.length * 0.1)];
    // Between the room and the voice, and never so high that soft speech would count as silence.
    const line = Math.max(usual - 20, Math.min(usual - 8, floor + (usual - floor) * 0.35));
    for (let i = from; i < to; i++) {
      if (levels[i] >= line) continue;
      let j = i;
      while (j < to && levels[j] < line) j++;
      if (j - i >= 6) {
        let at = i === from ? start : i / 10 + 0.16;
        const stop = j === to ? end : j / 10 - 0.12;
        // A whole word in there was said softly. It stays, with the silence around it.
        for (const w of words) if (w.t0 > at + 0.05 && w.t1 < stop - 0.05 && !w.um) { found.push({ in: at, out: w.t0 - 0.12, kind: 'pause', text: null }); at = w.t1 + 0.12; }
        found.push({ in: at, out: stop, kind: 'pause', text: null });
      }
      i = j;
    }
  }
  if (edit.fillers) words.forEach((w, i) => {
    if (!w.um || w.t0 < start - 0.01 || w.t1 > end + 0.01) return;
    // A filler of no length is one the speech model heard but couldn't place: what lies between its neighbours is it.
    const more = w.t1 - w.t0 < 0.15 ? 0.25 : 0;
    found.push({ in: Math.max(start, words[i - 1]?.t1 ?? 0, w.t0 - 0.04 - more), out: Math.min(end, words[i + 1]?.t0 ?? Infinity, w.t1 + 0.06 + more), kind: 'filler', text: w.w });
  });
  const near = (c) => heard.some((x) => x.kind !== 'music' && x.start < c.out && x.end > c.in);
  const out = [];
  for (const c of found.filter((c) => c.out - c.in >= (c.kind === 'pause' ? 0.3 : 0.06) && !(c.kind === 'pause' && near(c))).sort((a, b) => a.in - b.in)) {
    const last = out.at(-1);
    // A scrap between two cuts would be a glitch, not a beat.
    if (last && c.in - last.out < 0.15 && !words.some((w) => (w.t0 + w.t1) / 2 > last.out && (w.t0 + w.t1) / 2 < c.in)) { last.out = Math.max(last.out, c.out); if (c.kind === 'filler') { last.kind = c.kind; last.text = [last.text, c.text].filter(Boolean).join(', '); } } else out.push(c);
  }
  return out.map((c) => ({ ...c, off: (edit.spare ?? []).some((t) => t >= c.in - 0.06 && t <= c.out + 0.06) }));
}

/** The parts of the source that stay. */
export function keep(src, start, end, edit) {
  const parts = [];
  let from = start;
  for (const c of cutsIn(src, start, end, edit)) {
    if (c.off) continue;
    if (c.in - from > 0.05) parts.push({ in: from, out: c.in });
    from = c.out;
  }
  if (end - from > 0.05) parts.push({ in: from, out: end });
  return parts.length ? parts : [{ in: start, out: end }];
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

/** Words as they are shown, on the finished video's clock, with the creator's corrections. Fillers are not shown, unless the creator wrote something for them. */
export function wordsOut(words, parts, fixes = {}) {
  const out = [];
  words.forEach((w, i) => {
    // Speech models stretch a word over the silence next to it, so what counts is how much of it is left.
    const shared = (p) => Math.min(w.t1, p.out) - Math.max(w.t0, p.in);
    const part = parts.reduce((a, b) => (shared(b) > shared(a) ? b : a), parts[0]);
    if (!part || shared(part) <= (w.t1 - w.t0) * 0.2) return;
    const text = (fixes[i] ?? (w.um ? '' : w.w)).trim();
    if (!text) return;
    const from = Math.max(w.t0, part.in), base = toOutput(parts, from) - from;
    out.push({ i, w: text, t0: from + base, t1: Math.min(w.t1, part.out) + base });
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

// ---------- the camera ----------
/** How much of a wide picture's width a shape shows, or 1 when it shows all of it. */
export function seenOf(aspect, width, height) {
  const [w, h] = ASPECTS[aspect], seen = (w / h) / (width / height);
  return seen < 0.98 ? seen : 1;
}

/**
 * The path of the crop over a clip, as straight pieces: [{ t0, t1, a, b }], the crop's position going from `a` to `b`.
 * It behaves like a person with a camera: still while the speaker stays near the middle, a soft move when they walk off, a clean cut to another speaker.
 * `runs`: from analysis/follow.ts. Where nobody is seen the clip's own position holds.
 */
export function cameraPath(runs, { aspect, width, height, focus, start, end }) {
  const seen = seenOf(aspect, width, height);
  if (seen === 1) return [{ t0: start, t1: end, a: 0.5, b: 0.5 }];
  const spot = (x) => Math.max(0, Math.min(1, (x - seen / 2) / (1 - seen)));
  const groups = [];
  for (const r of runs) {
    const t0 = Math.max(start, r.start), t1 = Math.min(end, r.end);
    if (t1 - t0 < 0.02) continue;
    const last = groups.at(-1), x = r.points[0][1];
    // Too short to be worth a cut, or so near that the picture would only twitch: the same camera carries on.
    if (last && !r.cut && last.t1 > t0 - 0.05 && (t1 - t0 < 0.8 || Math.abs(last.points.at(-1)[1] - x) < seen * 0.22)) { last.t1 = t1; if (t1 - t0 >= 0.8) last.points.push(...r.points); continue; }
    if (last && !r.cut && last.t1 > t0 - 0.05 && last.t1 - last.t0 < 0.8 && !last.cut) { last.t1 = t1; last.points = [...r.points]; continue; }
    groups.push({ t0, t1, cut: r.cut && r.start >= start, points: [...r.points] });
  }
  const out = [], hold = (t0, t1, f) => { if (t1 - t0 > 0.001) out.push({ t0, t1, a: f, b: f }); };
  let at = start;
  for (const g of groups) {
    hold(at, g.t0, focus);
    at = g.t1;
    const n = Math.max(1, Math.round((g.t1 - g.t0) * 5)), time = (i) => g.t0 + ((g.t1 - g.t0) * i) / n;
    let k = 0;
    const raw = Array.from({ length: n + 1 }, (_, i) => {
      const t = time(i), p = g.points;
      while (k + 1 < p.length && p[k + 1][0] <= t) k++;
      if (t <= p[k][0] || k + 1 >= p.length) return p[k][1];
      return p[k][1] + ((p[k + 1][1] - p[k][1]) * (t - p[k][0])) / (p[k + 1][0] - p[k][0]);
    });
    const calm = raw.map((_, i) => { const v = raw.slice(Math.max(0, i - 2), i + 3).sort((a, b) => a - b); return v[v.length >> 1]; });
    const lo = Math.min(...calm), hi = Math.max(...calm), slack = seen * 0.1;
    if (hi - lo <= slack * 2) { hold(g.t0, g.t1, spot((lo + hi) / 2)); continue; }
    const first = calm.slice(0, 8).sort((a, b) => a - b);
    let c = first[first.length >> 1];
    const led = calm.map((x) => (c = Math.max(x - slack, Math.min(x + slack, c))));
    // Smoothed from both sides, so the move begins a little before the speaker has left.
    const soft = led.map((_, i) => { let s = 0, w = 0; for (let j = -7; j <= 7; j++) { const g2 = Math.exp(-(j * j) / 12), v = led[Math.max(0, Math.min(n, i + j))]; s += v * g2; w += g2; } return spot(s / w); });
    // Straight pieces wherever they are good enough: a short path is a cheap one to render.
    for (let i = 0; i < n; ) {
      let j = i + 1;
      for (let m = i + 2; m <= n; m++) { let ok = true; for (let q = i + 1; q < m && ok; q++) ok = Math.abs(soft[i] + ((soft[m] - soft[i]) * (q - i)) / (m - i) - soft[q]) < 0.004; if (!ok) break; j = m; }
      out.push({ t0: time(i), t1: time(j), a: soft[i], b: soft[j] });
      i = j;
    }
  }
  hold(at, end, focus);
  return out;
}
/** Where the crop is at a time of the source. */
export function cameraAt(path, t) {
  const p = path.find((x) => t < x.t1) ?? path.at(-1);
  return p.a + (p.b - p.a) * Math.max(0, Math.min(1, (t - p.t0) / (p.t1 - p.t0)));
}
