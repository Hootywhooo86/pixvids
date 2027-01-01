// Runs one analysis from file to stored predictions. The only place where media, AI, engine and memory meet.
import { type Ai, AiError } from '../ai/provider.ts';
import { type Evidence, type Frame, PIPELINE_VERSION, type Word, assemble, pickFrameTimes, toShots } from '../analysis/evidence.ts';
import { listen } from '../analysis/listen.ts';
import { look } from '../analysis/look.ts';
import { config } from '../config.ts';
import { type Db, J, type Query, type Row } from '../db/index.ts';
import { type Dna, classify } from '../dna/classify.ts';
import { analyse } from '../engine/index.ts';
import { ENGINE_VERSION, PROMPT_VERSION } from '../engine/types.ts';
import type { Embed } from '../memory/embed.ts';
import { adjust } from '../memory/personal.ts';
import { retrieve } from '../memory/retrieve.ts';
import type { HeardSpan } from '../media/hear.ts';
import { activeRules } from '../memory/versions.ts';
import { videoFile } from './files.ts';
import { heardIn } from './senses.ts';
import { readSignals } from './videos.ts';

export interface Services { db: Db; ai: Ai; embed: Embed }

export const evidenceFrom = (r: Row): Evidence => ({ ...r.transcript, ...r.signals, ...r.visual, coverage: r.coverage });
export async function saveEvidence(q: Query, videoId: string, e: Evidence): Promise<string> {
  const [row] = await q(
    `insert into evidence_bundles (creator_id, video_id, pipeline_version, transcript, signals, visual, coverage) values (current_creator(), $1, $2, $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb) returning id`,
    [videoId, PIPELINE_VERSION, J({ words: e.words, lines: e.lines }), J({ duration: e.duration, loudness: e.loudness, sounds: e.sounds, shots: e.shots }), J({ frames: e.frames }), J(e.coverage)]);
  return row.id;
}
/** For showing and editing: the newest there is, also from an earlier version of Pixvids. */
export const latestEvidence = async (q: Query, videoId: string) => (await q("select * from evidence_bundles where video_id = $1 and pipeline_version in ('2', $2) order by pipeline_version desc, created_at desc limit 1", [videoId, PIPELINE_VERSION]))[0] as Row | undefined;
/** For a new analysis: only what was gathered the way it is done now. */
const currentEvidence = async (q: Query, videoId: string) => { const e = await latestEvidence(q, videoId); return e?.pipeline_version === PIPELINE_VERSION ? e : undefined; };

/** Corrections are kept by word number. When a video is listened to again the numbers move, so they move along. */
export function moveFixes(was: Word[], now: Word[], fixes: Record<string, string>): Record<string, string> {
  return Object.fromEntries(Object.entries(fixes).flatMap(([i, text]) => {
    const w = was[+i];
    if (!w) return [];
    const shared = (x: Word) => Math.min(x.t1, w.t1) - Math.max(x.t0, w.t0);
    let best = -1;
    now.forEach((x, n) => { if (!x.um === !w.um && shared(x) > (best < 0 ? 0 : shared(now[best]))) best = n; });
    return best < 0 ? [] : [[String(best), text]];
  }));
}
async function carryOver(q: Query, videoId: string, was: Word[], now: Word[]) {
  for (const c of await q('select id, edit from clips where video_id = $1', [videoId])) {
    if (!Object.keys(c.edit.captions?.fixes ?? {}).length) continue;
    c.edit.captions.fixes = moveFixes(was, now, c.edit.captions.fixes);
    await q('update clips set edit = $2::jsonb where id = $1', [c.id, J(c.edit)]);
  }
  for (const v of await q('select v.id, v.timeline from montage_versions v join montage_videos m on m.montage_id = v.montage_id where m.video_id = $1', [videoId])) {
    const all = Object.entries((v.timeline.captions?.fixes ?? {}) as Record<string, string>), here = all.filter(([k]) => k.startsWith(`${videoId}:`));
    if (!here.length) continue;
    const moved = moveFixes(was, now, Object.fromEntries(here.map(([k, t]) => [k.slice(videoId.length + 1), t])));
    v.timeline.captions.fixes = { ...Object.fromEntries(all.filter((x) => !here.includes(x))), ...Object.fromEntries(Object.entries(moved).map(([k, t]) => [`${videoId}:${k}`, t])) };
    await q('update montage_versions set timeline = $2::jsonb where id = $1', [v.id, J(v.timeline)]);
  }
}
/** The creator's correction if there is one, else the model's latest answer. */
export const currentDna = async (q: Query, videoId: string) => (await q("select * from content_dna where video_id = $1 order by (source = 'creator') desc, created_at desc limit 1", [videoId]))[0] as Row | undefined;

