// Shared learning. Runs as the service, on consented rows only, and only ever writes totals.
import { createHash, randomBytes } from 'node:crypto';
import { type Db, J } from '../db/index.ts';
import type { Framework } from '../engine/types.ts';
import { frameworkVersion } from '../memory/versions.ts';
import { type Sample, evaluate, pairwise } from './evaluate.ts';
import { published, samplesFrom } from './samples.ts';
import { mean, spearman } from './stats.ts';

export const CONSENT_POLICY = '2026-12';
export type Scope = 'global_patterns' | 'training_dataset';

/** Creators whose latest answer is yes, under the current wording. */
export async function consenting(db: Db, scope: Scope): Promise<string[]> {
  return (await db.service(
    `select creator_id from (select distinct on (creator_id) creator_id, granted, policy_version from consents where scope = $1 order by creator_id, id desc) c where granted and policy_version = $2`, [scope, CONSENT_POLICY])).map((r) => r.creator_id);
}

export interface Cell { dimension: string; value: string; category: string; platform: string; creators: number; samples: number; mean: number; spread: number }
/** One vote per creator, however much they publish; cells with too few creators vanish. */
export function patternsFrom(rows: { creator: string; platform: string; category: string; outcome: number; features: Record<string, string> }[], minCreators: number): Cell[] {
  const cells = Map.groupBy(rows.flatMap((r) => Object.entries(r.features).filter(([, v]) => v).map(([dimension, value]) => ({ ...r, dimension, value }))), (r) => [r.dimension, r.value, r.category, r.platform].join('|'));
  return [...cells].flatMap(([key, g]) => {
    const votes = [...Map.groupBy(g, (r) => r.creator).values()].map((own) => mean(own.map((r) => r.outcome)));
    if (votes.length < minCreators) return [];
    const [dimension, value, category, platform] = key.split('|');
    const m = mean(votes);
    return [{ dimension, value, category, platform, creators: votes.length, samples: g.length, mean: Math.round(m * 100) / 100, spread: Math.round(Math.sqrt(mean(votes.map((v) => (v - m) ** 2))) * 100) / 100 }];
  });
}

/** A fresh build replaces the last, so whoever withdrew is gone from it. */
export async function buildPatterns(db: Db, minCreators: number): Promise<{ creators: number; cells: number }> {
  const who = await consenting(db, 'global_patterns');
  const posts = who.length ? await published(db.service, who) : [];
  const cells = patternsFrom(posts.filter((p) => p.outcome.score != null && p.features).map((p) => ({ creator: p.creator_id, platform: p.platform, category: p.category ?? 'other', outcome: p.outcome.score!, features: p.features! })), minCreators);
  await db.tx(async (q) => {
    await q('delete from pattern_builds');
    const [b] = await q('insert into pattern_builds (consenting_creators, min_creators) values ($1, $2) returning id', [who.length, minCreators]);
    for (const c of cells) await q('insert into global_patterns values ($1,$2,$3,$4,$5,$6,$7,$8,$9)', [b.id, c.dimension, c.value, c.category, c.platform, c.creators, c.samples, c.mean, c.spread]);
  });
  return { creators: who.length, cells: cells.length };
}

export const PROPOSAL = { minSamples: 200, minCreators: 20, maxStep: 0.15, minGain: 0.01 };

const score = (weights: Record<string, number>, s: Sample) => {
  let sum = 0, used = 0;
  for (const [k, w] of Object.entries(weights)) if (s.scores[k] != null) (sum += w * s.scores[k]!), (used += w);
  return used ? sum / used : 0;
};

/**
 * New weights, if the evidence is broad enough and they do better on creators they were not fitted to.
 * The answer is a draft for a person to read, or a reason why there is none.
 */
export function proposeWeights(f: Framework, samples: Sample[]): { weights: Record<string, number>; before: number; after: number; heldOut: number } | { reason: string } {
  const creators = [...new Set(samples.map((s) => s.creator))].sort();
  if (samples.length < PROPOSAL.minSamples || creators.length < PROPOSAL.minCreators) return { reason: `Needs ${PROPOSAL.minSamples} measured posts from ${PROPOSAL.minCreators} creators. There are ${samples.length} from ${creators.length}.` };
  const held = new Set(creators.filter((_, i) => i % 4 === 0));
  const fit = samples.filter((s) => !held.has(s.creator)), test = samples.filter((s) => held.has(s.creator));
  const strength = Object.fromEntries(f.categories.map((c) => {
    const r = [...Map.groupBy(fit.filter((s) => s.scores[c.id] != null), (s) => s.creator).values()].map((g) => spearman(g.map((s) => s.scores[c.id]!), g.map((s) => s.outcome))).filter((x): x is number => x != null);
    return [c.id, r.length ? mean(r) : null];
  }));
  const known = Object.values(strength).filter((x): x is number => x != null);
  if (!known.length) return { reason: 'No category varies enough to learn from.' };
  const usual = mean(known), top = Math.max(...known.map((x) => Math.abs(x - usual)), 1e-9);
  const old = Object.fromEntries(f.categories.map((c) => [c.id, c.weight]));
  const weights = Object.fromEntries(f.categories.map((c) => [c.id, Math.round(c.weight * (1 + (strength[c.id] == null ? 0 : ((strength[c.id]! - usual) / top) * PROPOSAL.maxStep)) * 100) / 100]));
  const accuracy = (w: Record<string, number>) => pairwise(test.map((s) => ({ ...s, score: score(w, s) }))).accuracy ?? 0;
  const before = accuracy(old), after = accuracy(weights);
  if (after - before < PROPOSAL.minGain) return { reason: `New weights did no better on creators they weren't fitted to (${before} before, ${after} after).` };
  return { weights, before, after, heldOut: test.length };
}

