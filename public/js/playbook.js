import { act, api, h, nameOf, replace, select, setup, toast, words } from './lib.js';

const QUALITY = { untested: 'Not tested', anecdotal: 'Anecdotal', documented: 'Documented by the source', measured: 'Measured' };
export async function render(el) {
  const list = h('div.grid'), form = h('div');
  const q = h('input', { type: 'search', placeholder: 'bare face to finished makeup look' }), collection = select([['', 'All collections'], ...Object.entries(setup.collections)], '', () => load()), category = select([['', 'Any content'], ...setup.categories.map((c) => [c.id, c.name])], '');
  const status = select([['active', 'In use'], ['draft', 'Waiting for review'], ['retired', 'Retired'], ['', 'All']], 'active', () => load());

  const card = (e) => h('article.panel.stack.tight', h('div.row.spread', h('span.tag', setup.collections[e.collection]), h('span.small.muted', QUALITY[e.evidence_quality] ?? words(e.evidence_quality))), h('h2', e.title), h('p.small', e.description), e.example ? h('p.small.note', e.example) : null, h('p.small', h('strong', 'Why it matters: '), e.annotation),
    h('p.small.muted', e.categories.length ? e.categories.map((c) => nameOf(setup.categories, c)).join(', ') : 'Any content', e.platforms.length ? ` · ${e.platforms.map((x) => nameOf(setup.platforms, x)).join(', ')}` : ''),
    h('p.small', e.performance ? Object.entries(e.performance).map(([k, v]) => `${words(k)}: ${v}`).join(', ') : h('span.muted', 'No performance figures.')),
    h('details.small', h('summary', 'Source and rights'), h('p', `${words(e.source_type)}: `, /^https:\/\//.test(e.source_ref) ? h('a', { href: e.source_ref, target: '_blank', rel: 'noreferrer' }, e.source_ref) : e.source_ref, `, ${e.source_date}`), h('p', `Rights: ${e.rights}`), h('p', `Added ${new Date(e.created_at).toLocaleDateString()}, version ${e.version}, confidence ${Math.round(e.confidence * 100)}%`)),
    setup.admin ? h('div.row', h('button.btn', { onclick: () => edit(e) }, 'Edit'),
      e.status === 'draft' ? h('button.btn.go', { onclick: act(async () => { await api('POST', `/api/playbook/${e.id}/review`, { version: e.version, decision: 'approve' }); toast('Now in use.'); load(); }) }, 'Approve') : null,
      e.status !== 'retired' ? h('button.btn', { onclick: act(async () => { await api('POST', `/api/playbook/${e.id}/review`, { version: e.version, decision: 'retire' }); load(); }) }, 'Retire')
        : h('button.btn.warn', { onclick: act(async () => { if (!confirm('Delete every version of this entry for good? Past analyses keep only its id.')) return; await api('DELETE', `/api/playbook/${e.id}`); load(); }) }, 'Delete')) : null);

  async function load() {
    const p = new URLSearchParams();
    if (collection.value) p.set('collection', collection.value);
    let out, note = null;
    if (q.value.trim()) {
      p.set('q', q.value.trim());
      if (category.value) p.set('category', category.value);
      const r = await api('GET', `/api/playbook/search?${p}`);
      out = r.entries;
      if (r.method === 'words') note = 'Search by meaning is off on this server, so this matches words.';
    } else {
      if (setup.admin && status.value) p.set('status', status.value);
      out = await api('GET', `/api/playbook?${p}`);
      if (category.value) out = out.filter((e) => !e.categories.length || e.categories.includes(category.value));
    }
    replace(list, note ? h('p.note', note) : null, out.length ? out.map(card) : h('p.muted', 'Nothing here.'));
  }

  function edit(e) {
    const field = (name, text, area) => { const i = h(area ? 'textarea' : 'input', { value: e?.[name] ?? '', rows: 3, readOnly: name === 'id' && Boolean(e) }); return { name, i, el: h('label', text, i) }; };
    const f = [field('id', 'Id, for example late-reveal'), field('title', 'Title'), field('pattern_class', 'Pattern, for example delayed_reveal'), field('description', 'What it is', true), field('example', 'Example', true), field('annotation', 'Why it matters', true), field('source_ref', 'Source: a link or who says so'), field('source_date', 'Source date, YYYY-MM-DD'), field('rights', 'Rights, for example own words')];
    const pick = (name, options, value) => { const i = select(options, value); return { name, i, el: h('label', words(name), i) }; };
    const s = [pick('collection', Object.entries(setup.collections), e?.collection ?? 'hooks'), pick('source_type', ['editorial', 'platform_doc', 'research', 'licensed_example', 'consented_case'].map((x) => [x, words(x)]), e?.source_type ?? 'editorial'), pick('evidence_quality', ['untested', 'anecdotal', 'documented', 'measured'].map((x) => [x, words(x)]), e?.evidence_quality ?? 'untested')];
    const confidence = h('input', { type: 'number', min: 0, max: 1, step: 0.05, value: e?.confidence ?? 0.5 });
    const many = (name, options) => { const boxes = options.map((o) => [o.id, h('input', { type: 'checkbox', checked: e?.[name]?.includes(o.id) })]); return { value: () => boxes.filter(([, b]) => b.checked).map(([id]) => id), el: h('fieldset.row', { style: { border: 0, padding: 0 } }, h('legend.small', { style: { 'font-weight': 600 } }, `${words(name)} (none means any)`), boxes.map(([id, b]) => h('label.check', b, nameOf(options, id)))) }; };
    const cats = many('categories', setup.categories), plats = many('platforms', setup.platforms);
    const figures = h('textarea', { rows: 2, placeholder: 'completion_rate: 0.71', value: Object.entries(e?.performance ?? {}).map(([k, v]) => `${k}: ${v}`).join('\n') });
    replace(form, h('section.panel.stack', h('h2', e ? `A new version of “${e.title}”` : 'New entry'), h('div.fields', { style: { 'grid-template-columns': 'repeat(auto-fit, minmax(260px, 1fr))' } }, f.map((x) => x.el), s.map((x) => x.el), h('label', 'Confidence, 0 to 1', confidence), h('label', 'Performance figures, one per line', figures)), cats.el, plats.el,
      h('p.small.muted', 'Only enter figures that the source states. Figures need a source, and an entry stays a draft until someone approves it.'),
      h('div.row', h('button.btn.go', { onclick: act(async () => {
        const perf = Object.fromEntries(figures.value.split('\n').map((l) => l.split(':').map((x) => x.trim())).filter(([k, v]) => k && v).map(([k, v]) => [k, Number.isNaN(+v) ? v : +v]));
        await api('POST', '/api/playbook', { ...Object.fromEntries([...f, ...s].map((x) => [x.name, x.i.value])), confidence: +confidence.value, categories: cats.value(), platforms: plats.value(), performance: Object.keys(perf).length ? perf : null });
        replace(form); status.value = 'draft'; toast('Saved as a draft.'); load();
      }) }, 'Save draft'), h('button.btn', { onclick: () => replace(form) }, 'Cancel'))));
    form.scrollIntoView({ block: 'start' });
  }
  replace(el, h('div.stack', h('div.row.spread', h('h1', 'Viral playbook'), setup.admin ? h('button.btn.go', { onclick: () => edit(null) }, 'Add an entry') : null),
    h('p.muted', { style: { 'max-width': '70ch' } }, 'The patterns an analysis can draw on. Most of these are editorial starting points that nobody has measured yet, and each one says so.'),
    h('form.fields', { onsubmit: (e) => { e.preventDefault(); act(load)(); } }, h('label', 'Describe what you are making', q), h('label', 'Content', category), h('label', 'Collection', collection), setup.admin ? h('label', 'Status', status) : null, h('button.btn', 'Search')), form, list));
  await load();
}
