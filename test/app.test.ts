// The whole path over HTTP with real footage, real ffmpeg and a real database. Only the AI's answers are fixed.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

process.env.PIXVIDS_DATA = mkdtempSync(join(tmpdir(), 'pixvids-data-'));
process.env.PIXVIDS_AUTH = 'family';
const account = (who: string) => `00000000-0000-4000-8000-00000000000${who}`;
process.env.PIXVIDS_ADMINS = account('a');
const { openDb } = await import('../src/db/index.ts');
const { createApp } = await import('../src/http/server.ts');
const { fakeAi, judgement } = await import('./helpers/ai.ts');
const { LINES, footage } = await import('./helpers/footage.ts');

const db = await openDb({ memory: true });
let answer = () => judgement();
const ai = fakeAi({ judgement: () => answer() });
// Stands in for the 128bit account service.
const fetchImpl = (async (_: string, o: RequestInit) => {
  const id = /Bearer token-(\w)/.exec((o.headers as Record<string, string>).authorization)?.[1];
  return id ? Response.json({ id: account(id) }) : new Response('{}', { status: 401 });
}) as unknown as typeof fetch;
const { server, queue } = await createApp({ db, ai, embed: async () => null, fetchImpl });
let base = '';
const cookies: Record<string, string> = {};
async function call(who: string, method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
  const res = await fetch(base + path, { method, headers: { cookie: cookies[who] ?? '', ...(body && !(body instanceof Uint8Array) ? { 'content-type': 'application/json' } : {}), ...headers }, body: body instanceof Uint8Array ? body : body ? JSON.stringify(body) : undefined });
  const text = await res.text();
  return { status: res.status, body: text && res.headers.get('content-type')?.includes('json') ? JSON.parse(text) : text, headers: res.headers } as { status: number; body: any; headers: Headers };
}
const a = (method: string, path: string, body?: unknown) => call('a', method, path, body);
let file = '', video: any, page: any, clip: any;

async function upload(who: string, bytes: Buffer, name = 'bakery.mp4') {
  const v = (await call(who, 'POST', '/api/videos', { name, bytes: bytes.length })).body;
  const half = Math.floor(bytes.length / 2);
  assert.equal((await call(who, 'PUT', `/api/videos/${v.id}/source?offset=0`, bytes.subarray(0, half))).body.received, half);
  // A repeat of a part that already arrived changes nothing and says where to go on.
  assert.equal((await call(who, 'PUT', `/api/videos/${v.id}/source?offset=0`, bytes.subarray(0, half))).body.received, half);
  assert.equal((await call(who, 'PUT', `/api/videos/${v.id}/source?offset=${half}`, bytes.subarray(half))).body.received, bytes.length);
  await queue.idle();
  return v;
}

before(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const who of ['a', 'b']) {
    const r = await call(who, 'POST', '/api/session', { accessToken: `token-${who}` });
    assert.equal(r.status, 200, JSON.stringify(r.body));
    cookies[who] = r.headers.get('set-cookie')!.split(';')[0];
    assert.match(r.headers.get('set-cookie')!, /HttpOnly; SameSite=Strict/);
  }
  file = await footage();
});
after(async () => { server.close(); server.closeAllConnections(); await db.close(); });

test('nothing is served without a valid sign-in, or to another site', async () => {
  assert.equal((await call('nobody', 'GET', '/api/videos')).status, 401);
  assert.equal((await call('nobody', 'POST', '/api/session', { accessToken: 'made-up' })).status, 401);
  assert.equal((await call('a', 'POST', '/api/videos', { name: 'x', bytes: 1 }, { origin: 'https://elsewhere.example' })).status, 403);
});

