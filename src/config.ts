import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const env = process.env;
export const ROOT = fileURLToPath(new URL('..', import.meta.url));

export const config = {
  port: Number(env.PORT ?? 8148),
  host: env.HOST ?? '127.0.0.1',
  dataDir: resolve(env.PIXVIDS_DATA ?? `${ROOT}/data`),
  databaseUrl: env.DATABASE_URL ?? '',
  /** local: one creator, this computer only. family: 128bit accounts. */
  auth: (env.PIXVIDS_AUTH ?? 'local') as 'local' | 'family',
  /** 128bit account ids that may review the shared playbook. */
  admins: (env.PIXVIDS_ADMINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
  familyUrl: env.FAMILY_URL ?? 'https://wvflpwtaszpstmjpkrhu.supabase.co',
  familyKey: env.FAMILY_KEY ?? 'sb_publishable_dO8uP74cTV1tbuqESgxysw_323C7lWh',
  maxUploadBytes: Number(env.PIXVIDS_MAX_UPLOAD_GB ?? 8) * 1024 ** 3,
  ai: {
    baseUrl: env.AI_BASE_URL ?? 'https://api.groq.com/openai/v1',
    apiKey: env.AI_API_KEY ?? env.GROQ_API_KEY ?? '',
    text: env.AI_TEXT_MODEL ?? 'openai/gpt-oss-120b',
    vision: env.AI_VISION_MODEL ?? 'qwen/qwen3.8-27b',
    speech: env.AI_SPEECH_MODEL ?? 'whisper-large-v3-turbo',
    embedding: 'Xenova/bge-small-en-v1.5',
  },
  /** How much a run may look at. Raise these on a bigger AI plan. */
  budget: { frames: Number(env.PIXVIDS_MAX_FRAMES ?? 48), judged: Number(env.PIXVIDS_MAX_JUDGED ?? 8) },
  /** A shared pattern needs this many consenting creators. Lowering it weakens everyone's privacy. */
  minCreators: 20,
};
