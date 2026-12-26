import type { Db } from '../db/index.ts';
import type { Evidence } from '../analysis/evidence.ts';
import type { Dna, Taxonomy } from '../dna/classify.ts';
import type { Embed } from './embed.ts';
import { type Preference, inForce, listPreferences } from './personal.ts';
import { search } from './playbook.ts';

export interface Retrieved {
  guidance: string; style: string;
  prefs: Preference[];
  influences: { source: 'global' | 'personal'; ref: string; used_for: string; detail: string }[];
  method: string;
}

/** What both memories have to say about this video. Read in separate steps, kept in separate fields. */
export async function retrieve(db: Db, embed: Embed, creatorId: string, x: { evidence: Evidence; dna: Dna; taxonomy: Taxonomy; platformId: string }): Promise<Retrieved> {
  const { dna, taxonomy } = x;
  const names = dna.categories.map((c) => taxonomy.categories.find((t) => t.id === c.id)?.name).join(', ');
  const query = `${names}. ${dna.details.format.replaceAll('_', ' ')}. ${dna.details.structure} Themes: ${dna.details.themes.join(', ')}. ${x.evidence.frames.slice(0, 6).map((f) => f.visible).join('; ')}`.slice(0, 900);
  const { entries, method } = await search(db.service, embed, { text: query, categories: dna.categories.map((c) => c.id), platform: x.platformId, limit: 8 });
  const patterns = await db.service(
    `select p.* from global_patterns p join pattern_builds b on b.id = p.build_id and b.status = 'current'
      where p.platform = $1 and p.category = any($2::text[]) order by abs(p.mean_outcome - 0.5) desc limit 5`, [x.platformId, dna.categories.map((c) => c.id)]);
  const prefs = await db.asCreator(creatorId, async (q) => inForce(await listPreferences(q)));
  const style = prefs.filter((p) => ['hook_type', 'caption_style', 'length'].includes(p.dimension));
  return {
    guidance: [
      ...entries.map((e) => `- ${e.title}: ${e.description} (${e.evidence_quality === 'untested' ? 'untested idea' : e.evidence_quality})`),
      ...patterns.map((p) => `- Measured across ${p.creators} creators: ${p.value.replaceAll('_', ' ')} did ${p.mean_outcome > 0.5 ? 'better' : 'worse'} than their usual.`),
    ].join('\n'),
    style: style.map((p) => `- ${p.direction}s ${p.value.replaceAll('_', ' ')} (${p.kind === 'explicit' ? 'said so' : 'seen in past choices'})`).join('\n'),
    prefs, method,
    influences: [
      ...entries.map((e) => ({ source: 'global' as const, ref: `${e.id}@${e.version}`, used_for: 'finding moments', detail: e.title })),
      ...patterns.map((p) => ({ source: 'global' as const, ref: `pattern:${p.build_id}:${p.dimension}:${p.value}:${p.category}`, used_for: 'finding moments', detail: `${p.value.replaceAll('_', ' ')}, ${p.creators} creators` })),
      ...style.map((p) => ({ source: 'personal' as const, ref: p.id, used_for: 'hook, title and captions', detail: `${p.direction} ${p.value.replaceAll('_', ' ')}` })),
    ],
  };
}
