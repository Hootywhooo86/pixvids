// What the Windows and Android apps rely on: folders with odd names, the lock on localhost, and a key typed into the app.
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const dir = await mkdtemp(join(tmpdir(), "pix vids, it's [x]; "));
process.env.PIXVIDS_DATA = dir;
process.env.PIXVIDS_LOCAL_TOKEN = 'test-token';
delete process.env.GROQ_API_KEY;
const { openDb } = await import('../src/db/index.ts');
const { createApp } = await import('../src/http/server.ts');
const { config } = await import('../src/config.ts');
const { inFilter, run } = await import('../src/media/ffmpeg.ts');
const { writeFile } = await import('node:fs/promises');

const realFetch = globalThis.fetch;
let app: Awaited<ReturnType<typeof createApp>>, db: Awaited<ReturnType<typeof openDb>>, url = '';
const call = (path: string, init: RequestInit = {}, cookie = 'pixvids_key=test-token') => realFetch(url + path, { ...init, headers: { cookie, 'content-type': 'application/json' } });
before(async () => {
  db = await openDb({ memory: true });
  app = await createApp({ db, embed: async () => null });
  await new Promise<void>((r) => app.server.listen(0, '127.0.0.1', r));
  url = `http://127.0.0.1:${(app.server.address() as any).port}`;
  globalThis.fetch = (async (_u: any, init: any) => new Response('{}', { status: init.headers.authorization === 'Bearer good-key-123' ? 200 : 401 })) as typeof fetch;
});
after(async () => { globalThis.fetch = realFetch; app.server.closeAllConnections(); app.server.close(); await db.close(); await rm(dir, { recursive: true, force: true }); });

test('nothing opens without the app\'s own key', async () => {
  for (const p of ['/', '/api/setup', '/js/app.js']) assert.equal((await call(p, {}, '')).status, 403);
  assert.equal((await call('/api/setup', {}, 'pixvids_key=wrong')).status, 403);
  assert.equal((await call('/api/setup')).status, 200);
});

test('an AI key is checked, kept in the data folder, used at once and never sent back', async () => {
  const put = (key: string) => call('/api/settings/ai', { method: 'PUT', body: JSON.stringify({ key }) });
  assert.equal((await put('bad')).status, 400);
  assert.equal((await put('wrong-key-123')).status, 400);
  assert.equal(config.ai.apiKey, '');
  assert.equal((await put('good-key-123')).status, 200);
  const setup = await (await call('/api/setup')).text();
  assert.equal(JSON.parse(setup).ai.ready, true);
  assert.ok(!setup.includes('good-key-123'));
  assert.equal(JSON.parse(await readFile(join(dir, 'settings.json'), 'utf8')).aiKey, 'good-key-123');
  if (process.platform !== 'win32') assert.equal((await stat(join(dir, 'settings.json'))).mode & 0o077, 0);
  await put('');
  assert.equal(JSON.parse(await (await call('/api/setup')).text()).ai.ready, false);
});

test('captions can be drawn from a folder with an awkward name', async () => {
  const ass = join(dir, 'a.ass');
  await writeFile(ass, '[Script Info]\nPlayResX: 64\nPlayResY: 64\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize\nStyle: Default,Inter,20\n[Events]\nFormat: Start, End, Style, Text\nDialogue: 0:00:00.00,0:00:01.00,Default,Hi\n');
  await run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=s=64x64:d=0.2', '-vf', `ass=${inFilter(ass)}:fontsdir=${inFilter(dir)}`, '-f', 'null', '-']);
  assert.equal(inFilter('C:\\Users\\a\\b.ass'), 'C\\\\:/Users/a/b.ass');
});
