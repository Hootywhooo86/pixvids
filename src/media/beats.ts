// Tempo, beats, bars and energy of a track, worked out on this machine.
import { input, run } from './ffmpeg.ts';

const RATE = 11025, SIZE = 1024, HOP = 128;
const FPS = RATE / HOP;
export interface Section { kind: 'intro' | 'build' | 'drop' | 'high' | 'quiet' | 'ending'; start: number; end: number }
export interface Track { duration: number; bpm: number | null; confidence: 'low' | 'medium' | 'high'; beats: number[]; downbeats: number[]; energy: number; bars: number[]; sections: Section[] }

const mean = (v: ArrayLike<number>) => { let s = 0; for (let i = 0; i < v.length; i++) s += v[i]; return v.length ? s / v.length : 0; };
const round = (n: number) => Math.round(n * 1000) / 1000;

function fft(re: Float32Array, im: Float32Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len, wr = Math.cos(a), wi = Math.sin(a);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const p = i + k, q = p + len / 2;
        const tr = re[q] * cr - im[q] * ci, ti = re[q] * ci + im[q] * cr;
        re[q] = re[p] - tr; im[q] = im[p] - ti; re[p] += tr; im[p] += ti;
        const c = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = c;
      }
    }
  }
}

/** How much each instant is an onset: all of the sound, and its bass alone. */
function onsets(pcm: Float32Array) {
  const frames = Math.max(0, Math.floor((pcm.length - SIZE) / HOP));
  const flux = new Float32Array(frames), bass = new Float32Array(frames), level = new Float32Array(frames);
  const win = Float32Array.from({ length: SIZE }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / SIZE));
  const re = new Float32Array(SIZE), im = new Float32Array(SIZE);
  const EDGES = [0, 2, 4, 7, 11, 16, 24, 36, 54, 80, 120, 180, 270, 400, 512];
  let last = new Float32Array(EDGES.length - 1);
  for (let f = 0; f < frames; f++) {
    let e = 0;
    for (let i = 0; i < SIZE; i++) { const s = pcm[f * HOP + i]; re[i] = s * win[i]; im[i] = 0; e += s * s; }
    level[f] = Math.sqrt(e / SIZE);
    fft(re, im);
    const now = new Float32Array(EDGES.length - 1);
    for (let b = 0; b < now.length; b++) {
      let s = 0;
      for (let k = EDGES[b]; k < EDGES[b + 1]; k++) s += Math.hypot(re[k], im[k]);
      now[b] = Math.log1p(10 * s / (EDGES[b + 1] - EDGES[b]));
      const up = f ? Math.max(0, now[b] - last[b]) : 0;
      flux[f] += up;
      if (EDGES[b] < 16) bass[f] += up;
    }
    last = now;
  }
  // Against its own surroundings, so a loud passage doesn't drown a quiet one.
  const half = Math.round(FPS * 0.8), out = new Float32Array(frames);
  let sum = 0;
  for (let i = 0; i < Math.min(half, frames); i++) sum += flux[i];
  for (let f = 0; f < frames; f++) {
    if (f + half < frames) sum += flux[f + half];
    if (f - half > 0) sum -= flux[f - half - 1];
    out[f] = Math.max(0, flux[f] - sum / (2 * half));
  }
  const top = Math.sqrt(mean(out.map((x) => x * x))) || 1;
  return { onset: out.map((x) => x / top), bass, level };
}

/** Beats by dynamic programming (Ellis, 2007): strong onsets, evenly spaced. */
function track(onset: Float32Array, period: number): number[] {
  const n = onset.length, score = new Float32Array(n), back = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    let best = 0, from = -1;
    for (let j = Math.max(0, i - Math.round(period * 2)); j <= i - Math.round(period / 2); j++) {
      const s = score[j] - 100 * Math.log((i - j) / period) ** 2;
      if (s > best) (best = s), (from = j);
    }
    score[i] = onset[i] + best;
    back[i] = from;
  }
  let at = 0, top = -1;
  for (let i = Math.max(0, n - Math.round(period * 2)); i < n; i++) if (score[i] > top) (top = score[i]), (at = i);
  const beats: number[] = [];
  for (; at >= 0; at = back[at]) beats.push(at);
  return beats.reverse();
}

