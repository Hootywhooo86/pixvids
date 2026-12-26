import { STRUCTURES, montageWords, whyNotTrack } from '../../public/shared/montage.js';
import { AiError } from '../ai/provider.ts';
import { type Evidence, PIPELINE_VERSION } from '../analysis/evidence.ts';
import { type Db, J, type Query, type Row } from '../db/index.ts';
import { analyseTrack } from '../media/beats.ts';
import { MediaError, probe } from '../media/ffmpeg.ts';
import { looks } from '../media/picture.ts';
import { inForce, listPreferences } from '../memory/personal.ts';
import * as playbook from '../memory/playbook.ts';
import { FOOTAGE_VERSION, segmentsOf } from '../montage/footage.ts';
import { type Brief, type Footage, type MontageTimeline, type MusicTrack, PLAN_VERSION, arrange, label, matchMusic, sequence } from '../montage/plan.ts';
import { type Services, currentDna, evidenceFrom, gatherEvidence, latestEvidence, saveEvidence } from './analysis.ts';
import { renderExport } from './clips.ts';
import { trackFile, videoFile } from './files.ts';

/** After a track arrives: check it is audio and measure it. It never leaves this machine. */
export async function prepareTrack(db: Db, creatorId: string, id: string, signal: AbortSignal): Promise<void> {
  try {
    const p = await probe(trackFile(id));
    if (!p.hasAudio) throw new MediaError('This file has no sound.');
    const a = await analyseTrack(trackFile(id), signal);
    await db.asCreator(creatorId, (q) => q("update tracks set status = 'ready', duration_s = $2, analysis = $3::jsonb, error = null where id = $1", [id, p.duration, J(a)]));
  } catch (e) {
    if (signal.aborted) return;
    if (!(e instanceof MediaError)) console.error(e);
    await db.asCreator(creatorId, (q) => q("update tracks set status = 'rejected', error = $2 where id = $1", [id, e instanceof MediaError ? e.message.slice(0, 300) : 'This track could not be read.']));
  }
}

