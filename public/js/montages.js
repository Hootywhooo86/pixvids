// Montage projects, and the music that may be used in them.
import { ASPECTS, CAPTIONS } from '/shared/edit.js';
import { LICENCES, MOODS, STRUCTURES, TRANSITIONS } from '/shared/montage.js';
import { pixel } from './pixels.js';
import { act, api, clock, fold, h, nameOf, replace, select, sendFile, setup, still, words } from './lib.js';

const STATUS = { draft: 'Not made yet', queued: 'Waiting', failed: 'Failed', cancelled: 'Stopped' };

/** The choices a montage starts from. `read()` gives them back. */
export function briefForm(b = {}) {
  const v = { duration: 30, aspect: '9:16', platform: 'tiktok', style: 'auto', mood: 'auto', transition: 'auto', captions: 'auto', commercial: false, wish: '', ...b };
  const set = (k) => (x) => (v[k] = x), auto = ['auto', 'Pixvids chooses'];
  return {
    read: () => v,
    el: h('div.stack', h('div.fields',
      h('label', 'Length', select([15, 30, 45, 60, 90, 120, 180].map((n) => [String(n), n < 60 ? `${n} seconds` : `${n / 60} minute${n > 60 ? 's' : ''}`]), String(v.duration), (x) => (v.duration = +x))),
      h('label', 'Shape', select(Object.keys(ASPECTS).map((a) => [a, a]), v.aspect, set('aspect'))),
      h('label', 'For', select(setup.platforms.map((p) => [p.id, p.name]), v.platform, set('platform')))),
    h('label', 'What do you want? (optional)', h('textarea', { rows: 2, maxLength: 300, value: v.wish, placeholder: 'For example: the whole day of the race, ending on the medal', oninput: (e) => (v.wish = e.target.value) })),
    h('details', h('summary.small', 'More choices'), h('div.fields', { style: { 'margin-top': '12px' } },
      h('label', 'Style', select([auto, ...Object.entries(STRUCTURES)], v.style, set('style'))), h('label', 'Music mood', select([auto, ...MOODS.map((m) => [m, words(m)])], v.mood, set('mood'))),
      h('label', 'Transitions', select([auto, ['cut', 'Straight cuts'], ...Object.entries(TRANSITIONS)], v.transition, set('transition'))),
      h('label', 'Captions', select([auto, ...Object.entries(CAPTIONS).map(([k, s]) => [k, s.name]), ['none', 'No captions']], v.captions, set('captions')))),
    h('label.check', { style: { 'margin-top': '12px' } }, h('input', { type: 'checkbox', checked: v.commercial, onchange: (e) => (v.commercial = e.target.checked) }), 'This is commercial: an ad, a sponsor or a product'))),
  };
}
/** Tick boxes for the footage. The order they are ticked in is kept. */
export function videoPicker(videos, chosen = []) {
  const ids = new Set(chosen);
  return { read: () => [...ids], el: h('div.stack.tight', { style: { 'max-height': '340px', 'overflow-y': 'auto' } }, videos.map((v) => h('label.pick', h('input', { type: 'checkbox', checked: ids.has(v.id), onchange: (e) => (e.target.checked ? ids.add(v.id) : ids.delete(v.id)) }), h('span.shot', { style: still(v.id, v.duration_s * 0.2, v.duration_s) }), h('span', h('strong', v.title), h('br'), h('span.small.muted', clock(v.duration_s)))))) };
}

