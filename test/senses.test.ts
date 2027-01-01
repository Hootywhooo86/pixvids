// Following, cleaning up, hearing and update notices: the rules on their own, then wired together over HTTP.
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { cameraAt, cameraPath, cutsIn, keep, lengthOf, wordsOut } from '../public/shared/edit.js';

const data = (process.env.PIXVIDS_DATA = mkdtempSync(join(tmpdir(), 'pixvids-data-')));
const { believableSpeech, findSounds, render, assemble, spanOf } = await import('../src/analysis/evidence.ts');
const { follow } = await import('../src/analysis/follow.ts');
const { spans } = await import('../src/media/hear.ts');
const { pathExpression } = await import('../src/media/render.ts');
const { run } = await import('../src/media/ffmpeg.ts');
const { moveFixes } = await import('../src/services/analysis.ts');
const { isNewer, VERSION } = await import('../src/services/updates.ts');
const { openDb } = await import('../src/db/index.ts');
const { createApp } = await import('../src/http/server.ts');
const { fakeAi } = await import('./helpers/ai.ts');
const { footage } = await import('./helpers/footage.ts');

const edit = { tighten: true, fillers: true, spare: [] as number[] };
/** Speech at -20 dB, a silence from 3 to 5 seconds, speech again. */
const levels = [...Array(30).fill(-20), ...Array(20).fill(-60), ...Array(50).fill(-20)];

test('a silence is cut by its sound, without a transcript, and can be put back', () => {
  const [c, ...more] = cutsIn({ levels }, 0, 10, edit);
  assert.equal(more.length, 0);
  assert.ok(c.in > 3.1 && c.in < 3.3 && c.out > 4.8 && c.out < 5, JSON.stringify(c));
  assert.ok(lengthOf(keep({ levels }, 0, 10, edit)) < 8.5);
  assert.equal(lengthOf(keep({ levels }, 0, 10, { ...edit, spare: [4] })), 10);
  assert.equal(lengthOf(keep({ levels }, 0, 10, { ...edit, tighten: false })), 10);
});
test('laughter and soft words inside a silence are never cut', () => {
  assert.equal(cutsIn({ levels, heard: [{ kind: 'laughter', start: 3.5, end: 4.5 }] }, 0, 10, edit).length, 0);
  assert.equal(cutsIn({ levels, heard: [{ kind: 'music', start: 0, end: 10 }] }, 0, 10, edit).length, 1);
  const around = cutsIn({ levels, words: [{ w: 'psst', t0: 3.9, t1: 4.1 }] }, 0, 10, edit);
  assert.ok(around.every((c: any) => c.out <= 3.9 || c.in >= 4.1), JSON.stringify(around));
});
test('"um" is cut from sound and captions, its neighbours are not', () => {
  const words = [{ w: 'So', t0: 0.2, t1: 0.5 }, { w: 'um,', t0: 0.6, t1: 1, um: true }, { w: 'bread', t0: 1.05, t1: 1.5 }];
  const src = { words, levels: Array(20).fill(-20) }, parts = keep(src, 0, 2, edit);
  assert.equal(parts.length, 2);
  assert.ok(parts[0].out >= 0.5 && parts[1].in <= 1.05 && parts[1].in >= 1);
  assert.deepEqual(wordsOut(words, parts).map((w: any) => w.w), ['So', 'bread']);
  assert.deepEqual(wordsOut(words, [{ in: 0, out: 2 }]).map((w: any) => w.w), ['So', 'bread'], 'not in the captions even when it stays in the sound');
  assert.deepEqual(wordsOut(words, [{ in: 0, out: 2 }], { 1: 'hmm' }).map((w: any) => w.w), ['So', 'hmm', 'bread']);
});
test('fillers depend on the language, and the hint is not taken for speech', () => {
  const said = (language: string, text: string, word = 'um') => believableSpeech({ language, words: [{ word, start: 1, end: 1.4 }], segments: [{ start: 0, end: 2, text, avg_logprob: -0.2, no_speech_prob: 0, compression_ratio: 1 }] }, 0, Array(20).fill(-20)).words;
  assert.equal(said('English', 'um')[0].um, true);
  assert.equal(said('German', 'um')[0].um, undefined, 'a word in German');
  assert.equal(said('German', 'ähm', 'Ähm,')[0].um, true);
  assert.equal(said('English', 'so', 'so')[0].um, undefined);
  assert.equal(said('English', 'Umm, let me think, uh, like, hmm...').length, 0);
});
test('corrections stay with their word when a video is listened to again', () => {
  const w = (s: string, t: number, um?: true) => ({ w: s, t0: t, t1: t + 0.4, ...(um ? { um } : {}) });
  assert.deepEqual(moveFixes([w('I', 0), w('sold', 1), w('bred', 2)], [w('I', 0), w('um', 0.5, true), w('sold', 1.1), w('bred', 2)], { 2: 'bread' }), { 3: 'bread' });
  assert.deepEqual(moveFixes([w('gone', 5)], [w('I', 0)], { 0: 'x' }), {});
});

