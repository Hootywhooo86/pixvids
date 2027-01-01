import { stat } from 'node:fs/promises';
import { type Db, J, type Query } from '../db/index.ts';
import { cameraPath, keep, seenOf, wordsOut } from '../../public/shared/edit.js';
import { MediaError } from '../media/ffmpeg.ts';
import { type Timeline, renderVideo } from '../media/render.ts';
import { evidenceFrom, latestEvidence } from './analysis.ts';
import { exportFile, makeExportDir, videoFile } from './files.ts';
import { followIn, heardIn } from './senses.ts';
import { readSignals } from './videos.ts';

type Mine = <T>(work: (q: Query) => Promise<T>) => Promise<T>;

/** For clips and montages alike: renders, reports progress, and records how it ended. */
export async function renderExport(mine: Mine, id: string, signal: AbortSignal, build: () => Promise<Timeline>, done: (q: Query) => Promise<unknown>): Promise<void> {
  try {
    const timeline = await build();
    await makeExportDir();
    let shown = 0;
    await renderVideo(timeline, exportFile(id), (share) => {
      if (share - shown < 0.03) return;
      shown = share;
      void mine((q) => q("update exports set progress = $2 where id = $1 and status = 'running'", [id, share]));
    }, signal);
    const { size } = await stat(exportFile(id));
    await mine(async (q) => {
      await q("update exports set status = 'done', progress = 1, bytes = $2, finished_at = now() where id = $1", [id, size]);
      await done(q);
    });
  } catch (e) {
    if (!signal.aborted) console.error(e);
    await mine((q) => q('update exports set status = $2, error = $3, finished_at = now() where id = $1', [id, signal.aborted ? 'cancelled' : 'failed', signal.aborted ? null : e instanceof MediaError ? e.message : 'The video could not be rendered.']));
  }
}

export async function exportClip(db: Db, creatorId: string, exportId: string, signal: AbortSignal): Promise<void> {
  const mine: Mine = (work) => db.asCreator(creatorId, work);
  const [x] = await mine((q) => q(
    `update exports e set status = 'running' from clips c, videos v where e.id = $1 and c.id = e.clip_id and v.id = c.video_id
     returning e.settings, e.clip_id, c.start_s, c.end_s, c.edit, c.video_id, c.moment_id, to_jsonb(v) as video`, [exportId]));
  if (!x) return;
  await renderExport(mine, exportId, signal, async () => {
    const bundle = await mine((q) => latestEvidence(q, x.video_id));
    const words = bundle ? evidenceFrom(bundle).words : [];
    const { edit, video } = x, c = edit.captions, blame = (say: string) => (e: unknown): never => { if (!signal.aborted) console.error(e); throw signal.aborted ? e : new MediaError(say); };
    const heard = edit.tighten ? await heardIn(video, signal).catch(blame('The sound could not be checked for laughter. Turn off "Cut silences" and export again.')) : [];
    const parts = keep({ words, levels: (await readSignals(x.video_id)).levels, heard }, x.start_s, x.end_s, edit) as { in: number; out: number }[];
    const moves = edit.follow && edit.fit === 'crop' && seenOf(edit.aspect, video.width, video.height) < 1;
    const runs = moves ? await followIn(video, x.start_s, x.end_s, signal).catch(blame('The speaker could not be followed. Turn off "Follow the speaker" and export again.')) : [];
    const path = moves ? cameraPath(runs, { aspect: edit.aspect, width: video.width, height: video.height, focus: edit.focus, start: x.start_s, end: x.end_s }) : undefined;
    return {
      aspect: edit.aspect, height: x.settings.side, fps: x.settings.fps,
      segments: [{ file: videoFile(x.video_id, 'source'), hasAudio: Boolean(video.audio_codec), in: parts[0].in, out: parts.at(-1)!.out, parts, path, focus: edit.focus, fit: edit.fit }],
      captions: c.style === 'none' || !words.length ? null : { style: c.style, y: c.y, emphasis: c.emphasis, words: wordsOut(words, parts, c.fixes) },
      texts: edit.hook.on && edit.hook.text.trim() ? [{ text: edit.hook.text, start: 0, end: 2.5, y: 0.2 }] : [],
      music: null,
    };
  }, (q) => q("insert into feedback_events (creator_id, type, video_id, moment_id, clip_id, payload) values (current_creator(), 'clip.exported', $1, $2, $3, $4::jsonb)", [x.video_id, x.moment_id, x.clip_id, J({ start: x.start_s, end: x.end_s, edit: x.edit, settings: x.settings })]));
}
