import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import framework from '../knowledge/framework.json' with { type: 'json' };
import { J, openDb } from '../src/db/index.ts';
import { CONSENT_POLICY, buildPatterns, consenting, decide, patternsFrom, propose, proposeWeights, trainingRows } from '../src/learning/global.ts';
import { evaluate } from '../src/learning/evaluate.ts';
import { outcomeOf } from '../src/learning/outcomes.ts';
import { embed } from '../src/memory/embed.ts';
import { type Decision, adjust, inForce, infer } from '../src/memory/personal.ts';
import * as playbook from '../src/memory/playbook.ts';
import { activeRules, seed } from '../src/memory/versions.ts';

const db = await openDb({ memory: true });
before(() => seed(db, embed));
after(() => db.close());
const creator = async () => (await db.service("insert into creators (display_name) values ('t') returning id"))[0].id as string;
const decision = (videoId: string, chosen: boolean, hook_type: string): Decision => ({ videoId, chosen, features: { hook_type } });

test('playbook search goes by meaning: a makeover finds transformations, not podcast tension', async (t) => {
  if (!(await embed(['x'], 'query'))) return t.skip('the search model is not downloaded');
  const { entries: hits, method } = await playbook.search(db.service, embed, { text: 'smoky eye makeup tutorial, bare face to finished look', categories: ['beauty_lifestyle'], platform: 'tiktok', limit: 5 });
  assert.equal(method, 'meaning');
  assert.ok(hits.slice(0, 2).some((h) => h.title === 'Before and after'), hits.map((h) => h.title).join(', '));
  assert.ok(!hits.some((h) => h.categories.length === 1 && h.categories[0] === 'podcast_interview'));
});
test('the playbook refuses figures without a source and case studies without figures', async () => {
  const e = { id: 'made-up', collection: 'case_studies', pattern_class: 'x', title: 'x', description: 'x', example: '', annotation: 'x', categories: [], platforms: [], performance: { views: 9e6 }, source_type: 'editorial', source_ref: 'x', source_date: '2026-01-01', rights: 'own', evidence_quality: 'untested', confidence: 0.5 } as any;
  await assert.rejects(playbook.add(db, embed, e, 'test'));
  await assert.rejects(playbook.add(db, embed, { ...e, performance: null }, 'test'));
  assert.equal((await db.service("select 1 from knowledge_entries where id = 'made-up'")).length, 0);
});
test('no first-edition entry claims results', async () => {
  assert.equal((await db.service("select count(*)::int as n from knowledge_entries where performance is not null or evidence_quality = 'measured'"))[0].n, 0);
});

test('one decision, or many on one video, is not a preference', () => {
  assert.deepEqual(infer([decision('a', true, 'question')], []), []);
  assert.deepEqual(infer(Array.from({ length: 12 }, (_, i) => decision('a', i % 2 === 0, i % 2 ? 'question' : 'confession')), []), []);
});
test('a steady habit across videos is, and what the creator says outranks it', () => {
  const [p] = infer(Array.from({ length: 24 }, (_, i) => decision(`v${i % 6}`, i % 2 === 0, i % 2 ? 'question' : 'confession')), []).filter((x) => x.direction === 'prefer');
  assert.equal(p.value, 'confession');
  const base = { status: 'active' as const, evidence: {}, dimension: 'hook_type' as const, strength: 1 };
  const all = [{ ...base, id: '1', kind: 'inferred' as const, value: 'confession', direction: 'prefer' as const }, { ...base, id: '2', kind: 'explicit' as const, value: 'confession', direction: 'avoid' as const }];
  assert.deepEqual(inForce(all).map((x) => x.id), ['2']);
  assert.ok(Math.abs(adjust({ hook_type: 'confession', structure: 's' }, Array.from({ length: 9 }, (_, i) => ({ ...all[1], id: String(i) })), 8).points) <= 8, 'taste is bounded');
});

const post = (id: string, views: number, watch: number, days = 7) => ({ id, platform: 'tiktok', duration_s: 30, published_at: new Date(0), snapshots: [{ captured_at: new Date(days * 864e5), views, avg_watch_s: watch, completion_rate: null, rewatch_rate: null, shares: views * watch / 1000, saves: null, comments: null, follows: null }] });
test('a result is about how people watched, not how many', () => {
  const peers = Array.from({ length: 8 }, (_, i) => post(`p${i}`, 1000, 10 + i));
  const viral = outcomeOf(post('x', 1e6, 5), peers), loved = outcomeOf(post('y', 900, 25), peers);
  assert.ok(viral.score! < 0.1 && viral.reach === 1 && !viral.demonstrated);
  assert.ok(loved.score! > 0.9 && !loved.demonstrated, 'loved by few is not a demonstrated hit');
  assert.equal(outcomeOf(post('z', 5000, 20, 1), peers).status, 'too_early');
  assert.equal(outcomeOf(post('z', 5000, 20), peers.slice(0, 2)).status, 'no_baseline');
});

