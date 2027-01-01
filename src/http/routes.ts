import { mkdir } from 'node:fs/promises';
import { CAPTIONS, ASPECTS, defaultEdit, focusFor } from '../../public/shared/edit.js';
import { MOODS, STRUCTURES, TRANSITIONS } from '../../public/shared/montage.js';
import { config, keyIsManaged, settingsFile } from '../config.ts';
import { J, type Query, type Row } from '../db/index.ts';
import { normaliseShares } from '../dna/classify.ts';
import { explain } from '../engine/explain.ts';
import { CONSENT_POLICY } from '../learning/global.ts';
import { published } from '../learning/samples.ts';
import { DIMENSIONS, listPreferences, relearn } from '../memory/personal.ts';
import * as playbook from '../memory/playbook.ts';
import { activeRules, frameworkVersion } from '../memory/versions.ts';
import { type Services, currentDna, evidenceFrom, latestEvidence, runAnalysis } from '../services/analysis.ts';
import { exportClip } from '../services/clips.ts';
import { deleteExportFiles, deleteTrackFiles, deleteVideoFiles, makeVideoDir } from '../services/files.ts';
import { intelligence } from '../services/intelligence.ts';
import type { Queue } from '../services/queue.ts';
import { followBefore, followIn, heardBefore, heardIn } from '../services/senses.ts';
import { switchUpdates, updates, updatesPossible } from '../services/updates.ts';
import { saveSettings } from '../settings.ts';
import { bad, find, num, pick, str } from './check.ts';
import { HttpError } from './errors.ts';
import { montageRoutes } from './montage-routes.ts';
import { type Request, createRouter } from './router.ts';

const REASONS = ['weak_hook', 'missing_context', 'not_my_style', 'too_long', 'too_short', 'wrong_moment', 'sensitive', 'already_posted', 'other'];
function checkEdit(e: any) {
  const d = defaultEdit();
  const c = { ...d.captions, ...e?.captions }, h = { ...d.hook, ...e?.hook };
  const fixes = Object.fromEntries(Object.entries(c.fixes ?? {}).slice(0, 2000).filter(([k, v]) => /^\d+$/.test(k) && typeof v === 'string' && v.length <= 60));
  return {
    aspect: pick(e?.aspect ?? d.aspect, 'Shape', Object.keys(ASPECTS)), fit: pick(e?.fit ?? d.fit, 'Fit', ['crop', 'blur']), focus: num(e?.focus ?? d.focus, 'Position', 0, 1), follow: Boolean(e?.follow), tighten: Boolean(e?.tighten), fillers: Boolean(e?.fillers),
    spare: (Array.isArray(e?.spare) ? e.spare : []).filter((x: unknown) => typeof x === 'number' && Number.isFinite(x) && x >= 0).slice(0, 500),
    captions: { style: pick(c.style, 'Caption style', [...Object.keys(CAPTIONS), 'none']), y: num(c.y, 'Caption height', 0.1, 0.92), emphasis: (Array.isArray(c.emphasis) ? c.emphasis : []).filter((x: unknown) => typeof x === 'string' && x.length <= 40).slice(0, 12), fixes },
    hook: { on: Boolean(h.on), text: String(h.text ?? '').slice(0, 90) },
  };
}

const log = (q: Query, type: string, x: { video?: string; moment?: string | null; clip?: string; payload?: unknown }) =>
  q('insert into feedback_events (creator_id, type, video_id, moment_id, clip_id, payload) values (current_creator(), $1, $2, $3, $4, $5::jsonb)', [type, x.video ?? null, x.moment ?? null, x.clip ?? null, J(x.payload ?? {})]);