test('recognised sounds name a jump, and music does not stretch a clip', () => {
  const quiet = [...Array(60).fill(-40), ...Array(20).fill(-15), ...Array(60).fill(-40)];
  assert.equal(findSounds(quiet).find((s) => s.kind === 'jump')!.cause, undefined);
  const heard = [{ kind: 'laughter' as const, start: 6, end: 8, sure: 0.3 }, { kind: 'music' as const, start: 1, end: 14, sure: 0.9 }];
  assert.equal(findSounds(quiet, heard).find((s) => s.kind === 'jump')!.cause, 'laughter');
  const e = assemble({ duration: 14, levels: quiet, heard, words: [], confidence: [], cuts: [], frames: [], hasAudio: true, hasPicture: true, notes: [] });
  const music = e.sounds.find((s) => s.kind === 'music')!;
  assert.equal(spanOf(e, music.id)!.end, 5);
  assert.match(render(e, 0, 14).text, /SOUND: probably laughter for 2\.0s/);
  const later = render(e, 5, 14);
  assert.ok(later.text.includes('music is already playing') && !later.ids.has(music.id) && !later.ids.has(''));
});
test('a reaction needs a clear moment, and lasts while it is still heard', () => {
  const none = Array(20).fill(0), laugh = [...none];
  laugh.splice(5, 4, 0.12, 0.5, 0.15, 0.05);
  const [s, ...more] = spans({ laughter: laugh, applause: Array(20).fill(0.15), cheering: none, music: none }, 10);
  assert.equal(more.length, 0);
  assert.deepEqual([s.kind, s.sure], ['laughter', 0.5]);
  assert.ok(s.start > 2.4 && s.end < 4.4);
});

