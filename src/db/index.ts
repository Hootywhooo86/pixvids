import { mkdir, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { ROOT, config } from '../config.ts';

export type Row = Record<string, any>;
export type Query = <T extends Row = Row>(sql: string, params?: unknown[]) => Promise<T[]>;

export interface Db {
  /** The server itself: jobs, sign-in, shared knowledge. Never hand it to a request on a creator's behalf. */
  service: Query;
  tx<T>(work: (q: Query) => Promise<T>): Promise<T>;
  /** One transaction in which Postgres shows and accepts only this creator's rows. */
  asCreator<T>(creatorId: string, work: (q: Query) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

/** jsonb parameters go in as text with ::jsonb, which both drivers treat alike. */
export const J = (value: unknown) => JSON.stringify(value);

async function restrict(q: Query, creatorId: string) {
  await q("select set_config('app.creator_id', $1, true)", [creatorId]);
  await q('set local role pixvids_creator');
}

async function openPglite(dir: string | null): Promise<Db> {
  const { PGlite } = await import('@electric-sql/pglite');
  const { vector } = await import('@electric-sql/pglite-pgvector');
  if (dir) await mkdir(dir, { recursive: true });
  const pg = await PGlite.create({ dataDir: dir ?? undefined, extensions: { vector } });
  const wrap = (c: { query: Function; exec: Function }): Query => async (sql, params) =>
    params ? (await c.query(sql, params)).rows : ((await c.exec(sql)).at(-1)?.rows ?? []);
  const tx: Db['tx'] = (work) => pg.transaction((t) => work(wrap(t as any))) as any;
  return {
    service: wrap(pg as any),
    tx,
    asCreator: (id, work) => tx(async (q) => (await restrict(q, id), work(q))),
    close: () => pg.close(),
  };
}

async function openPostgres(url: string): Promise<Db> {
  const { default: pg } = await import('pg');
  pg.types.setTypeParser(20, Number); // counts and byte sizes fit in a double
  const pool = new pg.Pool({ connectionString: url, max: 10 });
  const wrap = (c: { query: Function }): Query => async (sql, params) => {
    const r = await c.query(sql, params);
    return (Array.isArray(r) ? r.at(-1) : r).rows;
  };
  const tx: Db['tx'] = async (work) => {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const out = await work(wrap(client));
      await client.query('commit');
      return out;
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }
  };
  return {
    service: wrap(pool),
    tx,
    asCreator: (id, work) => tx(async (q) => (await restrict(q, id), work(q))),
    close: () => pool.end(),
  };
}

async function migrate(db: Db) {
  await db.service('create table if not exists schema_migrations (name text primary key, at timestamptz not null default now())');
  const done = new Set((await db.service('select name from schema_migrations')).map((r) => r.name));
  const dir = join(ROOT, 'db/migrations');
  for (const name of (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(name)) continue;
    const sql = await readFile(join(dir, name), 'utf8');
    await db.tx(async (q) => {
      await q(sql);
      await q('insert into schema_migrations (name) values ($1)', [name]);
    });
  }
}

/** memory: a throwaway database, for tests. */
export async function openDb(opts: { memory?: boolean } = {}): Promise<Db> {
  const db = !opts.memory && config.databaseUrl ? await openPostgres(config.databaseUrl) : await openPglite(opts.memory ? null : join(config.dataDir, 'db'));
  await migrate(db);
  return db;
}