export async function generateMontage(s: Services, creatorId: string, id: string, signal: AbortSignal): Promise<void> {
  const { db, ai, embed } = s;
  const mine = <T>(work: (q: Query) => Promise<T>) => db.asCreator(creatorId, work);
  const before = { ...ai.usage };
  let last = '';
  const stage = async (t: string) => { if (t !== last) await mine((q) => q('update montages set stage = $2 where id = $1', [id, (last = t)])); };
  try {
    const [m] = await mine((q) => q("update montages set status = 'running', error = null where id = $1 returning *", [id]));
    if (!m) return;
    if (!ai.ready) throw new AiError('AI is not set up (see Settings), so no montage was made.');
    const brief = m.brief as Brief;
    const videos = await mine((q) => q('select v.* from montage_videos m join videos v on v.id = m.video_id where m.montage_id = $1 order by m.position', [id]));
    const footage: Footage[] = [], notes: string[] = [], categories = new Set<string>();
    for (const [n, v] of videos.entries()) {
      const prefix = `Video ${n + 1} of ${videos.length}`;
      let [f] = await mine((q) => q('select * from footage where video_id = $1 and version = $2', [v.id, FOOTAGE_VERSION]));
      if (!f) {
        const stored = await mine((q) => latestEvidence(q, v.id));
        const e: Evidence = stored ? evidenceFrom(stored) : await gatherEvidence(s, v, (t, share) => stage(`${prefix}: ${t.toLowerCase()}${share ? ` ${Math.round(share * 100)}%` : ''}`), signal);
        if (!stored) await mine((q) => saveEvidence(q, v.id, e));
        await stage(`${prefix}: measuring the picture`);
        const { segments, quality } = segmentsOf(e, await looks(videoFile(v.id, 'source'), signal));
        await stage(`${prefix}: logging footage`);
        const labelled = await label(ai, segments, signal);
        [f] = await mine((q) => q('insert into footage (creator_id, video_id, version, segments, quality) values (current_creator(), $1, $2, $3::jsonb, $4::jsonb) on conflict (video_id, version) do update set segments = excluded.segments returning *', [v.id, FOOTAGE_VERSION, J(labelled), J(quality)]));
      }
      footage.push({ video: v.id, title: v.title, width: v.width, height: v.height, segments: f!.segments });
      if (!f!.segments.length) notes.push(`"${v.title}" had nothing long enough to use.`);
      (await mine((q) => currentDna(q, v.id)))?.categories.forEach((c: any) => categories.add(c.id));
    }
    if (!footage.some((f) => f.segments.length)) throw new AiError('There is no usable footage in these videos.');

    await stage('Planning');
    const prefs = inForce(await mine((q) => listPreferences(q))).filter((p) => ['montage_style', 'music_mood', 'transition', 'caption_style'].includes(p.dimension));
    const best = footage.flatMap((f) => f.segments).sort((a, b) => (b.interest ?? 0) - (a.interest ?? 0)).slice(0, 8);
    const ideas = await playbook.search(db.service, embed, { text: `montage ${brief.style} ${brief.wish} ${best.map((x) => x.note || x.text).join('. ')}`.slice(0, 800), categories: [...categories], platform: brief.platform, limit: 5 });
    const plans = await sequence(ai, footage, brief, prefs.map((p) => `- ${p.direction}s ${p.value.replaceAll('_', ' ')} (${p.dimension.replaceAll('_', ' ')}, ${p.kind === 'explicit' ? 'said so' : 'seen in past exports'})`).join('\n'), ideas.entries.map((e) => `- ${e.title}: ${e.description}`).join('\n'), signal);

    await stage('Matching music and timing');
    const tracks = (await mine((q) => q("select * from tracks where status = 'ready'"))) as unknown as MusicTrack[];
    const usable = tracks.filter((t) => !whyNotTrack(t, brief));
    if (!usable.length) notes.push(tracks.length ? 'None of your tracks is cleared for this platform and use, so the montage has no music.' : 'You have no music yet, so the montage has none. Each version says what would suit it.');
    const taken = new Set<string>();
    const versions = plans.map((p) => {
      const matches = matchMusic(p.music, tracks, brief, brief.duration);
      // A different track per version when it suits nearly as well.
      const choice = matches.find((x) => !taken.has(x.track.id) && x.score >= matches[0].score - 15) ?? matches[0] ?? null;
      if (choice) taken.add(choice.track.id);
      return { p, choice, ...arrange(p, footage, brief, choice?.track ?? null) };
    }).filter((v) => v.timeline.items.length >= 2);
    if (!versions.length) throw new AiError('The footage did not add up to a montage. Try more videos or a shorter length.');
    await mine(async (q) => {
      await q('delete from montage_versions where montage_id = $1', [id]);
      for (const [i, v] of versions.entries()) {
        const explanation = {
          why: v.p.why, differs: v.p.differs, notes: v.notes, checks: v.checks,
          music: { wants: v.p.music, chosen: v.choice ? { track: v.choice.track.id, reasons: v.choice.reasons } : null },
          sequence: v.timeline.items.map((x) => ({ id: x.id, role: x.role, why: x.why })),
          influences: [...ideas.entries.map((e) => ({ source: 'global', ref: `${e.id}@${e.version}`, what: e.title })), ...prefs.map((p) => ({ source: 'personal', ref: p.id, what: `${p.direction} ${p.value.replaceAll('_', ' ')}` }))],
        };
        await q('insert into montage_versions (creator_id, montage_id, label, structure, proposed, timeline, explanation, versions, created_at) values (current_creator(), $1, $2, $3, $4::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, clock_timestamp())',
          [id, `${'ABC'[i]}: ${v.p.name || (STRUCTURES as Record<string, string>)[v.p.structure]}`.slice(0, 80), v.p.structure, J(v.timeline), J(explanation), J({ plan: PLAN_VERSION, footage: FOOTAGE_VERSION, pipeline: PIPELINE_VERSION, models: ai.models })]);
      }
      await q("update montages set status = 'done', stage = 'Done', notes = $2::jsonb, stats = $3::jsonb where id = $1", [id, J(notes), J({ requests: ai.usage.requests - before.requests, tokens: ai.usage.tokens - before.tokens })]);
    });
  } catch (e) {
    if (!signal.aborted && !(e instanceof AiError)) console.error(e);
    await mine((q) => q('update montages set status = $2, stage = $3, error = $4 where id = $1', [id, signal.aborted ? 'cancelled' : 'failed', signal.aborted ? 'Stopped' : 'Failed', signal.aborted ? null : e instanceof AiError ? e.message : 'Something went wrong while making this montage.']));
  }
}

