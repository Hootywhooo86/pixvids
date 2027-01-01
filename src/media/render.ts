// One renderer for everything: a single clip is a timeline with one source, a montage has many.
import { join } from 'node:path';
import { writeFile } from 'node:fs/promises';
import { ROOT } from '../config.ts';
import { ASPECTS, CAPTIONS, captionsFrom, isHot } from '../../public/shared/edit.js';
import { inFilter, input, run } from './ffmpeg.ts';

export interface Segment { file: string; hasAudio: boolean; in: number; out: number; focus: number; fit: 'crop' | 'blur'; /** Where the crop is over time, when it moves. Times are the source's. */ path?: { t0: number; t1: number; a: number; b: number }[]; /** What stays between `in` and `out`, when something in the middle is cut. */ parts?: { in: number; out: number }[]; volume?: number; transition?: { type: string; duration: number } | null }
export interface OutWord { w: string; t0: number; t1: number }
export interface Timeline {
  aspect: string; height: number; fps: number;
  segments: Segment[];
  captions: { style: string; y: number; emphasis: string[]; words: OutWord[] } | null;
  texts: { text: string; start: number; end: number; y: number }[];
  music: { file: string; from: number; gainDb: number; duck: boolean; fadeOut: number } | null;
}

/** `side` is the shorter side: 720 or 1080. */
export function frameSize(aspect: string, side: number): [number, number] {
  const [w, h] = (ASPECTS as unknown as Record<string, [number, number]>)[aspect];
  const k = side / Math.min(w, h);
  return [Math.round((w * k) / 2) * 2, Math.round((h * k) / 2) * 2];
}

const colour = (hex: string) => `&H00${hex.slice(5, 7)}${hex.slice(3, 5)}${hex.slice(1, 3)}`.toUpperCase();
const stamp = (t: number) => { const c = Math.max(0, Math.round(t * 100)); return `${Math.floor(c / 360000)}:${String(Math.floor(c / 6000) % 60).padStart(2, '0')}:${String(Math.floor(c / 100) % 60).padStart(2, '0')}.${String(c % 100).padStart(2, '0')}`; };
/** Caption text is someone's words, never subtitle commands. */
const safe = (s: string) => s.replace(/[{}\\\r\n]/g, ' ').replace(/\s+/g, ' ').trim();

export function subtitles(t: Pick<Timeline, 'captions' | 'texts'>, w: number, h: number): string {
  const unit = Math.min(w, h);
  const styles: string[] = [], events: string[] = [];
  const style = (name: string, s: { font: string; size: number; color: string; box?: string; outline?: string }) => {
    const px = Math.round(s.size * unit);
    styles.push(`Style: ${name},${s.font === 'Inter' ? 'Inter ExtraBold' : s.font},${px},${colour(s.color)},${colour(s.color)},${colour(s.box ?? s.outline ?? '#000000')},&H00000000,0,0,0,0,100,100,0,0,${s.box ? 3 : 1},${Math.round(px * (s.box ? 0.4 : 0.16))},${s.box ? 0 : Math.round(px * 0.08)},5,0,0,0,1`);
  };
  if (t.captions && t.captions.style in CAPTIONS) {
    const { style: id, y, emphasis, words } = t.captions;
    const s = (CAPTIONS as any)[id];
    style('Caption', s);
    for (const c of captionsFrom(words, id)) {
      // A following highlight changes at each word, so the caption is drawn once per change.
      const marks = s.follow ? [...new Set([c.start, ...c.lines.flat().flatMap((x: OutWord) => [x.t0, x.t1 + 0.05]), c.end])].filter((m) => m >= c.start && m <= c.end).sort((a, b) => a - b) : [c.start, c.end];
      for (let i = 0; i + 1 < marks.length; i++) {
        if (marks[i + 1] - marks[i] < 0.01) continue;
        const text = c.lines.map((l: OutWord[]) => l.map((x) => {
          const shown = safe(s.upper ? x.w.toUpperCase() : x.w);
          return isHot(id, x, marks[i] + 0.001, emphasis) ? `{\\c${colour(s.hot)}&}${shown}{\\c${colour(s.color)}&}` : shown;
        }).join(' ')).join('\\N');
        events.push(`Dialogue: 0,${stamp(marks[i])},${stamp(marks[i + 1])},Caption,,0,0,0,,{\\an5\\pos(${w / 2},${Math.round(y * h)})}${text}`);
      }
    }
  }
  if (t.texts.length) style('Text', { font: 'Inter', size: 0.062, color: '#0b0b16', box: '#facc15' });
  for (const x of t.texts) {
    const lines: string[] = [''];
    for (const word of safe(x.text).split(' ')) (lines.at(-1) + ' ' + word).length > 24 && lines.at(-1) ? lines.push(word) : (lines[lines.length - 1] = `${lines.at(-1)} ${word}`.trim());
    events.push(`Dialogue: 1,${stamp(x.start)},${stamp(x.end)},Text,,0,0,0,,{\\an5\\pos(${w / 2},${Math.round(x.y * h)})}${lines.join('\\N')}`);
  }
  return `[Script Info]\nScriptType: v4.00+\nPlayResX: ${w}\nPlayResY: ${h}\nWrapStyle: 2\nScaledBorderAndShadow: yes\n\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\n${styles.join('\n')}\n\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n${events.join('\n')}\n`;
}

