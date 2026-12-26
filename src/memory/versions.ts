import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT } from '../config.ts';
import { type Db, J } from '../db/index.ts';
import type { Taxonomy } from '../dna/classify.ts';
import type { Framework, Platforms } from '../engine/types.ts';
import type { Embed } from './embed.ts';
import { add } from './playbook.ts';

export interface Rules { framework: Framework; taxonomy: Taxonomy; platforms: Platforms }

/** First start only: later versions arrive through review, and a restart never undoes one. */
export async function seed(db: Db, embed: Embed) {
  const read = async (f: string) => JSON.parse(await readFile(join(ROOT, 'knowledge', f), 'utf8'));
  for (const kind of ['framework', 'taxonomy', 'platforms'] as const) {
    const body = await read(`${kind}.json`);
    const [have] = await db.service('select 1 from component_versions where kind = $1', [kind]);
    if (!have) await db.service("insert into component_versions (kind, version, body, basis, status, notes, activated_at, activated_by) values ($1,$2,$3::jsonb,$4,'active',$5,now(),'first edition')", [kind, body.version, J(body), body.basis, body.notes ?? '']);
  }
  const have = new Set((await db.service('select distinct id from knowledge_entries')).map((r) => r.id));
  const { entries } = await read('playbook.json');
  for (const e of entries) if (!have.has(e.id)) await add(db, embed, e, 'first edition', 'active');
}

export async function activeRules(db: Db): Promise<Rules> {
  const rows = await db.service("select kind, body from component_versions where status = 'active'");
  return Object.fromEntries(rows.map((r) => [r.kind, r.body])) as unknown as Rules;
}
export async function frameworkVersion(db: Db, version: string): Promise<Framework> {
  return (await db.service("select body from component_versions where kind = 'framework' and version = $1", [version]))[0].body;
}
