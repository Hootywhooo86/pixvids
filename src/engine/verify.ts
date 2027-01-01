import { type Evidence, clock, spanOf } from '../analysis/evidence.ts';

const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[^\p{L}\p{N}\s]/gu, '').replace(/\s+/g, ' ').trim();
const QUOTE = /["“]([^"“”]+)["”]|(?<![\p{L}\p{N}])['‘]([^'‘’]*(?:['’]\p{L}+[^'‘’]*)*)['’](?![\p{L}])/gu;

/**
 * Makes a model's sentences safe to show: a sentence quoting words nobody said is removed,
 * and evidence ids become the real times they stand for.
 */
export function checkedProse(e: Evidence, prose: string): { text: string; badQuotes: number } {
  const said = plain([...e.words.filter((w) => !w.um).map((w) => w.w), ...e.frames.map((f) => f.text ?? '')].join(' '));
  let badQuotes = 0;
  const kept = (prose.match(/[^.!?]+(?:[.!?]+["'”’)]*|$)\s*/g) ?? [prose]).filter((sentence) => {
    for (const m of sentence.matchAll(QUOTE)) {
      const pieces = (m[1] ?? m[2] ?? '').split(/…|\.\.\./).map(plain).filter((q) => q.split(' ').length >= 3);
      if (pieces.some((q) => !said.includes(q))) return badQuotes++, false;
    }
    return true;
  });
  const text = kept.join('').replace(/([([])?(\b(?:lines?|frames?|shots?|sounds?)\s+)?\b([LFAS]\d+)\b(?:\s*(?:[-–]|to)\s*([LFAS]\d+)\b)?([)\]])?/gi, (all, open, noun, a, b, close) => {
    const from = spanOf(e, a.toUpperCase()), to = b ? spanOf(e, b.toUpperCase()) : null;
    if (!from) return noun || !/^[LFAS]/.test(a) ? all : '';
    const when = to ? `${clock(from.start)} to ${clock(to.end)}` : clock(from.start);
    if (open && close) return `(${noun ?? ''}${when})`;
    return `${open ?? ''}${noun ? `${noun.trim()} at` : 'the part at'} ${when}${close ?? ''}`;
  }).replace(/(^|[.!?]\s+)the part at/g, '$1The part at');
  return { text: text.replace(/\s+([.,;!?])/g, '$1').replace(/\s{2,}/g, ' ').trim(), badQuotes };
}
