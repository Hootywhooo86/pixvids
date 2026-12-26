import { type Db, type Query, type Row } from '../db/index.ts';
import { keep, wordsOut } from '../../public/shared/edit.js';
import { renderVideo } from '../media/render.ts';
import { evidenceFrom, latestEvidence } from './analysis.ts';
import { exportFile, makeExportDir, videoFile } from './files.ts';

export async function exportClip(db: Db, creatorId: string, exportId: string, signal: AbortSignal): Promise<void> {
  const mine = <T>(work: (q: Query) => Promise<T>) => db.asCreator(creatorId, work);
  const [x] = await mine((q) => q(
    `update exports e set status = 'running' from clips c, videos v where e.id = $1 and c.id = e.clip_id and v.id = c.video_id
     returning e.settings, e.clip_id, c.start_s, c.end_s, c.edit, c.video_id, c.moment_id, v.audio_codec`, [exportId]));
  if (!x) return;
  try {
    const bundle = await mine((q) => latestEvidence(q, x.video_id));
    const words = bundle ? evidenceFrom(bundle).words : [];
    const parts = keep(words, x.start_s, x.end_s, x.edit.tighten) as { in: number; out: number }[];
    const c = x.edit.captions;
    await makeExportDir();
    let shown = 0;
    await renderVideo({
      aspect: x.edit.aspect, height: x.settings.side, fps: x.settings.fps,
      segments: parts.map((p) => ({ file: videoFile(x.video_id, 'source'), hasAudio: Boolean(x.audio_codec), in: p.in, out: p.out, focus: x.edit.focus, fit: x.edit.fit })),
      captions: c.style === 'none' || !words.length ? null : { style: c.style, y: c.y, emphasis: c.emphasis, words: wordsOut(words, parts, c.fixes) },
      texts: x.edit.hook.on && x.edit.hook.text.trim() ? [{ text: x.edit.hook.text, start: 0, end: 2.5, y: 0.2 }] : [],
      music: null,
    }, exportFile(exportId), (share) => {
      if (share - shown < 0.03) return;
      shown = share;
      void mine((q) => q("update exports set progress = $2 where id = $1 and status = 'running'", [exportId, share]));
    }, signal);
    await finished(mine, exportId, x);
  } catch (e) {
    if (!signal.aborted) console.error(e);
    await mine((q) => q('update exports set status = $2, error = $3, finished_at = now() where id = $1', [exportId, signal.aborted ? 'cancelled' : 'failed', signal.aborted ? null : 'The video could not be rendered.']));
  }
}

async function finished(mine: <T>(w: (q: Query) => Promise<T>) => Promise<T>, id: string, x: Row) {
  const { stat } = await import('node:fs/promises');
  const { size } = await stat(exportFile(id));
  await mine(async (q) => {
    await q("update exports set status = 'done', progress = 1, bytes = $2, finished_at = now() where id = $1", [id, size]);
    await q("insert into feedback_events (creator_id, type, video_id, moment_id, clip_id, payload) values (current_creator(), 'clip.exported', $1, $2, $3, $4::jsonb)", [x.video_id, x.moment_id, x.clip_id, JSON.stringify({ start: x.start_s, end: x.end_s, edit: x.edit, settings: x.settings })]);
  });
}
