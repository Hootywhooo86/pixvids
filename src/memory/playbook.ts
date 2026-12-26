import { config } from '../config.ts';
import type { Db, Query, Row } from '../db/index.ts';
import { J } from '../db/index.ts';
import { HttpError } from '../http/errors.ts';
import type { Embed } from './embed.ts';

export const COLLECTIONS = {
  hooks: 'Hook patterns', emotional_triggers: 'Emotional triggers', story_structures: 'Storytelling structures', humour: 'Humour and comedic timing',
  education: 'Educational structures', visual_storytelling: 'Visual storytelling', editing: 'Editing techniques', examples: 'Short-form examples',
  platform_research: 'Platform research', case_studies: 'Performance case studies',
} as const;

export interface Entry {
  id: string; version: number; collection: keyof typeof COLLECTIONS; pattern_class: string; title: string; description: string; example: string; annotation: string;
  categories: string[]; platforms: string[]; performance: Row | null; source_type: string; source_ref: string; source_date: string; rights: string;
  evidence_quality: string; confidence: number; status: string; created_at: string; created_by: string; reviewed_by: string | null; similarity?: number | null;
}
const COLUMNS = `id, version, collection, pattern_class, title, description, example, annotation, categories, platforms, performance, source_type, source_ref,
  source_date::text as source_date, rights, evidence_quality, confidence, status, created_at, created_by, reviewed_by`;
const passage = (e: Pick<Entry, 'title' | 'description' | 'annotation' | 'example' | 'pattern_class'>) => `${e.title}. ${e.description} ${e.annotation} ${e.example} (${e.pattern_class.replaceAll('_', ' ')})`;
const vec = (v: number[] | undefined | null) => (v ? `[${v.join(',')}]` : null);

export interface Search { text: string; categories?: string[]; platform?: string; collection?: string; limit?: number }

/**
 * By meaning first, with a lift for entries made for this category and for shared words.
 * Entries for other categories are left out entirely, so a makeup tutorial never gets podcast advice.
 */
export async function search(q: Query, embed: Embed, s: Search): Promise<{ entries: Entry[]; method: 'meaning' | 'words' }> {
  const [v] = (await embed([s.text], 'query')) ?? [];
  const entries = await q<Entry>(
    `select *, similarity::float8 as similarity from (
       select ${COLUMNS}, 1 - (embedding <=> $1::vector) as similarity,
              ts_rank(search, plainto_tsquery('english', $2)) as words, (categories && $3::text[])::int as fits
         from knowledge_entries
        where status = 'active' and (cardinality($3::text[]) = 0 or categories = '{}' or categories && $3::text[])
          and ($4::text is null or platforms = '{}' or $4 = any(platforms)) and ($5::text is null or collection = $5)
     ) e order by coalesce(similarity, 0) + 0.08 * fits + least(words, 0.1) desc, id limit $6`,
    [vec(v), s.text, s.categories ?? [], s.platform ?? null, s.collection ?? null, s.limit ?? 8],
  );
  return { entries, method: v ? 'meaning' : 'words' };
}

export async function add(db: Db, embed: Embed, e: Row, by: string, status: 'draft' | 'active' = 'draft'): Promise<Entry> {
  const [v] = (await embed([passage(e as Entry)], 'passage')) ?? [];
  try {
    return await db.tx(async (q) => {
      const [last] = await q('select max(version)::int as v from knowledge_entries where id = $1', [e.id]);
      if (status === 'active') await q("update knowledge_entries set status = 'retired' where id = $1 and status = 'active'", [e.id]);
      const [row] = await q<Entry>(
        `insert into knowledge_entries (id, version, collection, pattern_class, title, description, example, annotation, categories, platforms, performance,
           source_type, source_ref, source_date, rights, evidence_quality, confidence, status, created_by, reviewed_by, reviewed_at, embedding, embedding_model)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11::jsonb,$12,$13,$14::date,$15,$16,$17,$18,$19,$20,case when $20::text is null then null else now() end,$21::vector,$22) returning ${COLUMNS}`,
        [e.id, (last?.v ?? 0) + 1, e.collection, e.pattern_class, e.title, e.description, e.example ?? '', e.annotation, e.categories ?? [], e.platforms ?? [], e.performance ? J(e.performance) : null,
          e.source_type, e.source_ref, e.source_date, e.rights, e.evidence_quality, e.confidence, status, by, status === 'active' ? by : null, vec(v), v ? config.ai.embedding : null],
      );
      return row;
    });
  } catch (err) {
    throw explainRefusal(err);
  }
}

/** The database holds the honesty rules; this puts them in words. */
function explainRefusal(err: unknown): unknown {
  const m = String((err as Error).message);
  if (m.includes('figures_need_a_source')) return new HttpError(400, 'Performance figures need a real source: not an editorial entry, and marked documented or measured.');
  if (m.includes('case_studies_need_figures')) return new HttpError(400, 'A case study needs its performance figures.');
  if (m.includes('opinion_is_not_evidence')) return new HttpError(400, 'An editorial entry can only be untested or anecdotal.');
  if (/violates (check|not-null)|invalid input/.test(m)) return new HttpError(400, 'Fill in every field: source, rights and evidence quality are required.');
  return err;
}

export const versions = (db: Db, id: string) => db.service<Entry>(`select ${COLUMNS} from knowledge_entries where id = $1 order by version desc`, [id]);
export const listAll = (db: Db, collection: string | null, status: string | null) =>
  db.service<Entry>(`select ${COLUMNS} from knowledge_entries where ($1::text is null or collection = $1) and ($2::text is null or status = $2) order by collection, id, version desc`, [collection, status]);

/** Approving puts a version live and retires the one before it. */
export async function review(db: Db, id: string, version: number, decision: 'approve' | 'retire', by: string): Promise<Entry> {
  return db.tx(async (q) => {
    if (decision === 'approve') await q("update knowledge_entries set status = 'retired' where id = $1 and status = 'active' and version <> $2", [id, version]);
    const [row] = await q<Entry>(`update knowledge_entries set status = $3, reviewed_by = $4, reviewed_at = now() where id = $1 and version = $2 returning ${COLUMNS}`, [id, version, decision === 'approve' ? 'active' : 'retired', by]);
    if (!row) throw new HttpError(404, 'No such entry');
    return row;
  });
}

/** Erased only if no analysis ever used it; otherwise it can be retired, so old explanations still make sense. */
export async function remove(db: Db, id: string): Promise<void> {
  const [used] = await db.service("select 1 from run_knowledge where source = 'global' and split_part(ref, '@', 1) = $1 limit 1", [id]);
  if (used) throw new HttpError(409, 'An analysis has used this entry, so its history is kept. Retire it instead.');
  await db.service('delete from knowledge_entries where id = $1', [id]);
}
