import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { run } from '../../src/media/ffmpeg.ts';

export const LINES = ['I had four hours to find eleven thousand dollars.', 'My landlord had changed the locks on the bakery.', 'So I sold bread that did not exist yet.', 'She said your father fed my mother for a year.'];
/** A real 24 second video: four pictures, four spoken lines and a long pause. Computer speech, no person. */
export async function footage(): Promise<string> {
  const out = join(await mkdtemp(join(tmpdir(), 'pixvids-')), 'bakery.mp4');
  const colours = ['0x7c3aed', '0xff9f1c', '0x15803d', '0xe5e7eb'];
  await run('ffmpeg', ['-v', 'error', '-y',
    ...colours.flatMap((c) => ['-f', 'lavfi', '-i', `color=${c}:s=640x360:r=25:d=6,drawbox=x=60:y=120:w=120:h=120:color=white:t=fill`]),
    ...LINES.flatMap((l) => ['-f', 'lavfi', '-i', `flite=text='${l}':voice=slt`]),
    '-filter_complex', `[0:v][1:v][2:v][3:v]concat=n=4[v];${LINES.map((_, i) => `[${i + 4}:a]aresample=48000,adelay=${i * 6000 + 300}[a${i}]`).join(';')};[a0][a1][a2][a3]amix=inputs=4:normalize=0,apad,atrim=duration=24[a]`,
    '-map', '[v]', '-map', '[a]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', out]);
  return out;
}
/** The words of the footage, placed about where they are spoken. */
export const spoken = () => LINES.flatMap((l, i) => l.split(' ').map((w, n) => ({ word: w, start: i * 6 + 0.35 + n * 0.3, end: i * 6 + 0.6 + n * 0.3 })));
