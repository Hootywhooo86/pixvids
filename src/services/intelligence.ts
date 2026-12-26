// The Creator Intelligence page: what Pixvids has learned about one creator, and how it knows.
import type { Query } from '../db/index.ts';
import type { Framework } from '../engine/types.ts';
import { evaluate } from '../learning/evaluate.ts';
import { published, samplesFrom } from '../learning/samples.ts';
import { median } from '../learning/stats.ts';
import { RULES, history, inForce, listPreferences } from '../memory/personal.ts';

export async function intelligence(q: Query, f: Framework) {
  const prefs = await listPreferences(q);
  const { decisions, picks } = await history(q);
  const tally = (values: (string | undefined)[]) => [...Map.groupBy(values.filter(Boolean) as string[], (v) => v)].map(([value, g]) => ({ value, count: g.length })).sort((a, b) => b.count - a.count).slice(0, 6);
  const chosen = decisions.filter((d) => d.chosen);
  const clips = await q('select c.start_s, c.end_s, c.edit, m.start_s as ms, m.end_s as me from clips c left join moments m on m.id = c.moment_id');
  const moved = clips.filter((c) => c.ms != null && (Math.abs(c.start_s - c.ms) > 0.2 || Math.abs(c.end_s - c.me) > 0.2));
  const verdicts = await q(
    `select m.verdict, d.type, count(*)::int as n from moments m
       join lateral (select type from feedback_events f where f.moment_id = m.id and f.type like 'moment.%' order by id desc limit 1) d on true where d.type <> 'moment.cleared' group by 1, 2`);
  const reasons = await q("select payload ->> 'reason' as value from feedback_events where type = 'moment.rejected' and payload ->> 'reason' is not null");
  const posts = await published(q);
  const count = (v: string, t: string) => verdicts.find((x) => x.verdict === v && x.type === t)?.n ?? 0;
  const lengths = clips.map((c) => c.end_s - c.start_s);
  return {
    learned: { decisions: decisions.length, videos: new Set(decisions.map((d) => d.videoId)).size, needs: RULES },
    preferences: { explicit: prefs.filter((p) => p.kind === 'explicit'), inferred: prefs.filter((p) => p.kind === 'inferred' && p.status === 'active'), dismissed: prefs.filter((p) => p.status === 'dismissed'), inForce: inForce(prefs).map((p) => p.id) },
    habits: {
      categories: tally(chosen.map((d) => d.features.category)), patterns: tally(chosen.map((d) => d.features.moment_type)), hooks: tally(chosen.map((d) => d.features.hook_type)),
      captions: tally(picks.filter((p) => p.dimension === 'caption_style').map((p) => p.value)), shapes: tally(picks.filter((p) => p.dimension === 'aspect').map((p) => p.value)),
      rejections: tally(reasons.map((r) => r.value)),
      length: lengths.length ? { clips: lengths.length, typical: Math.round(median(lengths)), shortest: Math.round(Math.min(...lengths)), longest: Math.round(Math.max(...lengths)) } : null,
      boundaries: moved.length ? { clips: moved.length, start: Math.round(median(moved.map((c) => c.start_s - c.ms)) * 10) / 10, end: Math.round(median(moved.map((c) => c.end_s - c.me)) * 10) / 10 } : null,
    },
    // Agreement is about taste; accuracy is about results. They are different questions.
    agreement: (['strong', 'promising', 'not_recommended'] as const).map((v) => ({ verdict: v, chosen: count(v, 'moment.selected'), rejected: count(v, 'moment.rejected') })),
    accuracy: evaluate(f, samplesFrom(posts)),
    performance: posts.map((p) => ({ id: p.id, title: p.title, platform: p.platform, url: p.url, published_at: p.published_at, duration_s: p.duration_s, predicted: p.base_score, outcome: p.outcome, latest: p.snapshots.at(-1) ?? null, snapshots: p.snapshots.length })),
  };
}
