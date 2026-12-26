// The Windows app: starts the Pixvids server on this computer only, and shows it in a window.
import { randomBytes } from 'node:crypto';
import { createWriteStream, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BrowserWindow, Menu, app, dialog, session, shell, utilityProcess } from 'electron';

const here = import.meta.dirname, token = randomBytes(24).toString('base64url');
let win = null, server = null, url = '', quitting = false;

function startServer() {
  const data = join(app.getPath('userData'), 'data'), exe = process.platform === 'win32' ? '.exe' : '';
  mkdirSync(data, { recursive: true });
  const log = createWriteStream(join(app.getPath('userData'), 'pixvids.log'));
  const tools = process.platform === 'win32' ? { PIXVIDS_FFMPEG: join(here, 'ffmpeg', `ffmpeg${exe}`), PIXVIDS_FFPROBE: join(here, 'ffmpeg', `ffprobe${exe}`) } : {};
  server = utilityProcess.fork(join(here, 'server/main.mjs'), [], { stdio: 'pipe', serviceName: 'Pixvids', env: { ...process.env, ...tools, PIXVIDS_DATA: data, PIXVIDS_LOCAL_TOKEN: token, PIXVIDS_AUTH: 'local', HOST: '127.0.0.1' } });
  server.stderr.pipe(log);
  return new Promise((done, fail) => {
    let out = '';
    server.stdout.on('data', (d) => { log.write(d); out += d; const port = /PIXVIDS_PORT=(\d+)/.exec(out)?.[1]; if (port) done(Number(port)); });
    server.on('exit', (code) => { fail(new Error(`The Pixvids engine stopped (${code}).`)); if (url && !quitting) { dialog.showErrorBox('Pixvids', `The Pixvids engine stopped. Open Pixvids again.\n\nDetails are in ${join(app.getPath('userData'), 'pixvids.log')}`); app.quit(); } });
  });
}

function openWindow() {
  win = new BrowserWindow({ width: 1440, height: 940, minWidth: 380, minHeight: 560, backgroundColor: '#0b0b16', title: 'Pixvids', icon: join(here, 'icon.png'), autoHideMenuBar: true, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
  win.webContents.setWindowOpenHandler(({ url: to }) => { if (to.startsWith('https://')) shell.openExternal(to); return { action: 'deny' }; });
  win.webContents.on('will-navigate', (e, to) => { if (new URL(to).origin !== new URL(url).origin) { e.preventDefault(); if (to.startsWith('https://')) shell.openExternal(to); } });
  win.on('closed', () => (win = null));
  return win.loadFile(join(here, 'loading.html'));
}

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', () => { quitting = true; server?.postMessage('stop'); });
  // Not awaited here: Electron is only ready once this file has finished loading.
  app.whenReady().then(run);
}

async function run() {
  Menu.setApplicationMenu(null);
  session.defaultSession.setPermissionRequestHandler((_w, _p, answer) => answer(false));
  try {
    const [port] = await Promise.all([startServer(), openWindow()]);
    url = `http://127.0.0.1:${port}/`;
    await session.defaultSession.cookies.set({ url, name: 'pixvids_key', value: token, httpOnly: true, sameSite: 'strict' });
    await win?.loadURL(url);
  } catch (e) {
    if (!quitting) dialog.showErrorBox('Pixvids could not start', `${e.message}\n\nDetails are in ${join(app.getPath('userData'), 'pixvids.log')}`);
    app.quit();
  }
}
