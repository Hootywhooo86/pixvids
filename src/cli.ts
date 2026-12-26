// Shared-knowledge jobs, run by a person: npm run knowledge -- <command>
import { config } from './config.ts';
import { openDb } from './db/index.ts';
import { buildPatterns, decide, evaluateAll, propose, trainingRows } from './learning/global.ts';

const [command, id] = process.argv.slice(2);
const db = await openDb();
const by = process.env.USER ?? 'operator';
const commands: Record<string, () => Promise<unknown>> = {
  evaluate: async () => (await evaluateAll(db)).metrics,
  patterns: () => buildPatterns(db, config.minCreators),
  propose: () => propose(db),
  proposals: () => db.service('select id, created_at, base_version, candidate_version, evidence, status from change_proposals order by created_at desc'),
  approve: () => decide(db, id, true, by),
  reject: () => decide(db, id, false, by),
  dataset: async () => (await trainingRows(db)).map((r) => JSON.stringify(r)).join('\n'),
};
if (!commands[command]) console.log(`Commands: ${Object.keys(commands).join(', ')}. Stop the server first when using the local database.`);
else {
  const out = await commands[command]();
  console.log(typeof out === 'string' ? out : JSON.stringify(out ?? 'Done', null, 2));
}
await db.close();