type Progress = (stage: string, share?: number) => Promise<void>;

export async function gatherEvidence({ ai }: Services, video: Row, progress: Progress, signal: AbortSignal): Promise<Evidence> {
  const file = videoFile(video.id, 'source');
  const { levels, cuts } = await readSignals(video.id);
  const notes: string[] = [];
  let words: Evidence['words'] = [], confidence: number[] = [], heard: HeardSpan[] = [];
  if (video.audio_codec) {
    await progress('Listening');
    const r = await listen(ai, file, video.duration_s, levels, signal, (s) => void progress('Listening', s));
    ({ words, confidence } = r);
    if (r.dropped) notes.push(`${r.dropped} stretch${r.dropped > 1 ? 'es' : ''} of unclear sound were left out of the transcript.`);
    if (!words.length) notes.push('No speech was found.');
    await progress('Listening for reactions');
    try {
      heard = await heardIn(video, signal);
      notes.push('Laughter, applause, cheering and music were listened for on this device. Quiet laughter under talking can be missed.');
    } catch (e) {
      if (signal.aborted) throw e;
      console.error(e);
      notes.push('Laughter, applause and music could not be listened for.');
    }
  } else notes.push('This video has no sound.');
  await progress('Looking');
  const wanted = pickFrameTimes(toShots(cuts, video.duration_s), config.budget.frames).map((f, i) => ({ id: `F${i + 1}`, ...f }));
  const frames = await tryLooking(() => look(ai, file, wanted, signal), notes, signal);
  return assemble({ duration: video.duration_s, levels, heard, words, confidence, cuts, frames, hasAudio: Boolean(video.audio_codec), hasPicture: true, notes });
}

/** Without vision the run goes on with less, and says so. */
async function tryLooking(work: () => Promise<Frame[]>, notes: string[], signal: AbortSignal): Promise<Frame[]> {
  try {
    return await work();
  } catch (e) {
    if (signal.aborted || !(e instanceof AiError)) throw e;
    notes.push(`Frames could not be looked at (${e.message.replace(/\.$/, '')}), so this rests on speech and sound.`);
    return [];
  }
}