test('patterns count creators, not posts, and hide small groups', () => {
  const row = (creator: string, outcome: number) => ({ creator, platform: 'tiktok', category: 'comedy', outcome, features: { hook_type: 'question' } });
  assert.deepEqual(patternsFrom(Array.from({ length: 500 }, () => row('one', 1)), 20), []);
  const [c] = patternsFrom([...Array.from({ length: 200 }, () => row('big', 1)), ...Array.from({ length: 19 }, (_, i) => row(`c${i}`, 0))], 20);
  assert.deepEqual([c.creators, c.samples, c.mean], [20, 219, 0.05]);
});
test('only a current yes counts as consent, and a no takes someone out of the next build', async () => {
  const [yes, no, old] = [await creator(), await creator(), await creator()];
  const say = (id: string, granted: boolean, v = CONSENT_POLICY) => db.service("insert into consents (creator_id, scope, granted, policy_version) values ($1, 'global_patterns', $2, $3)", [id, granted, v]);
  await say(yes, true); await say(no, true); await say(no, false); await say(old, true, '2020-01');
  assert.deepEqual(await consenting(db, 'global_patterns'), [yes]);
  assert.deepEqual(await consenting(db, 'training_dataset'), [], 'each use is asked for on its own');
  assert.deepEqual(await buildPatterns(db, 20), { creators: 1, cells: 0 });
  assert.deepEqual(await trainingRows(db), []);
});
test('creators cannot read each other, the evaluation tables or the proposals', async () => {
  const [a, b] = [await creator(), await creator()];
  await db.asCreator(a, (q) => q("insert into videos (creator_id, title, original_filename, bytes) values (current_creator(), 'mine', 'x', 1)"));
  assert.equal((await db.asCreator(b, (q) => q('select * from videos'))).length, 0);
  assert.equal((await db.asCreator(b, (q) => q("update videos set title = 'x' returning id"))).length, 0);
  await assert.rejects(db.asCreator(b, (q) => q("insert into videos (creator_id, title, original_filename, bytes) values ($1, 'planted', 'x', 1)", [a])));
  for (const t of ['evaluation_runs', 'change_proposals', 'sessions']) await assert.rejects(db.asCreator(b, (q) => q(`select * from ${t}`)), t);
});

/** Made-up results in which a good hook helps and a story hurts. */
const samples = (creators: number, each: number) => {
 let seed = 7;
 const random = () => (seed = (seed * 48271) % 2147483647) % 100;
 return Array.from({ length: creators * each }, (_, i) => {
  const hook = random(), story = random(), noise = random();
  return { creator: `c${i % creators}`, outcome: (hook - story + 100) / 200, score: noise, scores: Object.fromEntries(framework.categories.map((c) => [c.id, c.id === 'hook' ? hook : c.id === 'story' ? story : random()])), platform: 'tiktok', category: 'comedy', length: 'under_15s', version: '1' };
 });
};
test('accuracy is not claimed on a handful of posts', () => {
  assert.equal(evaluate(framework as any, samples(2, 5)).status, 'not_enough_data');
  const m = evaluate(framework as any, samples(20, 12));
  assert.equal(m.categories![0].id, 'hook');
});
test('weights move only on broad evidence, by a little, and wait for a person', async () => {
  assert.match((proposeWeights(framework as any, samples(3, 100)) as any).reason, /Needs/);
  const p = proposeWeights(framework as any, samples(24, 12)) as any;
  assert.ok(p.after > p.before, JSON.stringify(p));
  for (const c of framework.categories) assert.ok(Math.abs(p.weights[c.id] / c.weight - 1) <= 0.16, c.id);
  assert.ok('reason' in (await propose(db)), 'nothing to propose on an empty database');
  const before = (await activeRules(db)).framework.version;
  await db.service("insert into component_versions (kind, version, body, basis, status, parent_version) values ('framework', '99', $1::jsonb, 'measured', 'draft', $2)", [J({ ...framework, version: '99' }), before]);
  const [row] = await db.service("insert into change_proposals (kind, base_version, candidate_version, evidence) values ('framework', $1, '99', '{}') returning id", [before]);
  assert.equal((await activeRules(db)).framework.version, before, 'a draft changes nothing');
  await decide(db, row.id, true, 'tester');
  assert.equal((await activeRules(db)).framework.version, '99');
  assert.equal((await db.service("select status from component_versions where kind = 'framework' and version = $1", [before]))[0].status, 'retired', 'the old version is kept');
});