const face = (x: number, mouth: number, w = 0.1) => ({ x, y: 0.4, w, h: 0.2, sure: 0.9, mouth });
const opts = { aspect: '9:16', width: 1920, height: 1080, focus: 0.5, start: 0, end: 10 };
test('the one whose mouth moves is followed, with a clean cut when it changes', () => {
  const faces = Array.from({ length: 50 }, (_, i) => [face(0.2, i < 25 ? 0.5 : 0), face(0.8, i < 25 ? 0 : 0.5)]);
  const runs = follow(faces, 0, [], Array(100).fill(-20));
  assert.equal(runs.length, 2);
  assert.ok(Math.abs(runs[0].end - 5) < 0.9, String(runs[0].end));
  const path = cameraPath(runs, opts);
  assert.ok(cameraAt(path, 1) < 0.2 && cameraAt(path, 9) > 0.8);
  assert.equal(new Set([1, 2, 3].map((t) => cameraAt(path, t))).size, 1, 'the camera holds still');
});
test('a small sway is ignored, a walk is followed without jumps, and no face means the set position', () => {
  const at = (x: (i: number) => number) => cameraPath(follow(Array.from({ length: 50 }, (_, i) => [face(x(i), 0.3)]), 0, [], []), opts);
  assert.equal(at((i) => 0.5 + 0.02 * Math.sin(i)).length, 1);
  const walk = at((i) => 0.2 + i * 0.012);
  for (let t = 0.04; t < 10; t += 0.04) assert.ok(Math.abs(cameraAt(walk, t) - cameraAt(walk, t - 0.04)) < 0.03, `jump at ${t}`);
  assert.ok(cameraAt(walk, 9.9) - cameraAt(walk, 0) > 0.6);
  assert.deepEqual(cameraPath([], { ...opts, focus: 0.3 }), [{ t0: 0, t1: 10, a: 0.3, b: 0.3 }]);
  assert.equal(cameraPath([], { ...opts, aspect: '16:9' })[0].a, 0.5);
});
test('the export moves the picture exactly as the preview does', () => {
  const faces = Array.from({ length: 100 }, (_, i) => [face(0.5 + 0.35 * Math.sin(i / 9), 0.3)]);
  const path = cameraPath(follow(faces, 0, [7.3, 12], []), { ...opts, end: 20 }) as any;
  const js = pathExpression(path, 0).replaceAll('if(', 'pick(');
  const ask = new Function('t', 'pick', 'lt', 'clip', `return ${js}`);
  for (let t = 0.02; t < 20; t += 0.0333) {
    if (path.some((p: any) => Math.abs(p.t0 - t) < 0.006)) continue;
    const v = ask(t, (c: boolean, a: number, b: number) => (c ? a : b), (a: number, b: number) => a < b, (x: number, a: number, b: number) => Math.max(a, Math.min(b, x)));
    assert.ok(Math.abs(v - cameraAt(path, t)) < 0.002, `${t}: ${v} and ${cameraAt(path, t)}`);
  }
});

test('newer versions are told apart', () => {
  assert.ok(isNewer('0.10.0', '0.9.9') && isNewer('v1.0.0', '0.9.0'));
  assert.ok(!isNewer('0.2.0', '0.2.0') && !isNewer('0.1.9', '0.2.0') && !isNewer('latest', '0.1.0'));
});

// ---------- over HTTP, on someone's own computer ----------
let release: () => Response = () => new Response('{}', { status: 404 });
const asked: { url: string; headers: any }[] = [];
const fetchImpl = (async (url: string, o: any) => { asked.push({ url, headers: o.headers }); return release(); }) as unknown as typeof fetch;
const db = await openDb({ memory: true });
const { server, queue } = await createApp({ db, ai: fakeAi(), embed: async () => null, fetchImpl });
await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
after(async () => { server.close(); server.closeAllConnections(); await db.close(); });
const call = async (method: string, path: string, body?: any) => {
  const raw = body instanceof Uint8Array, r = await fetch(base + path, { method, headers: body && !raw ? { 'content-type': 'application/json' } : {}, body: raw ? (body as any) : body && JSON.stringify(body) });
  const t = await r.text();
  return { status: r.status, body: t ? JSON.parse(t) : null };
};

test('an update is shown once it exists, only from this project, and can be switched off', async () => {
  assert.equal((await call('GET', '/api/updates')).body.newer, null, 'no release yet');
  assert.equal(asked.length, 1);
  await call('GET', '/api/updates');
  assert.equal(asked.length, 1, 'once a day');
  release = () => Response.json({ tag_name: 'v9.0.0', html_url: 'https://elsewhere.example/pixvids.exe' });
  assert.equal((await call('GET', '/api/updates?now=1')).body.newer, null);
  release = () => Response.json({ tag_name: 'v9.0.0', html_url: 'https://github.com/Hootywhooo86/pixvids/releases/tag/v9.0.0' });
  const u = (await call('GET', '/api/updates?now=1')).body;
  assert.deepEqual([u.version, u.newer.version], [VERSION, '9.0.0']);
  release = () => { throw new Error('offline'); };
  assert.deepEqual(((x) => [x.failed, x.newer.version])((await call('GET', '/api/updates?now=1')).body), [true, '9.0.0']);
  const settings = join(data, 'settings.json');
  writeFileSync(settings, JSON.stringify({ aiKey: 'kept', updates: { checkedAt: '2020-01-01' } }));
  const n = asked.length;
  assert.equal((await call('PUT', '/api/updates', { on: false })).body.on, false);
  assert.equal((await call('GET', '/api/updates')).body.on, false);
  assert.equal(asked.length, n, 'nothing is asked while it is off');
  assert.equal(JSON.parse(readFileSync(settings, 'utf8')).aiKey, 'kept');
  assert.ok(asked.every((a) => a.url === 'https://api.github.com/repos/hootywhooo86/pixvids/releases/latest' && Object.keys(a.headers).length === 2));
});