test('an upload in parts is measured and made playable', async () => {
  video = await upload('a', readFileSync(file));
  page = (await a('GET', `/api/videos/${video.id}`)).body;
  assert.equal(page.video.status, 'ready');
  assert.equal(page.video.title, 'bakery');
  assert.ok(Math.abs(page.video.duration_s - 24) < 0.2);
  const part = await call('a', 'GET', `/api/media/videos/${video.id}/play`, undefined, { range: 'bytes=0-99' });
  assert.equal(part.status, 206);
  assert.match(part.headers.get('content-range')!, /^bytes 0-99\//);
});

test('a file that is not a video is turned away with a reason', async () => {
  const v = await upload('a', Buffer.from('#EXTM3U\nfile:///etc/passwd\n'.repeat(20)), 'trick.mp4');
  const { video: got } = (await a('GET', `/api/videos/${v.id}`)).body;
  assert.equal(got.status, 'rejected');
  assert.ok(got.error.length > 10);
  await a('DELETE', `/api/videos/${v.id}`);
});

test('an analysis stores evidence, DNA, moments and the versions behind them', async () => {
  const run = (await a('POST', `/api/videos/${video.id}/analyses`, { platform: 'tiktok' })).body;
  await queue.idle();
  page = (await a('GET', `/api/videos/${video.id}`)).body;
  assert.equal(page.latest.error, null);
  assert.equal(page.run.id, run.id);
  assert.equal(page.run.result, 'strong_moments');
  assert.deepEqual(page.dna.categories.map((c: any) => c.id), ['storytime', 'business']);
  const [m] = page.moments;
  assert.equal(m.body.transcript, LINES.join(' '), 'the transcript is the recorded words, not the model\'s');
  assert.ok(m.start_s >= 0 && m.end_s <= 24.1);
  for (const k of ['engine', 'prompts', 'framework', 'taxonomy', 'platforms', 'retrieval']) assert.ok(page.run.versions[k], k);
  assert.ok(page.evidence.shots.length >= 4, 'the four pictures are found');
});

test('every question about a recommendation gets an answer', async () => {
  const x = (await a('GET', `/api/moments/${page.moments[0].id}/explanation`)).body;
  for (const k of ['whySelected', 'whyShareable', 'whyHook']) assert.ok(x[k].answer, k);
  assert.ok(x.whatCouldGoWrong.weaknesses.length && x.whatToChange.length && x.betterMoments.answer);
  assert.equal(x.demonstrated.status, 'not_measured');
  assert.match(x.score.basis, /not been measured/);
  assert.ok(x.influences.some((i: any) => i.source === 'global'), 'names the playbook entries that were used');
});

test('one creator cannot see or touch what another made', async () => {
  const b = (method: string, path: string, body?: unknown) => call('b', method, path, body);
  assert.deepEqual((await b('GET', '/api/videos')).body, []);
  for (const [method, path, body] of [
    ['GET', `/api/videos/${video.id}`], ['DELETE', `/api/videos/${video.id}`], ['GET', `/api/media/videos/${video.id}/play`], ['POST', `/api/videos/${video.id}/analyses`, { platform: 'tiktok' }],
    ['PUT', `/api/videos/${video.id}/source?offset=0`], ['GET', `/api/moments/${page.moments[0].id}/explanation`], ['POST', `/api/moments/${page.moments[0].id}/feedback`, { decision: 'select' }], ['POST', `/api/videos/${video.id}/clips`, { start: 0, end: 5 }],
  ] as const) assert.equal((await b(method, path, body)).status, 404, `${method} ${path}`);
  assert.equal((await b('POST', '/api/playbook', {})).status, 403);
});

test('a corrected category wins, and the prediction is kept beside it', async () => {
  await a('PUT', `/api/videos/${video.id}/dna`, { categories: [{ id: 'comedy', share: 1 }] });
  const now = (await a('GET', `/api/videos/${video.id}`)).body;
  assert.equal(now.dna.source, 'creator');
  assert.equal(now.dna.categories[0].id, 'comedy');
  assert.equal(now.modelCategories[0].id, 'storytime');
  assert.equal((await a('PUT', `/api/videos/${video.id}/dna`, { categories: [{ id: 'nonsense', share: 1 }] })).status, 400);
});

test('a clip is trimmed, tightened, captioned and exported as a real file', async () => {
  clip = (await a('POST', `/api/videos/${video.id}/clips`, { momentId: page.moments[0].id })).body;
  assert.equal(clip.edit.captions.style, 'arcade', 'starts from the suggested style');
  const edit = { ...clip.edit, aspect: '1:1', tighten: true, captions: { ...clip.edit.captions, style: 'karaoke', fixes: { 1: '{\\b1}HAD' } }, hook: { on: true, text: 'Four hours' } };
  const saved = (await a('PATCH', `/api/clips/${clip.id}`, { start: 0.4, edit })).body;
  assert.equal(saved.start_s, 0.4);
  const x = (await a('POST', `/api/clips/${clip.id}/exports`, { side: 720, fps: 24 })).body;
  await queue.idle();
  const done = (await a('GET', `/api/exports/${x.id}`)).body;
  assert.equal(done.error, null);
  assert.equal(done.status, 'done');
  const mp4 = join(process.env.PIXVIDS_DATA!, 'exports', `${x.id}.mp4`);
  const probe = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', mp4]).toString());
  const v = probe.streams.find((s: any) => s.codec_type === 'video');
  assert.deepEqual([v.width, v.height, v.r_frame_rate], [720, 720, '24/1']);
  assert.ok(probe.streams.some((s: any) => s.codec_type === 'audio'));
  assert.ok(Number(probe.format.duration) < 17, `pauses were cut: ${probe.format.duration}s of ${saved.end_s - saved.start_s}s`);
  assert.doesNotMatch(readFileSync(`${mp4}.ass`, 'utf8'), /\\b1/, 'caption text cannot carry subtitle commands');
  const events = await db.service('select type from feedback_events order by id');
  for (const t of ['dna.corrected', 'moment.selected', 'clip.bounds_changed', 'clip.captions_changed', 'clip.edit_changed', 'clip.exported']) assert.ok(events.some((e) => e.type === t), t);
  assert.equal((await call('b', 'GET', `/api/media/exports/${x.id}/play`)).status, 404);
});

test('results are typed in, and views alone are not a result', async () => {
  const p = (await a('POST', '/api/publications', { clipId: clip.id, platform: 'tiktok', publishedAt: new Date(Date.now() - 8 * 864e5).toISOString() })).body;
  assert.equal(p.moment_id, page.moments[0].id);
  assert.equal((await a('POST', `/api/publications/${p.id}/snapshots`, { views: 1.5 })).status, 400);
  assert.equal((await a('POST', `/api/publications/${p.id}/snapshots`, { views: 900000 })).status, 200);
  const me = (await a('GET', '/api/me/intelligence')).body;
  assert.equal(me.performance[0].outcome.score, null);
  assert.equal(me.accuracy.status, 'not_enough_data');
  assert.deepEqual(me.preferences.inferred, [], 'one decision is not a preference');
});

test('own settings shape the next clip, and can be taken back', async () => {
  const p = (await a('PUT', '/api/me/preferences', { dimension: 'caption_style', value: 'clean' })).body;
  const c = (await a('POST', `/api/videos/${video.id}/clips`, { start: 1, end: 6 })).body;
  assert.equal(c.edit.captions.style, 'clean');
  await a('DELETE', `/api/me/preferences/${p.id}`);
  assert.deepEqual((await a('GET', '/api/me/intelligence')).body.preferences.explicit, []);
});

test('a video with nothing strong says so', async () => {
  answer = () => judgement({}, 40);
  const v = await upload('a', readFileSync(file), 'dull.mp4');
  await a('POST', `/api/videos/${v.id}/analyses`, { platform: 'tiktok' });
  await queue.idle();
  const got = (await a('GET', `/api/videos/${v.id}`)).body;
  assert.equal(got.run.result, 'no_strong_moments');
  assert.ok(got.moments.every((m: any) => m.verdict === 'not_recommended'));
  answer = () => judgement();
});

test('export gives everything, and deleting the account removes everything', async () => {
  const mine = (await a('GET', '/api/me/export')).body;
  assert.equal(mine.videos.length, 2);
  assert.ok(mine.moments.length && mine.feedback_events.length);
  assert.equal((await a('DELETE', '/api/me', { confirm: 'yes' })).status, 400);
  await a('DELETE', '/api/me', { confirm: 'delete everything' });
  await queue.idle();
  for (const t of ['videos', 'moments', 'feedback_events', 'publications', 'performance_snapshots', 'sessions'])
    assert.equal((await db.service(`select count(*)::int as n from ${t} ${t === 'sessions' ? "where creator_id not in (select id from creators)" : ''}`))[0].n, 0, t);
  assert.ok(!existsSync(join(process.env.PIXVIDS_DATA!, 'videos', video.id)));
  assert.equal((await a('GET', '/api/videos')).status, 401);
});
