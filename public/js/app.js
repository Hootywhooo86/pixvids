import { api, foldAll, h, replace, setup, toast } from './lib.js';
import { mascot, pixel } from './pixels.js';

const page = document.getElementById('page'), nav = document.getElementById('nav');
const ROUTES = [
  [/^#?\/?$/, 'Videos', () => import('./library.js')],
  [/^#\/video\/([\w-]+)$/, 'Videos', () => import('./studio.js')],
  [/^#\/montage$/, 'Montage', () => import('./montages.js')],
  [/^#\/montage\/([\w-]+)$/, 'Montage', () => import('./montage.js')],
  [/^#\/me$/, 'Creator Intelligence', () => import('./me.js')],
  [/^#\/playbook$/, 'Playbook', () => import('./playbook.js')],
  [/^#\/settings$/, 'Settings', () => import('./settings.js')],
];
const LINKS = [['#/', 'Videos', 'film'], ['#/montage', 'Montage', 'scissors'], ['#/me', 'Creator Intelligence', 'brain'], ['#/playbook', 'Playbook', 'book'], ['#/settings', 'Settings', 'gear']];
document.querySelector('.logo').prepend(pixel('clapper', 40));
let leave = null, turn = 0;

const all = document.getElementById('fold-all');
all.onclick = () => { const open = !document.querySelector('[data-fold][open]'); foldAll(open); label(); };
const label = () => { all.hidden = !document.querySelector('[data-fold]'); all.textContent = document.querySelector('[data-fold][open]') ? 'Collapse all' : 'Expand all'; };
new MutationObserver(label).observe(page, { childList: true, subtree: true, attributes: true, attributeFilter: ['open'] });

async function show() {
  const mine = ++turn;
  leave?.();
  leave = null;
  const [re, name, load] = ROUTES.find(([re]) => re.test(location.hash)) ?? ROUTES[0];
  replace(nav, LINKS.map(([href, label, icon]) => h('a', { href, 'aria-current': label === name ? 'page' : null }, pixel(icon, 24), label)));
  const el = h('div');
  replace(page, h('div.working', mascot(60), h('p.muted', 'Loading…')));
  try {
    const { render } = await load();
    const done = await render(el, ...(re.exec(location.hash) ?? []).slice(1));
    if (mine !== turn) return done?.();
    leave = done;
    replace(page, el);
  } catch (e) {
    if (mine === turn) replace(page, h('div.panel.stack', h('h1', "That didn't open"), h('p', e.message), h('a', { href: '#/' }, 'Back to your videos')));
    console.error(e);
  }
}

/** A newer Pixvids. Hidden for good for this version once closed; Settings still shows it. */
function news({ newer }) {
  const box = document.getElementById('news');
  let closed = null;
  try { closed = localStorage.getItem('pixvids.news'); } catch { /* private window */ }
  if (!newer || closed === newer.version) return replace(box);
  replace(box, h('div.news', pixel('bell', 24), h('span', `Pixvids ${newer.version} is here.`), h('a.btn.go', { href: newer.url, target: '_blank', rel: 'noreferrer' }, 'Get it'),
    h('button.btn.link', { onclick: () => { try { localStorage.setItem('pixvids.news', newer.version); } catch { /* private window */ } replace(box); } }, 'Not now')));
}

function signIn({ url, key }) {
  const email = h('input', { type: 'email', autocomplete: 'username', required: true }), password = h('input', { type: 'password', autocomplete: 'current-password', required: true });
  replace(page, h('form.panel.stack', { style: { 'max-width': '420px', margin: '40px auto' }, onsubmit: async (e) => {
    e.preventDefault();
    try {
      // The password goes to the 128bit account service only. Pixvids gets a token and checks it there.
      const res = await fetch(`${url}/auth/v1/token?grant_type=password`, { method: 'POST', headers: { apikey: key, 'content-type': 'application/json' }, body: JSON.stringify({ email: email.value, password: password.value }) });
      const out = await res.json();
      if (!res.ok) throw new Error(out.msg ?? out.error_description ?? 'That email and password did not match.');
      await api('POST', '/api/session', { accessToken: out.access_token });
      start();
    } catch (err) { toast(err.message); }
  } }, h('h1', 'Sign in'), h('p.muted', 'Use the 128bit account you have from the other apps.'), h('label', 'Email', email), h('label', 'Password', password), h('button.btn.go', 'Sign in')));
}

async function start() {
  try {
    Object.assign(setup, await api('GET', '/api/setup'));
    window.onhashchange = show;
    show();
    if (setup.auth === 'local') api('GET', '/api/updates').then(news, () => {}); // a missed look costs nothing: it is tried again next time
  } catch (e) {
    if (e.status === 401) signIn(e.body.signIn);
    else replace(page, h('p.bad', e.message));
  }
}
start();
