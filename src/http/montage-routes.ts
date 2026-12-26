import { LICENCES, MIN_ITEM, MOODS, STRUCTURES, TRANSITIONS, captionStyles, fitTransitions, totalOf, whyNotTrack } from '../../public/shared/montage.js';
import { ASPECTS } from '../../public/shared/edit.js';
import { config } from '../config.ts';
import { J, type Query, type Row } from '../db/index.ts';
import { relearn } from '../memory/personal.ts';
import { FOOTAGE_VERSION } from '../montage/footage.ts';
import type { MontageTimeline } from '../montage/plan.ts';
import type { Services } from '../services/analysis.ts';
import { deleteExportFiles, deleteTrackFiles, makeTrackDir } from '../services/files.ts';
import { exportMontage, generateMontage } from '../services/montage.ts';
import type { Queue } from '../services/queue.ts';
import { bad, find, num, pick, str } from './check.ts';
import { HttpError } from './errors.ts';
import type { Request, Router } from './router.ts';

const MAX_VIDEOS = 12, MAX_ITEMS = 60;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function trackFields(b: any, platforms: string[]) {
  const licence = b.licence ? pick(b.licence, 'Licence', Object.keys(LICENCES)) : null;
  const details = String(b.licenceDetails ?? '').trim().slice(0, 500);
  if (b.confirmed && (!licence || !details)) throw bad('Say which licence you have and where it is from before confirming.');
  if (b.expiresOn && !/^\d{4}-\d{2}-\d{2}$/.test(b.expiresOn)) throw bad('The expiry must be a date.');
  return [str(b.title, 'Title'), String(b.artist ?? '').slice(0, 200), String(b.genre ?? '').slice(0, 60), (Array.isArray(b.moods) ? b.moods : []).map((m: unknown) => pick(m, 'Mood', MOODS)), licence, details, String(b.restrictions ?? '').slice(0, 500),
    (Array.isArray(b.platforms) ? b.platforms : []).map((p: unknown) => pick(p, 'Platform', platforms)), Boolean(b.commercial), b.expiresOn || null, Boolean(b.confirmed)];
}

/** Whatever the browser sends, a saved timeline can be rendered: known footage, real times, permitted music. */
async function checkTimeline(q: Query, montage: Row, t: any): Promise<MontageTimeline> {
  const lengths = new Map((await q('select v.id, v.duration_s from montage_videos m join videos v on v.id = m.video_id where m.montage_id = $1', [montage.id])).map((v) => [v.id, v.duration_s as number]));
  if (!Array.isArray(t?.items) || !t.items.length || t.items.length > MAX_ITEMS) throw bad(`A montage has 1 to ${MAX_ITEMS} segments.`);
  const ids = new Set<string>();
  const items = t.items.map((x: any) => {
    const length = lengths.get(x?.video);
    if (length == null) throw bad('A segment uses a video that is not in this project.');
    const id = str(x.id, 'Segment id', 40), from = num(x.in, 'Start', 0, length), out = num(x.out, 'End', from + MIN_ITEM - 0.001, length + 0.1);
    if (ids.has(id)) throw bad('Two segments have the same id.');
    ids.add(id);
    return { id, video: x.video, segment: num(x.segment ?? 0, 'Segment', 0, 1000), in: r3(from), out: r3(out), focus: num(x.focus ?? 0.5, 'Position', 0, 1), fit: pick(x.fit ?? 'crop', 'Fit', ['crop', 'blur']), volume: num(x.volume ?? 1, 'Volume', 0, 1.5),
      transition: x.transition ? { type: pick(x.transition.type, 'Transition', Object.keys(TRANSITIONS)), duration: num(x.transition.duration, 'Transition length', 0.1, 2) } : null, role: String(x.role ?? '').slice(0, 20), why: String(x.why ?? '').slice(0, 300) };
  });
  fitTransitions(items);
  let music = null;
  if (t.music) {
    const track = await find(q, 'tracks', String(t.music.track), 'track');
    const no = whyNotTrack(track, montage.brief);
    if (no) throw new HttpError(409, `"${track.title}" can't be used here. ${no}`);
    music = { track: track.id, from: num(t.music.from ?? 0, 'Music start', 0, Math.max(0, track.duration_s - 1)), gainDb: num(t.music.gainDb ?? -8, 'Music volume', -40, 6), duck: Boolean(t.music.duck), fadeOut: num(t.music.fadeOut ?? 1, 'Fade', 0, 10) };
  }
  const c = t.captions ?? {};
  return {
    aspect: pick(t.aspect, 'Shape', Object.keys(ASPECTS)), items, music,
    captions: { style: pick(c.style ?? 'none', 'Caption style', [...captionStyles, 'none']), y: num(c.y ?? 0.74, 'Caption height', 0.1, 0.92), emphasis: (Array.isArray(c.emphasis) ? c.emphasis : []).filter((w: unknown) => typeof w === 'string' && w.length <= 40).slice(0, 20), fixes: Object.fromEntries(Object.entries(c.fixes ?? {}).filter(([k, v]) => /^[0-9a-f-]{36}:\d+$/.test(k) && typeof v === 'string' && v.length <= 60).slice(0, 2000)) as Record<string, string> },
    texts: (Array.isArray(t.texts) ? t.texts : []).slice(0, 10).map((x: any) => ({ text: String(x.text ?? '').slice(0, 90), start: num(x.start, 'Text start', 0, 3600), end: num(x.end, 'Text end', 0, 3600), y: num(x.y ?? 0.2, 'Text height', 0.05, 0.95) })),
  };
}

