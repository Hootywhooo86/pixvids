// What this machine hears and sees in a video on its own, kept beside the video so it is worked out once. No AI service is involved.
import { readFile, rename, writeFile } from 'node:fs/promises';
import { type Run, follow } from '../analysis/follow.ts';
import { toShots } from '../analysis/evidence.ts';
import type { Row } from '../db/index.ts';
import { FACES_PER_S, type Face, findFaces } from '../media/faces.ts';
import { type HeardSpan, hear } from '../media/hear.ts';
import { videoFile } from './files.ts';
import { readSignals } from './videos.ts';

/** Raise when the way of hearing or looking changes, so old answers are worked out again. */
const HEAR = 1, LOOK = 1;
/** Seconds of video looked at in one go. Always from the same places, so a preview and an export can't disagree. */
const PART = 20;

const kept = async <T>(file: string, v: number): Promise<T | null> => { try { const x = JSON.parse(await readFile(file, 'utf8')); return x.v === v ? x.data : null; } catch { return null; } };
const keepIt = async (file: string, v: number, data: unknown) => { await writeFile(`${file}.new`, JSON.stringify({ v, data })); await rename(`${file}.new`, file); };

/** One at a time per video: two jobs never do the same work or write the same file. */
const turns = new Map<string, Promise<unknown>>();
function inTurn<T>(id: string, work: () => Promise<T>): Promise<T> {
  const next = (turns.get(id) ?? Promise.resolve()).catch(() => {}).then(work);
  turns.set(id, next);
  void next.catch(() => {}).then(() => { if (turns.get(id) === next) turns.delete(id); });
  return next;
}

/** Reactions and music, if they were worked out before. */
export const heardBefore = (v: Row): Promise<HeardSpan[] | null> => (v.audio_codec ? kept(videoFile(v.id, 'heard.json'), HEAR) : Promise.resolve([]));
export const heardIn = (v: Row, signal?: AbortSignal): Promise<HeardSpan[]> => inTurn(`hear ${v.id}`, async () => {
  const before = await heardBefore(v);
  if (before) return before;
  const found = await hear(videoFile(v.id, 'source'), v.duration_s, signal);
  await keepIt(videoFile(v.id, 'heard.json'), HEAR, found);
  return found;
});

type Faces = Record<string, Face[][]>;
const partsOf = (v: Row, start: number, end: number) => {
  const last = Math.ceil(Math.min(end, v.duration_s) / PART - 0.001), first = Math.min(Math.floor(start / PART), last - 1);
  return Array.from({ length: last - first }, (_, i) => first + i);
};
async function runs(v: Row, faces: Faces, parts: number[]): Promise<Run[]> {
  const { levels, cuts } = await readSignals(v.id);
  return follow(parts.flatMap((p) => faces[p]), parts[0] * PART, toShots(cuts, v.duration_s).slice(1).map((s) => s.start), levels);
}
/** Who to follow between two times, if the faces there were found before. */
export async function followBefore(v: Row, start: number, end: number): Promise<Run[] | null> {
  const faces = await kept<Faces>(videoFile(v.id, 'faces.json'), LOOK), parts = partsOf(v, start, end);
  return faces && parts.every((p) => faces[p]) ? runs(v, faces, parts) : null;
}
export const followIn = (v: Row, start: number, end: number, signal?: AbortSignal, onPart?: (share: number) => void): Promise<Run[]> => inTurn(`look ${v.id}`, async () => {
  const file = videoFile(v.id, 'faces.json'), faces = (await kept<Faces>(file, LOOK)) ?? {}, parts = partsOf(v, start, end);
  for (const [i, p] of parts.entries()) {
    if (faces[p]) continue;
    const length = Math.min(PART, v.duration_s - p * PART), want = Math.max(1, Math.round(length * FACES_PER_S));
    const found = await findFaces(videoFile(v.id, 'source'), p * PART, length, v.width, v.height, signal);
    // Exactly one answer per moment, or the parts after this one would be out of step.
    faces[p] = Array.from({ length: want }, (_, n) => found[n] ?? []);
    await keepIt(file, LOOK, faces);
    onPart?.((i + 1) / parts.length);
  }
  return runs(v, faces, parts);
});
