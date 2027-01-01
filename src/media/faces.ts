// Finds faces, and how much each mouth moves, a few times a second. YuNet, by Shiqi Yu, on this machine.
// It says where a face is. It never says whose it is, and nothing about a face is kept but its place.
import { input, run } from './ffmpeg.ts';
import { infer } from './models.ts';

/** Pictures looked at per second. */
export const FACES_PER_S = 5;
const SIDE = 640, LEAST = 0.6;
/** `x`, `y`: the middle; `w`, `h`: the size; all in shares of the picture. `mouth`: how much it changed since the last picture, against the rest of the face. */
export interface Face { x: number; y: number; w: number; h: number; sure: number; mouth: number | null }

interface Found extends Face { mark: number[]; patch: Float32Array; rest: Float32Array }

/** A small grey picture of a part of the face, at the same size and brightness however large or lit the face is. */
function patch(g: (x: number, y: number) => number, cx: number, cy: number, w: number, h: number) {
  const W = 16, H = 10, out = new Float32Array(W * H);
  let mean = 0;
  for (let r = 0; r < H; r++) for (let c = 0; c < W; c++) mean += out[r * W + c] = g(cx + ((c + 0.5) / W - 0.5) * w, cy + ((r + 0.5) / H - 0.5) * h);
  mean /= out.length;
  let spread = 0;
  for (const v of out) spread += (v - mean) ** 2;
  spread = Math.sqrt(spread / out.length) + 4;
  return out.map((v) => (v - mean) / spread);
}
const apart = (a: Float32Array, b: Float32Array) => { let s = 0; for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]); return s / a.length; };

/** Boxes from the model's three grids, without doubles. */
function decode(o: Record<string, Float32Array>, W: number, H: number): { box: number[]; mark: number[]; sure: number }[] {
  const all: { box: number[]; mark: number[]; sure: number }[] = [];
  for (const s of [8, 16, 32]) {
    const cols = W / s, cls = o[`cls_${s}`], obj = o[`obj_${s}`], box = o[`bbox_${s}`], kps = o[`kps_${s}`];
    for (let i = 0; i < cls.length; i++) {
      const sure = Math.sqrt(Math.max(0, Math.min(1, cls[i])) * Math.max(0, Math.min(1, obj[i])));
      if (sure < LEAST) continue;
      const c = i % cols, r = Math.floor(i / cols);
      const cx = (c + box[i * 4]) * s, cy = (r + box[i * 4 + 1]) * s, w = Math.exp(box[i * 4 + 2]) * s, h = Math.exp(box[i * 4 + 3]) * s;
      all.push({ box: [cx - w / 2, cy - h / 2, cx + w / 2, cy + h / 2], mark: Array.from({ length: 10 }, (_, k) => (kps[i * 10 + k] + (k % 2 ? r : c)) * s), sure });
    }
  }
  all.sort((a, b) => b.sure - a.sure);
  const area = (b: number[]) => Math.max(0, b[2] - b[0]) * Math.max(0, b[3] - b[1]);
  const kept: typeof all = [];
  for (const f of all) {
    if (kept.some((k) => { const both = area([Math.max(f.box[0], k.box[0]), Math.max(f.box[1], k.box[1]), Math.min(f.box[2], k.box[2]), Math.min(f.box[3], k.box[3])]); return both / (area(f.box) + area(k.box) - both) > 0.3; })) continue;
    if (kept.push(f) >= 12) break;
  }
  return kept;
}

/** Faces in every picture of a stretch: picture `i` is at `from + i / FACES_PER_S`. */
export async function findFaces(file: string, from: number, length: number, width: number, height: number, signal?: AbortSignal): Promise<Face[][]> {
  const k = SIDE / Math.max(width, height), w = Math.round((width * k) / 2) * 2, h = Math.round((height * k) / 2) * 2;
  const W = Math.ceil(w / 32) * 32, H = Math.ceil(h / 32) * 32, size = W * H * 3;
  const out: Face[][] = [];
  let before: Found[] = [], rest: Buffer = Buffer.alloc(0), work = Promise.resolve();
  const look = async (px: Buffer) => {
    signal?.throwIfAborted();
    const data = new Float32Array(size), n = W * H;
    for (let i = 0; i < n; i++) (data[i] = px[i * 3]), (data[n + i] = px[i * 3 + 1]), (data[2 * n + i] = px[i * 3 + 2]);
    const grey = (x: number, y: number) => {
      const x0 = Math.max(0, Math.min(W - 2, Math.floor(x))), y0 = Math.max(0, Math.min(H - 2, Math.floor(y))), a = Math.max(0, Math.min(1, x - x0)), b = Math.max(0, Math.min(1, y - y0));
      const at = (i: number) => (px[i * 3] + 2 * px[i * 3 + 1] + px[i * 3 + 2]) / 4, i = y0 * W + x0;
      return (at(i) * (1 - a) + at(i + 1) * a) * (1 - b) + (at(i + W) * (1 - a) + at(i + W + 1) * a) * b;
    };
    const found = decode(await infer('yunet', data, [1, 3, H, W]), W, H).map(({ box, mark, sure }): Found => {
      const bw = box[2] - box[0], bh = box[3] - box[1];
      // Marks: right eye, left eye, nose, and the two corners of the mouth.
      const mouth = patch(grey, (mark[6] + mark[8]) / 2, (mark[7] + mark[9]) / 2 + bh * 0.04, bw * 0.6, bh * 0.32), eyes = patch(grey, (mark[0] + mark[2]) / 2, (mark[1] + mark[3]) / 2 + bh * 0.06, bw * 0.7, bh * 0.3);
      return { x: (box[0] + box[2]) / 2 / w, y: (box[1] + box[3]) / 2 / h, w: bw / w, h: bh / h, sure, mouth: null, mark, patch: mouth, rest: eyes };
    });
    for (const f of found) {
      const same = before.filter((b) => Math.hypot(b.x - f.x, b.y - f.y) < Math.max(f.w, f.h) * 0.6).sort((a, b) => Math.hypot(a.x - f.x, a.y - f.y) - Math.hypot(b.x - f.x, b.y - f.y))[0];
      if (same) f.mouth = apart(f.patch, same.patch) - 0.6 * apart(f.rest, same.rest);
    }
    before = found;
    const r = (v: number) => Math.round(v * 1e4) / 1e4;
    out.push(found.map((f) => ({ x: r(f.x), y: r(f.y), w: r(f.w), h: r(f.h), sure: r(f.sure), mouth: f.mouth == null ? null : r(f.mouth) })));
  };
  await run('ffmpeg', ['-v', 'error', ...input(file, from, length), '-map', '0:v:0', '-vf', `fps=${FACES_PER_S}:start_time=0,scale=${w}:${h},pad=${W}:${H}`, '-f', 'rawvideo', '-pix_fmt', 'bgr24', '-'], {
    signal,
    onData(chunk) {
      rest = rest.length ? Buffer.concat([rest, chunk]) : chunk;
      for (; rest.length >= size; rest = rest.subarray(size)) { const px = Buffer.from(rest.subarray(0, size)); work = work.then(() => look(px)); }
    },
  });
  await work;
  return out;
}
