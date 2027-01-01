// Turns faces into one line to follow: who is likely talking, and where they are. No names, no recognition: people are only told apart by place.
import { FACES_PER_S, type Face } from '../media/faces.ts';
import { STEP } from '../media/signals.ts';

/** One person, in one shot, without a break. `cut`: it begins with a new shot. `points`: [time, middle of the face from 0 left to 1 right]. */
export interface Run { start: number; end: number; cut: boolean; points: [number, number][] }
interface Track { from: number; seen: Map<number, Face>; last: number; sure: number }

/** How long a face may be hidden and still be the same person, in pictures. */
const HIDDEN = FACES_PER_S * 1.6;
const WINDOW = Math.round(FACES_PER_S * 0.8);
/** What a change of person costs. Higher: calmer, and later to switch. */
const SWITCH = 1.1;
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const r3 = (n: number) => Math.round(n * 1000) / 1000;

function link(faces: Face[][], from: number, to: number): Track[] {
  const all: Track[] = [];
  for (let i = from; i < to; i++) {
    const free = all.filter((t) => i - t.last <= HIDDEN);
    const pairs = faces[i].flatMap((f) => free.map((t) => { const p = t.seen.get(t.last)!; return { f, t, d: Math.hypot(p.x - f.x, (p.y - f.y) * 0.6) / Math.max(p.w, f.w) / (1 + (i - t.last - 1) * 0.15), s: f.w / p.w }; })).filter((p) => p.d < 1.5 && p.s > 0.55 && p.s < 1.8).sort((a, b) => a.d - b.d);
    const used = new Set<unknown>();
    for (const { f, t } of pairs) if (!used.has(f) && !used.has(t)) { used.add(f).add(t); t.seen.set(i, f); t.last = i; t.sure += f.sure; }
    for (const f of faces[i]) if (!used.has(f)) all.push({ from: i, seen: new Map([[i, f]]), last: i, sure: f.sure });
  }
  // A face seen for a moment is a mistake more often than a person.
  return all.filter((t) => t.seen.size >= Math.min(FACES_PER_S, (to - from) * 0.5));
}

/** How much a mouth moves around a moment, while there is sound. */
function talk(t: Track, i: number, loud: (i: number) => boolean) {
  let sum = 0, n = 0;
  for (let k = i - WINDOW; k <= i + WINDOW; k++) { const m = t.seen.get(k)?.mouth; if (m != null && loud(k)) (sum += clamp(m, -0.1, 0.8)), n++; }
  return n >= 2 ? sum / n : 0;
}

/** `faces[i]` is at `start + i / FACES_PER_S`. `cuts`: times of shot changes. `levels`: loudness of the whole file. */
export function follow(faces: Face[][], start: number, cuts: number[], levels: number[]): Run[] {
  const runs: Run[] = [], time = (i: number) => start + i / FACES_PER_S;
  const quiet = [...levels.slice(Math.floor(start / STEP), Math.ceil(time(faces.length) / STEP))].sort((a, b) => a - b);
  const line = quiet.length ? quiet[Math.floor(quiet.length * 0.8)] - 14 : -Infinity;
  const loud = (i: number) => { const at = Math.round(time(i) / STEP); return !levels.length || Math.max(...levels.slice(Math.max(0, at - 1), at + 2), -99) > line; };
  const edges = [start, ...cuts.filter((c) => c > start + 0.05 && c < time(faces.length) - 0.05), time(faces.length)];
  for (let e = 0; e + 1 < edges.length; e++) {
    const a = Math.ceil((edges[e] - start) * FACES_PER_S - 0.01), b = Math.min(faces.length, Math.ceil((edges[e + 1] - start) * FACES_PER_S - 0.01));
    const people = link(faces, a, b);
    if (!people.length) continue;
    const size = (t: Track) => { const v = [...t.seen.values()].map((f) => f.w).sort((x, y) => x - y); return v[v.length >> 1]; };
    const big = Math.max(...people.map(size)), bonus = people.map((t) => 0.12 * Math.sqrt(size(t) / big));
    // The best line through everyone's scores, where each change of person has a price.
    let best = people.map(() => 0), came: number[][] = [];
    for (let i = a; i < b; i++) {
      const top = best.indexOf(Math.max(...best)), step: number[] = [];
      best = people.map((t, k) => {
        const stay = best[k] >= best[top] - SWITCH;
        step.push(stay ? k : top);
        const here = i >= t.from - HIDDEN && i <= t.last + HIDDEN;
        return (stay ? best[k] : best[top] - SWITCH) + (here ? bonus[k] + talk(t, i, loud) : -0.6);
      });
      came.push(step);
    }
    const who: number[] = [];
    for (let i = came.length - 1, k = best.indexOf(Math.max(...best)); i >= 0; i--) (who[i] = k), (k = came[i][k]);
    for (let i = 0; i < who.length; ) {
      let j = i;
      while (j < who.length && who[j] === who[i]) j++;
      const t = people[who[i]], seen = [...t.seen].filter(([n]) => n >= a + i && n < a + j).sort((x, y) => x[0] - y[0]);
      const points = (seen.length ? seen : [...t.seen].slice(0, 1)).map(([n, f]): [number, number] => [r3(time(n)), r3(f.x)]);
      runs.push({ start: r3(i ? time(a + i) : edges[e]), end: r3(j < who.length ? time(a + j) : edges[e + 1]), cut: !i && e > 0, points });
      i = j;
    }
  }
  return runs;
}
