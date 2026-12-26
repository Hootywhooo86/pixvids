import { readFile, stat, writeFile } from 'node:fs/promises';
import type { Db, Row } from '../db/index.ts';
import { MediaError, makePreview, needsPreview, probe } from '../media/ffmpeg.ts';
import { type Cut, loudness, shotsAndStrip } from '../media/signals.ts';
import { videoFile } from './files.ts';

export interface Signals { levels: number[]; cuts: Cut[] }
export const readSignals = async (id: string): Promise<Signals> => JSON.parse(await readFile(videoFile(id, 'signals.json'), 'utf8'));
/** What the browser plays and the exporter reads can differ: exports always use the original. */
export const playable = (v: Row) => videoFile(v.id, v.has_preview ? 'preview.mp4' : 'source');

/** After the upload: check it, measure it, and make it playable. No AI is involved. */
export async function prepare(db: Db, creatorId: string, id: string, signal: AbortSignal): Promise<void> {
  const file = videoFile(id, 'source');
  try {
    const p = await probe(file);
    if (!p.video) throw new MediaError('This file has sound but no picture.');
    const preview = needsPreview(p);
    const [levels, cuts] = await Promise.all([
      p.hasAudio ? loudness(file, signal) : [],
      shotsAndStrip(file, p.duration, videoFile(id, 'strip.jpg'), signal),
      preview ? makePreview(file, videoFile(id, 'preview.mp4'), signal) : null,
    ]);
    await writeFile(videoFile(id, 'signals.json'), JSON.stringify({ levels, cuts } satisfies Signals));
    await db.asCreator(creatorId, (q) => q(
      `update videos set status = 'ready', duration_s = $2, width = $3, height = $4, fps = $5, video_codec = $6, audio_codec = $7, has_preview = $8, error = null where id = $1`,
      [id, p.duration, p.video!.width, p.video!.height, p.video!.fps, p.video!.codec, p.audioCodec, preview]));
  } catch (e) {
    if (signal.aborted) return;
    const why = e instanceof MediaError ? e.message : 'Something went wrong while reading this video.';
    if (!(e instanceof MediaError)) console.error(e);
    await db.asCreator(creatorId, (q) => q("update videos set status = 'rejected', error = $2 where id = $1", [id, why.slice(0, 300)]));
  }
}
export const receivedBytes = async (id: string) => (await stat(videoFile(id, 'source')).catch(() => null))?.size ?? 0;
