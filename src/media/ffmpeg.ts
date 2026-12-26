import { spawn } from 'node:child_process';
import { TOOLS } from '../config.ts';

export class MediaError extends Error {}

interface Run {
  signal?: AbortSignal;
  onLine?: (line: string) => void;
  onData?: (chunk: Buffer) => void;
}

/** Runs without a shell. Resolves with stdout when nobody is listening to it. */
export function run(command: 'ffmpeg' | 'ffprobe', args: string[], { signal, onLine, onData }: Run = {}): Promise<Buffer> {
  return new Promise((ok, no) => {
    const p = spawn(TOOLS[command], args, { windowsHide: true, signal, stdio: ['ignore', 'pipe', 'pipe'] });
    const out: Buffer[] = [];
    let err = '';
    let rest = '';
    p.stdout.on('data', (c: Buffer) => {
      if (onData) onData(c);
      else if (onLine) {
        const lines = (rest + c).split('\n');
        rest = lines.pop()!;
        lines.forEach(onLine);
      } else out.push(c);
    });
    p.stderr.on('data', (c) => (err = (err + c).slice(-4000)));
    p.on('error', no);
    p.on('close', (code) => (code === 0 ? ok(Buffer.concat(out)) : no(new MediaError(err.trim().split('\n').slice(-3).join(' ') || `${command} stopped with ${code}`))));
  });
}

/** A path inside a filter: escaped once for the filter's options and once for the graph, so C:\\ and odd folder names work. */
export const inFilter = (path: string) => path.replaceAll('\\', '/').replace(/[':]/g, '\\$&').replace(/[\\'[\],;]/g, '\\$&');

/** Ordinary containers only: a playlist could point ffmpeg at other files or addresses. */
const FORMATS = 'mov,matroska,webm,avi,mpegts,mpeg,flv,mp3,wav,flac,ogg,aac';
export const input = (file: string, seek?: number, length?: number) => [
  '-protocol_whitelist', 'file,pipe', '-format_whitelist', FORMATS,
  ...(seek != null ? ['-ss', seek.toFixed(3)] : []), ...(length != null ? ['-t', length.toFixed(3)] : []), '-i', file,
];

export interface Probe {
  duration: number;
  format: string;
  hasAudio: boolean;
  audioCodec: string | null;
  video: { codec: string; pixelFormat: string; width: number; height: number; fps: number } | null;
}

export async function probe(file: string): Promise<Probe> {
  let j: any;
  try {
    j = JSON.parse((await run('ffprobe', ['-v', 'error', '-of', 'json', '-show_format', '-show_streams', ...input(file)])).toString());
  } catch {
    throw new MediaError("This file isn't a video Pixvids can read.");
  }
  const v = j.streams.find((s: any) => s.codec_type === 'video' && !s.disposition?.attached_pic);
  const a = j.streams.find((s: any) => s.codec_type === 'audio');
  const duration = Number(j.format.duration ?? v?.duration ?? a?.duration);
  if (!(duration > 0)) throw new MediaError("This file has no length Pixvids can read.");
  const [n, d] = String(v?.avg_frame_rate ?? '0/1').split('/').map(Number);
  // Phones store upright video sideways with a rotation note; ffmpeg turns it back when decoding.
  const turned = Math.abs(Number(v?.side_data_list?.find((s: any) => s.rotation != null)?.rotation ?? 0)) % 180 === 90;
  return {
    duration,
    format: j.format.format_name,
    hasAudio: Boolean(a),
    audioCodec: a?.codec_name ?? null,
    video: v ? { codec: v.codec_name, pixelFormat: v.pix_fmt, width: turned ? v.height : v.width, height: turned ? v.width : v.height, fps: d ? n / d : 0 } : null,
  };
}

/** What browsers play without help. */
export const needsPreview = (p: Probe) =>
  !/mp4|mov|webm/.test(p.format) || !['h264', 'vp8', 'vp9', 'av1'].includes(p.video!.codec) || !/^yuvj?420p$/.test(p.video!.pixelFormat);

export const makePreview = (file: string, out: string, signal?: AbortSignal) =>
  run('ffmpeg', ['-v', 'error', '-y', ...input(file), '-map', '0:v:0', '-map', '0:a:0?', '-vf', "scale='min(1280,iw)':-2", '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24',
    '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-movflags', '+faststart', out], { signal });