export async function evaluateAll(db: Db) {
  const [active] = await db.service("select version from component_versions where kind = 'framework' and status = 'active'");
  const f = await frameworkVersion(db, active.version);
  const samples = samplesFrom(await published(db.service, await consenting(db, 'global_patterns')));
  const metrics = evaluate(f, samples);
  await db.service('insert into evaluation_runs (framework_version, samples, creators, metrics) values ($1, $2, $3, $4::jsonb)', [f.version, metrics.samples, metrics.creators, J(metrics)]);
  return { f, samples: samples.filter((s) => s.version === f.version), metrics };
}

/** Saves a draft version beside the active one. It changes nothing until someone approves it. */
export async function propose(db: Db): Promise<{ id: string; version: string } | { reason: string }> {
  const { f, samples } = await evaluateAll(db);
  const p = proposeWeights(f, samples);
  if ('reason' in p) return p;
  return db.tx(async (q) => {
    const [n] = await q("select count(*)::int + 1 as v from component_versions where kind = 'framework'");
    const version = String(n.v);
    const body = { ...f, version, basis: 'measured', categories: f.categories.map((c) => ({ ...c, weight: p.weights[c.id] })) };
    await q("insert into component_versions (kind, version, body, basis, status, parent_version, notes) values ('framework', $1, $2::jsonb, 'measured', 'draft', $3, $4)", [version, J(body), f.version, `Pairwise accuracy on held-out creators: ${p.before} to ${p.after}`]);
    const [row] = await q("insert into change_proposals (kind, base_version, candidate_version, evidence) values ('framework', $1, $2, $3::jsonb) returning id", [f.version, version, J({ ...p, samples: samples.length })]);
    return { id: row.id, version };
  });
}

export async function decide(db: Db, id: string, approve: boolean, by: string): Promise<void> {
  await db.tx(async (q) => {
    const [p] = await q("update change_proposals set status = $2, decided_by = $3, decided_at = now() where id = $1 and status = 'proposed' returning *", [id, approve ? 'approved' : 'rejected', by]);
    if (!p) throw new Error('No open proposal with that id');
    if (approve) {
      await q("update component_versions set status = 'retired' where kind = $1 and status = 'active'", [p.kind]);
      await q("update component_versions set status = 'active', activated_at = now(), activated_by = $3 where kind = $1 and version = $2", [p.kind, p.candidate_version, by]);
    } else await q("update component_versions set status = 'retired' where kind = $1 and version = $2", [p.kind, p.candidate_version]);
  });
}

/** Rows for training a ranking model. No text, titles, times or ids; creators are renamed with a key that is thrown away. */
export async function trainingRows(db: Db) {
  const who = await consenting(db, 'training_dataset');
  if (!who.length) return [];
  const salt = randomBytes(32);
  const alias = (id: string) => createHash('sha256').update(salt).update(id).digest('hex').slice(0, 12);
  const posts = new Map((await published(db.service, who)).filter((p) => p.moment_id && p.outcome.score != null).map((p) => [p.moment_id, p.outcome]));
  const rows = await db.service(
    `select m.id, m.creator_id, m.scores, m.features, m.base_score::float8 as base_score, m.verdict, m.body ->> 'contentCategory' as category, r.platform, r.versions ->> 'framework' as framework,
            (select type from feedback_events f where f.moment_id = m.id and f.type like 'moment.%' order by f.id desc limit 1) as decision
       from moments m join analysis_runs r on r.id = m.run_id where m.creator_id = any($1::uuid[])`, [who]);
  return rows.map((m) => ({
    creator: alias(m.creator_id), split: parseInt(alias(m.creator_id).slice(0, 2), 16) < 51 ? 'test' : 'train',
    platform: m.platform, category: m.category, framework: m.framework, features: m.features, predicted: m.base_score, verdict: m.verdict,
    scores: Object.fromEntries(Object.entries<any>(m.scores).map(([k, s]) => [k, s.score])),
    chosen: m.decision === 'moment.selected' ? true : m.decision === 'moment.rejected' ? false : null,
    outcome: posts.get(m.id)?.score ?? null, outcomeParts: posts.get(m.id)?.parts ?? null,
  }));
}