export async function render(el) {
  let timer = 0, gone = false;
  const projects = h('div.stack.tight'), trackList = h('div.stack'), waiting = h('div.stack.tight');
  const videos = (await api('GET', '/api/videos')).filter((v) => v.status === 'ready');
  const picker = videoPicker(videos), brief = briefForm(), title = h('input', { value: 'New montage', maxLength: 200 });
  const pick = h('input', { type: 'file', accept: 'audio/*', multiple: true, hidden: true, onchange: () => { for (const f of pick.files) addTrack(f); pick.value = ''; } });

  function addTrack(file) {
    const bar = h('progress', { max: 1, value: 0 }), row = h('div.stack.tight', h('strong', file.name), bar);
    waiting.append(row);
    act(async () => {
      const t = await api('POST', '/api/tracks', { name: file.name, bytes: file.size });
      try { await sendFile(`/api/tracks/${t.id}/source`, file, (x) => (bar.value = x)); } catch (e) { await api('DELETE', `/api/tracks/${t.id}`).catch(() => {}); throw e; }
      await refresh();
    })().finally(() => row.remove());
  }
  const open = new Set();
  function trackRow(t) {
    const a = t.analysis;
    const cleared = t.rights_confirmed_at ? t.platforms.length ? `Cleared for ${t.platforms.map((p) => nameOf(setup.platforms, p)).join(', ')}${t.commercial ? ', commercial use too' : ', not commercial'}${t.expires_on ? `, until ${t.expires_on}` : ''}` : 'No platforms chosen, so it can\'t be used yet' : 'Rights not confirmed, so it can\'t be used yet';
    const remove = h('button.btn.link', { onclick: act(async () => { if (!confirm(`Delete "${t.title}"? Montages that use it lose their music.`)) return; await api('DELETE', `/api/tracks/${t.id}`); refresh(); }) }, 'Delete');
    if (t.status !== 'ready') return h('div.track.stack.tight', h('strong', t.title), h('p', { className: `small ${t.status === 'rejected' ? 'bad' : 'muted'}` }, t.status === 'rejected' ? t.error : t.status === 'uploading' ? 'Upload not finished' : 'Finding the beat…'), t.status === 'preparing' ? null : remove);
    const f = { title: t.title, artist: t.artist, genre: t.genre, moods: [...t.moods], licence: t.licence, licenceDetails: t.licence_details, restrictions: t.restrictions, platforms: [...t.platforms], commercial: t.commercial, expiresOn: t.expires_on, confirmed: Boolean(t.rights_confirmed_at) };
    const text = (k, label, props) => h('label', label, h('input', { value: f[k] ?? '', oninput: (e) => (f[k] = e.target.value), ...props }));
    const tick = (k, v, label) => h('label.check', h('input', { type: 'checkbox', checked: f[k].includes(v), onchange: (e) => (f[k] = e.target.checked ? [...f[k], v] : f[k].filter((x) => x !== v)) }), label);
    return h('div.track.stack.tight', h('strong', t.title, t.artist ? ` by ${t.artist}` : ''), h('p.small.muted', [clock(t.duration_s), a.bpm ? `${Math.round(a.bpm)} BPM` : 'no steady beat', `energy ${a.energy} of 100`, ...t.moods.map(words)].join(' · ')), h('p.small', { className: `small ${t.rights_confirmed_at && t.platforms.length ? 'good' : 'bad'}` }, cleared),
      h('audio', { src: `/api/media/tracks/${t.id}/play`, controls: true, preload: 'none', style: { width: '100%', height: '36px' } }),
      h('details', { open: open.has(t.id), ontoggle: (e) => (e.target.open ? open.add(t.id) : open.delete(t.id)) }, h('summary', 'Details and rights'), h('div.stack', { style: { 'margin-top': '12px' } },
        h('div.fields', text('title', 'Title'), text('artist', 'Artist'), text('genre', 'Genre')),
        h('div.stack.tight', h('h3', 'Mood'), h('div.row', MOODS.map((m) => tick('moods', m, words(m))))),
        h('div.fields', h('label', 'Licence', select([['', 'Choose one'], ...Object.entries(LICENCES)], f.licence ?? '', (v) => (f.licence = v || null))), text('expiresOn', 'Ends on (optional)', { type: 'date' })),
        text('licenceDetails', 'Where the licence is from', { placeholder: 'Order number, link, or how you made it' }), text('restrictions', 'Conditions, such as credit (optional)'),
        h('div.stack.tight', h('h3', 'May be used on'), h('div.row', setup.platforms.map((p) => tick('platforms', p.id, p.name)))),
        h('label.check', h('input', { type: 'checkbox', checked: f.commercial, onchange: (e) => (f.commercial = e.target.checked) }), 'Commercial use is allowed'),
        h('label.check', h('input', { type: 'checkbox', checked: f.confirmed, onchange: (e) => (f.confirmed = e.target.checked) }), 'I hold the rights described here'),
        h('p.small.muted', "Pixvids goes by what you state and can't check a licence. A song being online, or in an app's library, doesn't mean you may use it here."),
        h('div.row', h('button.btn.go', { onclick: act(async () => { await api('PATCH', `/api/tracks/${t.id}`, f); open.delete(t.id); refresh(); }) }, 'Save'), remove))));
  }
  async function refresh() {
    const [montages, tracks] = await Promise.all([api('GET', '/api/montages'), api('GET', '/api/tracks')]);
    if (gone) return;
    replace(projects, montages.length ? montages.map((m) => h('div.row.spread', h('a', { href: `#/montage/${m.id}` }, h('strong', m.title)), h('span.small.muted', `${m.videos?.length ?? 0} video${m.videos?.length === 1 ? '' : 's'} · ${m.status === 'done' ? `${m.versions} version${m.versions === 1 ? '' : 's'}` : m.status === 'running' ? `${m.stage}…` : STATUS[m.status]}`),
      h('button.btn.link', { onclick: act(async () => { if (!confirm(`Delete "${m.title}" and its exports? Your videos stay.`)) return; await api('DELETE', `/api/montages/${m.id}`); refresh(); }) }, 'Delete'))) : h('p.small.muted', 'None yet.'));
    // Someone may be typing in a rights form, so the list only changes when a track did.
    const now = JSON.stringify(tracks);
    if (trackList.now !== now) (trackList.now = now), replace(trackList, tracks.length ? tracks.map(trackRow) : h('p.small.muted', 'No music yet. Montages work without it.'));
    clearTimeout(timer);
    if (tracks.some((t) => t.status === 'preparing') || montages.some((m) => ['queued', 'running'].includes(m.status))) timer = setTimeout(() => refresh().catch(() => {}), 1500);
  }
  await refresh();
  const create = act(async () => {
    const m = await api('POST', '/api/montages', { title: title.value, videos: picker.read(), brief: brief.read() });
    await api('POST', `/api/montages/${m.id}/generate`);
    location.hash = `#/montage/${m.id}`;
  });
  replace(el, h('div.stack', h('h1', 'Montage'), h('p.muted', { style: { 'max-width': '70ch' } }, 'Pick several videos. Pixvids finds the useful pieces, puts them in an order that builds, and gives you up to three versions to edit.'),
    h('div.grid', { style: { 'grid-template-columns': 'repeat(auto-fit, minmax(min(100%, 380px), 1fr))', 'align-items': 'start' } },
      h('div.stack', fold('mo-new', 'New montage', { open: true }, videos.length ? [h('label', 'Name', title), h('div.stack.tight', h('h3', 'Videos'), picker.el), brief.el, setup.ai.ready ? h('button.btn.go', { onclick: create, style: { 'justify-self': 'start' } }, pixel('scissors', 18), 'Make it') : h('p.small.bad', 'AI is not set up. ', h('a', { href: '#/settings' }, 'Add a key in Settings'), '.')] : h('p', 'Add some videos first, on ', h('a', { href: '#/' }, 'your videos'), '.'))),
      h('div.stack', fold('mo-list', 'Your montages', { open: true }, projects),
        fold('mo-music', 'Your music', { hint: 'yours, with its rights' }, h('p.small.muted', 'There is no built-in music, because Pixvids holds no licences. Add tracks you made or have a licence for. They stay here and are never sent to the AI.'), h('div', h('button.btn', { onclick: () => pick.click() }, pixel('note', 18), 'Add music'), pick), waiting, trackList)))));
  return () => { gone = true; clearTimeout(timer); };
}