export function montageRoutes(r: Router, s: Services, queue: Queue, platformIds: () => Promise<string[]>) {
  const { db } = s;
  const mine = <T>(req: Request, work: (q: Query) => Promise<T>) => db.asCreator(req.creatorId, work);
  const start = (creator: string, id: string) => queue.add('analysis', id, (signal) => generateMontage(s, creator, id, signal));
  const startExport = (creator: string, id: string) => queue.add('export', id, (signal) => exportMontage(db, creator, id, signal));

  // ---------- music ----------
  r.on('GET', '/api/tracks', (req) => mine(req, (q) => q('select * from tracks order by created_at desc')));
  r.on('POST', '/api/tracks', async (req) => {
    const name = str(req.body?.name, 'File name', 255), bytes = num(req.body?.bytes, 'File size', 1, Math.min(config.maxUploadBytes, 500 * 1024 ** 2));
    const [t] = await mine(req, (q) => q('insert into tracks (creator_id, title, original_filename, bytes) values (current_creator(), $1, $1, $2) returning *', [name.replace(/\.\w{2,4}$/, '') || name, bytes]));
    await makeTrackDir(t.id);
    return t;
  });
  r.on('PATCH', '/api/tracks/:id', async (req) => {
    const fields = trackFields(req.body ?? {}, await platformIds());
    return mine(req, async (q) => {
      await find(q, 'tracks', req.params.id, 'track');
      return (await q(`update tracks set title = $2, artist = $3, genre = $4, moods = $5::text[], licence = $6, licence_details = $7, restrictions = $8, platforms = $9::text[], commercial = $10, expires_on = $11,
        rights_confirmed_at = case when $12::boolean then coalesce(rights_confirmed_at, now()) end where id = $1 returning *`, [req.params.id, ...fields]))[0];
    });
  });
  r.on('DELETE', '/api/tracks/:id', async (req) => {
    await mine(req, async (q) => {
      await find(q, 'tracks', req.params.id, 'track');
      // The working copies lose the track; the proposals stay as the record of what was suggested.
      await q("update montage_versions set timeline = jsonb_set(timeline, '{music}', 'null') where timeline #>> '{music,track}' = $1", [req.params.id]);
      await q('delete from tracks where id = $1', [req.params.id]);
    });
    queue.cancel(req.params.id);
    await deleteTrackFiles(req.params.id);
  });

  // ---------- projects ----------
  const readBrief = async (b: any) => ({
    duration: num(b?.duration ?? 30, 'Length', 5, 180), aspect: pick(b?.aspect ?? '9:16', 'Shape', Object.keys(ASPECTS)), platform: pick(b?.platform ?? 'tiktok', 'Platform', await platformIds()),
    style: pick(b?.style ?? 'auto', 'Style', ['auto', ...Object.keys(STRUCTURES)]), mood: pick(b?.mood ?? 'auto', 'Mood', ['auto', ...MOODS]), transition: pick(b?.transition ?? 'auto', 'Transitions', ['auto', 'cut', ...Object.keys(TRANSITIONS)]),
    captions: pick(b?.captions ?? 'auto', 'Captions', ['auto', 'none', ...captionStyles]), commercial: Boolean(b?.commercial), wish: String(b?.wish ?? '').slice(0, 300),
  });
  const setVideos = async (q: Query, id: string, ids: unknown) => {
    if (!Array.isArray(ids) || !ids.length || ids.length > MAX_VIDEOS || new Set(ids).size !== ids.length) throw bad(`Choose 1 to ${MAX_VIDEOS} different videos.`);
    for (const v of ids) if ((await find(q, 'videos', String(v), 'video')).status !== 'ready') throw new HttpError(409, 'One of the videos is not ready yet.');
    await q('delete from montage_videos where montage_id = $1', [id]);
    for (const [i, v] of ids.entries()) await q('insert into montage_videos (creator_id, montage_id, video_id, position) values (current_creator(), $1, $2, $3)', [id, v, i]);
  };
  r.on('GET', '/api/montages', (req) => mine(req, (q) => q('select m.*, (select array_agg(video_id order by position) from montage_videos v where v.montage_id = m.id) as videos, (select count(*)::int from montage_versions v where v.montage_id = m.id) as versions from montages m order by created_at desc')));
  r.on('POST', '/api/montages', async (req) => {
    const brief = await readBrief(req.body?.brief);
    return mine(req, async (q) => { const [m] = await q('insert into montages (creator_id, title, brief) values (current_creator(), $1, $2::jsonb) returning *', [str(req.body?.title ?? 'New montage', 'Title'), J(brief)]); await setVideos(q, m.id, req.body?.videos); return m; });
  });
  r.on('GET', '/api/montages/:id', (req) => mine(req, async (q) => {
    const montage = await find(q, 'montages', req.params.id, 'montage');
    const videos = await q('select v.id, v.title, v.duration_s, v.width, v.height, f.segments, f.quality from montage_videos m join videos v on v.id = m.video_id left join footage f on f.video_id = v.id and f.version = $2 where m.montage_id = $1 order by m.position', [montage.id, FOOTAGE_VERSION]);
    const words = Object.fromEntries((await q("select distinct on (video_id) video_id, transcript -> 'words' as words from evidence_bundles where video_id = any($1::uuid[]) order by video_id, created_at desc", [videos.map((v) => v.id)])).map((e) => [e.video_id, e.words]));
    const versions = await q("select v.*, (select to_jsonb(x) - 'settings' from exports x where x.version_id = v.id order by created_at desc limit 1) as export from montage_versions v where montage_id = $1 order by created_at", [montage.id]);
    return { montage, videos, words, versions };
  }));
  r.on('PATCH', '/api/montages/:id', async (req) => {
    const brief = req.body?.brief ? await readBrief(req.body.brief) : null;
    return mine(req, async (q) => {
      const m = await find(q, 'montages', req.params.id, 'montage');
      if (['queued', 'running'].includes(m.status)) throw new HttpError(409, 'This montage is being made. Stop it first.');
      if (req.body?.videos) {
        await setVideos(q, m.id, req.body.videos);
        // Versions built on footage that is no longer here could not be rendered.
        await q("delete from montage_versions v where montage_id = $1 and exists (select 1 from jsonb_array_elements(v.timeline -> 'items') i where not (i ->> 'video') = any($2::text[]))", [m.id, req.body.videos]);
      }
      return (await q('update montages set title = $2, brief = $3::jsonb where id = $1 returning *', [m.id, req.body?.title == null ? m.title : str(req.body.title, 'Title'), J(brief ?? m.brief)]))[0];
    });
  });
  r.on('DELETE', '/api/montages/:id', async (req) => {
    const files = await mine(req, async (q) => {
      const m = await find(q, 'montages', req.params.id, 'montage');
      const x = await q('select e.id from exports e join montage_versions v on v.id = e.version_id where v.montage_id = $1', [m.id]);
      await q('delete from montages where id = $1', [m.id]);
      await relearn(q);
      return x;
    });
    queue.cancel(req.params.id);
    for (const f of files) (queue.cancel(f.id), await deleteExportFiles(f.id));
  });
  r.on('POST', '/api/montages/:id/generate', async (req) => {
    if (!s.ai.ready) throw new HttpError(409, 'AI is not set up. Add a key in Settings.');
    const m = await mine(req, async (q) => {
      await find(q, 'montages', req.params.id, 'montage');
      const [x] = await q("update montages set status = 'queued', stage = 'Waiting', error = null where id = $1 and status not in ('queued', 'running') returning *", [req.params.id]);
      if (!x) throw new HttpError(409, 'This montage is already being made.');
      return x;
    });
    start(req.creatorId, m.id);
    return m;
  });
  r.on('DELETE', '/api/montages/:id/generate', async (req) => {
    await mine(req, async (q) => { await find(q, 'montages', req.params.id, 'montage'); await q("update montages set status = 'cancelled', stage = 'Stopped' where id = $1 and status = 'queued'", [req.params.id]); });
    queue.cancel(req.params.id);
  });

  // ---------- versions ----------
  const version = async (q: Query, id: string) => { const v = await find(q, 'montage_versions', id, 'version'); return { v, montage: await find(q, 'montages', v.montage_id, 'montage') }; };
  r.on('PUT', '/api/versions/:id', (req) => mine(req, async (q) => {
    const { v, montage } = await version(q, req.params.id);
    return (await q('update montage_versions set timeline = $2::jsonb, updated_at = now() where id = $1 returning id, timeline', [v.id, J(await checkTimeline(q, montage, req.body?.timeline))]))[0];
  }));
  r.on('POST', '/api/versions/:id/exports', async (req) => {
    const side = Number(pick(String(req.body?.side ?? 1080), 'Resolution', ['720', '1080'])), fps = Number(pick(String(req.body?.fps ?? 30), 'Frame rate', ['24', '30', '60']));
    const x = await mine(req, async (q) => {
      const { v, montage } = await version(q, req.params.id);
      // Checked again here: a licence can expire, or be changed, after the timeline was saved.
      const timeline = await checkTimeline(q, montage, v.timeline);
      if (totalOf(timeline.items) > 300) throw bad('An export can be up to 5 minutes long.');
      return (await q("insert into exports (creator_id, version_id, settings) values (current_creator(), $1, $2::jsonb) returning id, status, progress", [v.id, J({ side, fps, timeline })]))[0];
    });
    startExport(req.creatorId, x.id);
    return x;
  });
  return { start, startExport };
}
