import type { Ai, Ask } from '../../src/ai/provider.ts';
import { problem } from '../../src/ai/schema.ts';
import framework from '../../knowledge/framework.json' with { type: 'json' };
import { spoken } from './footage.ts';

/** Ids in the order they were listed to the model. */
export const listed = (a: Ask) => [...String(a.user).matchAll(/^\[(\S+)\] \S+ (speech|picture)/gm)].map((m) => ({ id: m[1], kind: m[2] }));
export const plan = (sequence: { id: string; role: string }[], over: Record<string, unknown> = {}) => ({ name: 'The rescue', structure: 'story_driven', sequence: sequence.map((x) => ({ ...x, why: 'It fits.' })), music: { mood: 'emotional', energy: 50, bpm_min: 80, bpm_max: 130, genre: 'piano', why: 'Calm.' }, transition: 'fade', caption_style: 'clean', hook_text: 'Four hours', why: 'Builds to the turn.', differs: 'Slower.', ...over });

export const judgement = (over: Record<string, unknown> = {}, score = 82) => ({
  first: 'L1', last: 'L4', needs_missing_context: false, missing_context: null, context_id: null, only_loud: false, only_controversy: false,
  scores: Object.fromEntries(framework.categories.map((c) => [c.id, { score, reason: 'It opens on a deadline.', evidence: c.id === 'av_appeal' ? ['F1'] : ['L1'] }])),
  interest: 80, moment_type: framework.momentTypes[0].id, hook_type: framework.hookTypes[0], structure: framework.structures[0],
  why_selected: 'A full story with a turn.', why_shareable: 'The kindness is easy to retell.', why_hook: 'It opens on a deadline.',
  weaknesses: ['The setup takes a while.'], improvements: [{ action: 'trim', what: 'Start on the deadline.', at: 'L1' }], hook_text: 'Four hours to save it', title: 'Four hours to save a bakery',
  captions: { style: 'arcade', emphasis: ['bread'], why: 'Short lines.' }, ...over,
});

/** Stands in for the AI service. Answers are fixed, checked against the same schema, and `asked` keeps what was sent. */
export function fakeAi(answers: Partial<Record<string, (a: Ask) => unknown>> = {}): Ai & { asked: Ask[] } {
  const asked: Ask[] = [];
  const usual: Record<string, (a: Ask) => unknown> = {
    content_dna: () => ({ categories: [{ id: 'storytime', percent: 70 }, { id: 'business', percent: 30 }], format: 'talking_head', tone: ['warm'], themes: ['a bakery'], structure: 'One story.', speakers: 1, audience: null, audience_basis: null, evidence: ['L1', 'L2'], confidence: 'high' }),
    frames: (a) => ({ frames: /Tiles: (.*)/.exec((a.user as any)[0].text)![1].split(', ').map((id) => ({ id, visible: 'A white square on a coloured wall', people: 0, expression: null, text: null, position: 'left' })) }),
    candidates: () => ({ candidates: [{ first: 'L1', last: 'L4', type: framework.momentTypes[0].id, idea: 'A bakery is saved.', pull: 70 }] }),
    judgement: () => judgement(),
    footage: (a) => ({ segments: listed(a).map((x, i) => ({ n: Number(x.id), uses: [x.kind === 'speech' ? 'dialogue' : 'action', ...(i ? [] : ['opening'])], interest: 60, note: 'Useful.' })) }),
    montage: (a) => { const all = listed(a); return { versions: [plan(all.map((x, i) => ({ id: x.id, role: i === 0 ? 'opening' : i === all.length - 1 ? 'ending' : i === 3 ? 'peak' : 'build' }))), plan(all.filter((x) => x.kind === 'picture').map((x, i, v) => ({ id: x.id, role: i === 0 ? 'opening' : i === v.length - 1 ? 'ending' : 'build' })), { structure: 'energetic', name: 'All pictures' })] }; },
  };
  return {
    asked, ready: true, models: { text: 'test', vision: 'test', speech: 'test' }, usage: { requests: 0, tokens: 0 },
    async ask<T>(a: Ask) {
      asked.push(a);
      const make = answers[a.name] ?? usual[a.name] ?? (() => { throw new Error(`No answer for ${a.name}`); });
      const out = make(a);
      const wrong = problem(a.schema, out);
      if (wrong) throw new Error(`Test answer for ${a.name}: ${wrong}`);
      return out as T;
    },
    async transcribe() {
      const words = spoken();
      return { language: 'en', words, segments: [{ start: 0, end: 24, text: words.map((w) => w.word).join(' '), avg_logprob: -0.2, no_speech_prob: 0.01, compression_ratio: 1.2 }] };
    },
  };
}
