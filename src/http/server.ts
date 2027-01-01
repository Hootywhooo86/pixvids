import { createHash, timingSafeEqual } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { extname, join, normalize } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { createAi } from '../ai/provider.ts';
import { ROOT, config } from '../config.ts';
import { type Db, openDb } from '../db/index.ts';
import { embed } from '../memory/embed.ts';
import { seed } from '../memory/versions.ts';
import type { Services } from '../services/analysis.ts';
import { prepareTrack } from '../services/montage.ts';
import { exportFile, trackFile, videoFile } from '../services/files.ts';
import { createQueue } from '../services/queue.ts';
import { playable, prepare, receivedBytes } from '../services/videos.ts';
import { createAuth } from './auth.ts';
import { HttpError } from './errors.ts';
import { buildRoutes } from './routes.ts';

const TYPES: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8' };
const LOCAL = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
const digest = (t: string) => createHash('sha256').update(t).digest();
const sameSecret = (t: string) => timingSafeEqual(digest(t), digest(config.localToken));
const MAX_BODY = 1024 * 1024;

export async function createApp(given: Partial<Services> & { db: Db; fetchImpl?: typeof fetch }) {
  const s: Services = { ai: createAi(given.fetchImpl), embed, ...given };
  await seed(s.db, s.embed);
  const queue = createQueue();
  const auth = createAuth(s.db, given.fetchImpl);
  const { router, resume } = buildRoutes(s, queue, given.fetchImpl);

  const startPrepare = (creatorId: string, id: string) => queue.add('prepare', id, (signal) => prepare(s.db, creatorId, id, signal));

  const startTrack = (creatorId: string, id: string) => queue.add('prepare', id, (signal) => prepareTrack(s.db, creatorId, id, signal));

  /** Uploads arrive in order, a part at a time, so a dropped connection carries on where it stopped. */
  async function receive(req: IncomingMessage, creatorId: string, kind: 'videos' | 'tracks', id: string, offset: number) {
    const file = kind === 'videos' ? videoFile(id, 'source') : trackFile(id);
    const [v] = await s.db.asCreator(creatorId, (q) => q(`select * from ${kind} where id = $1`, [id]));
    if (!v) throw new HttpError(404, 'There is no such file.');
    const have = await receivedBytes(file);
    if (v.status !== 'uploading') throw new HttpError(409, 'This upload is already complete.');
    if (offset !== have) return { received: have };
    let size = have;
    await pipeline(req, async function* (parts) {
      for await (const c of parts as AsyncIterable<Buffer>) {
        if ((size += c.length) > v.bytes) throw new HttpError(413, 'The file is larger than it said.');
        yield c;
      }
    }, createWriteStream(file, { flags: 'a' }));
    const done = size === v.bytes;
    const [claimed] = await s.db.asCreator(creatorId, (q) => q(`update ${kind} set received_bytes = $2${done ? ", status = 'preparing'" : ''} where id = $1 and status = 'uploading' returning id`, [id, size]));
    if (done && claimed) (kind === 'videos' ? startPrepare : startTrack)(creatorId, id);
    return { received: size };
  }

  async function sendFile(req: IncomingMessage, res: ServerResponse, file: string, type: string, name?: string) {
    const size = (await stat(file).catch(() => null))?.size;
    if (size == null) throw new HttpError(404, 'That file is not here.');
    const head: Record<string, string | number> = { 'content-type': type, 'accept-ranges': 'bytes', 'cache-control': 'private, max-age=3600' };
    if (name) head['content-disposition'] = `attachment; filename="${name.replace(/[^\w .-]+/g, '').trim().slice(0, 80) || 'pixvids'}.mp4"`;
    const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? '');
    let from = 0, to = size - 1;
    if (m && (m[1] || m[2])) {
      from = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      to = m[1] && m[2] ? Math.min(to, Number(m[2])) : to;
      if (from > to) return void res.writeHead(416, { 'content-range': `bytes */${size}` }).end();
      head['content-range'] = `bytes ${from}-${to}/${size}`;
    }
    res.writeHead(m ? 206 : 200, { ...head, 'content-length': to - from + 1 });
    if (req.method === 'HEAD') return void res.end();
    await pipeline(createReadStream(file, { start: from, end: to }), res).catch(() => {}); // the player hangs up when it seeks
  }

  async function media(req: IncomingMessage, res: ServerResponse, creatorId: string, kind: string, id: string, what: string) {
    const [row] = await s.db.asCreator(creatorId, (q) => (kind === 'exports'
      ? q("select e.id, coalesce(c.title, m.title, 'pixvids') as title from exports e left join clips c on c.id = e.clip_id left join montage_versions v on v.id = e.version_id left join montages m on m.id = v.montage_id where e.id = $1 and e.status = 'done'", [id])
      : q(`select * from ${kind === 'tracks' ? 'tracks' : 'videos'} where id = $1 and status = 'ready'`, [id])));
    if (!row) throw new HttpError(404, 'That file is not here.');
    if (kind === 'exports') return sendFile(req, res, exportFile(id), 'video/mp4', what === 'download' ? row.title : undefined);
    if (kind === 'tracks') return sendFile(req, res, trackFile(id), 'audio/mpeg');
    if (what === 'strip') return sendFile(req, res, videoFile(id, 'strip.jpg'), 'image/jpeg');
    if (what === 'signals') return sendFile(req, res, videoFile(id, 'signals.json'), 'application/json');
    return sendFile(req, res, playable(row), 'video/mp4');
  }

  async function readJson(req: IncomingMessage) {
    const parts: Buffer[] = [];
    let size = 0;
    for await (const c of req) {
      if ((size += c.length) > MAX_BODY) throw new HttpError(413, 'That is too much to send at once.');
      parts.push(c);
    }
    if (!size) return undefined;
    if (!req.headers['content-type']?.includes('application/json')) throw new HttpError(415, 'Send JSON.');
    try { return JSON.parse(Buffer.concat(parts).toString()); } catch { throw new HttpError(400, 'That is not valid JSON.'); }
  }

  async function handle(req: IncomingMessage, res: ServerResponse) {
    const url = new URL(req.url!, 'http://x');
    const json = (status: number, body?: unknown) => (body === undefined ? void res.writeHead(204).end() : void res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(body)));
    // Without a sign-in, being on this computer is the only key: other sites and rebound names are turned away.
    if (config.auth === 'local' && !LOCAL.test(req.headers.host ?? '')) throw new HttpError(403, 'Open Pixvids at localhost.');
    if (config.auth === 'local' && config.localToken && url.pathname !== '/api/health' && !sameSecret(/(?:^|;\s*)pixvids_key=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1] ?? '')) throw new HttpError(403, 'Open Pixvids from its app.');
    const origin = req.headers.origin;
    if (req.method !== 'GET' && origin && new URL(origin).host !== req.headers.host) throw new HttpError(403, 'Requests from other sites are not accepted.');

    if (!url.pathname.startsWith('/api/')) {
      const rel = normalize(decodeURIComponent(url.pathname)).replace(/^[/\\]+/, '') || 'index.html';
      if (rel.split(/[/\\]/).includes('..')) throw new HttpError(400, 'Bad address.');
      const body = await readFile(join(ROOT, 'public', rel)).catch(() => null);
      if (!body) throw new HttpError(404, 'There is nothing here.');
      return void res.writeHead(200, { 'content-type': TYPES[extname(rel)] ?? 'application/octet-stream', 'cache-control': 'no-cache' }).end(body);
    }
    if (url.pathname === '/api/health') return json(200, { ok: true });
    if (url.pathname === '/api/session' && req.method === 'POST') { res.setHeader('set-cookie', await auth.signIn((await readJson(req))?.accessToken)); return json(200, { ok: true }); }
    if (url.pathname === '/api/session' && req.method === 'DELETE') { res.setHeader('set-cookie', await auth.signOut(req)); return json(204); }

    const who = await auth.who(req);
    if (!who) {
      if (url.pathname === '/api/setup') return json(401, { error: 'Sign in with your 128bit account.', signIn: { url: config.familyUrl, key: config.familyKey } });
      throw new HttpError(401, 'Sign in with your 128bit account.');
    }
    const upload = /^\/api\/(videos|tracks)\/([0-9a-f-]{36})\/source$/.exec(url.pathname);
    if (upload && req.method === 'PUT') return json(200, await receive(req, who.creatorId, upload[1] as 'videos' | 'tracks', upload[2], Number(url.searchParams.get('offset') ?? 0)));
    const file = /^\/api\/media\/(videos|exports|tracks)\/([0-9a-f-]{36})\/(\w+)$/.exec(url.pathname);
    if (file && (req.method === 'GET' || req.method === 'HEAD')) return media(req, res, who.creatorId, file[1], file[2], file[3]);

    const { route, params, known } = router.match(req.method!, url.pathname);
    if (!route) throw new HttpError(known ? 405 : 404, known ? 'That is not possible here.' : 'There is no such address.');
    if (route.admin && !who.admin) throw new HttpError(403, 'Only a playbook editor can do this.');
    const body = req.method === 'GET' ? undefined : await readJson(req);
    json(200, (await route.handler({ params, query: Object.fromEntries(url.searchParams), body, ...who })) ?? undefined);
  }

  const server = http.createServer((req, res) => {
    res.setHeader('x-content-type-options', 'nosniff');
    res.setHeader('referrer-policy', 'no-referrer');
    res.setHeader('content-security-policy', `default-src 'self'; img-src 'self' data:; media-src 'self' blob:; connect-src 'self' ${config.familyUrl}; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'`);
    handle(req, res).catch((e) => {
      const known = e instanceof HttpError;
      if (!known && !(e as any)?.code?.startsWith?.('ERR_STREAM') && (e as any)?.code !== 'ECONNRESET') console.error(e);
      if (res.headersSent) return void res.destroy();
      res.writeHead(known ? e.status : 500, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: known ? e.message : 'Something went wrong.' }));
    });
  });
  // A slow phone can be busy for longer than the usual five seconds, and would hang up on its own studio.
  server.keepAliveTimeout = 65_000;
  await resume();
  for (const v of await s.db.service("select id, creator_id from videos where status = 'preparing'")) startPrepare(v.creator_id, v.id);
  for (const t of await s.db.service("select id, creator_id from tracks where status = 'preparing'")) startTrack(t.creator_id, t.id);
  return { server, queue, services: s };
}

/** `anyPort`: when the usual port is taken, use a free one instead of giving up. */
export async function start({ anyPort = false } = {}) {
  const local = ['127.0.0.1', 'localhost', '::1'].includes(config.host);
  if (config.auth === 'local' && !local) {
    console.error('Without sign-in Pixvids only listens on this computer. Set PIXVIDS_AUTH=family to open it up.');
    process.exit(1);
  }
  const db = await openDb();
  const { server, queue } = await createApp({ db });
  const listen = (port: number) => new Promise<void>((done, fail) => server.once('error', fail).listen(port, config.host, () => (server.off('error', fail), done())));
  await listen(config.port).catch((e) => { if (anyPort && e.code === 'EADDRINUSE') return listen(0); throw e; });
  const stop = async () => {
    server.close();
    server.closeAllConnections();
    queue.stop();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  return { port: (server.address() as AddressInfo).port, stop, busy: queue.busy };
}

if (import.meta.main) {
  const { port } = await start();
  console.log(`Pixvids is on http://localhost:${port}`);
  if (!config.ai.apiKey) console.log('AI is off: add a key in Settings, or set GROQ_API_KEY. Uploads, editing and export work without it.');
}
