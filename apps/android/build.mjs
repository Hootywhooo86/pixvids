// Builds dist/Pixvids-<version>.apk. node android/build.mjs <ffmpeg folder, by chip> <termux folder, by chip>
// Needs ANDROID_HOME, patchelf, zip and gradle, and PIXVIDS_KEYSTORE with PIXVIDS_KEYSTORE_PASSWORD. PIXVIDS_ABIS=arm64-v8a,x86_64 adds the emulator's chip.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { art, png } from '../icon.mjs';
import { REPO, stage } from '../stage.mjs';

const [ffmpeg, termux] = process.argv.slice(2).map((p) => resolve(p)), here = join(REPO, 'apps/android'), dist = join(REPO, 'apps/dist'), main = join(here, 'app/src/main');
const { version } = JSON.parse(await readFile(join(REPO, 'package.json'), 'utf8'));
const run = (cmd, args, o = {}) => execFileSync(cmd, args, { stdio: 'inherit', ...o });
// Android copies only files named lib….so, and has its own libz and libsqlite3, so every library gets a name of its own.
const LIBS = { 'libz.so.1.4': 'libz.so.1', 'libcares.so': 'libcares.so', 'libsqlite3.so.3.55.0': 'libsqlite3.so', 'libcrypto.so.4': 'libcrypto.so.4', 'libssl.so.4': 'libssl.so.4', 'libicui18n.so.79.1': 'libicui18n.so.79', 'libicuuc.so.79.1': 'libicuuc.so.79', 'libicudata.so.79.1': 'libicudata.so.79', 'libc++_shared.so': 'libc++_shared.so' };
const own = (so) => `libpx_${so.replace(/^lib/, '').replace(/\.so.*/, '').replace('++', 'pp')}.so`;

await rm(join(main, 'jniLibs'), { recursive: true, force: true });
for (const abi of (process.env.PIXVIDS_ABIS ?? 'arm64-v8a').split(',')) {
  const out = join(main, 'jniLibs', abi), usr = join(termux, { 'arm64-v8a': 'aarch64', x86_64: 'x86_64' }[abi], 'root/data/data/com.termux/files/usr');
  await mkdir(out, { recursive: true });
  const files = [[join(usr, 'bin/node'), 'libnode.so', null], ...Object.entries(LIBS).map(([file, so]) => [join(usr, 'lib', file), own(so), own(so)])];
  for (const [from, name, soname] of files) {
    const to = join(out, name);
    await cp(from, to);
    const needed = execFileSync('patchelf', ['--print-needed', to]).toString().split('\n');
    const swaps = Object.values(LIBS).filter((so) => needed.includes(so)).flatMap((so) => ['--replace-needed', so, own(so)]);
    run('patchelf', ['--page-size', '16384', '--set-rpath', '$ORIGIN', ...(soname ? ['--set-soname', soname] : []), ...swaps, to]);
  }
  for (const f of ['libffmpeg.so', 'libffprobe.so']) await cp(join(ffmpeg, abi, f), join(out, f));
}

const files = join(dist, 'android-stage'), assets = join(main, 'assets');
await stage(files, 'android');
await cp(join(REPO, 'apps/THIRD-PARTY.md'), join(files, 'THIRD-PARTY.md'));
await rm(assets, { recursive: true, force: true });
await mkdir(assets, { recursive: true });
run('zip', ['-q', '-r', '-X', join(assets, 'server.zip'), '.'], { cwd: files });
await cp(join(REPO, 'apps/loading.html'), join(assets, 'loading.html'));
await writeFile(join(assets, 'icon.png'), png(art(), 256));
// The foreground is 108 units wide, of which Android shows the middle 72: the 20 pixel mascot sits in a 40 pixel square.
const front = new Uint8Array(40 * 40 * 4), a = art(true);
for (let y = 0; y < 32; y++) front.set(a.subarray(y * 128, y * 128 + 128), ((y + 4) * 40 + 4) * 4);
await mkdir(join(main, 'res/drawable-nodpi'), { recursive: true });
await writeFile(join(main, 'res/drawable-nodpi/icon_front.png'), png(front, 480, 40));

run(process.env.GRADLE ?? 'gradle', ['-q', '--no-daemon', 'assembleRelease'], { cwd: here });
const apk = join(dist, `Pixvids-${version}.apk`);
await cp(join(here, 'app/build/outputs/apk/release/app-release.apk'), apk);
console.log(apk);