export async function runAnalysis(s: Services, creatorId: string, runId: string, signal: AbortSignal): Promise<void> {
  const { db, ai, embed } = s;
  const mine = <T>(work: (q: Query) => Promise<T>) => db.asCreator(creatorId, work);
  const set = (sql: string, params: unknown[]) => mine((q) => q(`update analysis_runs set ${sql} where id = $1`, [runId, ...params]));
  let last = '';
  const progress: Progress = async (stage, share) => {
    const text = share ? `${stage} ${Math.round(share * 100)}%` : stage;
    if (text !== last) await set('stage = $2', [(last = text)]);
  };
  const before = { ...ai.usage };
  try {
    const [run] = await mine((q) => q("update analysis_runs set status = 'running' where id = $1 returning *", [runId]));
    if (!run) return;
    const [video] = await mine((q) => q('select * from videos where id = $1', [run.video_id]));
    if (!ai.ready) throw new AiError('AI is not set up (see Settings), so nothing was analysed.');
    const rules = await activeRules(db);

    const stored = await mine((q) => currentEvidence(q, video.id));
    const evidence = stored ? evidenceFrom(stored) : await gatherEvidence(s, video, progress, signal);
    let evidenceId = stored?.id ?? (await mine(async (q) => {
      const old = await latestEvidence(q, video.id);
      if (old) await carryOver(q, video.id, evidenceFrom(old).words, evidence.words);
      return saveEvidence(q, video.id, evidence);
    }));

    await progress('Classifying');
    let dna = await mine((q) => currentDna(q, video.id));
    if (!dna) {
      const d = await classify(ai, evidence, rules.taxonomy, signal);
      [dna] = await mine((q) => q("insert into content_dna (creator_id, video_id, source, categories, details, taxonomy_version) values (current_creator(), $1, 'model', $2::jsonb, $3::jsonb, $4) returning *", [video.id, J(d.categories), J(d.details), rules.taxonomy.version]));
    }
    const current = { categories: dna!.categories, details: dna!.details } as Dna;

    await progress('Checking the playbook');
    const memory = await retrieve(db, embed, creatorId, { evidence, dna: current, taxonomy: rules.taxonomy, platformId: run.platform });

    const known = evidence.frames.length;
    let nextFrame = known;
    const visionNotes: string[] = [];
    const out = await analyse(ai, {
      evidence, dna: current, ...rules, platformId: run.platform, guidance: memory.guidance, style: memory.style, maxJudged: config.budget.judged, signal,
      onProgress: (stage, share) => void progress(stage, share),
      lookCloser: async (start, end) => {
        const have = evidence.frames.filter((f) => f.t >= start && f.t <= end);
        if (!known || have.length >= 6 || visionNotes.length) return [];
        const shots = evidence.shots.length ? evidence.shots : [{ id: 'S1', start: 0, end: evidence.duration }];
        const wanted = Array.from({ length: 6 }, (_, i) => start + ((i + 0.5) * (end - start)) / 6).filter((t) => !have.some((f) => Math.abs(f.t - t) < 1))
          .map((t) => ({ id: `F${++nextFrame}`, t: Math.round(t * 100) / 100, shot: (shots.findLast((x) => x.start <= t) ?? shots[0]).id }));
        return wanted.length ? tryLooking(() => look(ai, videoFile(video.id, 'source'), wanted, signal), visionNotes, signal) : [];
      },
    });

    await mine(async (q) => {
      evidence.coverage.frames = evidence.frames.length;
      if (evidence.frames.length > known) evidenceId = await saveEvidence(q, video.id, evidence);
      const scored = out.moments.map((m) => {
        const a = adjust({ ...m.features, category: m.body.contentCategory }, memory.prefs, rules.framework.personalMax);
        return { m, a, score: Math.round(Math.max(0, Math.min(100, m.baseScore + a.points)) * 10) / 10 };
      });
      // Worth publishing first, taste second: a preference reorders within a verdict, never across.
      const order = { strong: 0, promising: 1, not_recommended: 2 };
      scored.sort((x, y) => order[x.m.verdict] - order[y.m.verdict] || y.score - x.score);
      const influence = (i: { source: string; ref: string; used_for: string; detail: string }) =>
        q('insert into run_knowledge (creator_id, run_id, source, ref, used_for, detail) values (current_creator(), $1, $2, $3, $4, $5) on conflict do nothing', [runId, i.source, i.ref, i.used_for, i.detail]);
      for (const i of memory.influences) await influence(i);
      for (const [n, { m, a, score }] of scored.entries()) {
        await q(`insert into moments (creator_id, video_id, run_id, rank, start_s, end_s, verdict, base_score, personal_adjustment, score, confidence, scores, features, body)
                 values (current_creator(), $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::jsonb, $12::jsonb, $13::jsonb)`,
          [video.id, runId, n + 1, m.start, m.end, m.verdict, m.baseScore, a.points, score, m.confidence, J(m.scores), J(m.features), J({ ...m.body, confidenceLevel: m.confidenceLevel, confidenceReasons: m.confidenceReasons, personalReasons: a.reasons })]);
        for (const r of a.reasons) await influence({ source: 'personal', ref: r.ref, used_for: 'score adjustment', detail: r.detail });
      }
      const versions = { engine: ENGINE_VERSION, prompts: PROMPT_VERSION, pipeline: PIPELINE_VERSION, models: ai.models, framework: rules.framework.version, taxonomy: rules.taxonomy.version, platforms: rules.platforms.version, retrieval: memory.method };
      await q("update analysis_runs set status = 'done', stage = 'Done', result = $2, evidence_id = $3, dna_id = $4, versions = $5::jsonb, notes = $6::jsonb, stats = $7::jsonb, finished_at = now() where id = $1",
        [runId, out.result, evidenceId, dna!.id, J(versions), J([...new Set([...out.notes, ...visionNotes])]), J({ ...out.stats, requests: ai.usage.requests - before.requests, tokens: ai.usage.tokens - before.tokens })]);
    });
  } catch (e) {
    if (signal.aborted) return void (await set("status = 'cancelled', stage = 'Cancelled', finished_at = now()", []));
    if (!(e instanceof AiError)) console.error(e);
    await set("status = 'failed', stage = 'Failed', error = $2, finished_at = now()", [e instanceof AiError ? e.message : 'Something went wrong while analysing this video.']);
  }
}
