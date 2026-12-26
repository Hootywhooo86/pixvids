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

/** A track with a known tempo: a bass drum on every first beat, quiet for 16 seconds, then loud. */
export async function music(bpm: number, seconds = 40): Promise<string> {
  const out = join(await mkdtemp(join(tmpdir(), 'pixvids-')), 'track.wav'), step = 60 / bpm;
  const kick = `mod(t,${step})`, bar = `lt(mod(t,${step * 4}),${step})`;
  await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', `aevalsrc='if(lt(t,16),0.2,1)*((0.25+0.35*${bar})*sin(2*PI*60*${kick})*exp(-20*${kick})+0.2*(random(0)*2-1)*exp(-60*${kick}))':s=44100:d=${seconds}`, out]);
  return out;
}
/** A textured picture that the camera pans over for 4 seconds, then the same picture held still, twice. */
export async function pan(): Promise<string> {
  const out = join(await mkdtemp(join(tmpdir(), 'pixvids-')), 'pan.mp4');
  await run('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'mandelbrot=s=1280x360:r=25:start_scale=2:end_scale=2:maxiter=50', '-f', 'lavfi', '-i', 'color=0x202020:s=640x360:r=25:d=3', '-filter_complex',
    "[0]trim=duration=10,setpts=PTS-STARTPTS,crop=640:360:x='if(lt(t,4),t*150,300)':y=0[a];[a][1]concat=n=2[v]", '-map', '[v]', '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', out]);
  return out;
}
