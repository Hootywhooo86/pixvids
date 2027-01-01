// Recognises reactions in the sound: laughter, applause, cheering and music. YAMNet, by Google, on this machine.
// Measured on labelled recordings: clear laughter and applause are found most of the time. Under talk of the same loudness, less than half.
import { input, run } from './ffmpeg.ts';
import { infer } from './models.ts';

export type Heard = 'laughter' | 'applause' | 'cheering' | 'music';
export interface HeardSpan { kind: Heard; start: number; end: number; /** The model's highest score, 0 to 1. */ sure: number }

const RATE = 16000, FRAME = 400, HOP = 160, FFT = 512, BANDS = 64, PATCH = 96, BATCH = 16;
/** Seconds between two looks. Each look covers 0.96 seconds. */
export const LOOK = 0.48;
/** Crying sounds much like laughing. Where the model hears more of it, it isn't laughter. */
const CRYING = [19, 20];
/** Rows of the model's 521 classes. */
const CLASSES: Record<Heard, number[]> = { laughter: [13, 14, 15, 16, 17, 18], applause: [58, 62], cheering: [61], music: [132] };
/** A span begins at `from`, and lasts while the score stays over `while`. */
const RULES: Record<Heard, { from: number; while: number; least: number; join: number }> = {
  laughter: { from: 0.2, while: 0.1, least: 0.4, join: 1 },
  applause: { from: 0.2, while: 0.1, least: 0.9, join: 1.5 },
  cheering: { from: 0.2, while: 0.1, least: 0.4, join: 1 },
  music: { from: 0.5, while: 0.25, least: 4, join: 4 },
};

const mel = (hz: number) => 1127 * Math.log(1 + hz / 700);
const HANN = Float64Array.from({ length: FRAME }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / FRAME));
const COS = Float64Array.from({ length: FFT / 2 }, (_, i) => Math.cos((2 * Math.PI * i) / FFT));
const SIN = Float64Array.from({ length: FFT / 2 }, (_, i) => -Math.sin((2 * Math.PI * i) / FFT));
/** For each band: the first bin and its weights. */
const FILTERS = (() => {
  const lo = mel(125), step = (mel(7500) - lo) / (BANDS + 1);
  return Array.from({ length: BANDS }, (_, b) => {
    const weights: [number, number][] = [];
    for (let k = 1; k <= FFT / 2; k++) {
      const at = (mel((k * RATE) / FFT) - lo) / step - b;
      const w = Math.min(at, 2 - at);
      if (w > 0) weights.push([k, w]);
    }
    return weights;
  });
})();
const re = new Float64Array(FFT), im = new Float64Array(FFT), size = new Float64Array(FFT / 2 + 1);

/** One row of the picture the model looks at: how much there is of each pitch, in 10 milliseconds. */
function row(s: Float32Array, at: number, out: Float32Array, to: number) {
  im.fill(0);
  for (let i = 0; i < FFT; i++) {
    let r = 0;
    for (let b = 1, x = i; b < FFT; b <<= 1, x >>= 1) r = (r << 1) | (x & 1);
    re[r] = i < FRAME ? s[at + i] * HANN[i] : 0;
  }
  for (let n = 2; n <= FFT; n <<= 1) {
    const half = n >> 1, step = FFT / n;
    for (let i = 0; i < FFT; i += n) for (let j = 0; j < half; j++) {
      const c = COS[j * step], d = SIN[j * step], a = i + j, b = a + half;
      const x = re[b] * c - im[b] * d, y = re[b] * d + im[b] * c;
      re[b] = re[a] - x; im[b] = im[a] - y; re[a] += x; im[a] += y;
    }
  }
  for (let k = 0; k <= FFT / 2; k++) size[k] = Math.hypot(re[k], im[k]);
  for (let b = 0; b < BANDS; b++) {
    let v = 0;
    for (const [k, w] of FILTERS[b]) v += size[k] * w;
    out[to + b] = Math.log(v + 0.001);
  }
}

/** The score of each kind, every 0.48 seconds. */
export async function scores(file: string, signal?: AbortSignal): Promise<Record<Heard, number[]>> {
  const out = { laughter: [], applause: [], cheering: [], music: [] } as Record<Heard, number[]>;
  const need = FRAME + HOP * (PATCH - 1), stride = HOP * (PATCH / 2);
  let batch = new Float32Array(BATCH * PATCH * BANDS), n = 0, work = Promise.resolve();
  let held = new Float32Array(0), odd: Buffer | null = null;
  const send = () => {
    if (!n) return;
    const [data, count] = [batch.slice(0, n * PATCH * BANDS), n];
    n = 0;
    work = work.then(async () => {
      signal?.throwIfAborted();
      const r = (await infer('yamnet', data, [count, PATCH, BANDS])).scores;
      const most = (i: number, rows: number[]) => Math.max(...rows.map((c) => r[i * 521 + c]));
      for (let i = 0; i < count; i++) for (const [kind, rows] of Object.entries(CLASSES)) out[kind as Heard].push(kind === 'laughter' && most(i, CRYING) > most(i, rows) ? 0 : most(i, rows));
    });
  };
  const take = (samples: Float32Array, last: boolean) => {
    const all = new Float32Array(held.length + samples.length + (last ? need : 0));
    all.set(held); all.set(samples, held.length);
    const real = held.length + samples.length;
    let at = 0;
    for (; at + need <= all.length && (!last || at < real); at += stride) {
      for (let f = 0; f < PATCH; f++) row(all, at + f * HOP, batch, (n * PATCH + f) * BANDS);
      if (++n === BATCH) send();
    }
    held = all.slice(at);
  };
  await run('ffmpeg', ['-v', 'error', ...input(file), '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], {
    signal,
    onData(chunk) {
      const b = odd ? Buffer.concat([odd, chunk]) : chunk;
      odd = b.length % 2 ? b.subarray(-1) : null;
      take(Float32Array.from({ length: b.length >> 1 }, (_, i) => b.readInt16LE(i * 2) / 32768), false);
    },
  });
  take(new Float32Array(0), true);
  send();
  await work;
  return out;
}

export function spans(s: Record<Heard, number[]>, duration: number): HeardSpan[] {
  const out: HeardSpan[] = [];
  for (const [kind, rule] of Object.entries(RULES) as [Heard, (typeof RULES)[Heard]][]) {
    const v = s[kind], mine: HeardSpan[] = [];
    for (let i = 0; i < v.length; i++) {
      if (v[i] < rule.from) continue;
      let a = i, b = i;
      while (a > 0 && v[a - 1] >= rule.while) a--;
      while (b + 1 < v.length && v[b + 1] >= rule.while) b++;
      // A look covers almost a second, and neighbours overlap by half. The middle half is its own.
      const span = { kind, start: a ? a * LOOK + LOOK / 2 : 0, end: Math.min(duration, b * LOOK + LOOK * 1.5), sure: Math.max(...v.slice(a, b + 1)) };
      const before = mine.at(-1);
      if (before && span.start - before.end <= rule.join) (before.end = Math.max(before.end, span.end)), (before.sure = Math.max(before.sure, span.sure));
      else mine.push(span);
      i = b;
    }
    out.push(...mine.filter((x) => x.end - x.start >= rule.least));
  }
  const r = (n: number) => Math.round(n * 100) / 100;
  return out.map((x) => ({ ...x, start: r(x.start), end: r(x.end), sure: r(x.sure) })).sort((a, b) => a.start - b.start);
}
export const hear = async (file: string, duration: number, signal?: AbortSignal) => spans(await scores(file, signal), duration);
