import type { Row } from '../db/index.ts';
export interface Request { params: Record<string, string>; query: Record<string, string>; body: any; creatorId: string; admin: boolean }
export type Handler = (r: Request) => Promise<Row | Row[] | void>;

export function createRouter() {
  const routes: { method: string; re: RegExp; keys: string[]; admin: boolean; handler: Handler }[] = [];
  return {
    on(method: string, path: string, handler: Handler, admin = false) {
      const keys: string[] = [];
      routes.push({ method, admin, handler, keys, re: new RegExp(`^${path.replace(/:(\w+)/g, (_, k) => (keys.push(k), '([^/]+)'))}$`) });
    },
    match(method: string, path: string) {
      let known = false;
      for (const r of routes) {
        const m = r.re.exec(path);
        if (!m) continue;
        known = true;
        if (r.method === method) return { route: r, params: Object.fromEntries(r.keys.map((k, i) => [k, decodeURIComponent(m[i + 1])])), known };
      }
      return { route: null, params: {}, known };
    },
  };
}
export type Router = ReturnType<typeof createRouter>;