/** Picks by time, as an ffmpeg expression. Halved at every step, because ffmpeg won't follow a hundred conditions inside each other. */
const byTime = (items: { from: number; say: string }[]): string => {
  if (items.length === 1) return items[0].say;
  const half = items.length >> 1;
  return `if(lt(t,${items[half].from.toFixed(3)}),${byTime(items.slice(0, half))},${byTime(items.slice(half))})`;
};
/** Frame times are rounded, so a change is asked for a moment early and lands on its own frame. */
const EARLY = 0.004;
/** The camera's path. `from`: the time of the source that the input starts at. */
export const pathExpression = (path: NonNullable<Segment['path']>, from: number) => byTime(path.map(({ t0, t1, a, b }) => ({
  from: t0 - from - EARLY, say: Math.abs(a - b) < 0.0005 ? a.toFixed(4) : `(${a.toFixed(4)}+(${(b - a).toFixed(4)})*clip((t-(${(t0 - from).toFixed(3)}))/${(t1 - t0).toFixed(3)},0,1))`,
})));
/** For each time of the input: how much was cut before it, or -1 inside a cut. */
function cutExpression(parts: { in: number; out: number }[], from: number) {
  let gone = 0;
  return byTime(parts.flatMap((p, i) => {
    if (i) gone += p.in - parts[i - 1].out;
    return [{ from: p.in - from - EARLY, say: gone.toFixed(3) }, ...(i + 1 < parts.length ? [{ from: p.out - from - EARLY, say: '-1' }] : [])];
  }));
}
const lengthOf = (s: Pick<Segment, 'in' | 'out' | 'parts'>) => (s.parts ? s.parts.reduce((n, p) => n + p.out - p.in, 0) : s.out - s.in);

/** Transitions overlap the two clips, so the finished video is shorter by their lengths. */
export const timelineLength = (segments: Pick<Segment, 'in' | 'out' | 'parts' | 'transition'>[]) => segments.reduce((s, x, i) => s + lengthOf(x) - (i && x.transition ? x.transition.duration : 0), 0);

