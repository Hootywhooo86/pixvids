import { act, api, clock, fold, h, nameOf, replace, select, setup, toast, words } from './lib.js';

const label = (dimension, value) => (dimension === 'category' ? nameOf(setup.categories, value) : words(value));
export async function render(el) {
  const x = await api('GET', '/api/me/intelligence');
  const refresh = () => render(el);
  const { preferences: p, habits: b } = x;
  const because = (e) => e.picked != null ? `You picked it ${e.picked} of ${e.of} times, across ${e.videos} videos` : `You kept ${e.chosen} and passed on ${e.rejected}, across ${e.videos} videos. You keep ${Math.round(e.usualRate * 100)}% overall`;
  const chips = (list, d) => list.length ? h('div.row', list.map((v) => h('span.tag', `${label(d, v.value)} × ${v.count}`))) : h('p.small.muted', 'Nothing yet.');

  const dims = Object.keys(setup.values);
  let dim = 'caption_style';
  const valueBox = h('label', 'Value'), direction = select([['prefer', 'I prefer'], ['avoid', 'I avoid']], 'prefer');
  let value;
  const drawValue = () => replace(valueBox, 'Value', (value = select(setup.values[dim].map((v) => [v, label(dim, v)]), null)));
  drawValue();

  const pct = (v) => (v == null ? '–' : `${Math.round(v * 100)}%`);
  const perf = x.performance;
  const n = (name, text, step = 1) => { const i = h('input', { type: 'number', min: 0, step, inputMode: 'decimal' }); return { name, i, el: h('label', text, i) }; };

  replace(el, h('div.stack', h('h1', 'Creator Intelligence'),
    h('p.muted', { style: { 'max-width': '70ch' } }, 'What Pixvids has learned about how you work. It is kept apart from the shared playbook, only you can see it, and you can correct or delete any of it.'),
    h('div.grid', { style: { 'grid-template-columns': 'repeat(auto-fit, minmax(330px, 1fr))', 'align-items': 'start' } },
      fold('me-said', 'You said', { open: true, hint: `${p.explicit.length} set` }, p.explicit.length ? h('ul.plain.stack.tight', p.explicit.map((q) => h('li.row.spread', h('span', h('strong', q.direction === 'prefer' ? 'Prefer ' : 'Avoid '), label(q.dimension, q.value), h('span.muted.small', ` · ${setup.dimensions[q.dimension]}`)), h('button.btn.link', { onclick: act(async () => { await api('DELETE', `/api/me/preferences/${q.id}`); refresh(); }) }, 'Remove')))) : h('p.small.muted', 'Nothing yet. What you set here always outranks what is learned.'),
        h('div.fields', h('label', 'About', select(dims.map((d) => [d, setup.dimensions[d]]), dim, (v) => { dim = v; drawValue(); })), h('label', 'Wish', direction), valueBox, h('button.btn', { onclick: act(async () => { await api('PUT', '/api/me/preferences', { dimension: dim, value: value.value, direction: direction.value }); refresh(); }) }, 'Add'))),
      fold('me-learned', 'Pixvids noticed', { hint: `${p.inferred.length} found` }, p.inferred.length ? h('ul.plain.stack', p.inferred.map((q) => h('li.stack.tight', h('div.row.spread', h('span', h('strong', q.direction === 'prefer' ? 'You tend to prefer ' : 'You tend to avoid '), label(q.dimension, q.value), h('span.muted.small', ` · ${setup.dimensions[q.dimension]}`)), h('button.btn.link', { onclick: act(async () => { await api('PATCH', `/api/me/preferences/${q.id}`, { status: 'dismissed' }); refresh(); }) }, "That's wrong")), h('p.small.muted', `${because(q.evidence)}.${p.inForce.includes(q.id) ? '' : ' Not used, because you said otherwise.'}`))))
        : h('p.small.muted', `Nothing yet. A habit counts after ${x.learned.needs.minDecisions} decisions of one kind over ${x.learned.needs.minVideos} videos. Decisions so far: ${x.learned.decisions}. Videos: ${x.learned.videos}.`),
        p.dismissed.length ? h('details', h('summary', `Dismissed (${p.dismissed.length})`), h('ul.plain', p.dismissed.map((q) => h('li.row.spread', label(q.dimension, q.value), h('button.btn.link', { onclick: act(async () => { await api('PATCH', `/api/me/preferences/${q.id}`, { status: 'active' }); refresh(); }) }, 'Bring back'))))) : null)),
    fold('me-habits', 'Your habits', {}, h('div.grid',
      h('div.stack.tight', h('h3', 'Content you keep'), chips(b.categories, 'category')), h('div.stack.tight', h('h3', 'Patterns you keep'), chips(b.patterns, 'moment_type')), h('div.stack.tight', h('h3', 'Hooks you keep'), chips(b.hooks, 'hook_type')),
      h('div.stack.tight', h('h3', 'Clip length'), h('p', b.length ? `Usually ${b.length.typical}s, from ${b.length.shortest}s to ${b.length.longest}s` : h('span.small.muted', 'No clips yet.'))),
      h('div.stack.tight', h('h3', 'Captions and shape'), chips([...b.captions, ...b.shapes], 'caption_style')),
      h('div.stack.tight', h('h3', 'How you move the edges'), h('p', b.boundaries ? `On ${b.boundaries.clips} clip${b.boundaries.clips > 1 ? 's' : ''}: start ${b.boundaries.start > 0 ? '+' : ''}${b.boundaries.start}s, end ${b.boundaries.end > 0 ? '+' : ''}${b.boundaries.end}s` : h('span.small.muted', 'No recommended clip has been trimmed yet.'))),
      h('div.stack.tight', h('h3', 'Why you pass'), chips(b.rejections, 'reason')))),
    fold('me-accuracy', 'How good are the recommendations?', {},
      h('div.scroll', h('table', h('thead', h('tr', ['Pixvids said', 'You kept', 'You passed'].map((t) => h('th', t)))), h('tbody', x.agreement.map((a) => h('tr', h('td', words(a.verdict)), h('td', a.chosen), h('td', a.rejected)))))),
      x.accuracy.status === 'measured' ? h('p', `Of two published clips, the one Pixvids scored higher did better ${pct(x.accuracy.pairwise.accuracy)} of the time. Chance is 50%. Based on ${x.accuracy.samples} posts.`)
        : h('p.muted', `Whether the scores predict results isn't known yet: that takes ${x.accuracy.needed} measured posts made from recommendations. There are ${x.accuracy.samples}.`)),
    fold('me-posts', 'Published clips', { hint: String(perf.length) }, h('p.small.muted', 'Type in the numbers from each app, about a week after posting. Each post is compared with your own others on that platform. Views show reach, but are not counted as success.'),
      perf.length ? h('div.scroll', h('table', h('thead', h('tr', ['Clip', 'Posted', 'Predicted', 'Views', 'Result', ''].map((t) => h('th', t)))), h('tbody', perf.map((r) => {
        const row = h('tr', h('td', r.url ? h('a', { href: r.url, target: '_blank', rel: 'noreferrer' }, r.title ?? 'Post') : r.title ?? 'Post', h('br'), h('span.small.muted', nameOf(setup.platforms, r.platform))), h('td', new Date(r.published_at).toLocaleDateString()), h('td', r.predicted == null ? '–' : Math.round(r.predicted)), h('td', r.latest?.views?.toLocaleString() ?? '–'), h('td', { style: { 'max-width': '340px' } }, r.outcome.demonstrated ? h('span.tag.strong', 'Demonstrated') : null, h('p.small', r.outcome.summary)),
          h('td', h('button.btn', { onclick: () => numbers(r, row) }, 'Add numbers'), ' ', h('button.btn.link', { onclick: act(async () => { if (!confirm('Remove this post and its numbers?')) return; await api('DELETE', `/api/publications/${r.id}`); refresh(); }) }, 'Remove')));
        return row;
      })))) : h('p.small.muted', 'None yet.'), h('div', h('button.btn', { onclick: act(addPost) }, 'Add a published clip')), h('div', { id: 'post-form' })),
    fold('me-sharing', 'Sharing what works', {}, h('p.small.muted', 'Off unless you turn it on, and each is separate. No titles, words, pictures or names are ever included.'),
      [['global_patterns', 'Count my results in shared patterns', 'For example: how confession hooks do in comedy. A pattern only exists once 20 creators are in it, and each counts once. Turning this off removes you from the next build.'], ['training_dataset', 'Use my scores, choices and results to train the scoring', 'Rows of numbers and categories under a random name.']].map(([scope, title, text]) => h('div', h('label.check', h('input', { type: 'checkbox', checked: x.consents[scope], onchange: act(async (e) => { await api('PUT', '/api/me/consents', { scope, granted: e.target.checked }); toast('Saved.'); }) }), title), h('p.small.muted', text)))),
    fold('me-data', 'Your data', {}, h('div.row', h('a.btn', { href: '/api/me/export', download: 'pixvids-data.json' }, 'Download everything'),
      h('button.btn', { onclick: act(async () => { if (!confirm('Forget every decision and everything learned from them? Your own settings, videos and clips stay.')) return; await api('POST', '/api/me/reset', { what: 'learned' }); refresh(); }) }, 'Reset what was learned'),
      h('button.btn.warn', { onclick: act(async () => { if (prompt('This deletes your videos, clips, results and preferences for good. Type: delete everything') !== 'delete everything') return; await api('DELETE', '/api/me', { confirm: 'delete everything' }); location.hash = '#/'; location.reload(); }) }, 'Delete everything')))));

  async function addPost() {
    const box = el.querySelector('#post-form');
    const videos = await api('GET', '/api/videos');
    const clips = (await Promise.all(videos.filter((v) => v.clips).map((v) => api('GET', `/api/videos/${v.id}`)))).flatMap((d) => d.clips.map((c) => [c.id, `${c.title} (${clock(c.end_s - c.start_s)})`]));
    const clip = select([...clips, ['', 'Not made in Pixvids']], clips[0]?.[0] ?? ''), platform = select(setup.platforms.map((q) => [q.id, q.name]), 'tiktok'), date = h('input', { type: 'date', max: new Date().toISOString().slice(0, 10) }), url = h('input', { type: 'url', placeholder: 'https://' }), length = n('durationS', 'Length in seconds', 0.1);
    replace(box, h('div.fields', h('label', 'Clip', clip), h('label', 'Platform', platform), h('label', 'Date posted', date), h('label', 'Link (optional)', url), length.el, h('button.btn.go', { onclick: act(async () => { await api('POST', '/api/publications', { clipId: clip.value || undefined, platform: platform.value, publishedAt: date.value, url: url.value || undefined, durationS: length.i.value ? +length.i.value : undefined }); refresh(); }) }, 'Save')), h('p.small.muted', 'Length is only needed for posts made elsewhere. Those help too: they show what is usual for you.'));
  }
  function numbers(r, row) {
    const f = [n('views', 'Views'), n('avgWatchS', 'Average watch, seconds', 0.1), n('completionRate', 'Watched to the end, %', 0.1), n('shares', 'Shares'), n('saves', 'Saves'), n('comments', 'Comments'), n('likes', 'Likes'), n('follows', 'New followers')];
    const on = h('input', { type: 'date', max: new Date().toISOString().slice(0, 10) });
    row.after(h('tr', h('td', { colSpan: 6 }, h('div.fields', f.map((q) => q.el), h('label', 'Numbers from', on), h('button.btn.go', { onclick: act(async () => {
      const body = Object.fromEntries(f.filter((q) => q.i.value !== '').map((q) => [q.name, q.name === 'completionRate' ? +q.i.value / 100 : +q.i.value]));
      if (on.value) body.capturedAt = on.value;
      await api('POST', `/api/publications/${r.id}/snapshots`, body);
      refresh();
    }) }, 'Save')), h('p.small.muted', 'Leave out what the app does not show.'))));
  }
}
