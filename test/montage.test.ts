import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, before, test } from 'node:test';

const DATA = (process.env.PIXVIDS_DATA = mkdtempSync(join(tmpdir(), 'pixvids-data-')));
process.env.PIXVIDS_AUTH = 'family';
const { layout, montageWords, onBeat, snapToBeats, totalOf, whyNotTrack } = await import('../public/shared/montage.js');
const { openDb } = await import('../src/db/index.ts');
const { createApp } = await import('../src/http/server.ts');
const { analyseTrack } = await import('../src/media/beats.ts');
const { cameraOf, looks } = await import('../src/media/picture.ts');
const { twins } = await import('../src/montage/footage.ts');
const { arrange } = await import('../src/montage/plan.ts');
const { fakeAi, plan } = await import('./helpers/ai.ts');
const { footage, music, pan } = await import('./helpers/footage.ts');

// ---------- measuring ----------
test('beats and tempo are found, and land where they are', async () => {
  for (const bpm of [96, 120, 133]) {
    const a = await analyseTrack(await music(bpm));
    assert.ok(Math.abs(a.bpm! - bpm) < 0.5, `${a.bpm} for ${bpm}`);
    const step = 60 / bpm, off = a.beats.map((b) => Math.abs(b / step - Math.round(b / step)) * step);
    assert.ok(Math.max(...off) < 0.03, `beats are off by up to ${Math.max(...off)}s`);
    assert.ok(a.downbeats.every((b) => Math.abs(b / step / 4 - Math.round(b / step / 4)) < 0.05), 'bars start on the bass drum');
    assert.ok(a.sections.some((s) => ['high', 'drop'].includes(s.kind) && Math.abs(s.start - 16) < step * 5), 'finds where it gets loud');
  }
});
test('a pan is told from a still, and repeats from new pictures', async () => {
  const l = await looks(await pan());
  const part = (a: number, b: number) => l.filter((x) => x.t >= a && x.t < b);
  assert.equal(cameraOf(part(0, 3.5)), 'pan');
  assert.equal(cameraOf(part(5, 9)), 'steady');
  const [a, b, c] = twins([part(5, 6)[0], part(8, 9)[0], part(11, 12)[0]]);
  assert.equal(a, b);
  assert.notEqual(a, c);
});

