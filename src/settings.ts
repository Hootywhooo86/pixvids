// What was set inside the app, in the data folder. Only for the app on someone's own computer or phone.
import { readFileSync } from 'node:fs';
import { mkdir, rename, writeFile } from 'node:fs/promises';
import { dirname } from 'node:path';

export interface Settings { aiKey?: string; updates?: { on?: boolean; checkedAt?: string; latest?: { version: string; url: string } | null } }
export function readSettings(file: string): Settings {
  try { return JSON.parse(readFileSync(file, 'utf8')) ?? {}; } catch { return {}; }
}
/** Changes what is given and leaves the rest. */
export async function saveSettings(file: string, change: Settings): Promise<void> {
  await mkdir(dirname(file), { recursive: true });
  await writeFile(`${file}.new`, JSON.stringify({ ...readSettings(file), ...change }), { mode: 0o600 });
  await rename(`${file}.new`, file);
}
