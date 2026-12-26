// Builds dist/Pixvids-Setup-<version>.exe. Works on Linux: node windows/build.mjs <folder with the unpacked Windows ffmpeg>
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { packager } from '@electron/packager';
import { art, ico, png } from '../icon.mjs';
import { REPO, stage } from '../stage.mjs';

const ELECTRON = '45.8.2', ffmpeg = process.argv[2], dist = join(REPO, 'apps/dist'), app = join(dist, 'win-stage');
const { version } = JSON.parse(await readFile(join(REPO, 'package.json'), 'utf8'));
await stage(app, 'win32');
await cp(join(REPO, 'apps/windows/main.mjs'), join(app, 'main.mjs'));
await cp(join(REPO, 'apps/loading.html'), join(app, 'loading.html'));
await writeFile(join(app, 'icon.png'), png(art(), 256));
await writeFile(join(dist, 'icon.ico'), ico(art()));
await mkdir(join(app, 'ffmpeg'));
for (const f of await readdir(join(ffmpeg, 'bin'))) if (f !== 'ffplay.exe') await cp(join(ffmpeg, 'bin', f), join(app, 'ffmpeg', f));
await cp(join(ffmpeg, 'LICENSE.txt'), join(app, 'ffmpeg/LICENSE.txt'));
await cp(join(REPO, 'apps/THIRD-PARTY.md'), join(app, 'THIRD-PARTY.md'));
const [folder] = await packager({ dir: app, out: dist, overwrite: true, platform: 'win32', arch: 'x64', electronVersion: ELECTRON, name: 'Pixvids', executableName: 'Pixvids', icon: join(dist, 'icon.ico'), asar: false, prune: false, appVersion: version, appCopyright: '128bit', win32metadata: { CompanyName: '128bit', FileDescription: 'Pixvids', ProductName: 'Pixvids' }, ...(process.env.ELECTRON_ZIPS ? { electronZipDir: process.env.ELECTRON_ZIPS } : {}) });
const out = join(dist, `Pixvids-Setup-${version}.exe`);
execFileSync('makensis', ['-V2', `-DAPP=${folder}`, `-DOUT=${out}`, `-DICON=${join(dist, 'icon.ico')}`, `-DVERSION=${version}`, join(REPO, 'apps/windows/installer.nsi')], { stdio: 'inherit' });
console.log(out);
