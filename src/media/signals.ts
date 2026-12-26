import { join } from 'node:path';
import { ROOT } from '../config.ts';
import { inFilter, input, run } from './ffmpeg.ts';

const RATE = 16000;
/** Loudness is measured over windows this long, in seconds. */
export const STEP = 0.1;
export const FONT = join(ROOT, 'public/fonts/Inter_800ExtraBold.ttf');

/** Level in dBFS for every tenth of a second. */
export async function loudness(file: string, signal?: AbortSignal): Promise<number[]> {
  const size = RATE * STEP;
  const levels: number[] = [];
  let sum = 0, n = 0;
  let odd: Buffer | null = null;
  await run('ffmpeg', ['-v', 'error', ...input(file), '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 's16le', '-'], {
    signal,
    onData(chunk) {
      let b = odd ? Buffer.concat([odd, chunk]) : chunk;
      odd = b.length % 2 ? b.subarray(-1) : null;
      for (let i = 0; i + 1 < b.length; i += 2) {
        const s = b.readInt16LE(i) / 32768;
        sum += s * s;
        if (++n === size) {
          levels.push(Math.max(-90, Math.round(100 * Math.log10(sum / n + 1e-9)) / 10));
          sum = n = 0;
        }
      }
    },
  });
  return levels;
}

export interface Cut { t: number; score: number }

/** Shot changes, and a strip of small pictures for the timeline, in one read of the file. */
export async function shotsAndStrip(file: string, duration: number, stripOut: string, signal?: AbortSignal): Promise<Cut[]> {
  const cuts: Cut[] = [];
  let t = 0;
  await run('ffmpeg', ['-v', 'error', '-y', ...input(file), '-filter_complex',
    `[0:v:0]scale=160:90:force_original_aspect_ratio=decrease,pad=160:90:-1:-1,split[a][b];[a]select='gt(scene,0.12)',metadata=print:file=-[cuts];[b]fps=${(40 / duration).toFixed(6)}:start_time=0,tile=40x1:nb_frames=40[strip]`,
    '-map', '[cuts]', '-f', 'null', '-', '-map', '[strip]', '-frames:v', '1', '-update', '1', stripOut], {
    signal,
    onLine(line) {
      const at = /pts_time:([\d.]+)/.exec(line);
      if (at) t = Number(at[1]);
      const score = /scene_score=([\d.]+)/.exec(line);
      if (score) cuts.push({ t, score: Number(score[1]) });
    },
  });
  return cuts;
}

export const SHEET = 6;
/** Up to six labelled frames in one picture, so one request can look at all of them. */
export async function contactSheet(file: string, frames: { id: string; t: number }[], signal?: AbortSignal): Promise<Buffer> {
  const w = 400, h = 300, GAP = 24;
  const tiles = frames.map((f, i) => `[${i}:v:0]scale=${w}:${h - 30}:force_original_aspect_ratio=decrease:force_divisible_by=2,setsar=1,format=yuv420p,pad=iw:ih+30:0:0:color=0x202020,` +
    // A ruler under the picture: 10 to 19 in the first tile, 20 to 29 in the second. Models read a number far better than they judge a distance.
    Array.from({ length: 10 }, (_, k) => `drawtext=fontfile=${inFilter(FONT)}:text=${(i + 1) * 10 + k}:fontsize=18:fontcolor=yellow:x=w*${(k + 0.5) / 10}-tw/2:y=h-23`).join(',') + `,pad=${w}:${h}:-1:-1,` +
    `drawtext=fontfile=${inFilter(FONT)}:text=${f.id}:fontsize=26:fontcolor=white:box=1:boxcolor=black:boxborderw=6:x=4:y=4[t${i}]`);
  const layout = frames.map((_, i) => `${(i % 3) * (w + GAP)}_${Math.floor(i / 3) * (h + GAP)}`).join('|');
  const join = frames.length > 1 ? `${frames.map((_, i) => `[t${i}]`).join('')}xstack=inputs=${frames.length}:layout=${layout}:fill=white[o]` : '[t0]null[o]';
  return run('ffmpeg', ['-v', 'error', ...frames.flatMap((f) => input(file, f.t)), '-filter_complex', [...tiles, join].join(';'), '-map', '[o]', '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'mjpeg', '-q:v', '4', '-'], { signal });
}

export const speechAudio = (file: string, from: number, length: number, signal?: AbortSignal) =>
  run('ffmpeg', ['-v', 'error', ...input(file, from, length), '-map', '0:a:0', '-ac', '1', '-ar', String(RATE), '-f', 'flac', '-'], { signal });
