import { join } from 'node:path';
import { config } from '../config.ts';

type Extract = (texts: string[], o: { pooling: 'cls'; normalize: boolean }) => Promise<{ tolist(): number[][] }>;
let model: Promise<Extract> | null = null;
let absent = false; // the phone app comes without the model's runner

/** Runs on this machine: text never leaves it. The model (about 35 MB) downloads once. */
export type Embed = (texts: string[], as: 'query' | 'passage') => Promise<number[][] | null>;
export const embed: Embed = async (texts, as) => {
  if (absent) return null;
  try {
    model ??= (async () => {
      const { env, pipeline } = await import('@huggingface/transformers');
      env.cacheDir = join(config.dataDir, 'models');
      return (await pipeline('feature-extraction', config.ai.embedding, { dtype: 'q8' })) as unknown as Extract;
    })();
    const run = await model;
    const input = as === 'query' ? texts.map((t) => `Represent this sentence for searching relevant passages: ${t}`) : texts;
    return (await run(input, { pooling: 'cls', normalize: true })).tolist();
  } catch (e) {
    model = null;
    absent = (e as NodeJS.ErrnoException).code === 'ERR_MODULE_NOT_FOUND';
    console.warn('Search by meaning is off, using words instead:', (e as Error).message);
    return null;
  }
};