export function buildRoutes(s: Services, queue: Queue, fetchImpl?: typeof fetch) {
  const { db, embed } = s;
  const r = createRouter();
  const mine = <T>(req: Request, work: (q: Query) => Promise<T>) => db.asCreator(req.creatorId, work);
  const startAnalysis = (creator: string, run: string) => queue.add('analysis', run, (signal) => runAnalysis(s, creator, run, signal));
  const startExport = (creator: string, id: string) => queue.add('export', id, (signal) => exportClip(db, creator, id, signal));

  const montage = montageRoutes(r, s, queue, async () => (await activeRules(db)).platforms.platforms.map((p) => p.id));

  // ---------- setup ----------
  r.on('GET', '/api/setup', async (req) => {
    const rules = await activeRules(db);
    return {
      auth: config.auth, admin: req.admin, ai: { managed: keyIsManaged, ready: s.ai.ready, ...(s.ai.ready ? { models: s.ai.models, service: new URL(config.ai.baseUrl).host } : {}) }, maxUploadBytes: config.maxUploadBytes,
      framework: { version: rules.framework.version, basis: rules.framework.basis, verdicts: rules.framework.verdicts, categories: rules.framework.categories.map(({ id, name, asks }) => ({ id, name, asks })) },
      categories: rules.taxonomy.categories.map(({ id, name }) => ({ id, name })), platforms: rules.platforms.platforms.map(({ id, name, length, advice }) => ({ id, name, length, advice })),
      dimensions: DIMENSIONS, values: { hook_type: rules.framework.hookTypes, structure: rules.framework.structures, moment_type: rules.framework.momentTypes.map((m) => m.id), length: ['under_15s', '15_to_30s', '30_to_60s', 'over_60s'], category: rules.taxonomy.categories.map((c) => c.id), caption_style: Object.keys(CAPTIONS), aspect: Object.keys(ASPECTS), edit: ['cut_pauses'], montage_style: Object.keys(STRUCTURES), music_mood: MOODS, transition: ['cut', ...Object.keys(TRANSITIONS)] },
      rejectReasons: REASONS, collections: playbook.COLLECTIONS,
    };
  });

  /** The AI key, for the app on someone's own computer or phone. It is checked, kept in the data folder, and never sent back. */
  r.on('PUT', '/api/settings/ai', async (req) => {
    if (keyIsManaged) throw new HttpError(409, 'The AI key is set outside the app.');
    const key = String(req.body?.key ?? '').trim();
    if (key) {
      if (!/^[\x21-\x7e]{10,300}$/.test(key)) throw bad("That doesn't look like a key.");
      const res = await fetch(`${config.ai.baseUrl}/models`, { headers: { authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(15_000) }).catch(() => null);
      if (!res) throw new HttpError(502, "The AI service can't be reached. Check the internet connection.");
      if (res.status === 401 || res.status === 403) throw bad('The AI service refused this key.');
    }
    await saveSettings(settingsFile, { aiKey: key });
    config.ai.apiKey = key;
    return { ready: Boolean(key) };
  });

  // ---------- updates ----------
  const noUpdates = () => { if (!updatesPossible()) throw new HttpError(404, 'There is no such address.'); };
  r.on('GET', '/api/updates', (req) => (noUpdates(), updates(fetchImpl, req.query.now === '1')));
  r.on('PUT', '/api/updates', async (req) => {
    noUpdates();
    if (typeof req.body?.on !== 'boolean') throw bad('Say on or off.');
    await switchUpdates(req.body.on);
    return updates(fetchImpl);
  });

  // ---------- videos ----------
  r.on('GET', '/api/videos', (req) => mine(req, (q) => q(
    `select v.*, (select jsonb_build_object('status', a.status, 'stage', a.stage, 'result', a.result) from analysis_runs a where a.video_id = v.id order by created_at desc limit 1) as run,
            (select count(*)::int from clips c where c.video_id = v.id) as clips from videos v order by created_at desc`)));
  r.on('POST', '/api/videos', async (req) => {
    const name = str(req.body?.name, 'File name', 255), bytes = num(req.body?.bytes, 'File size', 1, config.maxUploadBytes);
    const [v] = await mine(req, (q) => q('insert into videos (creator_id, title, original_filename, bytes) values (current_creator(), $1, $2, $3) returning *', [name.replace(/\.\w{2,4}$/, '').slice(0, 200) || name, name, bytes]));
    await makeVideoDir(v.id);
    return v;
  });
  r.on('GET', '/api/videos/:id', (req) => mine(req, async (q) => {
    const video = await find(q, 'videos', req.params.id, 'video');
    const runs = await q('select * from analysis_runs where video_id = $1 order by created_at desc', [video.id]);
    const run = runs.find((x) => x.status === 'done') ?? null;
    const evidence = await latestEvidence(q, video.id);
    const e = evidence ? evidenceFrom(evidence) : null;
    const moments = run ? await q(`select m.*, (select jsonb_build_object('type', type, 'payload', payload) from feedback_events f where f.moment_id = m.id and f.type like 'moment.%' order by id desc limit 1) as feedback from moments m where run_id = $1 order by rank`, [run.id]) : [];
    const predicted = await q("select categories from content_dna where video_id = $1 and source = 'model' order by created_at desc limit 1", [video.id]);
    return {
      video, run, latest: runs[0] ?? null, moments, dna: (await currentDna(q, video.id)) ?? null, modelCategories: predicted[0]?.categories ?? null,
      clips: await q('select c.*, (select to_jsonb(x) from exports x where x.clip_id = c.id order by created_at desc limit 1) as export from clips c where video_id = $1 order by created_at desc', [video.id]),
      evidence: e && { words: e.words, sounds: e.sounds, shots: e.shots, frames: e.frames, coverage: e.coverage, fillers: evidence!.pipeline_version !== '2' },
    };
  }));
  r.on('PATCH', '/api/videos/:id', (req) => mine(req, async (q) => { await find(q, 'videos', req.params.id, 'video'); return (await q('update videos set title = $2 where id = $1 returning *', [req.params.id, str(req.body?.title, 'Title')]))[0]; }));
  r.on('DELETE', '/api/videos/:id', async (req) => {
    const gone = await mine(req, async (q) => {
      await find(q, 'videos', req.params.id, 'video');
      const runs = await q('select id from analysis_runs where video_id = $1', [req.params.id]);
      const files = await q('select e.id from exports e join clips c on c.id = e.clip_id where c.video_id = $1', [req.params.id]);
      // A montage version that uses this footage can't be rendered any more.
      const lost = await q("select v.id from montage_versions v where exists (select 1 from jsonb_array_elements(v.timeline -> 'items') i where i ->> 'video' = $1) or exists (select 1 from jsonb_array_elements(v.proposed -> 'items') i where i ->> 'video' = $1)", [req.params.id]);
      const montageFiles = await q('select id from exports where version_id = any($1::uuid[])', [lost.map((x) => x.id)]);
      await q('delete from montage_versions where id = any($1::uuid[])', [lost.map((x) => x.id)]);
      files.push(...montageFiles);
      await q('delete from videos where id = $1', [req.params.id]);
      await q('delete from montages m where not exists (select 1 from montage_videos v where v.montage_id = m.id)');
      await relearn(q);
      return { runs, files };
    });
    [req.params.id, `hear ${req.params.id}`, `look ${req.params.id}`, ...gone.runs.map((x) => x.id), ...gone.files.map((x) => x.id)].forEach(queue.cancel);
    await Promise.all([deleteVideoFiles(req.params.id), ...gone.files.map((x) => deleteExportFiles(x.id))]);
  });

  // ---------- what this machine hears and sees itself ----------
  const senses = new Map<string, { progress: number; failed: boolean }>();
  /** Answers at once: the result, or how far the work is. A failed try is tried again when asked with `retry`. */
  async function sense<T>(req: Request, kind: 'hear' | 'look', before: (v: Row) => Promise<T | null>, work: (v: Row, signal: AbortSignal, on: (share: number) => void) => Promise<unknown>) {
    const v = await mine(req, (q) => find(q, 'videos', req.params.id, 'video'));
    if (v.status !== 'ready') throw new HttpError(409, 'This video is not ready yet.');
    const found = await before(v), id = `${kind} ${v.id}`;
    if (found) { if (!queue.has(id)) senses.delete(id); return { state: 'done' as const, found }; }
    if (!queue.has(id)) {
      if (senses.get(id)?.failed && req.query.retry !== '1') return { state: 'failed' as const };
      const now = { progress: 0, failed: false };
      senses.set(id, now);
      queue.add(kind, id, async (signal) => { try { await work(v, signal, (p) => (now.progress = p)); } catch (e) { if (!signal.aborted) { now.failed = true; console.error(e); } } });
    }
    return { state: 'working' as const, progress: senses.get(id)?.progress ?? 0 };
  }
  r.on('GET', '/api/videos/:id/sounds', (req) => sense(req, 'hear', heardBefore, heardIn));
  r.on('GET', '/api/videos/:id/follow', (req) => {
    const start = num(Number(req.query.start), 'Start', 0, 1e6), end = num(Number(req.query.end), 'End', start + 0.1, 1e6);
    return sense(req, 'look', (v) => followBefore(v, start, end), (v, signal, on) => followIn(v, start, end, signal, on));
  });

  // ---------- Content DNA ----------
  r.on('PUT', '/api/videos/:id/dna', (req) => mine(req, async (q) => {
    await find(q, 'videos', req.params.id, 'video');
    const was = await currentDna(q, req.params.id);
    const { taxonomy } = await activeRules({ ...db, service: q });
    const known = new Set(taxonomy.categories.map((c) => c.id));
    const wanted = req.body?.categories;
    if (!Array.isArray(wanted) || !wanted.length || wanted.some((c) => !known.has(c?.id) || typeof c.share !== 'number')) throw bad('Choose at least one known category.');
    const categories = normaliseShares(wanted, known);
    const [row] = await q("insert into content_dna (creator_id, video_id, source, categories, details, taxonomy_version) values (current_creator(), $1, 'creator', $2::jsonb, $3::jsonb, $4) returning *",
      [req.params.id, J(categories), J(was?.details ?? { format: 'other', tone: [], themes: [], structure: '', speakers: null, peopleSeen: null, audience: null, audienceBasis: null, evidence: [], confidence: 'high', notes: [] }), taxonomy.version]);
    await log(q, 'dna.corrected', { video: req.params.id, payload: { from: was?.categories ?? null, to: categories } });
    return row;
  }));

  // ---------- analysis ----------
  r.on('POST', '/api/videos/:id/analyses', async (req) => {
    const { platforms } = await activeRules(db);
    const platform = pick(req.body?.platform, 'Platform', platforms.platforms.map((p) => p.id));
    if (!s.ai.ready) throw new HttpError(409, 'AI is not set up. Add a key in Settings. You can still make clips by hand.');
    const run = await mine(req, async (q) => {
      const v = await find(q, 'videos', req.params.id, 'video');
      if (v.status !== 'ready') throw new HttpError(409, 'This video is not ready yet.');
      if ((await q("select 1 from analysis_runs where video_id = $1 and status in ('queued', 'running')", [v.id])).length) throw new HttpError(409, 'This video is already being analysed.');
      return (await q('insert into analysis_runs (creator_id, video_id, platform) values (current_creator(), $1, $2) returning *', [v.id, platform]))[0];
    });
    startAnalysis(req.creatorId, run.id);
    return run;
  });
  r.on('GET', '/api/analyses/:id', (req) => mine(req, (q) => find(q, 'analysis_runs', req.params.id, 'analysis')));
  r.on('DELETE', '/api/analyses/:id', async (req) => {
    await mine(req, async (q) => { await find(q, 'analysis_runs', req.params.id, 'analysis'); await q("update analysis_runs set status = 'cancelled', stage = 'Cancelled' where id = $1 and status = 'queued'", [req.params.id]); });
    queue.cancel(req.params.id);
  });

  // ---------- moments ----------
  r.on('GET', '/api/moments/:id/explanation', (req) => mine(req, async (q) => {
    const m = await find(q, 'moments', req.params.id, 'moment');
    const [run] = await q('select * from analysis_runs where id = $1', [m.run_id]);
    const influences = await q("select * from run_knowledge where run_id = $1 and (used_for <> 'score adjustment' or ref = any($2::text[]))", [run.id, (m.body.personalReasons ?? []).map((x: any) => x.ref)]);
    const post = (await published(q)).find((p) => p.moment_id === m.id);
    const f = await frameworkVersion({ ...db, service: q }, run.versions.framework);
    return { ...explain(f, m as any, (await q('select * from moments where run_id = $1', [run.id])) as any, influences as any, post ? post.outcome : null), versions: run.versions, analysedAt: run.finished_at };
  }));
  r.on('POST', '/api/moments/:id/feedback', (req) => mine(req, async (q) => {
    const decision = pick(req.body?.decision, 'Decision', ['select', 'reject', 'clear']);
    const m = await find(q, 'moments', req.params.id, 'moment');
    const reason = decision === 'reject' && req.body.reason != null ? pick(req.body.reason, 'Reason', REASONS) : null;
    await log(q, { select: 'moment.selected', reject: 'moment.rejected', clear: 'moment.cleared' }[decision], { video: m.video_id, moment: m.id, payload: { ...(reason ? { reason } : {}), ...(req.body.note ? { note: str(req.body.note, 'Note', 500) } : {}) } });
    await relearn(q);
    return { ok: true };
  }));

  // ---------- clips ----------
  r.on('POST', '/api/videos/:id/clips', (req) => mine(req, async (q) => {
    const v = await find(q, 'videos', req.params.id, 'video');
    const m = req.body?.momentId ? await find(q, 'moments', req.body.momentId, 'moment') : null;
    if (m && m.video_id !== v.id) throw bad('That moment is from another video.');
    const start = num(m?.start_s ?? req.body?.start, 'Start', 0, v.duration_s), end = num(m?.end_s ?? req.body?.end, 'End', start + 0.5, v.duration_s + 0.1);
    const settings = Object.fromEntries((await listPreferences(q)).filter((p) => p.kind === 'explicit' && p.direction === 'prefer').map((p) => [p.dimension, p.value]));
    const edit = checkEdit({
      aspect: settings.aspect, focus: focusFor(m?.body.position, settings.aspect ?? '9:16', v.width, v.height), follow: true, tighten: settings.edit === 'cut_pauses',
      captions: { style: settings.caption_style ?? m?.body.captions.style ?? 'chunky', emphasis: m?.body.captions.emphasis ?? [] }, hook: { on: false, text: m?.body.hook.text ?? '' },
    });
    const [c] = await q('insert into clips (creator_id, video_id, moment_id, title, start_s, end_s, edit) values (current_creator(), $1, $2, $3, $4, $5, $6::jsonb) returning *', [v.id, m?.id ?? null, (m?.body.title ?? v.title).slice(0, 200), start, end, J(edit)]);
    if (m) { await log(q, 'moment.selected', { video: v.id, moment: m.id, clip: c.id }); await relearn(q); }
    return c;
  }));
  r.on('PATCH', '/api/clips/:id', (req) => mine(req, async (q) => {
    const c = await find(q, 'clips', req.params.id, 'clip');
    const v = await find(q, 'videos', c.video_id, 'video');
    const b = req.body ?? {};
    const start = num(b.start ?? c.start_s, 'Start', 0, v.duration_s), end = num(b.end ?? c.end_s, 'End', start + 0.5, v.duration_s + 0.1);
    const edit = b.edit ? checkEdit(b.edit) : c.edit;
    const [now] = await q('update clips set start_s = $2, end_s = $3, edit = $4::jsonb, title = $5, updated_at = now() where id = $1 returning *', [c.id, start, end, J(edit), b.title == null ? c.title : str(b.title, 'Title')]);
    const changed = async (type: string, from: unknown, to: unknown) => { if (J(from) !== J(to)) await log(q, type, { video: v.id, moment: c.moment_id, clip: c.id, payload: { from, to } }); };
    const looks = (e: any) => ({ aspect: e.aspect, fit: e.fit, focus: e.focus, follow: e.follow, tighten: e.tighten, fillers: e.fillers, putBack: e.spare.length, hook: { on: e.hook.on, text: e.hook.text } });
    const caps = (e: any) => { const x = checkEdit(e).captions; return { ...x, fixes: Object.fromEntries(Object.entries(x.fixes).sort()) }; };
    await changed('clip.bounds_changed', { start: c.start_s, end: c.end_s }, { start, end });
    await changed('clip.captions_changed', caps(c.edit), caps(edit));
    await changed('clip.edit_changed', looks(checkEdit(c.edit)), looks(edit));
    await relearn(q);
    return now;
  }));
  r.on('DELETE', '/api/clips/:id', async (req) => {
    const files = await mine(req, async (q) => {
      const c = await find(q, 'clips', req.params.id, 'clip');
      const x = await q('select id from exports where clip_id = $1', [c.id]);
      await log(q, 'clip.discarded', { video: c.video_id, moment: c.moment_id, payload: { start: c.start_s, end: c.end_s } });
      await q('delete from clips where id = $1', [c.id]);
      return x;
    });
    for (const f of files) (queue.cancel(f.id), await deleteExportFiles(f.id));
  });
  r.on('POST', '/api/clips/:id/exports', async (req) => {
    const settings = { side: pick(String(req.body?.side ?? 1080), 'Resolution', ['720', '1080']) === '720' ? 720 : 1080, fps: pick(String(req.body?.fps ?? 30), 'Frame rate', ['24', '30', '60']) };
    const x = await mine(req, async (q) => { const c = await find(q, 'clips', req.params.id, 'clip'); return (await q('insert into exports (creator_id, clip_id, settings) values (current_creator(), $1, $2::jsonb) returning *', [c.id, J({ side: settings.side, fps: Number(settings.fps) })]))[0]; });
    startExport(req.creatorId, x.id);
    return x;
  });
  r.on('GET', '/api/exports/:id', (req) => mine(req, (q) => find(q, 'exports', req.params.id, 'export')));
  r.on('DELETE', '/api/exports/:id', async (req) => {
    await mine(req, async (q) => { await find(q, 'exports', req.params.id, 'export'); await q("update exports set status = 'cancelled' where id = $1 and status = 'queued'", [req.params.id]); });
    queue.cancel(req.params.id);
  });

  // ---------- published results ----------
  r.on('POST', '/api/publications', (req) => mine(req, async (q) => {
    const b = req.body ?? {};
    const c = b.clipId ? await find(q, 'clips', b.clipId, 'clip') : null;
    const m = c?.moment_id ? await find(q, 'moments', c.moment_id, 'moment') : null;
    const at = new Date(b.publishedAt);
    if (Number.isNaN(+at) || +at > Date.now() + 864e5) throw bad('Give the date it was published.');
    if (b.url && !/^https:\/\//.test(b.url)) throw bad('The link must start with https://');
    const dna = c ? await currentDna(q, c.video_id) : undefined;
    return (await q('insert into publications (creator_id, clip_id, moment_id, platform, url, published_at, duration_s, category, followers_at_publish) values (current_creator(), $1, $2, $3, $4, $5, $6, $7, $8) returning *',
      [c?.id ?? null, m?.id ?? null, str(b.platform, 'Platform', 40), b.url ? str(b.url, 'Link', 500) : null, at.toISOString(), num(b.durationS ?? (c ? c.end_s - c.start_s : null), 'Length', 0.5, 3600), m?.body.contentCategory ?? dna?.categories[0].id ?? null, b.followers == null ? null : num(b.followers, 'Followers', 0, 1e10)]))[0];
  }));
  r.on('POST', '/api/publications/:id/snapshots', (req) => mine(req, async (q) => {
    const p = await find(q, 'publications', req.params.id, 'post');
    const b = req.body ?? {};
    const n = (k: string, hi: number) => (b[k] == null ? null : num(b[k], k, 0, hi));
    const whole = (k: string) => { const v = n(k, 1e12); if (v != null && !Number.isInteger(v)) throw bad(`${k} must be a whole number.`); return v; };
    const at = b.capturedAt ? new Date(b.capturedAt) : new Date();
    if (Number.isNaN(+at) || +at < +new Date(p.published_at)) throw bad('The numbers must be from after it was published.');
    const [row] = await q(`insert into performance_snapshots (creator_id, publication_id, captured_at, source, views, avg_watch_s, completion_rate, rewatch_rate, shares, saves, comments, likes, follows)
      values (current_creator(), $1, $2, 'manual', $3, $4, $5, $6, $7, $8, $9, $10, $11) returning *`, [p.id, at.toISOString(), whole('views'), n('avgWatchS', 36000), n('completionRate', 1), n('rewatchRate', 100), whole('shares'), whole('saves'), whole('comments'), whole('likes'), whole('follows')]);
    return row;
  }));
  r.on('DELETE', '/api/publications/:id', (req) => mine(req, async (q) => { await find(q, 'publications', req.params.id, 'post'); await q('delete from publications where id = $1', [req.params.id]); }));

  // ---------- personal intelligence ----------
  r.on('GET', '/api/me/intelligence', async (req) => {
    const { framework } = await activeRules(db);
    return mine(req, async (q) => ({ ...(await intelligence(q, framework)), consents: Object.fromEntries((await q('select distinct on (scope) scope, granted, policy_version from consents order by scope, id desc')).map((c) => [c.scope, c.granted && c.policy_version === CONSENT_POLICY])) }));
  });
  r.on('PUT', '/api/me/preferences', (req) => mine(req, async (q) => {
    const dimension = pick(req.body?.dimension, 'Setting', Object.keys(DIMENSIONS));
    const value = str(req.body?.value, 'Value', 60);
    const direction = pick(req.body?.direction ?? 'prefer', 'Direction', ['prefer', 'avoid']);
    // One preferred caption style or shape at a time; hooks and structures can have several.
    if (['caption_style', 'aspect', 'edit'].includes(dimension) && direction === 'prefer') await q("delete from preferences where kind = 'explicit' and dimension = $1 and direction = 'prefer'", [dimension]);
    return (await q(`insert into preferences (creator_id, kind, dimension, value, direction, strength) values (current_creator(), 'explicit', $1, $2, $3, 1)
      on conflict (creator_id, kind, dimension, value) do update set direction = excluded.direction, status = 'active', updated_at = now() returning *`, [dimension, value, direction]))[0];
  }));
  r.on('PATCH', '/api/me/preferences/:id', (req) => mine(req, async (q) => {
    const status = pick(req.body?.status, 'Status', ['active', 'dismissed']);
    const [p] = await q('update preferences set status = $2, updated_at = now() where id = $1 returning *', [req.params.id, status]);
    if (!p) throw new HttpError(404, 'There is no such preference.');
    if (status === 'active') await relearn(q);
    return p;
  }));
  r.on('DELETE', '/api/me/preferences/:id', (req) => mine(req, async (q) => { await q("delete from preferences where id = $1 and kind = 'explicit'", [req.params.id]); }));
  /** what: learned forgets decisions and what was inferred from them; all also clears the creator's own settings. */
  r.on('POST', '/api/me/reset', (req) => mine(req, async (q) => {
    const what = pick(req.body?.what, 'What', ['learned', 'all']);
    await q('delete from feedback_events');
    await q(what === 'all' ? 'delete from preferences' : "delete from preferences where kind = 'inferred'");
    return { ok: true };
  }));
  r.on('PUT', '/api/me/consents', (req) => mine(req, async (q) => {
    const scope = pick(req.body?.scope, 'Scope', ['global_patterns', 'training_dataset']);
    if (typeof req.body.granted !== 'boolean') throw bad('Say yes or no.');
    await q('insert into consents (creator_id, scope, granted, policy_version) values (current_creator(), $1, $2, $3)', [scope, req.body.granted, CONSENT_POLICY]);
    return { scope, granted: req.body.granted };
  }));
  const TABLES = ['videos', 'evidence_bundles', 'content_dna', 'analysis_runs', 'moments', 'run_knowledge', 'clips', 'exports', 'feedback_events', 'preferences', 'publications', 'performance_snapshots', 'consents', 'tracks', 'montages', 'montage_videos', 'footage', 'montage_versions'];
  r.on('GET', '/api/me/export', (req) => mine(req, async (q) => ({ format: 'pixvids-export', version: 1, exportedAt: new Date().toISOString(), ...Object.fromEntries(await TABLES.reduce(async (all, t) => [...(await all), [t, await q(`select * from ${t}`)]], Promise.resolve([] as [string, Row[]][]))) })));
  r.on('DELETE', '/api/me', async (req) => {
    if (req.body?.confirm !== 'delete everything') throw bad('Send confirm: "delete everything".');
    const { videos, files, tracks } = await mine(req, async (q) => ({ videos: await q('select id from videos'), files: await q('select id from exports'), tracks: await q('select id from tracks') }));
    await db.service('delete from creators where id = $1', [req.creatorId]);
    for (const v of videos) ([v.id, `hear ${v.id}`, `look ${v.id}`].forEach(queue.cancel), await deleteVideoFiles(v.id));
    for (const f of files) (queue.cancel(f.id), await deleteExportFiles(f.id));
    for (const t of tracks) (queue.cancel(t.id), await deleteTrackFiles(t.id));
  });

  // ---------- playbook ----------
  r.on('GET', '/api/playbook/search', async (req) => {
    const text = str(req.query.q, 'Search', 300);
    return playbook.search(db.service, embed, { text, categories: req.query.category ? [req.query.category] : [], platform: req.query.platform || undefined, collection: req.query.collection || undefined, limit: 12 });
  });
  r.on('GET', '/api/playbook', async (req) => playbook.listAll(db, req.query.collection || null, req.admin ? req.query.status || null : 'active'));
  r.on('GET', '/api/playbook/:id', (req) => playbook.versions(db, req.params.id), true);
  r.on('POST', '/api/playbook', async (req) => {
    const b = req.body ?? {};
    const texts = (v: unknown) => (Array.isArray(v) ? v.filter((x) => typeof x === 'string' && x).slice(0, 20) : []);
    if (!/^[a-z0-9-]{3,60}$/.test(b.id ?? '')) throw bad('The id needs 3 to 60 lowercase letters, digits or dashes.');
    if (b.performance != null && (typeof b.performance !== 'object' || Array.isArray(b.performance) || !Object.keys(b.performance).length)) throw bad('Performance figures must be named values.');
    return playbook.add(db, embed, {
      id: b.id, collection: pick(b.collection, 'Collection', Object.keys(playbook.COLLECTIONS)), pattern_class: str(b.pattern_class, 'Pattern', 60), title: str(b.title, 'Title', 120), description: str(b.description, 'Description', 1000),
      example: String(b.example ?? '').slice(0, 1000), annotation: str(b.annotation, 'Why it matters', 1000), categories: texts(b.categories), platforms: texts(b.platforms), performance: b.performance ?? null,
      source_type: b.source_type, source_ref: str(b.source_ref, 'Source', 500), source_date: str(b.source_date, 'Source date', 10), rights: str(b.rights, 'Rights', 300), evidence_quality: b.evidence_quality, confidence: num(b.confidence, 'Confidence', 0, 1),
    }, req.creatorId).catch((e) => {
      // The database holds the rules on sources and evidence, so it is what says no.
      if (['23514', '23502', '22007', '22008'].includes(e.code)) throw bad(`This entry breaks a rule of the playbook${e.constraint ? `: ${e.constraint.replaceAll('_', ' ')}` : ''}.`);
      throw e;
    });
  }, true);
  r.on('POST', '/api/playbook/:id/review', (req) => playbook.review(db, req.params.id, num(req.body?.version, 'Version', 1, 1e6), pick(req.body?.decision, 'Decision', ['approve', 'retire']), req.creatorId), true);
  r.on('DELETE', '/api/playbook/:id', (req) => playbook.remove(db, req.params.id), true);

  /** Picks up what a restart interrupted. */
  async function resume() {
    await mkdir(config.dataDir, { recursive: true });
    for (const x of await db.service("select id, creator_id from analysis_runs where status in ('queued', 'running') order by created_at")) startAnalysis(x.creator_id, x.id);
    for (const x of await db.service("select id, creator_id, version_id from exports where status in ('queued', 'running') order by created_at")) (x.version_id ? montage.startExport : startExport)(x.creator_id, x.id);
    for (const x of await db.service("select id, creator_id from montages where status in ('queued', 'running') order by created_at")) montage.start(x.creator_id, x.id);
  }
  return { router: r, resume };
}
