import type { Ai } from '../ai/provider.ts';
import { STEP, speechAudio } from '../media/signals.ts';
import { type Word, believableSpeech } from './evidence.ts';

const CHUNK = 600;

/** Long audio in parts, each cut at the quietest spot near the ten-minute mark so no word is split. */
export async function listen(ai: Ai, file: string, duration: number, levels: number[], signal?: AbortSignal, onPart?: (share: number) => void) {
  const words: Word[] = [];
  const confidence: number[] = [];
  let dropped = 0, language: string | null = null;
  for (let from = 0; from < duration - 0.2; ) {
    let to = Math.min(duration, from + CHUNK);
    if (to < duration) {
      let quietest = Infinity;
      for (let i = Math.floor((to - 30) / STEP); i < to / STEP; i++) {
        if (levels[i] < quietest) (quietest = levels[i]), (to = (i + 0.5) * STEP);
      }
    }
    const r = await ai.transcribe(await speechAudio(file, from, to - from, signal), signal);
    const good = believableSpeech(r, from, levels);
    words.push(...good.words);
    confidence.push(...good.confidence);
    dropped += good.dropped;
    language ??= r.language;
    from = to;
    onPart?.(from / duration);
  }
  return { words, confidence, dropped, language };
}
