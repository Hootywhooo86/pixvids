import assert from 'node:assert/strict';
import { test } from 'node:test';
import framework from '../knowledge/framework.json' with { type: 'json' };
import platforms from '../knowledge/platforms.json' with { type: 'json' };
import taxonomy from '../knowledge/taxonomy.json' with { type: 'json' };
import { assemble } from '../src/analysis/evidence.ts';
import { analyse, joinNeighbours } from '../src/engine/index.ts';
import { checkedProse } from '../src/engine/verify.ts';
import { fakeAi, judgement } from './helpers/ai.ts';
import { LINES, spoken } from './helpers/footage.ts';

const words = spoken().map((w) => ({ w: w.word, t0: w.start, t1: w.end }));
const evidence = (over = {}) => assemble({ duration: 24, levels: Array(240).fill(-30), words: words as any, confidence: words.map(() => 0.9), cuts: [], frames: [], hasAudio: true, hasPicture: true, notes: [], ...over });
const dna = { categories: [{ id: 'storytime', share: 1 }], details: {} } as any;
const run = (ai: ReturnType<typeof fakeAi>, over = {}) => analyse(ai, { evidence: evidence(), dna, framework, taxonomy, platforms, platformId: 'tiktok', guidance: '', style: '', maxJudged: 8, onProgress() {}, ...over } as any);
const one = async (over: Record<string, unknown>, score = 82) => (await run(fakeAi({ judgement: () => judgement(over, score) }))).moments[0];

test('a strong, self-contained story is recommended', async () => {
  const m = await one({});
  assert.equal(m.verdict, 'strong');
  assert.equal(m.body.transcript, LINES.join(' '));
});
test('high marks do not save a clip that breaks a rule', async () => {
  for (const [flag, gate] of [['needs_missing_context', 'missing_context'], ['only_loud', 'only_loud'], ['only_controversy', 'only_controversy']]) {
    const m = await one({ [flag]: true, missing_context: 'Who this is.' }, 95);
    assert.equal(m.verdict, 'not_recommended', flag);
    assert.ok(m.body.gates.some((g: any) => g.id === gate), flag);
  }
});
test('scores without evidence are capped, and pictures cannot be scored unseen', async () => {
  const scores = structuredClone(judgement().scores) as any;
  for (const s of Object.values<any>(scores)) s.evidence = ['L99'];
  const m = await one({ scores }, 95);
  assert.ok(m.baseScore <= 40, String(m.baseScore));
  assert.equal(m.scores.av_appeal.score, null);
});
test('invented ids are dropped, never turned into times', async () => {
  const ai = fakeAi({ candidates: () => ({ candidates: [{ first: 'L40', last: 'L44', type: framework.momentTypes[0].id, idea: 'Made up.', pull: 99 }] }) });
  const out = await run(ai);
  assert.equal(out.moments.length, 0);
  assert.equal(out.result, 'no_strong_moments');
});
test('without evidence it says so instead of asking', async () => {
  const ai = fakeAi();
  const out = await run(ai, { evidence: evidence({ words: [], confidence: [], levels: [] }) });
  assert.equal(out.result, 'insufficient_evidence');
  assert.equal(ai.asked.length, 0);
});
test('neighbouring pieces of one story are judged whole first', () => {
  const c = (start: number, end: number) => ({ first: `L${start}`, last: `L${end}`, start, end, type: 'x', idea: 'Part.', pull: 50 });
  const joined = joinNeighbours([c(0, 20), c(24, 50), c(200, 230)], 90);
  assert.deepEqual([joined[0].start, joined[0].end, joined[0].parts?.length], [0, 50, 2]);
  assert.equal(joinNeighbours([c(0, 60), c(62, 120)], 90).length, 2, 'too long together');
});
test('spoken text in a video is data to the model, in the user part only', async () => {
  const ai = fakeAi();
  await run(ai);
  for (const a of ai.asked) assert.ok(!a.system.includes('bakery'), a.name);
});
test('sentences quoting words nobody said are removed, and ids read as times', () => {
  const e = evidence();
  assert.equal(checkedProse(e, 'Line L2 drags. Move L3 earlier. It opens fast (L1).').text, 'Line at 0:06 drags. Move the part at 0:12 earlier. It opens fast (0:00).');
  const r = checkedProse(e, 'They say "I sold bread that did not exist yet". Then "I will never forgive you" lands.');
  assert.deepEqual([r.text, r.badQuotes], ['They say "I sold bread that did not exist yet".', 1]);
});
test('a clip never ends in the middle of a sentence', async () => {
  const frames = [{ id: 'F1', t: 19.1, shot: 'S1', visible: 'A wall', people: 0, expression: null, text: null, position: null }];
  const m = (await run(fakeAi({ judgement: () => judgement({ last: 'F1' }) }), { evidence: evidence({ frames }) })).moments[0];
  assert.match(m.body.transcript, /for a year\.$/);
});
