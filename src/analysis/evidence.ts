import type { SpeechResult } from '../ai/provider.ts';
import type { Heard, HeardSpan } from '../media/hear.ts';
import { type Cut, STEP } from '../media/signals.ts';

export const PIPELINE_VERSION = '3';

/** `um`: a filler such as "um". */
export interface Word { t0: number; t1: number; w: string; um?: true }
/** One sentence, or a stretch of speech between pauses. `loud` is dB against this video's usual speech. */
export interface Line { id: string; start: number; end: number; text: string; from: number; to: number; loud: number; pace: number; pause: number }
export interface Sound { id: string; kind: 'jump' | 'quiet' | Heard; start: number; end: number; db: number; /** For what was recognised: how sure, 0 to 1. */ sure?: number; /** For a jump: what was recognised in it. */ cause?: Heard }
export interface Shot { id: string; start: number; end: number }
export interface Frame { id: string; t: number; shot: string; visible: string; people: number; expression: string | null; text: string | null; /** Middle of the subject, 0 left to 1 right. */ position: number | null }

/** Everything known about a video. Each item has an id; an id is the only way a model may refer to a time. */
export interface Evidence {
  duration: number;
  words: Word[];
  lines: Line[];
  sounds: Sound[];
  shots: Shot[];
  frames: Frame[];
  loudness: number[];
  coverage: { hasAudio: boolean; hasPicture: boolean; words: number; speechShare: number; speechConfidence: number | null; frames: number; notes: string[] };
}

const median = (v: number[]) => (v.length ? [...v].sort((a, b) => a - b)[v.length >> 1] : 0);
const mean = (v: number[]) => (v.length ? v.reduce((a, b) => a + b, 0) / v.length : 0);
const round = (n: number) => Math.round(n * 100) / 100;

/** "Um" is a word in German and Portuguese, and "er" in German: those only count as fillers in English. */
const FILLER = /^(u+h+m*|[äö]+h+m*|e+uh+|e+rm+)$/, FILLER_EN = /^(u+h*m+|u+h+m*|e+r+m*)$/;
export const isFiller = (w: string, language: string | null) => (/^en(glish)?$/i.test(language ?? '') ? FILLER_EN : FILLER).test(plain(w));
const plain = (w: string) => w.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

/** Given to the speech model, because it leaves "um" out unless it has seen one. */
export const SPEECH_HINT = "Umm, let me think, uh, like, hmm... Okay, so, um, here's what I'm, uh, thinking.";
/** Over silence, a speech model can repeat its hint. */
const echoes = (text: string) => /let me think,? uh,? like,? hmm|so,? um,? here's what i'm,? uh/i.test(text);

/** Speech models make up words over silence and music. Keep only what the sound and the model's own doubts allow. */
export function believableSpeech(r: SpeechResult, offset: number, levels: number[]): { words: Word[]; confidence: number[]; dropped: number } {
  const bad = r.segments.filter((s) => {
    const level = Math.max(-90, ...levels.slice(Math.floor((s.start + offset) / STEP), Math.ceil((s.end + offset) / STEP)));
    return level < -55 || (s.no_speech_prob > 0.6 && s.avg_logprob < -0.7) || s.compression_ratio > 2.6 || s.avg_logprob < -1.3 || echoes(s.text);
  });
  const words = r.words
    .filter((w) => w.word.trim() && !bad.some((s) => (w.start + w.end) / 2 >= s.start && (w.start + w.end) / 2 < s.end))
    .map((w) => ({ t0: round(w.start + offset), t1: round(Math.max(w.end, w.start + 0.05) + offset), w: w.word.trim(), ...(isFiller(w.word, r.language) ? { um: true as const } : {}) }));
  return { words, confidence: r.segments.filter((s) => !bad.includes(s)).map((s) => Math.exp(s.avg_logprob)), dropped: bad.length };
}

/** Without the fillers, which say nothing to a reader. */
const said = (words: Word[]) => words.filter((w) => !w.um).map((w) => w.w).join(' ');

