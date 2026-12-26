// One creator's taste. Explicit: they said so. Inferred: their decisions suggest it.
import { type Query, J } from '../db/index.ts';

export const DIMENSIONS = {
  hook_type: 'Hooks', structure: 'Story structures', moment_type: 'Kinds of moment', category: 'Content', length: 'Clip length', caption_style: 'Captions', aspect: 'Shape', edit: 'Edits', montage_style: 'Montage style', music_mood: 'Music', transition: 'Transitions',
} as const;
export type Dimension = keyof typeof DIMENSIONS;

export interface Preference { id: string; kind: 'explicit' | 'inferred'; dimension: Dimension; value: string; direction: 'prefer' | 'avoid'; strength: number; status: 'active' | 'dismissed'; evidence: any; updated_at?: string }

/** One final decision about one recommendation. */
export interface Decision { videoId: string; chosen: boolean; features: Partial<Record<Dimension, string>> }
/** Something the creator picked themselves, such as a caption style. For a montage, `videoId` is the project. */
export interface Pick { videoId: string; dimension: Dimension; value: string }

export const RULES = { minDecisions: 5, minVideos: 3, minLift: 0.15, prior: 4 };

/** Few decisions, or a habit no different from usual, give nothing: one choice is never a preference. */
export function infer(decisions: Decision[], picks: Pick[]): Omit<Preference, 'id' | 'status' | 'kind'>[] {
  const out: Omit<Preference, 'id' | 'status' | 'kind'>[] = [];
  const usual = decisions.length ? decisions.filter((d) => d.chosen).length / decisions.length : 0;
  const cells = new Map<string, Decision[]>();
  for (const d of decisions) for (const [k, v] of Object.entries(d.features)) if (v) cells.set(`${k}|${v}`, [...(cells.get(`${k}|${v}`) ?? []), d]);
  for (const [key, group] of cells) {
    const videos = new Set(group.map((d) => d.videoId)).size;
    if (group.length < RULES.minDecisions || videos < RULES.minVideos) continue;
    const chosen = group.filter((d) => d.chosen).length;
    // Pulled towards the creator's usual rate, so small groups move little.
    const lift = (chosen + RULES.prior * usual) / (group.length + RULES.prior) - usual;
    if (Math.abs(lift) < RULES.minLift) continue;
    const [dimension, value] = key.split('|') as [Dimension, string];
    out.push({ dimension, value, direction: lift > 0 ? 'prefer' : 'avoid', strength: Math.min(1, Math.round(Math.abs(lift) * 200) / 100), evidence: { chosen, rejected: group.length - chosen, videos, usualRate: Math.round(usual * 100) / 100 } });
  }
  // For things the creator sets, the question is how often they land on the same value.
  for (const dimension of new Set(picks.map((p) => p.dimension))) {
    const all = picks.filter((p) => p.dimension === dimension);
    for (const value of new Set(all.map((p) => p.value))) {
      const same = all.filter((p) => p.value === value);
      const videos = new Set(same.map((p) => p.videoId)).size;
      const share = same.length / all.length;
      if (same.length < RULES.minDecisions || videos < RULES.minVideos || share < 0.6) continue;
      out.push({ dimension, value, direction: 'prefer', strength: Math.round(share * 100) / 100, evidence: { picked: same.length, of: all.length, videos } });
    }
  }
  return out;
}

