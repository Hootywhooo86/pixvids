import type { Query } from '../db/index.ts';
import { lengthBucket } from '../engine/score.ts';
import type { Sample } from './evaluate.ts';
import { type Outcome, type Post, outcomeOf } from './outcomes.ts';

export interface Published extends Post { creator_id: string; title: string | null; url: string | null; category: string | null; moment_id: string | null; base_score: number | null; scores: Record<string, { score: number | null }> | null; features: Record<string, string> | null; version: string | null; followers_at_publish: number | null; outcome: Outcome }

/** Published posts with their numbers and results. Whose posts depends on `q`: a creator's query only sees their own. */
export async function published(q: Query, creators?: string[]): Promise<Published[]> {
  const rows = await q(
    `select p.*, coalesce(c.title, m.body ->> 'title') as title, m.base_score::float8 as base_score, m.scores, m.features, r.versions ->> 'framework' as version,
            coalesce((select jsonb_agg(to_jsonb(s) order by s.captured_at) from performance_snapshots s where s.publication_id = p.id), '[]') as snapshots
       from publications p left join clips c on c.id = p.clip_id left join moments m on m.id = p.moment_id left join analysis_runs r on r.id = m.run_id
      where $1::uuid[] is null or p.creator_id = any($1::uuid[]) order by p.published_at desc`, [creators ?? null]);
  const by = Map.groupBy(rows, (r) => r.creator_id);
  return rows.map((r) => ({ ...r, outcome: outcomeOf(r as Post, by.get(r.creator_id) as Post[]) }) as Published);
}

/** Only what was predicted by Pixvids and then really measured. */
export const samplesFrom = (posts: Published[]): Sample[] =>
  posts.filter((p) => p.outcome.score != null && p.base_score != null && p.scores).map((p) => ({
    creator: p.creator_id, outcome: p.outcome.score!, score: p.base_score!, scores: Object.fromEntries(Object.entries(p.scores!).map(([k, s]) => [k, s.score])),
    platform: p.platform, category: p.category ?? 'other', length: lengthBucket(p.duration_s), version: p.version ?? '?',
  }));