export function toLines(words: Word[], levels: number[]): Line[] {
  const groups: [number, number][] = [];
  let from = 0;
  words.forEach((w, i) => {
    const next = words[i + 1];
    const ends = /[.!?…]["')\]]?$/.test(w.w) && i - from >= 1;
    if (!next || ends || next.t0 - w.t1 > 0.9 || i - from >= 34) {
      groups.push([from, i]);
      from = i + 1;
    }
  });
  const level = (a: number, b: number) => mean(levels.slice(Math.floor(a / STEP), Math.max(Math.floor(a / STEP) + 1, Math.ceil(b / STEP))));
  const usual = median(groups.map(([a, b]) => level(words[a].t0, words[b].t1)));
  return groups.map(([a, b], i) => {
    const start = words[a].t0, end = words[b].t1;
    return {
      id: `L${i + 1}`, start, end, from: a, to: b,
      text: said(words.slice(a, b + 1)) || words.slice(a, b + 1).map((w) => w.w).join(' '),
      loud: Math.round(level(start, end) - usual),
      pace: Math.round(((b - a + 1) / Math.max(0.3, end - start)) * 10) / 10,
      pause: round(a ? Math.max(0, start - words[a - 1].t1) : start),
    };
  });
}

/** Sudden rises and long silences, by level, and the reactions and music that were recognised. */
export function findSounds(levels: number[], heard: HeardSpan[] = []): Sound[] {
  const out: Omit<Sound, 'id'>[] = [];
  const usual = median(levels.filter((l) => l > -60));
  const smooth = levels.map((_, i) => mean(levels.slice(i, i + 5)));
  for (let i = 20; i < smooth.length; i++) {
    const rise = smooth[i] - mean(levels.slice(i - 20, i - 1).map((l) => Math.max(l, -60)));
    if (rise < 10 || smooth[i] < usual + 4) continue;
    let end = i;
    while (end < smooth.length && smooth[end] > usual + 2) end++;
    const a = i * STEP, b = Math.max(end, i + 5) * STEP, cause = heard.find((h) => h.start < a + 1 && h.end > a && (h.kind !== 'music' || Math.abs(h.start - a) < 1))?.kind;
    out.push({ kind: 'jump', start: round(a), end: round(b), db: Math.round(rise), ...(cause ? { cause } : {}) });
    i = end + 10;
  }
  const floor = Math.max(-58, usual - 25);
  for (let i = 0; i < levels.length; i++) {
    let end = i;
    while (end < levels.length && levels[end] < floor) end++;
    if ((end - i) * STEP >= 1.5) out.push({ kind: 'quiet', start: round(i * STEP), end: round(end * STEP), db: Math.round(floor) });
    i = Math.max(i, end);
  }
  for (const h of heard) out.push({ ...h, db: 0 });
  return out.sort((a, b) => a.start - b.start).map((s, i) => ({ id: `A${i + 1}`, ...s }));
}

export function toShots(cuts: Cut[], duration: number): Shot[] {
  const at = [0, ...cuts.map((c) => c.t).filter((t, i, all) => t > 0.3 && t < duration - 0.3 && (!i || t - all[i - 1] > 0.3))];
  return at.map((start, i) => ({ id: `S${i + 1}`, start: round(start), end: round(at[i + 1] ?? duration) }));
}

/** One frame per shot first, then more inside the longest stretches, until the budget is spent. */
export function pickFrameTimes(shots: Shot[], budget: number): { t: number; shot: string }[] {
  const parts = shots.map((s) => ({ s, n: 1 }));
  if (parts.length > budget) {
    const step = parts.length / budget;
    return Array.from({ length: budget }, (_, i) => parts[Math.floor(i * step)].s).map((s) => ({ t: round((s.start + s.end) / 2), shot: s.id }));
  }
  for (let left = budget - parts.length; left > 0; left--) {
    const widest = parts.reduce((a, b) => ((b.s.end - b.s.start) / b.n > (a.s.end - a.s.start) / a.n ? b : a));
    if ((widest.s.end - widest.s.start) / widest.n < 4) break;
    widest.n++;
  }
  return parts.flatMap(({ s, n }) => Array.from({ length: n }, (_, i) => ({ t: round(s.start + ((i + 0.5) * (s.end - s.start)) / n), shot: s.id })));
}

export const clock = (s: number) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** What is known about a sound, in words. */
export function soundSays(s: Sound): string {
  const long = `${(s.end - s.start).toFixed(1)}s`;
  if (s.kind === 'quiet') return `${long} of near silence`;
  if (s.kind === 'jump') return `sudden rise of ${s.db}dB for ${long}, ${s.cause ? `with ${s.cause}` : 'cause unknown'}`;
  return `${(s.sure ?? 1) < 0.35 ? 'probably ' : ''}${s.kind} for ${long}`;
}

/** The evidence between two times, in order, as the models read it. */
export function render(e: Evidence, from: number, to: number): { text: string; ids: Set<string> } {
  const rows: { t: number; id: string; s: string }[] = [];
  const inside = (a: number, b: number) => b > from && a < to;
  for (const l of e.lines) {
    if (!inside(l.start, l.end)) continue;
    const how = [l.pause >= 1 && `after ${l.pause.toFixed(1)}s pause`, l.loud >= 5 && `+${l.loud}dB louder`, l.loud <= -6 && `${-l.loud}dB quieter`, l.pace >= 4.2 && 'fast', l.pace <= 1.6 && 'slow'].filter(Boolean);
    rows.push({ t: l.start, id: l.id, s: `[${l.id} ${clock(l.start)}${how.length ? ` | ${how.join(', ')}` : ''}] "${l.text}"` });
  }
  for (const f of e.frames) {
    if (!inside(f.t, f.t + 0.01)) continue;
    rows.push({ t: f.t, id: f.id, s: `[${f.id} ${clock(f.t)}] SEEN: ${f.visible}${f.expression ? `; expression: ${f.expression}` : ''}${f.text ? `; on-screen text: "${f.text}"` : ''}` });
  }
  for (const s of e.sounds) {
    if (!inside(s.start, s.end)) continue;
    // Music can run through everything. Its id stands for its beginning, so elsewhere it is only mentioned.
    if (s.kind === 'music' && s.start < from) { rows.unshift({ t: from, id: '', s: 'SOUND: music is already playing' }); continue; }
    rows.push({ t: s.start, id: s.id, s: `[${s.id} ${clock(s.start)}] SOUND: ${soundSays(s)}` });
  }
  const shots = e.shots.filter((s) => s.start > from && s.start < to);
  if (shots.length && shots.length <= (to - from) / 5) for (const s of shots) rows.push({ t: s.start, id: s.id, s: `[${s.id} ${clock(s.start)}] CUT to a new shot` });
  rows.sort((a, b) => a.t - b.t);
  return { text: rows.map((r) => r.s).join('\n'), ids: new Set(rows.map((r) => r.id).filter(Boolean)) };
}

/** Real times for an id. Unknown ids have none. */
export function spanOf(e: Evidence, id: string): { start: number; end: number } | null {
  const l = e.lines.find((x) => x.id === id) ?? e.sounds.find((x) => x.id === id) ?? e.shots.find((x) => x.id === id);
  if (l) return { start: l.start, end: 'kind' in l && l.kind === 'music' ? Math.min(l.end, l.start + 4) : l.end };
  const f = e.frames.find((x) => x.id === id);
  if (!f) return null;
  const shot = e.shots.find((s) => s.id === f.shot);
  return { start: Math.max(shot?.start ?? 0, f.t - 4), end: Math.min(shot?.end ?? e.duration, f.t + 4) };
}

/** Whole sentences, with breathing room at both ends that doesn't cut into the neighbouring words. */
export function tidy(e: Evidence, start: number, end: number): { start: number; end: number } {
  // A clip that begins or ends on a picture can land in the middle of a sentence.
  start = e.lines.find((l) => start > l.start && start < l.end - 0.05)?.start ?? start;
  end = e.lines.find((l) => end > l.start + 0.05 && end < l.end)?.end ?? end;
  const before = e.words.findLast((w) => w.t1 <= start + 0.02)?.t1 ?? 0;
  const after = e.words.find((w) => w.t0 >= end - 0.02)?.t0 ?? e.duration;
  return { start: round(Math.max(0, before, start - 0.15)), end: round(Math.min(e.duration, Math.max(end, Math.min(after, end + 0.4)))) };
}

export const transcriptOf = (e: Evidence, start: number, end: number) =>
  e.words.filter((w) => (w.t0 + w.t1) / 2 >= start && (w.t0 + w.t1) / 2 < end && !w.um).map((w) => w.w).join(' ');

/** Gaps in speech long enough to tighten. */
export const pausesIn = (e: Evidence, start: number, end: number, min = 0.8) => {
  const words = e.words.filter((w) => w.t0 >= start - 0.01 && w.t1 <= end + 0.01);
  return words.slice(1).map((w, i) => ({ start: round(words[i].t1), end: round(w.t0) })).filter((g) => g.end - g.start >= min);
};

export function assemble(p: { duration: number; levels: number[]; heard?: HeardSpan[]; words: Word[]; confidence: number[]; cuts: Cut[]; frames: Frame[]; hasAudio: boolean; hasPicture: boolean; notes: string[] }): Evidence {
  const lines = toLines(p.words, p.levels);
  const talk = lines.reduce((s, l) => s + l.end - l.start, 0);
  return {
    duration: p.duration, words: p.words, lines, sounds: findSounds(p.levels, p.heard), shots: p.hasPicture ? toShots(p.cuts, p.duration) : [], frames: p.frames, loudness: p.levels,
    coverage: { hasAudio: p.hasAudio, hasPicture: p.hasPicture, words: p.words.length, speechShare: round(Math.min(1, talk / p.duration)), speechConfidence: p.confidence.length ? round(mean(p.confidence)) : null, frames: p.frames.length, notes: p.notes },
  };
}
