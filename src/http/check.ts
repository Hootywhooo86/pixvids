import type { Query, Row } from '../db/index.ts';
import { HttpError } from './errors.ts';

export const bad = (m: string) => new HttpError(400, m);
export const str = (v: unknown, what: string, max = 200) => { if (typeof v !== 'string' || !v.trim() || v.length > max) throw bad(`${what} must be 1 to ${max} characters.`); return v.trim(); };
export const num = (v: unknown, what: string, lo: number, hi: number) => { if (typeof v !== 'number' || !(v >= lo && v <= hi)) throw bad(`${what} must be between ${lo} and ${hi}.`); return v; };
export const pick = <T extends string>(v: unknown, what: string, from: readonly T[]) => { if (!from.includes(v as T)) throw bad(`${what} must be one of: ${from.join(', ')}.`); return v as T; };


export const find = async (q: Query, table: 'videos' | 'moments' | 'clips' | 'analysis_runs' | 'exports' | 'publications' | 'tracks' | 'montages' | 'montage_versions', id: string, what: string): Promise<Row> => {
  const row = /^[0-9a-f-]{36}$/.test(id) ? (await q(`select * from ${table} where id = $1`, [id]))[0] : null;
  // Another creator's row is invisible to the query, so it looks exactly like one that doesn't exist.
  if (!row) throw new HttpError(404, `There is no such ${what}.`);
  return row;
};