export function analysePcm(pcm: Float32Array): Track {
  const duration = pcm.length / RATE;
  const { onset, bass, level } = onsets(pcm);
  // Onsets show 29 ms early, as soon as they enter the window. Measured on tracks with known beats.
  const time = (f: number) => round((f * HOP + SIZE / 2) / RATE + 0.029);
  const loud = mean(level);
  const result: Track = { duration: round(duration), bpm: null, confidence: 'low', beats: [], downbeats: [], energy: Math.round(Math.min(1, loud / 0.25) * 100), bars: [], sections: [] };
  if (onset.length < FPS * 4 || !loud) return result;

  const lo = Math.floor((60 / 190) * FPS), hi = Math.ceil((60 / 55) * FPS);
  const corr = new Float32Array(hi * 2 + 2);
  for (let lag = lo; lag < corr.length; lag++) { let s = 0; for (let i = lag; i < onset.length; i++) s += onset[i] * onset[i - lag]; corr[lag] = s / (onset.length - lag); }
  let best = 0, at = lo;
  for (let lag = lo; lag <= hi; lag++) {
    // People tap somewhere near 120. That settles which of 70 and 140 to call it.
    const s = (corr[lag] + 0.5 * Math.max(corr[lag * 2 - 1], corr[lag * 2], corr[lag * 2 + 1])) * Math.exp(-0.5 * (Math.log2((60 * FPS) / lag / 120) / 0.9) ** 2);
    if (s > best) (best = s), (at = lag);
  }
  const frames = track(onset, at);
  if (frames.length < 8) return result;
  const steps = frames.slice(1).map((f, i) => f - frames[i]).sort((a, b) => a - b);
  const steady = steps.filter((s) => Math.abs(s - at) <= at * 0.08).length / steps.length;
  const onBeat = mean(frames.map((f) => Math.max(...onset.subarray(Math.max(0, f - 2), f + 3))));
  result.confidence = steady > 0.9 && onBeat > 1.8 ? 'high' : steady > 0.75 && onBeat > 1 ? 'medium' : 'low';
  // The straight line through all beats is steadier than any one gap.
  const mid = (frames.length - 1) / 2, avg = mean(frames);
  let xy = 0, xx = 0;
  frames.forEach((f, i) => { xy += (i - mid) * (f - avg); xx += (i - mid) ** 2; });
  result.bpm = Math.round((60 * FPS * 10) / (xy / xx)) / 10;
  result.beats = frames.map(time);

  // Bars of four, starting on whichever beat carries the most bass.
  const phase = [0, 1, 2, 3].map((p) => mean(frames.filter((_, i) => i % 4 === p).map((f) => Math.max(...bass.subarray(Math.max(0, f - 2), f + 3)))));
  const p = phase.indexOf(Math.max(...phase));
  const bars = frames.filter((_, i) => i % 4 === p);
  result.downbeats = bars.map(time);
  const energy = bars.map((f, i) => mean(level.subarray(f, bars[i + 1] ?? level.length)));
  // The last bar is usually cut short, so it says little.
  if (energy.length > 1 && level.length - bars.at(-1)! < at * 3.5) energy[energy.length - 1] = Math.min(energy.at(-1)!, energy.at(-2)!);
  const top = [...energy].sort((a, b) => a - b)[Math.floor(energy.length * 0.95)] || 1;
  result.bars = energy.map((e) => Math.min(100, Math.round((e / top) * 100)));
  result.sections = sections(result.bars, result.downbeats, duration);
  return result;
}

/** From energy per bar alone, so names say what was measured and nothing more. */
export function sections(bars: number[], at: number[], duration: number): Section[] {
  const out: Section[] = [];
  const end = (i: number) => at[i + 1] ?? duration;
  const smooth = bars.map((_, i) => mean(bars.slice(i, i + 2)));
  let i = 0;
  while (i < bars.length) {
    const kind = smooth[i] >= 75 ? 'high' : smooth[i] < 45 ? 'quiet' : null;
    let j = i;
    while (j + 1 < bars.length && (smooth[j + 1] >= 75 ? 'high' : smooth[j + 1] < 45 ? 'quiet' : null) === kind) j++;
    if (kind && j - i >= 1) out.push({ kind: kind === 'quiet' && i === 0 ? 'intro' : kind === 'quiet' && j === bars.length - 1 ? 'ending' : kind, start: at[i], end: end(j) });
    i = j + 1;
  }
  for (let k = 2; k < bars.length; k++) if (bars[k] >= 70 && bars[k] - Math.max(bars[k - 1], bars[k - 2]) >= 25) out.push({ kind: 'drop', start: at[k], end: end(k) });
  for (let k = 0; k + 3 < bars.length; k++) {
    let e = k;
    while (e + 1 < bars.length && bars[e + 1] > bars[e]) e++;
    if (e - k >= 3 && bars[e] - bars[k] >= 25) (out.push({ kind: 'build', start: at[k], end: end(e) }), (k = e));
  }
  return out.sort((a, b) => a.start - b.start);
}

export async function analyseTrack(file: string, signal?: AbortSignal): Promise<Track> {
  const raw = await run('ffmpeg', ['-v', 'error', ...input(file, 0, 900), '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { signal });
  return analysePcm(new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length - (raw.length % 4))));
}
