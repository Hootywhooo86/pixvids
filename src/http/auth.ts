import { createHash, randomBytes } from 'node:crypto';
import type { IncomingMessage } from 'node:http';
import { config } from '../config.ts';
import type { Db } from '../db/index.ts';
import { HttpError } from './errors.ts';

const DAYS = 30;
const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const cookie = (req: IncomingMessage) => /(?:^|;\s*)pixvids=([\w-]+)/.exec(req.headers.cookie ?? '')?.[1];

export interface Who { creatorId: string; admin: boolean }

export function createAuth(db: Db, fetchImpl: typeof fetch = fetch) {
  let local: Promise<string> | null = null;
  const localCreator = () => (local ??= (async () => {
    const [have] = await db.service('select id from creators where family_user_id is null order by created_at limit 1');
    return (have ?? (await db.service("insert into creators (display_name) values ('You') returning id"))[0]).id;
  })());

  return {
    async who(req: IncomingMessage): Promise<Who | null> {
      if (config.auth === 'local') return { creatorId: await localCreator(), admin: true };
      const token = cookie(req);
      if (!token) return null;
      const [s] = await db.service('select s.creator_id, c.family_user_id from sessions s join creators c on c.id = s.creator_id where token_hash = $1 and expires_at > now()', [hash(token)]);
      return s ? { creatorId: s.creator_id, admin: config.admins.includes(s.family_user_id) } : null;
    },
    /** Swaps a 128bit account token, checked with the account service, for a Pixvids cookie. */
    async signIn(accessToken: unknown): Promise<string> {
      if (config.auth === 'local') throw new HttpError(400, 'This Pixvids runs for one person and needs no sign-in.');
      if (typeof accessToken !== 'string' || !accessToken) throw new HttpError(400, 'Send your 128bit account token.');
      const res = await fetchImpl(`${config.familyUrl}/auth/v1/user`, { headers: { apikey: config.familyKey, authorization: `Bearer ${accessToken}` } }).catch(() => null);
      if (!res || res.status >= 500) throw new HttpError(502, "The 128bit account service can't be reached. Try again in a minute.");
      const user: any = res.ok ? await res.json() : null;
      if (!user?.id || user.is_anonymous) throw new HttpError(401, 'That sign-in is not valid any more. Sign in again.');
      const [c] = await db.service('insert into creators (family_user_id) values ($1) on conflict (family_user_id) do update set family_user_id = excluded.family_user_id returning id', [user.id]);
      const token = randomBytes(32).toString('base64url');
      await db.service(`insert into sessions (token_hash, creator_id, expires_at) values ($1, $2, now() + interval '${DAYS} days')`, [hash(token), c.id]);
      return `pixvids=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${DAYS * 86400}${config.host === '127.0.0.1' ? '' : '; Secure'}`;
    },
    async signOut(req: IncomingMessage): Promise<string> {
      const token = cookie(req);
      if (token) await db.service('delete from sessions where token_hash = $1', [hash(token)]);
      return 'pixvids=; Path=/; HttpOnly; SameSite=Strict; Max-Age=0';
    },
  };
}