export function graph(t: Timeline, w: number, h: number, subs: string | null): { inputs: string[]; filter: string } {
  const inputs: string[] = [], f: string[] = [];
  let n = 0;
  t.segments.forEach((s, i) => {
    const len = lengthOf(s), cut = s.parts && s.parts.length > 1 ? cutExpression(s.parts, s.in) : null;
    // One read of the file however many cuts there are: a read for each would need gigabytes of memory.
    inputs.push(...input(s.file, s.in, s.out - s.in));
    const v = n++;
    const moving = s.path?.filter((p) => p.t1 > s.in && p.t0 < s.out);
    const cover = `scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:'(iw-ow)*${moving?.length ? pathExpression(moving, s.in) : s.focus.toFixed(3)}':(ih-oh)/2`;
    const head = cut ? `select='gte(${cut},0)',` : '', close = cut ? `setpts='PTS-(${cut.replaceAll('lt(t,', 'lt(T,')})/TB',` : '';
    const tail = `${close}setsar=1,fps=${t.fps},format=yuv420p,tpad=stop_mode=clone:stop_duration=1,trim=duration=${len.toFixed(3)},setpts=PTS-STARTPTS,settb=AVTB[v${i}]`;
    f.push(s.fit === 'blur'
      ? `[${v}:v:0]${head}split[a${i}][b${i}];[a${i}]${cover},gblur=sigma=${Math.round(w / 40)},eq=brightness=-0.15[bg${i}];[b${i}]scale=${w}:${h}:force_original_aspect_ratio=decrease:force_divisible_by=2[fg${i}];[bg${i}][fg${i}]overlay=(W-w)/2:(H-h)/2,${tail}`
      : `[${v}:v:0]${head}${cover},${tail}`);
    let sound = `${v}:a:0`;
    if (s.hasAudio && cut) {
      const ids = s.parts!.map((_, k) => `c${i}_${k}`);
      f.push(`[${v}:a:0]aresample=48000,apad,asplit=${ids.length}${ids.map((d) => `[${d}]`).join('')}`);
      s.parts!.forEach((p, k) => { const l = p.out - p.in; f.push(`[${ids[k]}]atrim=start=${(p.in - s.in).toFixed(3)}:duration=${l.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.01,afade=t=out:st=${Math.max(0, l - 0.01).toFixed(3)}:d=0.01[d${ids[k]}]`); });
      f.push(`${ids.map((d) => `[d${d}]`).join('')}concat=n=${ids.length}:v=0:a=1[${(sound = `j${i}`)}]`);
    }
    f.push(s.hasAudio
      ? `[${sound}]aresample=48000,aformat=channel_layouts=stereo,volume=${(s.volume ?? 1).toFixed(3)},apad,atrim=duration=${len.toFixed(3)},asetpts=PTS-STARTPTS,afade=t=in:d=0.01,afade=t=out:st=${Math.max(0, len - 0.01).toFixed(3)}:d=0.01[s${i}]`
      : `anullsrc=r=48000:cl=stereo,atrim=duration=${len.toFixed(3)}[s${i}]`);
  });
  // Straight cuts are joined first; the joined runs are then blended where a transition was asked for.
  const runs: number[][] = [];
  t.segments.forEach((s, i) => (i && !s.transition ? runs.at(-1)!.push(i) : runs.push([i])));
  runs.forEach((r, k) => f.push(`${r.map((i) => `[v${i}][s${i}]`).join('')}concat=n=${r.length}:v=1:a=1[rv${k}][ra${k}]`));
  let v = 'rv0', a = 'ra0', at = timelineLength(runs[0].map((i) => ({ ...t.segments[i], transition: null })));
  for (let k = 1; k < runs.length; k++) {
    const tr = t.segments[runs[k][0]].transition!;
    f.push(`[${v}]settb=AVTB[xa${k}];[rv${k}]settb=AVTB[xb${k}];[xa${k}][xb${k}]xfade=transition=${tr.type}:duration=${tr.duration.toFixed(3)}:offset=${(at - tr.duration).toFixed(3)}[xv${k}]`, `[${a}][ra${k}]acrossfade=d=${tr.duration.toFixed(3)}[xs${k}]`);
    (v = `xv${k}`), (a = `xs${k}`);
    at += timelineLength(runs[k].map((i) => ({ ...t.segments[i], transition: null }))) - tr.duration;
  }
  if (subs) (f.push(`[${v}]ass=${inFilter(subs)}:fontsdir=${inFilter(join(ROOT, 'public/fonts'))}[vs]`), (v = 'vs'));
  if (t.music) {
    inputs.push(...input(t.music.file, t.music.from, at));
    const m = n++;
    f.push(`[${m}:a:0]aresample=48000,aformat=channel_layouts=stereo,volume=${t.music.gainDb}dB,apad,atrim=duration=${at.toFixed(3)},afade=t=in:d=0.05,afade=t=out:st=${Math.max(0, at - t.music.fadeOut).toFixed(3)}:d=${t.music.fadeOut.toFixed(2)}[mu]`);
    if (t.music.duck) f.push(`[${a}]asplit[ak][am];[mu][ak]sidechaincompress=threshold=0.03:ratio=6:attack=40:release=400[md];[am][md]amix=inputs=2:normalize=0[mx]`);
    else f.push(`[${a}][mu]amix=inputs=2:normalize=0[mx]`);
    a = 'mx';
  }
  f.push(`[${v}]format=yuv420p[vout]`, `[${a}]alimiter=limit=0.95:level=false[aout]`);
  return { inputs, filter: f.join(';') };
}

export async function renderVideo(t: Timeline, out: string, onProgress: (share: number) => void, signal?: AbortSignal): Promise<void> {
  const [w, h] = frameSize(t.aspect, t.height);
  const ass = t.captions || t.texts.length ? `${out}.ass` : null;
  if (ass) await writeFile(ass, subtitles(t, w, h));
  const { inputs, filter } = graph(t, w, h, ass);
  const total = timelineLength(t.segments);
  await run('ffmpeg', ['-v', 'error', '-y', ...inputs, '-filter_complex', filter, '-map', '[vout]', '-map', '[aout]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p',
    '-c:a', 'aac', '-b:a', '160k', '-movflags', '+faststart', '-t', total.toFixed(3), '-progress', 'pipe:1', '-f', 'mp4', out], {
    signal,
    onLine(l) {
      const m = /^out_time_us=(\d+)/.exec(l);
      if (m) onProgress(Math.min(0.99, Number(m[1]) / 1e6 / total));
    },
  });
}