// ---------- timeline rules ----------
const item = (id: string, from: number, to: number, over = {}) => ({ id, video: 'v', segment: 1, in: from, out: to, focus: 0.5, fit: 'crop' as const, volume: 1, transition: null, role: 'build', why: '', ...over });
test('a transition overlaps its neighbours, and words follow their clips', () => {
  const items = [item('a', 10, 12), item('b', 0, 3, { transition: { type: 'fade', duration: 0.5 } }), item('c', 20, 21, { volume: 0 })];
  assert.deepEqual(layout(items), [{ start: 0, end: 2 }, { start: 1.5, end: 4.5 }, { start: 4.5, end: 5.5 }]);
  const words = montageWords(items, { v: [{ t0: 1, t1: 1.4, w: 'second' }, { t0: 11, t1: 11.5, w: 'first' }, { t0: 20.2, t1: 20.5, w: 'muted' }] });
  assert.deepEqual(words.map((w: any) => [w.w, w.t0]), [['first', 1], ['second', 2.5]]);
});
test('cuts between pictures move to beats; speech keeps its ends', () => {
  const beats = Array.from({ length: 40 }, (_, i) => i * 0.5), limits = () => [0, 9] as [number, number];
  const items = snapToBeats([item('a', 1, 2.2), item('b', 1, 2.4), item('talk', 1, 3.13), item('c', 1, 2.7), item('d', 1, 2)], beats, limits, (x: any) => x.id === 'talk');
  const cuts = layout(items).slice(1).map((p: any) => p.start);
  assert.ok(onBeat(cuts[0], beats) && onBeat(cuts[1], beats) && onBeat(cuts[3], beats), String(cuts));
  assert.equal(items[2].out - items[2].in, 3.13 - 1);
});
const seg = (n: number, kind: 'speech' | 'picture', start: number, end: number, print: string, over = {}) => ({ n, kind, start, end, best: (start + end) / 2, text: kind === 'speech' ? 'Something said.' : '', sees: 'A thing', people: 0, position: null, camera: 'steady' as const, motion: 3, light: 100, print, loud: -20, issues: [], uses: ['action'], interest: 50, note: 'A thing', ...over });
const lib = [{ video: 'a', title: 'A', segments: [seg(1, 'speech', 0, 5, '0'.repeat(16)), seg(2, 'picture', 0, 5, '1'.repeat(16)), seg(3, 'picture', 10, 15, 'f'.repeat(16)), seg(4, 'picture', 20, 25, 'f'.repeat(16))] }, { video: 'b', title: 'B', segments: [seg(1, 'picture', 0, 5, '8'.repeat(16)), seg(2, 'speech', 6, 18, '0'.repeat(16), { interest: 10 })] }];
const brief = { duration: 10, aspect: '9:16', platform: 'tiktok', style: 'auto', mood: 'auto', transition: 'auto', captions: 'auto', commercial: false, wish: '' };
test('made-up ids, repeats, overlaps and near-identical shots never reach the timeline', () => {
  const ids = ['V1.1', 'V1.1', 'V1.2', 'V1.3', 'V1.4', 'V9.9', 'V2.1', 'V2.2'];
  const { timeline, notes, checks } = arrange(plan(ids.map((id, i) => ({ id, role: i ? 'build' : 'opening' }))) as any, lib as any, brief, null);
  assert.deepEqual(timeline.items.map((i) => [i.video, i.segment]), [['a', 1], ['a', 3], ['b', 1]]);
  assert.deepEqual([timeline.items[0].in, timeline.items[0].out], [0, 5], 'speech is whole');
  assert.ok(Math.abs(totalOf(timeline.items) - 10) <= 1.5, String(totalOf(timeline.items)));
  assert.ok(notes.some((n) => /doesn't exist/.test(n)) && notes.some((n) => /near-identical/.test(n)));
  assert.equal(checks.find((c) => c.name === 'Ending')!.ok, false, 'a missing ending is reported');
});
test('chronological means chronological', () => {
  const { timeline } = arrange(plan([{ id: 'V2.1', role: 'opening' }, { id: 'V1.3', role: 'build' }, { id: 'V1.1', role: 'ending' }], { structure: 'chronological' }) as any, lib as any, brief, null);
  assert.deepEqual(timeline.items.map((i) => [i.video, i.segment]), [['a', 1], ['a', 3], ['b', 1]]);
});
test('music needs confirmed, current rights for this platform and use', () => {
  const t = { status: 'ready', rights_confirmed_at: 'x', platforms: ['tiktok'], commercial: false, expires_on: null };
  const use = { platform: 'tiktok', commercial: false };
  assert.equal(whyNotTrack(t, use), null);
  for (const [over, u] of [[{ rights_confirmed_at: null }, use], [{ expires_on: '2020-01-01' }, use], [{ platforms: [] }, use], [{}, { platform: 'youtube_shorts', commercial: false }], [{}, { platform: 'tiktok', commercial: true }]] as const) assert.ok(whyNotTrack({ ...t, ...over }, u));
});

// ---------- the whole path ----------
const db = await openDb({ memory: true });
const ai = fakeAi();
const { server, queue } = await createApp({ db, ai, embed: async () => null, fetchImpl: (async (_: string, o: any) => Response.json({ id: `00000000-0000-4000-8000-00000000000${o.headers.authorization.slice(-1)}` })) as any });
let base = '';
const cookie: Record<string, string> = {};
async function call(who: string, method: string, path: string, body?: any) {
  const raw = body instanceof Uint8Array;
  const res = await fetch(base + path, { method, headers: { cookie: cookie[who] ?? '', ...(body && !raw ? { 'content-type': 'application/json' } : {}) }, body: raw ? body as any : body && JSON.stringify(body) });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null, cookie: res.headers.get('set-cookie')?.split(';')[0] } as { status: number; body: any; cookie?: string };
}
const a = (m: string, p: string, b?: any) => call('a', m, p, b);
async function send(kind: 'videos' | 'tracks', file: string, name: string) {
  const bytes = readFileSync(file), v = (await a('POST', `/api/${kind}`, { name, bytes: bytes.length })).body;
  await a('PUT', `/api/${kind}/${v.id}/source?offset=0`, bytes);
  await queue.idle();
  return v.id as string;
}
let project: any, track = '';
const rights = { title: 'Click', artist: 'Test', genre: 'piano', moods: ['emotional'], licence: 'own_work', licenceDetails: 'Made for this test', platforms: ['tiktok'], commercial: false, confirmed: true };
before(async () => {
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  for (const w of ['a', 'b']) cookie[w] = (await call(w, 'POST', '/api/session', { accessToken: w })).cookie!;
});
after(async () => { server.close(); server.closeAllConnections(); await db.close(); });

test('a montage is made from two videos, with music that is cleared', async () => {
  const videos = [await send('videos', await footage(), 'bakery.mp4'), await send('videos', await pan(), 'pan.mp4')];
  track = await send('tracks', await music(120), 'click.wav');
  assert.equal((await a('PATCH', `/api/tracks/${track}`, { ...rights, licenceDetails: '' })).status, 400, 'rights need a stated source');
  assert.equal((await a('PATCH', `/api/tracks/${track}`, rights)).body.analysis.bpm, 120);
  const m = (await a('POST', '/api/montages', { title: 'Rescue', videos, brief: { duration: 20 } })).body;
  await a('POST', `/api/montages/${m.id}/generate`);
  await queue.idle();
  project = (await a('GET', `/api/montages/${m.id}`)).body;
  assert.equal(project.montage.error, null);
  assert.equal(project.versions.length, 2);
  const [v] = project.versions;
  assert.equal(v.timeline.music.track, track);
  assert.deepEqual([...new Set(v.timeline.items.map((i: any) => i.video))].sort(), [...videos].sort());
  for (const i of v.timeline.items) { const s = project.videos.find((x: any) => x.id === i.video).segments.find((x: any) => x.n === i.segment); assert.ok(i.in >= s.start - 0.01 && i.out <= s.end + 0.01, 'inside its segment'); }
  assert.ok(v.explanation.sequence.every((x: any) => x.why) && v.explanation.differs && v.explanation.checks.length >= 5);
});
test('a second montage reuses the logged footage', async () => {
  const n = ai.asked.filter((x) => x.name === 'footage').length;
  await a('POST', `/api/montages/${project.montage.id}/generate`);
  await queue.idle();
  assert.equal(ai.asked.filter((x) => x.name === 'footage').length, n);
  project = (await a('GET', `/api/montages/${project.montage.id}`)).body;
});
test('an edited montage exports as a real file, and the edits are recorded', async () => {
  const v = project.versions[0], t = structuredClone(v.timeline);
  t.items.splice(1, 1);
  t.items.reverse();
  t.items[1].transition = { type: 'pixelize', duration: 0.4 };
  t.aspect = '16:9';
  const saved = (await a('PUT', `/api/versions/${v.id}`, { timeline: t })).body;
  assert.ok(saved.timeline, JSON.stringify(saved));
  const x = (await a('POST', `/api/versions/${v.id}/exports`, { side: 720, fps: 30 })).body;
  await queue.idle();
  const done = (await a('GET', `/api/exports/${x.id}`)).body;
  assert.equal(done.status, 'done', done.error);
  const p = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', join(DATA, 'exports', `${x.id}.mp4`)]).toString());
  const video = p.streams.find((s: any) => s.codec_type === 'video');
  assert.deepEqual([video.width, video.height], [1280, 720]);
  assert.ok(Math.abs(Number(video.duration) - totalOf(saved.timeline.items)) < 0.12, `${video.duration} for ${totalOf(saved.timeline.items)}`);
  const [e] = await db.service("select payload from feedback_events where type = 'montage.exported'");
  assert.equal(e.payload.changes.removed.length, 1);
  assert.equal(e.payload.changes.reordered, true);
  assert.equal(e.payload.montage_style, 'story_driven');
  assert.deepEqual((await a('GET', `/api/montages/${project.montage.id}`)).body.versions[0].proposed, v.proposed, 'the proposal is kept as it was');
});
test('a track that loses its clearance stops the export, and a stranger sees nothing', async () => {
  const v = project.versions[1];
  await a('PATCH', `/api/tracks/${track}`, { ...rights, platforms: ['instagram_reels'] });
  const r = await a('POST', `/api/versions/${v.id}/exports`, {});
  assert.equal(r.status, 409);
  assert.match(r.body.error, /platform/);
  for (const p of [`/api/montages/${project.montage.id}`, `/api/media/tracks/${track}/play`]) assert.equal((await call('b', 'GET', p)).status, 404);
  assert.equal((await call('b', 'POST', '/api/montages', { title: 'x', videos: [project.videos[0].id] })).status, 404, "someone else's footage");
  assert.equal((await call('b', 'PUT', `/api/versions/${v.id}`, { timeline: v.timeline })).status, 404);
});
test('bad timelines are refused', async () => {
  const v = project.versions[1], t = v.timeline;
  for (const bad of [{ ...t, items: [] }, { ...t, items: [{ ...t.items[0], out: 9999 }] }, { ...t, items: [t.items[0], t.items[0]] }, { ...t, items: [{ ...t.items[0], video: track }] }, { ...t, music: null, items: [t.items[0], { ...t.items[1], transition: { type: 'x[a];movie=/etc/passwd', duration: 1 } }] }])
    assert.equal((await a('PUT', `/api/versions/${v.id}`, { timeline: bad })).status, 400);
});

test('the crop follows the subject as far as the picture allows', async () => {
  const { focusFor } = await import('../public/shared/edit.js');
  assert.equal(focusFor(0.5, '9:16', 1920, 1080), 0.5);
  assert.equal(focusFor(0.05, '9:16', 1920, 1080), 0);
  const f = focusFor(0.73, '9:16', 1920, 1080), seen = 9 / 16 / (16 / 9);
  assert.ok(Math.abs(f * (1 - seen) + seen / 2 - 0.73) < 0.01, 'the subject is in the middle of the crop');
  assert.equal(focusFor(0.9, '9:16', 1080, 1920), 0.5, 'nothing to move when the shape already fits');
});
test('lines that round out to the same sentence are one segment', async () => {
  const { segmentsOf } = await import('../src/montage/footage.ts');
  const { assemble } = await import('../src/analysis/evidence.ts');
  // One long sentence with a pause in it: it is heard as two lines, and is one thought.
  const words = 'I had four hours to find eleven thousand dollars . or this whole bakery was gone for good .'.replaceAll(' .', '.').split(' ').map((w, i) => ({ w: i === 8 ? 'dollars' : w, t0: 1 + i * 0.4 + (i > 8 ? 1.2 : 0), t1: 1.35 + i * 0.4 + (i > 8 ? 1.2 : 0) }));
  const e = assemble({ duration: 12, levels: Array(120).fill(-25), words, confidence: [0.9], cuts: [], frames: [], hasAudio: true, hasPicture: true, notes: [] });
  const talk = segmentsOf(e, []).segments.filter((s) => s.kind === 'speech');
  for (let i = 1; i < talk.length; i++) assert.ok(talk[i].start >= talk[i - 1].end - 0.3, 'no two speech segments cover the same words');
  assert.equal(talk.map((s) => s.text).join(' '), words.map((w) => w.w).join(' '));
});
