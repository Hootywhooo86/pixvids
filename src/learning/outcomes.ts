// Turns published numbers into one comparable result per post.
import { mean, median, standing } from './stats.ts';

export interface Snapshot { captured_at: Date | string; views: number | null; avg_watch_s: number | null; completion_rate: number | null; rewatch_rate: number | null; shares: number | null; saves: number | null; comments: number | null; follows: number | null }
export interface Post { id: string; platform: string; published_at: Date | string; duration_s: number; snapshots: Snapshot[] }
export interface Outcome { status: 'measured' | 'too_early' | 'too_few_views' | 'no_baseline' | 'not_measured'; score: number | null; parts: Record<string, number>; reach: number | null; comparedWith: number; demonstrated: boolean; summary: string }

export const SETTINGS = { minViews: 100, minBaseline: 5, idealAgeH: 168, minAgeH: 72, maxAgeH: 24 * 28, weights: { retention: 0.4, shares: 0.25, saves: 0.15, follows: 0.12, comments: 0.08 } as Record<string, number> };

/** The snapshot nearest a week old, so an old post isn't compared with yesterday's. */
export function comparable(p: Post): Snapshot | null {
  const age = (s: Snapshot) => (+new Date(s.captured_at) - +new Date(p.published_at)) / 3.6e6;
  return p.snapshots.filter((s) => age(s) >= SETTINGS.minAgeH && age(s) <= SETTINGS.maxAgeH).sort((a, b) => Math.abs(age(a) - SETTINGS.idealAgeH) - Math.abs(age(b) - SETTINGS.idealAgeH))[0] ?? null;
}

function rates(p: Post, s: Snapshot): Record<string, number | null> {
  const per = (n: number | null) => (n == null || !s.views ? null : n / s.views);
  const kept = [s.completion_rate, s.avg_watch_s == null ? null : Math.min(1.5, s.avg_watch_s / p.duration_s)].filter((x): x is number => x != null);
  return { retention: kept.length ? mean(kept) + Math.min(0.5, s.rewatch_rate ?? 0) * 0.5 : null, shares: per(s.shares), saves: per(s.saves), follows: per(s.follows), comments: per(s.comments) };
}

/**
 * Each post against the same creator's others on the same platform. That takes out creator size and audience.
 * Views decide whether there is enough to go on, and are shown, but are not part of the score.
 */
export function outcomeOf(post: Post, all: Post[]): Outcome {
  const none = (status: Outcome['status'], summary: string): Outcome => ({ status, score: null, parts: {}, reach: null, comparedWith: 0, demonstrated: false, summary });
  if (!post.snapshots.length) return none('not_measured', 'No published numbers yet.');
  const mine = comparable(post);
  if (!mine) return none('too_early', 'Waiting for numbers from about a week after publishing.');
  if ((mine.views ?? 0) < SETTINGS.minViews) return none('too_few_views', `Fewer than ${SETTINGS.minViews} views: too few to read anything into.`);
  const peers = all.filter((p) => p.id !== post.id && p.platform === post.platform).map((p) => ({ p, s: comparable(p) })).filter((x): x is { p: Post; s: Snapshot } => (x.s?.views ?? 0) >= SETTINGS.minViews);
  const alike = peers.filter((x) => x.p.duration_s > post.duration_s / 1.6 && x.p.duration_s < post.duration_s * 1.6);
  const base = alike.length >= SETTINGS.minBaseline ? alike : peers;
  if (base.length < SETTINGS.minBaseline) return none('no_baseline', `Needs ${SETTINGS.minBaseline} other measured posts on this platform to compare with. There ${base.length === 1 ? 'is' : 'are'} ${base.length}.`);
  const own = rates(post, mine);
  const parts: Record<string, number> = {};
  for (const [k, v] of Object.entries(own)) {
    const others = base.map((x) => rates(x.p, x.s)[k]).filter((x): x is number => x != null);
    if (v != null && others.length >= SETTINGS.minBaseline) parts[k] = standing(v, others);
  }
  const reach = standing(mine.views!, base.map((x) => x.s.views!));
  if (parts.retention == null && Object.keys(parts).length < 2) return { ...none('not_measured', 'Only view counts so far. Add watch time, shares or saves: views alone are not a result.'), reach, comparedWith: base.length };
  const used = Object.keys(parts).reduce((s, k) => s + SETTINGS.weights[k], 0);
  const score = Object.entries(parts).reduce((s, [k, v]) => s + v * SETTINGS.weights[k], 0) / used;
  // "Demonstrated" is a high bar on purpose: people stayed and shared, and it travelled well past the usual.
  const demonstrated = score >= 0.8 && mine.views! >= 3 * median(base.map((x) => x.s.views!)) && base.length >= 8;
  return { status: 'measured', score: Math.round(score * 1000) / 1000, parts, reach, comparedWith: base.length, demonstrated, summary: `Did better than ${Math.round(score * 100)}% of ${base.length} comparable posts of yours, on how people watched and responded.${demonstrated ? ' It also reached at least three times your usual audience.' : ''}` };
}
