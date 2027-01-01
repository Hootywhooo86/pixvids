import { SPEECH_HINT } from '../analysis/evidence.ts';
import { config } from '../config.ts';
import { type Schema, problem } from './schema.ts';

export type Part = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } };
export interface Ask {
  name: string;
  system: string;
  user: string | Part[];
  schema: Schema;
  vision?: boolean;
  effort?: 'low' | 'medium' | 'high';
  maxTokens?: number;
  signal?: AbortSignal;
}
export interface SpeechResult {
  language: string | null;
  words: { word: string; start: number; end: number }[];
  segments: { start: number; end: number; text: string; avg_logprob: number; no_speech_prob: number; compression_ratio: number }[];
}
/** What the rest of Pixvids knows about AI. Tests stand in for it. */
export interface Ai {
  ready: boolean;
  models: { text: string; vision: string; speech: string };
  usage: { requests: number; tokens: number };
  ask<T>(ask: Ask): Promise<T>;
  transcribe(audio: Buffer, signal?: AbortSignal): Promise<SpeechResult>;
}

/** Carries a sentence that can be shown as is. */
export class AiError extends Error {}

const MAX_WAIT_S = 90;
const wait = (s: number, signal?: AbortSignal) =>
  new Promise<void>((ok, no) => {
    const t = setTimeout(ok, s * 1000);
    signal?.addEventListener('abort', () => (clearTimeout(t), no(signal.reason)), { once: true });
  });

/** Any service that speaks the OpenAI-style API: set AI_BASE_URL and the model names. */
export function createAi(fetchImpl: typeof fetch = fetch): Ai {
  const { baseUrl, text, vision, speech } = config.ai;
  const usage = { requests: 0, tokens: 0 };

  async function call(path: string, body: () => string | FormData, headers: Record<string, string>, signal?: AbortSignal): Promise<any> {
    const { apiKey } = config.ai; // it can be added while running
    if (!apiKey) throw new AiError('AI is not set up: add an AI key in Settings.');
    for (let attempt = 0; ; attempt++) {
      let res: Response | null = null;
      try {
        res = await fetchImpl(`${baseUrl}${path}`, { method: 'POST', headers: { authorization: `Bearer ${apiKey}`, ...headers }, body: body(), signal });
      } catch (e) {
        if (signal?.aborted) throw e;
      }
      usage.requests++;
      if (res?.ok) return res.json();
      const status = res?.status ?? 0;
      const detail = res ? await res.text() : '';
      const retryAfter = Number(res?.headers.get('retry-after') ?? NaN);
      if (status === 429 && retryAfter > MAX_WAIT_S) {
        throw new AiError(`The AI plan's limit is used up. It frees up in about ${Math.ceil(retryAfter / 60)} minutes.`);
      }
      const again = status === 0 || status === 429 || status >= 500 || (status === 400 && detail.includes('json_validate_failed'));
      if (!again || attempt >= 6 || (status === 400 && attempt >= 2)) {
        console.error(`ai ${path} ${status}: ${detail.slice(0, 500)}`);
        if (status === 401 || status === 403) throw new AiError('The AI service refused the key.');
        if (status === 413) throw new AiError('This part of the video is too long for the AI plan.');
        throw new AiError(status ? `The AI service answered ${status}.` : "Couldn't reach the AI service.");
      }
      await wait(Number.isFinite(retryAfter) ? retryAfter + 0.5 : Math.min(30, 2 ** attempt), signal);
    }
  }

  return {
    get ready() { return Boolean(config.ai.apiKey); },
    models: { text, vision, speech },
    usage,
    async ask<T>(a: Ask): Promise<T> {
      const system = a.vision ? `${a.system}\n\nAnswer with JSON only, matching this schema:\n${JSON.stringify(a.schema)}` : a.system;
      const payload = {
        model: a.vision ? vision : text,
        messages: [{ role: 'system', content: system }, { role: 'user', content: a.user }],
        temperature: 0.2,
        max_completion_tokens: a.maxTokens ?? 3000,
        ...(a.vision
          ? { response_format: { type: 'json_object' } }
          : { response_format: { type: 'json_schema', json_schema: { name: a.name, strict: true, schema: a.schema } }, reasoning_effort: a.effort ?? 'low' }),
      };
      let wrong = '';
      for (let attempt = 0; attempt < 2; attempt++) {
        const r = await call('/chat/completions', () => JSON.stringify(payload), { 'content-type': 'application/json' }, a.signal);
        usage.tokens += r.usage?.total_tokens ?? 0;
        try {
          const value = JSON.parse(r.choices[0].message.content);
          wrong = problem(a.schema, value) ?? '';
          if (!wrong) return value;
        } catch {
          wrong = 'not JSON';
        }
      }
      throw new AiError(`The AI gave an unusable answer (${a.name}: ${wrong}).`);
    },
    async transcribe(audio, signal) {
      const form = () => {
        const f = new FormData();
        f.set('file', new Blob([new Uint8Array(audio)], { type: 'audio/flac' }), 'audio.flac');
        f.set('model', speech);
        f.set('response_format', 'verbose_json');
        f.set('prompt', SPEECH_HINT);
        f.append('timestamp_granularities[]', 'word');
        f.append('timestamp_granularities[]', 'segment');
        return f;
      };
      const r = await call('/audio/transcriptions', form, {}, signal);
      return { language: r.language ?? null, words: r.words ?? [], segments: r.segments ?? [] };
    },
  };
}