/** The last word on each recommendation, and the settings each clip ended up with. */
export async function history(q: Query): Promise<{ decisions: Decision[]; picks: Pick[] }> {
  const rows = await q(
    `select distinct on (f.moment_id) f.type, f.video_id, m.features, m.body ->> 'contentCategory' as category
       from feedback_events f join moments m on m.id = f.moment_id
      where f.type in ('moment.selected', 'moment.rejected', 'moment.cleared') order by f.moment_id, f.id desc`);
  const decisions = rows.filter((r) => r.type !== 'moment.cleared').map((r) => {
    const { caption_style: _suggested, ...features } = r.features;
    return { videoId: r.video_id, chosen: r.type === 'moment.selected', features: { ...features, category: r.category } };
  });
  // Only clips the creator worked on: untouched defaults say nothing about taste.
  const clips = await q(
    `select c.video_id, c.edit, c.start_s, c.end_s, bool_or(f.type = 'clip.captions_changed') as captions, bool_or(f.type = 'clip.edit_changed') as edited, bool_or(f.type = 'clip.bounds_changed') as moved
       from clips c join feedback_events f on f.clip_id = c.id group by c.id`);
  const picks: Pick[] = clips.flatMap((c) => [
    ...(c.captions && c.edit.captions ? [{ videoId: c.video_id, dimension: 'caption_style' as const, value: c.edit.captions.style }] : []),
    ...(c.edited ? [{ videoId: c.video_id, dimension: 'aspect' as const, value: c.edit.aspect }, ...(c.edit.tighten ? [{ videoId: c.video_id, dimension: 'edit' as const, value: 'cut_pauses' }] : [])] : []),
  ]).filter((p) => p.value);
  // For montages, what was finally exported counts, once per project.
  const montages = await q("select distinct on (v.montage_id) v.montage_id, f.payload from feedback_events f join montage_versions v on v.id = f.version_id where f.type = 'montage.exported' order by v.montage_id, f.id desc");
  for (const m of montages) for (const dimension of ['montage_style', 'music_mood', 'transition'] as const) if (m.payload[dimension]) picks.push({ videoId: m.montage_id, dimension, value: m.payload[dimension] });
  return { decisions, picks };
}

/** Works the inferred preferences out again from the whole history. What the creator dismissed stays dismissed. */
export async function relearn(q: Query): Promise<void> {
  const { decisions, picks } = await history(q);
  const found = infer(decisions, picks);
  await q("delete from preferences where kind = 'inferred' and status = 'active'");
  for (const p of found) {
    await q(`insert into preferences (creator_id, kind, dimension, value, direction, strength, evidence) values (current_creator(), 'inferred', $1, $2, $3, $4, $5::jsonb)
             on conflict (creator_id, kind, dimension, value) do nothing`, [p.dimension, p.value, p.direction, p.strength, J(p.evidence)]);
  }
}

export const listPreferences = (q: Query) => q<Preference>('select id, kind, dimension, value, direction, strength, status, evidence, updated_at from preferences order by kind, dimension, strength desc');

/** What applies: the creator's own settings, and inferred ones where they haven't said otherwise. */
export function inForce(all: Preference[]): Preference[] {
  const active = all.filter((p) => p.status === 'active');
  const said = active.filter((p) => p.kind === 'explicit');
  return [...said, ...active.filter((p) => p.kind === 'inferred' && !said.some((s) => s.dimension === p.dimension && (s.value === p.value || (s.direction === 'prefer' && p.direction === 'prefer'))))];
}

/** Points for or against one recommendation, never more than `max` either way, with the reasons. */
export function adjust(features: Partial<Record<string, string>>, prefs: Preference[], max: number): { points: number; reasons: { ref: string; detail: string; points: number }[] } {
  const reasons = prefs.filter((p) => features[p.dimension] === p.value && ['hook_type', 'structure', 'moment_type', 'category', 'length'].includes(p.dimension)).map((p) => {
    const points = Math.round((p.direction === 'prefer' ? 1 : -1) * p.strength * (p.kind === 'explicit' ? 5 : 3) * 10) / 10;
    return { ref: p.id, points, detail: `${p.kind === 'explicit' ? 'You said you' : 'You tend to'} ${p.direction} ${p.value.replaceAll('_', ' ')} (${DIMENSIONS[p.dimension].toLowerCase()})` };
  });
  const sum = reasons.reduce((s, r) => s + r.points, 0);
  return { points: Math.round(Math.max(-max, Math.min(max, sum)) * 10) / 10, reasons };
}
