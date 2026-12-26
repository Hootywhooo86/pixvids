const ranks = (v: number[]) => {
  const order = v.map((x, i) => [x, i] as const).sort((a, b) => a[0] - b[0]);
  const out = new Array<number>(v.length);
  for (let i = 0; i < order.length; ) {
    let j = i;
    while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++;
    for (let k = i; k <= j; k++) out[order[k][1]] = (i + j) / 2;
    i = j + 1;
  }
  return out;
};
export const mean = (v: number[]) => v.reduce((a, b) => a + b, 0) / v.length;
export const median = (v: number[]) => { const s = [...v].sort((a, b) => a - b); return s.length % 2 ? s[s.length >> 1] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2; };

/** Rank correlation, or null when one side never varies. */
export function spearman(a: number[], b: number[]): number | null {
  if (a.length < 3) return null;
  const x = ranks(a), y = ranks(b), mx = mean(x), my = mean(y);
  let xy = 0, xx = 0, yy = 0;
  x.forEach((v, i) => ((xy += (v - mx) * (y[i] - my)), (xx += (v - mx) ** 2), (yy += (y[i] - my) ** 2)));
  return xx && yy ? xy / Math.sqrt(xx * yy) : null;
}
/** Where `x` stands among `others`: 0 lowest, 1 highest. */
export const standing = (x: number, others: number[]) => others.reduce((s, o) => s + (o < x ? 1 : o === x ? 0.5 : 0), 0) / others.length;
