import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { config } from '../config.ts';

const UUID = /^[0-9a-f-]{36}$/;
const inside = (kind: string, id: string) => {
  if (!UUID.test(id)) throw new Error('Bad id');
  return join(config.dataDir, kind, id);
};
/** Paths come from ids only, never from an upload's name. */
export const videoFile = (id: string, name: 'source' | 'preview.mp4' | 'strip.jpg' | 'signals.json' | 'heard.json' | 'faces.json') => join(inside('videos', id), name);
export const exportFile = (id: string) => `${inside('exports', id)}.mp4`;
export const makeVideoDir = (id: string) => mkdir(inside('videos', id), { recursive: true });
export const makeExportDir = () => mkdir(join(config.dataDir, 'exports'), { recursive: true });
export const deleteVideoFiles = (id: string) => rm(inside('videos', id), { recursive: true, force: true });
export const deleteExportFiles = async (id: string) => { for (const f of [exportFile(id), `${exportFile(id)}.ass`]) await rm(f, { force: true }); };
export const trackFile = (id: string) => join(inside('tracks', id), 'source');
export const makeTrackDir = (id: string) => mkdir(inside('tracks', id), { recursive: true });
export const deleteTrackFiles = (id: string) => rm(inside('tracks', id), { recursive: true, force: true });