test('a clip follows a face, loses its silences, and comes out the right length', async () => {
  const bytes = readFileSync(await footage());
  const v = (await call('POST', '/api/videos', { name: 'bakery.mp4', bytes: bytes.length })).body;
  await call('PUT', `/api/videos/${v.id}/source?offset=0`, bytes);
  await queue.idle();
  // Nothing here looks or sounds like a person, and the models must say so.
  const ask = async (path: string) => { for (;;) { const r = (await call('GET', path)).body; if (r.state !== 'working') return r; await queue.idle(); } };
  assert.deepEqual((await ask(`/api/videos/${v.id}/sounds`)).found.filter((s: any) => s.kind !== 'music'), []);
  assert.deepEqual(await ask(`/api/videos/${v.id}/follow?start=1&end=11`), { state: 'done', found: [] });
  // The white square stands in for a face: left at first, and then it is as if the speaker were on the right.
  const faces = join(data, 'videos', v.id, 'faces.json'), now = JSON.parse(readFileSync(faces, 'utf8'));
  now.data[0] = now.data[0].map((_: unknown, i: number) => [face(i < 30 ? 120 / 640 : 0.85, 0.3)]);
  writeFileSync(faces, JSON.stringify(now));
  const c = (await call('POST', `/api/videos/${v.id}/clips`, { start: 0.5, end: 11.5 })).body;
  assert.equal(c.edit.follow, true, 'new clips follow');
  const saved = (await call('PATCH', `/api/clips/${c.id}`, { edit: { ...c.edit, tighten: true, spare: [-1, 'x', 3] } })).body;
  assert.deepEqual(saved.edit.spare, [3]);
  await call('PATCH', `/api/clips/${c.id}`, { edit: { ...c.edit, tighten: true } });
  const x = (await call('POST', `/api/clips/${c.id}/exports`, { side: 720, fps: 30 })).body;
  await queue.idle();
  const done = (await call('GET', `/api/exports/${x.id}`)).body;
  assert.equal(done.error, null);
  const W = 9, H = 16, px = await run('ffmpeg', ['-v', 'error', '-i', join(data, 'exports', `${x.id}.mp4`), '-vf', `fps=10,scale=${W}:${H},format=gray`, '-f', 'rawvideo', '-']);
  const frames = px.length / (W * H), middle = (f: number) => px[f * W * H + 8 * W + 4], brightest = (f: number) => Math.max(...px.subarray(f * W * H, (f + 1) * W * H));
  assert.ok(middle(2) > 225, `the square is in the middle: ${middle(2)}`);
  assert.ok(brightest(frames - 5) < 225, 'and out of the picture once the speaker is on the right');
  const cuts = cutsIn({ levels: JSON.parse(readFileSync(join(data, 'videos', v.id, 'signals.json'), 'utf8')).levels }, 0.5, 11.5, edit);
  assert.ok(cuts.length >= 1, 'there are pauses between the spoken lines');
  assert.ok(Math.abs(frames / 10 - (11 - cuts.reduce((n: number, c: any) => n + c.out - c.in, 0))) < 0.25, `${frames / 10}s`);
});
