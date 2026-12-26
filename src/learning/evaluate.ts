// How good were the predictions? Compared within a creator, then averaged, so one large account can't decide it.
import type { Framework } from '../engine/types.ts';
import { mean, spearman } from './stats.ts';

export interface Sample { creator: string; outcome: number; score: number; scores: Record<string, number | null>; platform: string; category: string; length: string; version: string }
export const MIN_SAMPLES = 20;

function within(samples: Sample[], value: (s: Sample) => number | null): { correlation: number | null; n: number } {
  const groups = Map.groupBy(samples.filter((s) => value(s) != null), (s) => `${s.creator}|${s.platform}`);
  let sum = 0, n = 0;
  for (const g of groups.values()) {
    const r = spearman(g.map((s) => value(s)!), g.map((s) => s.outcome));
    if (r == null || g.length < 5) continue;
    sum += r * g.length;
    n += g.length;
  }
  return { correlation: n ? Math.round((sum / n) * 1000) / 1000 : null, n };
}

/** Of two posts by one creator, how often did the higher-scored one do better? A coin gets 0.5. */
export function pairwise(samples: Sample[]): { accuracy: number | null; pairs: number } {
  let right = 0, pairs = 0;
  for (const g of Map.groupBy(samples, (s) => `${s.creator}|${s.platform}`).values()) {
    for (let i = 0; i < g.length; i++) for (let j = i + 1; j < g.length; j++) {
      const d = (g[i].score - g[j].score) * (g[i].outcome - g[j].outcome);
      if (d === 0) continue;
      pairs++;
      if (d > 0) right++;
    }
  }
  return { accuracy: pairs ? Math.round((right / pairs) * 1000) / 1000 : null, pairs };
}

export function evaluate(f: Pick<Framework, 'categories'>, samples: Sample[]) {
  const enough = samples.length >= MIN_SAMPLES;
  const slice = (key: 'platform' | 'category' | 'length' | 'version') =>
    Object.fromEntries([...Map.groupBy(samples, (s) => s[key])].map(([k, g]) => [k, { samples: g.length, ...(g.length >= MIN_SAMPLES ? { correlation: within(g, (s) => s.score).correlation, pairwise: pairwise(g).accuracy } : { correlation: null, pairwise: null }) }]));
  return {
    status: enough ? 'measured' as const : 'not_enough_data' as const,
    samples: samples.length, needed: MIN_SAMPLES, creators: new Set(samples.map((s) => s.creator)).size,
    correlation: enough ? within(samples, (s) => s.score).correlation : null,
    pairwise: enough ? pairwise(samples) : null,
    calibration: enough ? [[0, 50], [50, 60], [60, 70], [70, 101]].map(([lo, hi]) => {
      const g = samples.filter((s) => s.score >= lo && s.score < hi);
      return { band: `${lo} to ${Math.min(hi, 100)}`, samples: g.length, averageOutcome: g.length ? Math.round(mean(g.map((s) => s.outcome)) * 100) / 100 : null };
    }) : null,
    categories: enough ? f.categories.map((c) => ({ id: c.id, name: c.name, ...within(samples, (s) => s.scores[c.id]) })).sort((a, b) => (b.correlation ?? -2) - (a.correlation ?? -2)) : null,
    by: { platform: slice('platform'), category: slice('category'), length: slice('length'), version: slice('version') },
    caveat: 'Only published clips have results, and creators tend to publish what was recommended, so this says little about moments that were passed over.',
  };
}
