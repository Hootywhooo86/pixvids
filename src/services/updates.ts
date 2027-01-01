// Looks once a day whether there is a newer Pixvids. It asks GitHub for the latest release and sends nothing about the person or their videos.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT, config, settingsFile } from '../config.ts';
import { type Settings, readSettings, saveSettings } from '../settings.ts';

const REPO = 'hootywhooo86/pixvids', DAY = 864e5;
export const VERSION: string = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')).version;

const parts = (v: string) => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(v)?.slice(1).map(Number);
export function isNewer(a: string, b: string): boolean {
  const x = parts(a), y = parts(b);
  if (!x || !y) return false;
  for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] > y[i];
  return false;
}

/** The latest release, or null when there is none. Only a page of this project is ever linked to. */
async function latest(fetchImpl: typeof fetch): Promise<{ version: string; url: string } | null> {
  const res = await fetchImpl(`https://api.github.com/repos/${REPO}/releases/latest`, { headers: { accept: 'application/vnd.github+json', 'user-agent': 'pixvids-app' }, signal: AbortSignal.timeout(10_000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`status ${res.status}`);
  const r = (await res.json()) as { tag_name?: string; html_url?: string };
  if (!parts(r.tag_name ?? '') || !r.html_url?.toLowerCase().startsWith(`https://github.com/${REPO}/releases/`)) return null;
  return { version: r.tag_name!.replace(/^v/, ''), url: r.html_url };
}

/** Only for an app on someone's own device. A shared server is updated by whoever runs it. */
export const updatesPossible = () => config.auth === 'local';

export async function updates(fetchImpl: typeof fetch = fetch, now = false) {
  let u: NonNullable<Settings['updates']> = readSettings(settingsFile).updates ?? {}, failed = false;
  const on = u.on !== false;
  if (now || (on && Date.now() - Date.parse(u.checkedAt ?? '1970-01-01') > DAY)) {
    try {
      u = { ...u, latest: await latest(fetchImpl), checkedAt: new Date().toISOString() };
      await saveSettings(settingsFile, { updates: { ...u, on: readSettings(settingsFile).updates?.on } });
    } catch { failed = true; }
  }
  return { version: VERSION, on, checkedAt: u.checkedAt ?? null, failed, newer: u.latest && isNewer(u.latest.version, VERSION) ? u.latest : null };
}
export const switchUpdates = (on: boolean) => saveSettings(settingsFile, { updates: { ...readSettings(settingsFile).updates, on } });
