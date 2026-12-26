export const setup = {};
/** h('button.btn.go', { onclick }, 'Text', child, [children]) */
export function h(spec, ...rest) {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  const props = rest[0] && typeof rest[0] === 'object' && !(rest[0] instanceof Node) && !Array.isArray(rest[0]) ? rest.shift() : {};
  for (const [k, v] of Object.entries(props)) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'style') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k in el && !['list', 'form'].includes(k) && typeof v !== 'object') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...rest.flat(9).filter((c) => c != null && c !== false).map((c) => (c instanceof Node ? c : String(c))));
  return el;
}
export async function api(method, path, body) {
  const res = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined }).catch(() => null);
  if (!res) throw new Error("Pixvids can't be reached. Is the server still running?");
  const out = res.status === 204 ? null : await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(out?.error ?? 'Something went wrong.'), { status: res.status, body: out });
  return out;
}
let hide;
export function toast(message) {
  const t = document.getElementById('toast');
  t.textContent = message;
  clearTimeout(hide);
  hide = setTimeout(() => (t.textContent = ''), 5000);
}
/** Runs something a person asked for, and tells them if it didn't work. */
export const act = (work) => async (e) => {
  const b = e?.currentTarget;
  if (b?.tagName === 'BUTTON') b.disabled = true;
  try { await work(e); } catch (err) { toast(err.message); } finally { if (b?.tagName === 'BUTTON') b.disabled = false; }
};
export const clock = (t) => { t = Math.max(0, t); const m = Math.floor(t / 60); return `${m >= 60 ? `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}` : m}:${String(Math.floor(t % 60)).padStart(2, '0')}`; };
export const fine = (t) => `${clock(t)}.${Math.floor((t % 1) * 10)}`;
export const words = (id) => { const s = String(id ?? '').replaceAll('_', ' '); return s.charAt(0).toUpperCase() + s.slice(1); };
export const nameOf = (list, id) => list?.find((x) => x.id === id)?.name ?? words(id);
export const select = (options, value, onchange, props = {}) => h('select', { ...props, onchange: (e) => onchange?.(e.target.value) }, options.map(([v, label]) => h('option', { value: v, selected: v === value }, label)));
export const replace = (el, ...children) => (el.replaceChildren(...children.flat(9).filter((c) => c != null && c !== false).map((c) => (c instanceof Node ? c : document.createTextNode(c)))), el);

/** Sends a file in parts and carries on after a dropped connection. */
export async function sendFile(url, file, onProgress, signal) {
  const PART = 8 * 1024 * 1024;
  let at = 0, tries = 0;
  while (at < file.size) {
    const res = await fetch(`${url}?offset=${at}`, { method: 'PUT', body: file.slice(at, at + PART), signal }).catch((e) => { if (signal?.aborted) throw e; return null; });
    if (!res || res.status >= 500) {
      if (++tries > 6) throw new Error('The upload keeps stopping. Check the connection and add the file again.');
      await new Promise((ok) => setTimeout(ok, 1000 * 2 ** tries));
      continue;
    }
    const out = await res.json();
    if (!res.ok) throw new Error(out.error);
    if (out.received > at) tries = 0;
    at = out.received;
    onProgress(at / file.size);
  }
}

const folds = (() => { try { return JSON.parse(localStorage.getItem('pixvids.folds')) ?? {}; } catch { return {}; } })();
const remember = () => { try { localStorage.setItem('pixvids.folds', JSON.stringify(folds)); } catch { /* private window: it just isn't remembered */ } };
/** A section that opens and closes, and stays the way this person left it. `hint` shows beside the title. */
export function fold(id, title, { open = false, hint = null } = {}, ...children) {
  const el = h('details.panel.fold', { 'data-fold': id, open: folds[id] ?? open }, h('summary', h('h2', title), hint ? h('span.small.muted', hint) : null), h('div.stack', children));
  // The first toggle event is the browser reporting how it started.
  el.addEventListener('toggle', () => { if ((folds[id] ?? open) !== el.open) { folds[id] = el.open; remember(); } });
  return el;
}
export function foldAll(open) {
  for (const el of document.querySelectorAll('[data-fold]')) { el.open = open; folds[el.dataset.fold] = open; }
  remember();
}
/** A picture from a video's filmstrip, which is 40 frames wide. */
export const still = (video, t, duration) => ({ 'background-image': `url(/api/media/videos/${video}/strip)`, 'background-size': '4000% 100%', 'background-position': `${(Math.min(39, Math.floor((t / duration) * 40)) / 39) * 100}% 0` });
