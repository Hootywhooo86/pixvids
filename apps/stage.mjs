// Puts everything the server needs in one folder: a single script, the screens, the database files and, for computers, the search model runner.
import { execFileSync } from 'node:child_process';
import { cp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';

export const REPO = fileURLToPath(new URL('..', import.meta.url));

/** target: 'win32' brings the search model's runner. 'android' has none, so search there goes by words. */
export async function stage(out, target) {
  await rm(out, { recursive: true, force: true });
  await mkdir(join(out, 'server'), { recursive: true });
  await build({ entryPoints: [join(REPO, 'src/http/packaged.ts')], outfile: join(out, 'server/main.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node24', define: { 'import.meta.main': 'false' },
    external: ['@electric-sql/*', '@huggingface/transformers', 'pg'], legalComments: 'inline', logLevel: 'warning' });
  await cp(join(REPO, 'public'), join(out, 'public'), { recursive: true });
  await cp(join(REPO, 'db/migrations'), join(out, 'db/migrations'), { recursive: true });
  await cp(join(REPO, 'knowledge'), join(out, 'knowledge'), { recursive: true });

  const { dependencies: all, version } = JSON.parse(await readFile(join(REPO, 'package.json'), 'utf8'));
  const names = ['@electric-sql/pglite', '@electric-sql/pglite-pgvector', ...(target === 'win32' ? ['@huggingface/transformers'] : [])];
  // The exact versions that were tested, not whatever is newest today.
  const lock = JSON.parse(await readFile(join(REPO, 'package-lock.json'), 'utf8')).packages;
  const dependencies = Object.fromEntries(names.map((n) => [n, lock[`node_modules/${n}`].version]));
  await writeFile(join(out, 'package.json'), JSON.stringify({ name: 'pixvids', productName: 'Pixvids', version, type: 'module', main: 'main.mjs', dependencies }, null, 2));
  execFileSync('npm', ['install', '--omit=dev', '--ignore-scripts', '--no-audit', '--no-fund', '--no-package-lock', '--os=win32', '--cpu=x64'], { cwd: out, stdio: 'inherit' });
  const nm = join(out, 'node_modules');
  if (target === 'win32') {
    await rm(join(nm, 'onnxruntime-web'), { recursive: true, force: true }); // for browsers
    const bin = join(nm, 'onnxruntime-node/bin');
    for (const v of await readdir(bin)) for (const os of await readdir(join(bin, v))) if (os !== 'win32') await rm(join(bin, v, os), { recursive: true }); else await rm(join(bin, v, os, 'arm64'), { recursive: true, force: true });
  }
  for (const f of await readdir(nm, { recursive: true })) if (/\.(map|d\.ts|d\.cts|d\.mts)$/.test(f)) await rm(join(nm, f), { force: true });
}
