// Cuts a video into usable segments, each with its source times and what is known about it.
import type { Evidence } from '../analysis/evidence.ts';
import { tidy, transcriptOf } from '../analysis/evidence.ts';
import { type Camera, type Look, cameraOf, difference } from '../media/picture.ts';

export const FOOTAGE_VERSION = '2';
export const USES = ['action', 'reaction', 'dialogue', 'establishing', 'detail', 'opening', 'closing'] as const;
export interface Segment {
  n: number; kind: 'speech' | 'picture'; start: number; end: number;
  /** The clearest instant, kept when the segment has to be shortened. */
  best: number;
  text: string; sees: string; people: number | null; position: number | null;
  camera: Camera; motion: number; light: number; print: string; loud: number; issues: string[];
  /** From the labelling request; absent until it has run. */
  uses?: string[]; interest?: number; note?: string;
}
export interface Quality { sharpness: number; light: number; issues: string[]; repeats: number }

const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
const median = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

export function segmentsOf(e: Evidence, looks: Look[], max = 40): { segments: Segment[]; quality: Quality } {
  const usual = median(looks.map((l) => l.sharp));
  const make = (kind: Segment['kind'], start: number, end: number, text: string): Segment => {
    const part = looks.filter((l) => l.t >= start - 0.01 && l.t < end);
    const inside = part.length ? part : looks.slice(-1);
    const best = inside.reduce((a, b) => (b.sharp - b.motion * 0.05 > a.sharp - a.motion * 0.05 ? b : a), inside[0] ?? { t: start, sharp: 0, motion: 0, light: 0, print: '0'.repeat(16) });
    const frames = e.frames.filter((f) => f.t >= start - 0.2 && f.t <= end + 0.2);
    const seen = frames.length ? frames : e.frames.filter((f) => { const s = e.shots.find((x) => x.id === f.shot); return s && s.start <= start + 0.05 && s.end >= end - 0.05; }).sort((a, b) => Math.abs(a.t - start) - Math.abs(b.t - start)).slice(0, 1);
    const light = mean(inside.map((l) => l.light)), camera = cameraOf(part);
    const levels = e.loudness.slice(Math.floor(start * 10), Math.ceil(end * 10));
    const loud = levels.length ? Math.round(10 * Math.log10(mean(levels.map((d) => 10 ** (d / 10))))) : -90;
    const issues = [light < 32 && 'dark', light > 228 && 'overexposed', usual > 2 && mean(inside.map((l) => l.sharp)) < usual * 0.45 && 'soft', camera === 'shaky' && 'shaky', levels.some((d) => d > -3) && 'too loud', kind === 'speech' && loud < -40 && 'very quiet speech'].filter((x): x is string => Boolean(x));
    return { n: 0, kind, start: r2(start), end: r2(end), best: r2(best.t + 0.125), text, sees: [...new Set(seen.map((f) => f.visible))].slice(0, 2).join(' / '), people: seen.length ? Math.max(...seen.map((f) => f.people)) : null, position: seen.find((f) => f.position != null)?.position ?? null, camera, motion: Math.round(mean(part.slice(1).map((l) => l.motion)) * 10) / 10, light: Math.round(light), print: best.print, loud, issues };
  };
  // Rounding out to whole sentences can turn two lines into the same stretch. It is then one segment.
  const talkParts: { start: number; end: number }[] = [];
  for (const l of e.lines) {
    const t = tidy(e, l.start, l.end), last = talkParts.at(-1);
    if (last && t.start < last.end - 0.3) last.end = Math.max(last.end, t.end); else talkParts.push({ ...t });
  }
  const speech = talkParts.map((t) => ({ ...t, text: transcriptOf(e, t.start, t.end) })).filter((t) => t.end - t.start >= 0.6 && t.end - t.start <= 20 && t.text.split(' ').length >= 3).map((t) => make('speech', t.start, t.end, t.text));
  const picture = (e.shots.length ? e.shots : [{ id: 'S1', start: 0, end: e.duration }]).flatMap((s) => {
    // A frame at either edge can belong to the neighbouring shot.
    const from = s.start + 0.08, to = s.end - 0.08, parts = Math.max(1, Math.round((to - from) / 5));
    return to - from < 0.6 ? [] : Array.from({ length: parts }, (_, i) => make('picture', from + ((to - from) * i) / parts, from + ((to - from) * (i + 1)) / parts, ''));
  });
  /** Spread over the whole video, so a long one isn't represented by its first minutes. */
  const spread = (v: Segment[], n: number) => (v.length <= n ? v : Array.from({ length: n }, (_, i) => v.slice(Math.floor((i * v.length) / n), Math.floor(((i + 1) * v.length) / n)).sort((a, b) => a.issues.length - b.issues.length || b.motion - a.motion)[0]));
  const keepSpeech = Math.min(speech.length, Math.max(max >> 1, max - picture.length));
  const segments = [...spread(speech, keepSpeech), ...spread(picture, max - Math.min(speech.length, keepSpeech))].sort((a, b) => a.start - b.start).map((s, i) => ({ ...s, n: i + 1 }));
  const talk = segments.filter((s) => s.kind === 'speech');
  const floor = [...e.loudness].sort((a, b) => a - b)[Math.floor(e.loudness.length * 0.1)] ?? -90;
  return {
    segments,
    quality: {
      sharpness: r2(usual), light: Math.round(mean(looks.map((l) => l.light))),
      issues: [...['dark', 'overexposed', 'shaky', 'too loud'].filter((k) => segments.filter((s) => s.issues.includes(k)).length > segments.length / 3), ...(talk.length && median(talk.map((s) => s.loud)) - floor < 9 && e.words.length ? ['background noise close to the speech'] : [])],
      repeats: segments.filter((s) => s.kind === 'picture').length - new Set(twins(segments.filter((s) => s.kind === 'picture'))).size,
    },
  };
}

/** A group number per segment; pictures that look the same share one. */
export function twins(all: Pick<Segment, 'print' | 'light'>[]): number[] {
  const heads: Pick<Segment, 'print' | 'light'>[] = [];
  return all.map((s) => {
    const i = heads.findIndex((h) => difference(h.print, s.print) <= 5 && Math.abs(h.light - s.light) <= 12);
    return i >= 0 ? i : heads.push(s) - 1;
  });
}
