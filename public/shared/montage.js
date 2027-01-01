// The rules of a montage timeline, shared by the preview, the planner and the export.
import { CAPTIONS } from './edit.js';

export const TRANSITIONS = { fade: 'Crossfade', fadeblack: 'Through black', slideleft: 'Slide', wipeleft: 'Wipe', zoomin: 'Zoom', pixelize: 'Pixels' };
export const STRUCTURES = { chronological: 'Chronological', cinematic: 'Cinematic', emotional: 'Emotional', energetic: 'Fast and energetic', documentary: 'Documentary', highlight_reel: 'Highlight reel', before_after: 'Before and after', story_driven: 'Story-driven', promotional: 'Promotional' };
export const MOODS = ['cinematic', 'emotional', 'upbeat', 'energetic', 'nostalgic', 'funny', 'dramatic', 'luxury', 'trend_driven', 'minimalist'];
export const LICENCES = { own_work: 'My own music', licensed: 'Licensed to me', royalty_free: 'Royalty-free licence', creative_commons: 'Creative Commons', public_domain: 'Public domain' };
export const MIN_ITEM = 0.4;
const round = (n) => Math.round(n * 1000) / 1000;

/** Where each item sits in the finished video. A transition overlaps the item with the one before it. */
export function layout(items) {
  let at = 0;
  return items.map((x, i) => {
    const overlap = i && x.transition ? x.transition.duration : 0;
    const start = round(at - overlap), end = round(start + x.out - x.in);
    at = end;
    return { start, end };
  });
}
export const totalOf = (items) => layout(items).at(-1)?.end ?? 0;

/** Keeps a transition shorter than half of either neighbour, and drops one on the first item. */
export function fitTransitions(items) {
  items.forEach((x, i) => {
    if (!x.transition) return;
    if (!i) { x.transition = null; return; }
    const max = Math.min(x.out - x.in, items[i - 1].out - items[i - 1].in) / 2 - 0.02;
    x.transition.duration = round(Math.min(x.transition.duration, max));
    if (x.transition.duration < 0.1) x.transition = null;
  });
  return items;
}

/** Spoken words on the finished video's clock, from the items whose own sound is on. `words`: by video id. */
export function montageWords(items, words, fixes = {}) {
  const at = layout(items);
  return items.flatMap((x, i) => x.volume < 0.3 ? [] : (words[x.video] ?? []).flatMap((w, n) => {
    const mid = (w.t0 + w.t1) / 2, key = `${x.video}:${n}`;
    const text = (fixes[key] ?? (w.um ? '' : w.w)).trim();
    if (mid < x.in || mid >= x.out || !text) return [];
    return [{ key, w: text, t0: at[i].start + Math.max(w.t0, x.in) - x.in, t1: at[i].start + Math.min(w.t1, x.out) - x.in }];
  })).sort((a, b) => a.t0 - b.t0);
}

/** Beats of the track that fall inside the montage, on the montage's clock. */
export const beatsIn = (beats, from, total) => beats.map((b) => round(b - from)).filter((b) => b > 0.05 && b < total - 0.05);
export const onBeat = (t, beats, near = 0.06) => beats.some((b) => Math.abs(b - t) <= near);
/** How many cuts land on a beat. */
export function beatShare(items, beats) {
  const cuts = layout(items).slice(1).map((p, i) => p.start + (items[i + 1].transition?.duration ?? 0) / 2);
  return { on: cuts.filter((c) => onBeat(c, beats)).length, of: cuts.length };
}

/**
 * Moves each cut to the nearest beat by changing how long the picture before it runs.
 * Speech is left alone, and nothing runs past its own footage. `limits`: [first, last] source second per item.
 */
export function snapToBeats(items, beats, limits, isSpeech, strong = []) {
  for (let i = 0; i + 1 < items.length; i++) {
    const x = items[i], next = items[i + 1];
    if (isSpeech(x)) continue;
    const pos = layout(items), half = (next.transition?.duration ?? 0) / 2;
    const cut = pos[i].end - half;
    const pool = next.role === 'peak' && strong.length ? strong : beats;
    const reach = Math.max(0.45, (x.out - x.in) * 0.35);
    const target = pool.filter((b) => Math.abs(b - cut) <= reach).sort((a, b) => Math.abs(a - cut) - Math.abs(b - cut));
    for (const b of target) {
      const len = x.out - x.in + b - cut;
      if (len < Math.max(MIN_ITEM, half * 4)) continue;
      const [lo, hi] = limits(x);
      if (len > hi - lo + 0.001) continue;
      x.out = round(x.in + len);
      if (x.out > hi) { x.in = round(hi - len); x.out = round(hi); }
      break;
    }
  }
  return items;
}

/** Whether a track may be used in this project. Returns the reason why not, or null. */
export function whyNotTrack(t, { platform, commercial }, today = new Date().toISOString().slice(0, 10)) {
  if (t.status !== 'ready') return 'It has not finished processing.';
  if (!t.rights_confirmed_at) return 'You have not confirmed that you hold the rights.';
  if (t.expires_on && t.expires_on < today) return 'Its licence has expired.';
  if (!t.platforms.includes(platform)) return 'Its licence does not cover this platform.';
  if (commercial && !t.commercial) return 'Its licence does not cover commercial use.';
  return null;
}
export const captionStyles = Object.keys(CAPTIONS);