/** What the creator changed, for learning. The proposal is the prediction; this is the decision. */
export function changesFrom(was: MontageTimeline, now: MontageTimeline) {
  const before = new Map(was.items.map((x) => [x.id, x])), after = new Map(now.items.map((x) => [x.id, x]));
  const kept = now.items.filter((x) => before.has(x.id)).map((x) => x.id), order = was.items.filter((x) => after.has(x.id)).map((x) => x.id);
  return {
    removed: was.items.filter((x) => !after.has(x.id)).map((x) => ({ role: x.role, position: was.items.indexOf(x) + 1 })),
    added: now.items.filter((x) => !before.has(x.id)).length,
    reordered: kept.some((id, i) => id !== order[i]),
    trimmed: now.items.filter((x) => { const b = before.get(x.id); return b && (Math.abs(b.in - x.in) > 0.1 || Math.abs(b.out - x.out) > 0.1); }).length,
    musicChanged: was.music?.track !== now.music?.track,
    transitionsChanged: J(was.items.map((x) => x.transition?.type)) !== J(now.items.map((x) => x.transition?.type)),
  };
}

export async function exportMontage(db: Db, creatorId: string, exportId: string, signal: AbortSignal): Promise<void> {
  const mine = <T>(work: (q: Query) => Promise<T>) => db.asCreator(creatorId, work);
  const [x] = await mine((q) => q("update exports e set status = 'running' from montage_versions v where e.id = $1 and v.id = e.version_id returning e.settings, v.id as version_id, v.structure, v.proposed", [exportId]));
  if (!x) return;
  const t = x.settings.timeline as MontageTimeline;
  await renderExport(mine, exportId, signal, async () => {
    const ids = [...new Set(t.items.map((i) => i.video))];
    const info = new Map((await mine((q) => q('select id, audio_codec from videos where id = any($1::uuid[])', [ids]))).map((v) => [v.id, v as Row]));
    const words: Record<string, Evidence['words']> = {};
    for (const id of ids) { const e = await mine((q) => latestEvidence(q, id)); if (e) words[id] = evidenceFrom(e).words; }
    const spoken = montageWords(t.items, words, t.captions.fixes);
    return {
      aspect: t.aspect, height: x.settings.side, fps: x.settings.fps,
      segments: t.items.map((i) => ({ file: videoFile(i.video, 'source'), hasAudio: Boolean(info.get(i.video)?.audio_codec) && i.volume > 0, in: i.in, out: i.out, focus: i.focus, fit: i.fit, volume: i.volume, transition: i.transition })),
      captions: t.captions.style === 'none' || !spoken.length ? null : { ...t.captions, words: spoken },
      texts: t.texts.filter((y) => y.text.trim()),
      music: t.music ? { ...t.music, file: trackFile(t.music.track) } : null,
    };
  }, async (q) => {
    const [track] = t.music ? await q('select moods from tracks where id = $1', [t.music.track]) : [];
    const types = t.items.map((i) => i.transition?.type).filter(Boolean) as string[];
    const usual = [...Map.groupBy(types, (y) => y)].sort((a, b) => b[1].length - a[1].length)[0]?.[0] ?? 'cut';
    await q("insert into feedback_events (creator_id, type, version_id, payload) values (current_creator(), 'montage.exported', $1, $2::jsonb)", [x.version_id, J({ montage_style: x.structure, music_mood: track?.moods[0] ?? null, transition: usual, changes: changesFrom(x.proposed, t) })]);
  });
}
