// Scoring is arithmetic on checked answers. No model has a say in it.
import type { Evidence } from '../analysis/evidence.ts';
import type { CategoryShare, Taxonomy } from '../dna/classify.ts';
import type { CategoryScore, Framework, Judgement, Level, Platform, Verdict } from './types.ts';

/** Framework weights, bent by the content mix and the platform, adding up to 1. */
export function weightsFor(f: Framework, taxonomy: Taxonomy, mix: CategoryShare[], platform: Platform): Record<string, number> {
  const raw = f.categories.map((c) => {
    const content = mix.reduce((s, m) => s + m.share * (taxonomy.categories.find((x) => x.id === m.id)?.emphasis[c.id] ?? 1), 0) || 1;
    return [c.id, c.weight * content * (platform.emphasis[c.id] ?? 1)] as const;
  });
  const total = raw.reduce((s, [, w]) => s + w, 0);
  return Object.fromEntries(raw.map(([id, w]) => [id, w / total]));
}

const clamp = (n: number, lo = 0, hi = 100) => Math.min(hi, Math.max(lo, n));

/** Keeps a category score only as far as its evidence goes. */
export function supported(f: Framework, j: Judgement, valid: Set<string>, weights: Record<string, number>): { scores: Record<string, CategoryScore>; missing: number; invented: number } {
  let missing = 0, invented = 0;
  const scores: Record<string, CategoryScore> = {};
  for (const c of f.categories) {
    const s = j.scores[c.id];
    const evidence = s.evidence.filter((id) => valid.has(id));
    invented += s.evidence.length - evidence.length;
    let score: number | null = clamp(Math.round(s.score));
    if (c.needs && !evidence.some((id) => c.needs!.includes(id[0]))) {
      // Nothing seen or heard supports it: not assessed, rather than zero.
      score = null;
    } else if (!evidence.length && score > f.unsupportedCap) {
      score = f.unsupportedCap;
      missing++;
    }
    scores[c.id] = { score, reason: s.reason, evidence, weight: Math.round(weights[c.id] * 1000) / 1000 };
  }
  return { scores, missing, invented };
}

export function weighted(scores: Record<string, { score: number | null }>, weights: Record<string, number>): number {
  let sum = 0, used = 0;
  for (const [id, s] of Object.entries(scores)) {
    if (s.score == null) continue;
    sum += s.score * weights[id];
    used += weights[id];
  }
  return used ? sum / used : 0;
}

export function gatesHit(f: Framework, j: Judgement, scores: Record<string, CategoryScore>, reactions: Set<string> = new Set()): Framework['gates'] {
  // Loud and nothing else, whatever the judge says: every reason to feel or be surprised is a sound level. A recognised laugh or applause is more than that.
  const felt = ['hook', 'emotion', 'unexpected'].flatMap((id) => scores[id]?.evidence ?? []);
  const flags: Record<string, boolean> = {
    missing_context: j.needs_missing_context,
    only_loud: j.only_loud || (felt.length > 0 && felt.every((id) => id[0] === 'A' && !reactions.has(id))),
    only_controversy: j.only_controversy,
  };
  return f.gates.filter((g) => (g.category ? (scores[g.category]?.score ?? 100) < g.below! : flags[g.id]));
}

export function overall(raw: number, gates: Framework['gates']): number {
  return Math.round(Math.min(raw, ...gates.map((g) => g.cap)) * 10) / 10;
}

export function confidenceOf(e: Evidence, start: number, end: number, x: { missing: number; invented: number; badQuotes: number; avWeight: number }): { value: number; level: 'low' | 'medium' | 'high'; reasons: string[] } {
  let v = 0.9;
  const reasons: string[] = [];
  const less = (by: number, why: string) => ((v -= by), reasons.push(why));
  const words = e.words.filter((w) => w.t0 >= start && w.t1 <= end).length;
  const frames = e.frames.filter((f) => f.t >= start && f.t <= end).length;
  if (!frames) less(0.15 + Math.min(0.25, x.avWeight), 'No frame inside this clip was looked at.');
  else if (frames < 3) less(0.05, 'Only a few frames inside this clip were looked at.');
  if (!words) less(0.15, 'There is no speech to go on.');
  else if ((e.coverage.speechConfidence ?? 0) < 0.7) less(0.2, 'The speech was hard to make out.');
  if (x.missing) less(Math.min(0.2, 0.05 * x.missing), `${x.missing} score${x.missing > 1 ? 's were' : ' was'} capped for lack of evidence.`);
  if (x.invented) less(Math.min(0.2, 0.04 * x.invented), 'Some of the evidence it pointed to did not exist and was ignored.');
  if (x.badQuotes) less(Math.min(0.2, 0.1 * x.badQuotes), 'It quoted words that are not in the video; those sentences were removed.');
  if (start < 1 || end > e.duration - 1) less(0.03, 'It sits at the edge of the video, so there is less context around it.');
  v = Math.round(clamp(v, 0.05, 0.95) * 100) / 100;
  return { value: v, level: v >= 0.75 ? 'high' : v >= 0.5 ? 'medium' : 'low', reasons };
}

/** Kinds of appeal, kept apart. Proven performance is not among them: only published numbers can show that. */
export function levelsOf(f: Framework, scores: Record<string, CategoryScore>, interest: number, score: number, gates: unknown[], confidence: string): Level[] {
  const s = (id: string) => scores[id]?.score ?? 0;
  const out: Level[] = [];
  if (interest >= f.levels.interesting) out.push('interesting');
  if (s('emotion') >= f.levels.emotionally_compelling) out.push('emotionally_compelling');
  if ((s('hook') + s('curiosity') + s('retention')) / 3 >= f.levels.highly_engaging) out.push('highly_engaging');
  if (score >= f.verdicts.strong && !gates.length && confidence !== 'low') out.push('viral_potential');
  return out;
}

export function verdictOf(f: Framework, score: number, gates: unknown[], confidence: string): Verdict {
  if (score >= f.verdicts.strong && !gates.length && confidence !== 'low') return 'strong';
  return score >= f.verdicts.promising ? 'promising' : 'not_recommended';
}

export const lengthBucket = (s: number) => (s < 15 ? 'under_15s' : s < 30 ? '15_to_30s' : s < 60 ? '30_to_60s' : 'over_60s');

/** The same scores under each platform's weights, less a little when the length doesn't suit it. */
export function platformFit(f: Framework, taxonomy: Taxonomy, mix: CategoryShare[], platforms: Platform[], scores: Record<string, CategoryScore>, length: number, gates: Framework['gates']) {
  return platforms.map((p) => {
    const [lo, hi] = p.length.ideal;
    const off = length > p.length.max ? 12 : length < p.length.min ? 8 : length < lo || length > hi ? 3 : 0;
    const note = off === 12 ? `Longer than the ${p.length.max}s target` : off === 8 ? `Shorter than the ${p.length.min}s target` : off ? `Works best at ${lo} to ${hi}s` : 'Length suits it';
    return { id: p.id, name: p.name, score: Math.max(0, Math.round((overall(weighted(scores, weightsFor(f, taxonomy, mix, p)), gates) - off) * 10) / 10), note };
  }).sort((a, b) => b.score - a.score);
}
