// What can be measured about the picture: sharpness, light, movement, camera, and which shots look alike.
import { input, run } from './ffmpeg.ts';

const W = 64, H = 36, PER_S = 4;
export type Camera = 'steady' | 'pan' | 'tilt' | 'shaky';
/** One measure for every quarter second. `dx`, `dy`: how far the whole picture moved, in shares of its size. */
export interface Look { t: number; sharp: number; light: number; motion: number; dx: number; dy: number; print: string }

function shift(a: Buffer, b: Buffer): { dx: number; dy: number; rest: number } {
  let best = Infinity, at = [0, 0];
  const at0 = cost(a, b, 0, 0);
  for (let dy = -4; dy <= 4; dy++) for (let dx = -7; dx <= 7; dx++) {
    // A tie goes to no movement: a blank wall says nothing about the camera.
    const c = cost(a, b, dx, dy) + 0.05 * (Math.abs(dx) + Math.abs(dy));
    if (c < best) (best = c), (at = [dx, dy]);
  }
  if (at0 - best < 0.8) return { dx: 0, dy: 0, rest: at0 };
  return { dx: at[0], dy: at[1], rest: best };
}
function cost(a: Buffer, b: Buffer, dx: number, dy: number) {
  let s = 0, n = 0;
  for (let y = 4; y < H - 4; y += 2) for (let x = 7; x < W - 7; x += 2) (s += Math.abs(a[y * W + x] - b[(y + dy) * W + x + dx])), n++;
  return s / n;
}
/** 64 bits saying where the picture gets lighter from left to right. Similar pictures differ in few. */
function print(g: Buffer) {
  let hex = '';
  for (let r = 0; r < 8; r++) {
    let byte = 0;
    const cell = (c: number) => { let s = 0; for (let y = 0; y < 4; y++) for (let x = 0; x < 7; x++) s += g[(r * 4 + 2 + y) * W + c * 7 + x]; return s; };
    for (let c = 0; c < 8; c++) byte = (byte << 1) | (cell(c + 1) > cell(c) + 28 ? 1 : 0);
    hex += byte.toString(16).padStart(2, '0');
  }
  return hex;
}
export const difference = (a: string, b: string) => { let n = 0; for (let i = 0; i < 16; i++) { let x = parseInt(a[i], 16) ^ parseInt(b[i], 16); while (x) (n += x & 1), (x >>= 1); } return n; };

export async function looks(file: string, signal?: AbortSignal): Promise<Look[]> {
  const out: Look[] = [];
  let rest: Buffer = Buffer.alloc(0), last: Buffer | null = null;
  // Sharpness needs more pixels than movement does, so the picture arrives twice: small, and as edges.
  const size = W * H * 2;
  await run('ffmpeg', ['-v', 'error', ...input(file), '-filter_complex', `[0:v:0]fps=${PER_S}:start_time=0,split[a][b];[a]scale=${W}:${H},format=gray[s];[b]scale=640:-2,format=gray,convolution=0m='0 -1 0 -1 4 -1 0 -1 0',scale=${W}:${H}:flags=area[e];[s][e]vstack[o]`, '-map', '[o]', '-f', 'rawvideo', '-pix_fmt', 'gray', '-'], {
    signal,
    onData(chunk) {
      rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      while (rest.length >= size) {
        const g = Buffer.from(rest.subarray(0, W * H)), edges = rest.subarray(W * H, size);
        let light = 0, sharp = 0;
        for (let i = 0; i < g.length; i++) (light += g[i]), (sharp += edges[i]);
        const s = last ? shift(last, g) : { dx: 0, dy: 0, rest: 0 };
        out.push({ t: out.length / PER_S, sharp: Math.round((sharp / g.length) * 100) / 100, light: Math.round(light / g.length), motion: Math.round(s.rest * 10) / 10, dx: s.dx, dy: s.dy, print: print(g) });
        last = g;
        rest = rest.subarray(size);
      }
    },
  });
  return out;
}

/** The camera over a stretch. Only plain movement of the whole picture is claimed; a zoom is not recognised. */
export function cameraOf(part: Look[]): Camera {
  const m = part.slice(1);
  const moved = m.filter((l) => l.dx || l.dy);
  if (moved.length < Math.max(2, m.length * 0.4)) return 'steady';
  const x = moved.reduce((s, l) => s + l.dx, 0), y = moved.reduce((s, l) => s + l.dy, 0);
  const total = moved.reduce((s, l) => s + Math.abs(l.dx) + Math.abs(l.dy), 0);
  if (Math.abs(x) >= total * 0.6) return 'pan';
  if (Math.abs(y) >= total * 0.6) return 'tilt';
  return 'shaky';
}
