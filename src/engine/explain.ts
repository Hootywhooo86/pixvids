// Answers questions about a recommendation from what was recorded when it was made.
// No model is asked again, so an explanation can't drift from the decision.
import { clock } from '../analysis/evidence.ts';
import type { Framework } from './types.ts';

export interface StoredMoment { id: string; start_s: number; end_s: number; verdict: string; base_score: number; personal_adjustment: number; score: number; scores: Record<string, { score: number | null; reason: string; evidence: string[]; weight: number }>; body: any }
export interface Influence { source: string; ref: string; used_for: string; detail: string }

export function explain(f: Framework, m: StoredMoment, others: StoredMoment[], influences: Influence[], outcome: { status: string; summary: string } | null) {
  const name = (id: string) => f.categories.find((c) => c.id === id)?.name ?? id;
  const ranked = Object.entries(m.scores).filter(([, s]) => s.score != null).sort((a, b) => b[1].score! * b[1].weight - a[1].score! * a[1].weight);
  const line = ([id, s]: (typeof ranked)[number]) => ({ category: name(id), score: s.score!, share: Math.round(s.weight * 100), reason: s.reason });
  const better = others.filter((o) => o.id !== m.id && o.score > m.score).sort((a, b) => b.score - a.score).slice(0, 3);
  return {
    whySelected: { answer: m.body.why.selected, biggestContributions: ranked.slice(0, 3).map(line), heldBackBy: m.body.gates.map((g: any) => g.says) },
    whyShareable: { answer: m.body.why.shareable, score: m.scores.shareability.score, reason: m.scores.shareability.reason },
    whyHook: { answer: m.body.why.hook, score: m.scores.hook.score, reason: m.scores.hook.reason, suggested: m.body.hook.text },
    whatCouldGoWrong: { weaknesses: m.body.weaknesses, lowestScores: [...ranked].sort((a, b) => a[1].score! - b[1].score!).slice(0, 2).map(line), confidence: m.body.confidenceReasons ?? [] },
    whatToChange: m.body.improvements.map((x: any) => ({ ...x, at: x.t == null ? null : clock(x.t) })),
    betterMoments: {
      answer: better.length ? `${better.length} other moment${better.length > 1 ? 's' : ''} in this video scored higher.` : 'Nothing else that was judged in this video scored higher.',
      moments: better.map((o) => {
        const lead = Object.keys(o.scores).filter((k) => o.scores[k].score != null && m.scores[k]?.score != null).map((k) => [k, o.scores[k].score! - m.scores[k].score!] as const).sort((a, b) => b[1] - a[1])[0];
        return { id: o.id, title: o.body.title, at: clock(o.start_s), score: o.score, because: lead && lead[1] > 0 ? `${name(lead[0])} is ${lead[1]} points higher` : 'Higher overall' };
      }),
    },
    influences: influences.map((i) => ({ source: i.source, ref: i.ref, usedFor: i.used_for, what: i.detail })),
    score: { framework: m.base_score, yourPreferences: m.personal_adjustment, total: m.score, basis: f.basis === 'editorial' ? 'The weights are editorial judgement and have not been measured against results yet.' : 'The weights have been measured against published results.' },
    prediction: 'This is a prediction, not a result.',
    demonstrated: outcome ?? { status: 'not_measured', summary: 'No published numbers for this clip yet.' },
  };
}
