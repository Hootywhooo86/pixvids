import { mascot, pixel, scene } from './pixels.js';
import { act, api, clock, h, replace, sendFile, setup } from './lib.js';

const RESULT = { strong_moments: 'Strong moments found', promising_only: 'Promising moments only', no_strong_moments: 'No strong moments', insufficient_evidence: 'Not enough to judge' };
export async function render(el) {
  const uploads = h('div.stack'), list = h('div.grid');
  const pick = h('input', { type: 'file', accept: 'video/*,.mkv', multiple: true, hidden: true, onchange: () => { add(pick.files); pick.value = ''; } });
  const drop = h('section.drop', {
    ondragover: (e) => { e.preventDefault(); drop.classList.add('over'); }, ondragleave: () => drop.classList.remove('over'),
    ondrop: (e) => { e.preventDefault(); drop.classList.remove('over'); add(e.dataTransfer.files); },
  }, mascot(80), h('h2', 'Drop in a long video or stream recording'), h('button.btn.go', { onclick: () => pick.click() }, pixel('upload', 18), 'Choose videos'), pick,
  h('p.muted.small', setup.ai.ready
    ? `Videos stay on ${setup.auth === 'local' ? 'this device' : 'this server'}. When you ask for an analysis, its sound and some still frames go to ${setup.ai.service}.`
    : ['Finding moments needs an AI key. ', h('a', { href: '#/settings' }, 'Add one in Settings'), '. Cutting, reframing and exporting work without it.']));
  let timer, gone = false;

  function add(files) {
    for (const file of files) {
      const bar = h('progress', { max: 1, value: 0 }), stop = new AbortController();
      const row = h('div.panel.stack.tight', h('div.row.spread', h('strong', file.name), h('button.btn.link', { onclick: () => stop.abort() }, 'Cancel')), bar);
      uploads.append(row);
      act(async () => {
        const v = await api('POST', '/api/videos', { name: file.name, bytes: file.size });
        try { await sendFile(`/api/videos/${v.id}/source`, file, (x) => (bar.value = x), stop.signal); } catch (e) {
          await api('DELETE', `/api/videos/${v.id}`).catch(() => {});
          if (!stop.signal.aborted) throw e;
        } finally { row.remove(); }
        await refresh();
      })().finally(() => row.remove());
    }
  }
  const status = (v) => v.status === 'uploading' ? 'Upload not finished' : v.status === 'preparing' ? 'Reading the video…' : v.status === 'rejected' ? v.error
    : v.run?.status === 'running' || v.run?.status === 'queued' ? `${v.run.stage}…` : v.run?.status === 'failed' ? 'Analysis failed' : v.run?.result ? RESULT[v.run.result] : 'Not analysed yet';
  async function refresh() {
    const all = await api('GET', '/api/videos');
    if (gone) return;
    replace(list, all.map((v) => {
      const open = v.status === 'ready';
      return h(open ? 'a.card' : 'div.card', { href: open ? `#/video/${v.id}` : null }, h('div.thumb', { style: open ? { 'background-image': `url(/api/media/videos/${v.id}/strip)`, 'background-position': '20.5% 0' } : {} }),
        h('div.body', h('h2', v.title), h('p.small', { className: `small ${v.status === 'rejected' ? 'bad' : 'muted'}` }, status(v)), open ? h('p.muted.small', clock(v.duration_s), v.clips ? ` · ${v.clips} clip${v.clips > 1 ? 's' : ''}` : '') : h('button.btn.link', { onclick: act(async () => { await api('DELETE', `/api/videos/${v.id}`); refresh(); }) }, 'Remove')));
    }));
    if (!all.length) replace(list, h('p.muted', 'No videos yet.'));
    clearTimeout(timer);
    if (all.some((v) => v.status === 'preparing' || ['queued', 'running'].includes(v.run?.status))) timer = setTimeout(() => refresh().catch(() => {}), 1500);
  }
  replace(el, h('div.stack', scene(), h('h1', 'Your videos'), drop, uploads, list));
  await refresh();
  return () => { gone = true; clearTimeout(timer); };
}
