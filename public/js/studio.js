import { ASPECTS, CAPTIONS, lengthOf } from '/shared/edit.js';
import { act, api, clock, fine, fold, h, nameOf, replace, select, setup, toast, words } from './lib.js';
import { mascot, pixel } from './pixels.js';
import { createPlayer } from './player.js';

const VERDICT = { strong: 'Strong', promising: 'Promising', not_recommended: 'Not recommended' };
const LEVELS = ['interesting', 'emotionally_compelling', 'highly_engaging', 'viral_potential', 'demonstrated'];
const HUES = ['#a78bfa', '#ff9f1c', '#4ade80', '#facc15'];
const RESULT = {
  strong_moments: null, promising_only: 'Nothing here is a clear winner. These are the closest, with what holds them back.',
  no_strong_moments: 'No strong moments in this video. That is a normal result. What was considered is listed below, with the reasons.', insufficient_evidence: 'There was too little speech or picture to judge this video.',
};

export async function render(el, id) {
  let data = await api('GET', `/api/videos/${id}`);
  const { video } = data;
  if (video.status !== 'ready') { location.hash = '#/'; return; }
  const spoken = data.evidence?.words ?? [];
  let moment = null, clip = null, timer = 0, saveTimer = 0, zoom = 1, saving = Promise.resolve(), gone = false;

  // ---------- player and timeline ----------
  const now = h('span.clock');
  const player = createPlayer(`/api/media/videos/${id}/play`, spoken, (t) => {
    now.textContent = clip ? `${fine(t)} · clip ${fine(clip.start_s)} to ${fine(clip.end_s)}` : `${fine(t)} of ${clock(video.duration_s)}`;
    head.style.left = pct(t);
    playBtn.textContent = player.video.paused ? 'Play' : 'Pause';
  });
  const pct = (t) => `${(t / video.duration_s) * 100}%`;
  const playBtn = h('button.btn.on', { onclick: () => player.toggle() }, 'Play');
  const head = h('div.head'), wave = h('canvas', { width: 2400, height: 88 }), momentLane = h('div.lane', { 'data-name': 'Moments' }), clipLane = h('div.lane', { 'data-name': 'Clips' });
  const at = (e) => { const r = inner.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * video.duration_s; };
  const span = h('div.span', { hidden: true });
  for (const side of ['a', 'b']) {
    span.append(h(`button.grip.${side}`, { 'aria-label': side === 'a' ? 'Clip start. Arrow keys move it.' : 'Clip end. Arrow keys move it.',
      onpointerdown: (e) => { e.stopPropagation(); e.target.setPointerCapture(e.pointerId); },
      onpointermove: (e) => { if (e.target.hasPointerCapture(e.pointerId)) bound(side, at(e)); },
      onpointerup: (e) => e.stopPropagation(), onclick: (e) => e.stopPropagation(),
      onkeydown: (e) => { const d = { ArrowLeft: -0.1, ArrowRight: 0.1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); bound(side, (side === 'a' ? clip.start_s : clip.end_s) + d * (e.shiftKey ? 10 : 1)); } } }));
  }
  const inner = h('div.in', { onclick: (e) => player.seek(at(e)) }, h('div.strip', { style: { 'background-image': `url(/api/media/videos/${id}/strip)` } }), wave, momentLane, clipLane, span, head);
  const timeline = h('div.tl', inner);
  function bound(side, t) {
    t = Math.round(Math.max(0, Math.min(video.duration_s, t)) * 100) / 100;
    if (side === 'a') clip.start_s = Math.min(t, clip.end_s - 0.5); else clip.end_s = Math.max(t, clip.start_s + 0.5);
    player.seek(side === 'a' ? clip.start_s : clip.end_s - 0.05);
    save();
  }
  fetch(`/api/media/videos/${id}/signals`).then((r) => r.json()).then(({ levels, cuts }) => {
    const g = wave.getContext('2d'), n = wave.width / 4;
    g.fillStyle = '#6d5bb5';
    for (let i = 0; i < n; i++) {
      const part = levels.slice(Math.floor((i / n) * levels.length), Math.floor(((i + 1) / n) * levels.length) + 1);
      const v = Math.max(0.03, (Math.max(-60, ...part) + 60) / 60) * 84;
      g.fillRect(i * 4, 44 - v / 2, 3, v);
    }
    g.fillStyle = '#ffffff66';
    for (const c of cuts) g.fillRect((c.t / video.duration_s) * wave.width, 0, 2, 88);
  }).catch(() => {});

  /** Overlapping items go on rows of their own, so none hides another. */
  function stack(lane) {
    const ends = [];
    for (const b of [...lane.children].sort((x, y) => x.span[0] - y.span[0])) {
      let r = ends.findIndex((e) => e <= b.span[0]);
      if (r < 0) r = ends.length;
      ends[r] = b.span[1];
      b.style.top = `${r * 32 + 4}px`;
      b.style.height = '26px';
    }
    lane.style.height = `${Math.max(1, ends.length) * 32 + 2}px`;
  }
  function lanes() {
    replace(momentLane, data.moments.map((m) => h(`button.seg.${m.verdict}`, { className: `seg ${m.verdict}${m === moment ? ' on' : ''}${m.feedback?.type === 'moment.rejected' ? ' rejected' : ''}`, style: { left: pct(m.start_s), width: pct(m.end_s - m.start_s) }, title: m.body.title, onclick: (e) => { e.stopPropagation(); openMoment(m); } }, Math.round(m.score), ' ', m.body.title)));
    replace(clipLane, data.clips.map((c) => h('button.seg.clip', { className: `seg clip${c === clip ? ' on' : ''}`, style: { left: pct(c.start_s), width: pct(c.end_s - c.start_s) }, title: c.title, onclick: (e) => { e.stopPropagation(); openClip(c); } }, c.title)));
    data.moments.forEach((m, i) => (momentLane.children[i].span = [m.start_s, m.end_s]));
    data.clips.forEach((c, i) => (clipLane.children[i].span = [c.start_s, c.end_s]));
    stack(momentLane); stack(clipLane);
    span.hidden = !clip;
    if (clip) { span.style.left = pct(clip.start_s); span.style.width = pct(clip.end_s - clip.start_s); }
  }

  // ---------- content DNA ----------
  const dnaBody = h('div.stack.tight'), dnaBox = fold('v-dna', 'Content DNA', {}, dnaBody);
  function drawDna(editing = false) {
    const d = data.dna;
    if (!d) return replace(dnaBody, h('p.muted.small', 'What kind of video this is. It appears after an analysis, and you can correct it.'));
    if (editing) {
      const shares = new Map(d.categories.map((c) => [c.id, c.share]));
      const rows = setup.categories.map((c) => { const i = h('input', { type: 'range', min: 0, max: 100, step: 5, value: Math.round((shares.get(c.id) ?? 0) * 100) }); return { id: c.id, i, el: h('label', c.name, i) }; });
      return replace(dnaBody, h('h3', 'What is it really?'), h('p.muted.small', 'Set how much of each. The next analysis uses your answer.'), h('div.fields', rows.map((r) => r.el)),
        h('div.row', h('button.btn.go', { onclick: act(async () => { data.dna = await api('PUT', `/api/videos/${id}/dna`, { categories: rows.filter((r) => +r.i.value > 0).map((r) => ({ id: r.id, share: +r.i.value / 100 })) }); drawDna(); toast('Saved. Analyse again to use it.'); }) }, 'Save'), h('button.btn', { onclick: () => drawDna() }, 'Cancel')));
    }
    const x = d.details;
    replace(dnaBody,
      h('div.dna', d.categories.map((c, i) => h('span', { style: { background: HUES[i], flex: c.share } }, `${nameOf(setup.categories, c.id)} ${Math.round(c.share * 100)}%`))),
      d.source === 'creator' ? h('p.small.muted', `You set this. Pixvids thought: ${data.modelCategories?.map((c) => nameOf(setup.categories, c.id)).join(', ') || 'nothing yet'}.`) : h('p.small.muted', `${words(x.confidence)} confidence`),
      x.structure ? h('p.small', x.structure) : null,
      h('p.small.muted', [words(x.format), x.tone?.join(', '), x.speakers != null ? `about ${x.speakers} speaker${x.speakers === 1 ? '' : 's'}` : null, x.peopleSeen != null ? `up to ${x.peopleSeen} in frame` : null].filter(Boolean).join(' · ')),
      x.themes?.length ? h('div.row.tight', x.themes.map((t) => h('span.tag', t))) : null,
      x.audience ? h('p.small', h('strong', 'Likely audience: '), x.audience, h('span.muted', ` (${x.audienceBasis})`)) : null, h('button.btn.link', { onclick: () => drawDna(true) }, 'Correct it'));
  }

  // ---------- side panel ----------
  const side = h('div.stack');
  const platform = select(setup.platforms.map((p) => [p.id, p.name]), data.run?.platform ?? 'tiktok');
  const running = () => ['queued', 'running'].includes(data.latest?.status);
  const analyse = act(async () => { await api('POST', `/api/videos/${id}/analyses`, { platform: platform.value }); await reload(); });

  function drawSide() {
    lanes();
    player.show(clip);
    if (clip) return drawClip();
    if (moment) return drawMoment();
    const run = data.run;
    replace(side, fold('v-find', 'Find moments', { open: true },
      running() ? [h('div.working', mascot(60), h('p', { role: 'status' }, `${data.latest.stage}…`)), h('button.btn', { onclick: act(async () => { await api('DELETE', `/api/analyses/${data.latest.id}`); await reload(); }) }, 'Stop')]
        : [h('div.row', h('label', { style: { flex: 1 } }, 'For', platform), h('button.btn.go', { onclick: analyse, disabled: !setup.ai.ready, style: { 'align-self': 'end' } }, run ? 'Analyse again' : 'Analyse')),
          setup.ai.ready ? null : h('p.small.muted', 'AI is not set up. ', h('a', { href: '#/settings' }, 'Add a key in Settings'), '.'), data.latest?.status === 'failed' ? h('p.bad.small', data.latest.error) : null],
      h('button.btn', { onclick: act(async () => { const t = Math.min(player.video.currentTime, Math.max(0, video.duration_s - 1)); addClip(await api('POST', `/api/videos/${id}/clips`, { start: t, end: Math.min(video.duration_s, t + 20) })); }) }, 'Cut a clip by hand')),
    run ? fold('v-moments', 'Moments', { open: true, hint: data.moments.length ? `${data.moments.length}, best first` : 'none' }, RESULT[run.result] ? h('p.note', RESULT[run.result]) : null,
      data.moments.map((m) => h('button.moment', { 'aria-pressed': 'false', onclick: () => openMoment(m) }, h(`span.score.${m.verdict}`, Math.round(m.score)),
        h('span', h('strong', m.body.title), h('br'), h('span.small.muted', `${clock(m.start_s)} to ${clock(m.end_s)} · ${VERDICT[m.verdict]}${m.feedback?.type === 'moment.selected' ? ' · you kept it' : m.feedback?.type === 'moment.rejected' ? ' · you passed' : ''}`)))),
      run.notes?.length ? h('ul.dots.small.muted', run.notes.map((n) => h('li', n))) : null,
      h('p.small.muted', 'Scores are predictions from the evidence in the video. Nothing can promise that a clip goes viral.')) : null,
    dnaBox);
    drawDna();
  }

  function openMoment(m) { moment = m; clip = null; player.video.pause(); player.seek(m.start_s); drawSide(); }
  function openClip(c) { moment = null; clip = c; player.seek(c.start_s); drawSide(); }
  function addClip(c) { data.clips.unshift(c); openClip(c); }
  const back = () => h('button.btn.link', { onclick: async () => { moment = clip = null; await flush(); drawSide(); } }, 'Back to all moments');

  function drawMoment() {
    const m = moment, b = m.body;
    const why = h('details', { ontoggle: async (e) => {
      if (!e.target.open || e.target.children.length > 1) return;
      const x = await api('GET', `/api/moments/${m.id}/explanation`).catch((err) => (toast(err.message), null));
      if (!x) return;
      const lines = (list) => h('ul.dots', list.map((l) => h('li', l)));
      e.target.append(h('dl', { style: { 'margin-top': '12px' } },
        h('div', h('dt', 'Why was this selected?'), h('dd', x.whySelected.answer), h('dd.small.muted', `Counted most: ${x.whySelected.biggestContributions.map((c) => `${c.category} ${c.score}`).join(', ')}`)),
        h('div', h('dt', 'What makes it shareable?'), h('dd', x.whyShareable.answer)),
        h('div', h('dt', 'What makes the hook work?'), h('dd', x.whyHook.answer)),
        h('div', h('dt', 'What could make it do badly?'), h('dd', lines(x.whatCouldGoWrong.weaknesses)), h('dd.small.muted', `Lowest: ${x.whatCouldGoWrong.lowestScores.map((c) => `${c.category} ${c.score}`).join(', ')}`)),
        h('div', h('dt', 'What would you change?'), h('dd', lines(x.whatToChange.map((c) => `${c.what}${c.at ? ` (${c.at})` : ''}`)))),
        h('div', h('dt', 'Could another moment do better?'), h('dd', x.betterMoments.answer, x.betterMoments.moments.length ? lines(x.betterMoments.moments.map((o) => `${o.title} at ${o.at}: ${o.because}`)) : null)),
        h('div', h('dt', 'Has it been proven?'), h('dd', x.demonstrated.summary)),
        h('div', h('dt', 'What informed this?'), h('dd', x.influences.length ? lines(x.influences.map((i) => `${i.source === 'personal' ? 'Your preferences' : 'Playbook'}: ${i.what}`)) : 'Only the video itself.'), h('dd.small.muted', `${x.score.basis} Scoring version ${x.versions.framework}, engine ${x.versions.engine}.`))));
    } }, h('summary', 'Explain this recommendation'));
    const reason = select([['', 'Reason (optional)'], ...setup.rejectReasons.map((r) => [r, words(r)])], '');
    const decide = (decision, extra) => act(async () => { await api('POST', `/api/moments/${m.id}/feedback`, { decision, ...extra?.() }); m.feedback = decision === 'clear' ? null : { type: decision === 'select' ? 'moment.selected' : 'moment.rejected' }; toast('Noted. This stays with your account.'); drawSide(); });
    replace(side, back(), fold('m-main', 'Recommendation', { open: true },
      h('div.row', h(`span.score.${m.verdict}`, { style: { 'font-size': '26px' } }, Math.round(m.score)), h('div', h(`span.tag.${m.verdict}`, VERDICT[m.verdict]), h('p.small.muted', `${words(b.confidenceLevel)} confidence · ${clock(m.start_s)} to ${clock(m.end_s)}`))),
      h('h2', b.title), h('p', b.why.selected),
      b.gates.length ? h('p.note', b.gates.map((g) => g.says).join(' ')) : null,
      h('div.ladder', { 'aria-label': 'How far it gets' }, LEVELS.map((l) => h('span', { className: b.levels.includes(l) ? 'yes' : '' }, words(l)))),
      m.personal_adjustment ? h('p.small.muted', `${m.personal_adjustment > 0 ? '+' : ''}${m.personal_adjustment} from your preferences: ${b.personalReasons.map((r) => r.detail).join('; ')}`) : null,
      h('div.row', h('button.btn', { onclick: () => { player.seek(m.start_s); player.video.play(); } }, 'Watch it'), h('button.btn.go', { onclick: act(async () => { m.feedback = { type: 'moment.selected' }; addClip(await api('POST', `/api/videos/${id}/clips`, { momentId: m.id })); }) }, 'Make this clip')),
      m.feedback ? h('div.row', h('span.small.muted', m.feedback.type === 'moment.selected' ? 'You kept this one.' : 'You passed on this one.'), h('button.btn.link', { onclick: decide('clear') }, 'Undo'))
        : h('div.row', h('button.btn', { onclick: decide('select') }, 'Good pick'), h('button.btn', { onclick: decide('reject', () => (reason.value ? { reason: reason.value } : {})) }, 'Not for me'), h('div', { style: { flex: '1 1 150px' } }, reason)),
      why),
    fold('m-evidence', 'What is in it', {}, h('p.small', b.transcript || 'No speech.'), [...b.visualEvidence, ...b.audioEvidence].map((x) => h('p.small.muted', `${clock(x.t)} ${x.what}`)),
      h('p.small', h('strong', 'Best for: '), nameOf(setup.platforms, b.recommendedPlatform.id), h('span.muted', `. ${b.recommendedPlatform.why}`)), h('p.small', h('strong', 'Hook on screen: '), b.hook.text)),
    fold('m-scores', 'Scores', {}, setup.framework.categories.map((c) => { const s = m.scores[c.id]; return h('div.meter', { title: s?.reason ?? '' }, h('span', c.name), h('i', { style: { '--v': `${s?.score ?? 0}%` } }), h('span', s?.score ?? '–')); }), h('p.small.muted', 'A dash means there was nothing to judge it on.')));
  }

  // ---------- clip editor ----------
  const status = h('span.small.muted');
  function save() {
    lanes(); player.show(clip); drawFacts();
    status.textContent = 'Saving…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 700, clip);
  }
  async function flush() {
    if (!saveTimer) return saving;
    clearTimeout(saveTimer);
    saveTimer = 0;
    const c = clip ?? data.clips.find((x) => x.dirty);
    if (!c) return saving;
    saving = api('PATCH', `/api/clips/${c.id}`, { start: c.start_s, end: c.end_s, title: c.title || 'Clip', edit: c.edit }).then(() => (status.textContent = 'Saved'), (e) => { status.textContent = 'Not saved'; toast(e.message); });
    return saving;
  }
  const facts = h('p.small.muted');
  function drawFacts() {
    const len = lengthOf(player.parts()), p = setup.platforms.find((x) => x.id === (data.run?.platform ?? 'tiktok'));
    facts.textContent = `${len.toFixed(1)} seconds long.${len > p.length.max ? ` That is long for ${p.name}.` : ''}`;
  }
  function drawClip() {
    const c = clip, e = c.edit, cap = e.captions;
    const set = (fn) => (v) => { fn(v); save(); };
    const range = (label, value, min, max, step, fn) => h('label', label, h('input', { type: 'range', min, max, step, value, oninput: (ev) => set(fn)(+ev.target.value) }));
    const wordBox = h('div.words');
    const drawWords = () => replace(wordBox, spoken.flatMap((w, i) => w.t0 >= c.start_s - 0.05 && w.t1 <= c.end_s + 0.05 ? [h('button', { className: `${cap.emphasis.some((x) => x.toLowerCase() === bare(cap.fixes[i] ?? w.w)) ? 'hot' : ''} ${i in cap.fixes ? 'fixed' : ''}`, title: 'Click to highlight, double-click to correct',
      onclick: (ev) => { if (ev.detail > 1) return; const b = bare(cap.fixes[i] ?? w.w); cap.emphasis = cap.emphasis.some((x) => x.toLowerCase() === b) ? cap.emphasis.filter((x) => x.toLowerCase() !== b) : [...cap.emphasis, b].slice(-12); player.seek(w.t0 + 0.02); save(); setTimeout(drawWords, 250); },
      ondblclick: () => { const v = prompt('Caption text for this word (empty hides it)', cap.fixes[i] ?? w.w); if (v != null) { if (v === w.w) delete cap.fixes[i]; else cap.fixes[i] = v.slice(0, 60); save(); drawWords(); } } }, (cap.fixes[i] ?? w.w) || '∅')] : []));
    drawWords();
    const exportBox = h('div.stack.tight');
    const side2 = select([['1080', '1080p'], ['720', '720p']], '1080'), fps = select([['24', '24 fps'], ['30', '30 fps'], ['60', '60 fps']], '30');
    const drawExport = (x) => replace(exportBox, !x || ['done', 'failed', 'cancelled'].includes(x.status)
      ? [x?.status === 'done' ? h('p.row', h('a.btn.go', { href: `/api/media/exports/${x.id}/download` }, pixel('save', 18), 'Download MP4'), h('span.small.muted', `${(x.bytes / 1e6).toFixed(1)} MB. Later edits need a new export.`)) : x?.status === 'failed' ? h('p.bad.small', x.error) : null,
        h('div.fields', h('label', 'Resolution', side2), h('label', 'Frame rate', fps), h('button.btn.go', { onclick: act(async () => { await flush(); follow(await api('POST', `/api/clips/${c.id}/exports`, { side: +side2.value, fps: +fps.value })); }) }, 'Export'))]
      : [h('progress', { max: 1, value: x.progress, 'aria-label': 'Export progress' }), h('button.btn', { onclick: act(() => api('DELETE', `/api/exports/${x.id}`)) }, 'Stop export')]);
    const follow = (x) => { c.export = x; if (gone || clip !== c) return; drawExport(x); if (x && ['queued', 'running'].includes(x.status)) setTimeout(() => api('GET', `/api/exports/${x.id}`).then(follow, () => {}), 600); };
    follow(c.export);
    replace(side, h('div.row.spread', back(), status), fold('c-clip', 'Clip', { open: true },
      h('label', 'Title', h('input', { value: c.title, maxLength: 200, oninput: (ev) => { c.title = ev.target.value; save(); } })), facts,
      h('p.small.muted', 'Drag the orange edges on the timeline to trim. With the keyboard, use the arrow keys on them.')),
    fold('c-picture', 'Picture', {}, h('div.fields', h('label', 'Shape', select(Object.keys(ASPECTS).map((a) => [a, a]), e.aspect, set((v) => (e.aspect = v)))), h('label', 'Fit', select([['crop', 'Fill the frame'], ['blur', 'Whole picture, blurred edges']], e.fit, (v) => { e.fit = v; save(); drawClip(); }))),
      e.fit === 'crop' ? range('Position, left to right', e.focus, 0, 1, 0.01, (v) => (e.focus = v)) : null,
      h('label.check', h('input', { type: 'checkbox', checked: e.tighten, onchange: (ev) => set((v) => (e.tighten = v))(ev.target.checked) }), 'Cut long pauses')),
    fold('c-captions', 'Captions', {}, spoken.length ? [
      h('div.fields', h('label', 'Style', select([...Object.entries(CAPTIONS).map(([k, s]) => [k, s.name]), ['none', 'No captions']], cap.style, set((v) => (cap.style = v)))), range('Height', 1 - cap.y, 0.08, 0.9, 0.01, (v) => (cap.y = 1 - v))),
      wordBox, h('p.small.muted', 'Click a word to highlight it. Double-click to correct it.')] : h('p.small.muted', 'Captions need a transcript. Analyse the video first.')),
    fold('c-hook', 'Hook text', {}, h('label.check', h('input', { type: 'checkbox', checked: e.hook.on, onchange: (ev) => set((v) => (e.hook.on = v))(ev.target.checked) }), 'Show for the first 2.5 seconds'), h('input', { value: e.hook.text, maxLength: 90, 'aria-label': 'Hook text', oninput: (ev) => set((v) => (e.hook.text = v))(ev.target.value) })),
    fold('c-export', 'Export', { open: true }, exportBox),
    h('button.btn.warn', { onclick: act(async () => { if (!confirm('Delete this clip and its exports?')) return; clearTimeout(saveTimer); saveTimer = 0; await api('DELETE', `/api/clips/${c.id}`); data.clips = data.clips.filter((x) => x !== c); clip = null; drawSide(); }) }, 'Delete clip'));
    drawFacts();
  }
  const bare = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

  async function reload() {
    const before = data.run?.id, had = spoken.length;
    data = await api('GET', `/api/videos/${id}`);
    if (gone) return;
    if (data.run?.id !== before) { moment = null; if (!had && data.evidence) spoken.push(...data.evidence.words); }
    if (clip) clip = data.clips.find((c) => c.id === clip.id) ?? null;
    if (moment) moment = data.moments.find((m) => m.id === moment.id) ?? null;
    if (!clip) drawSide();
    poll();
  }
  function poll() { clearTimeout(timer); if (running()) timer = setTimeout(() => reload().catch(poll), 1500); }

  const keys = (e) => {
    if (e.target.closest('input,select,textarea,button,summary')) return;
    if (e.key === ' ') { e.preventDefault(); player.toggle(); }
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) { e.preventDefault(); player.seek(player.video.currentTime + d * (e.shiftKey ? 5 : 1)); }
  };
  document.addEventListener('keydown', keys);
  const title = h('input', { value: video.title, 'aria-label': 'Video title', maxLength: 200, style: { 'max-width': '420px', 'font-weight': 800 }, onchange: act(async (e) => { await api('PATCH', `/api/videos/${id}`, { title: e.target.value }); }) });
  replace(el, h('div.stack', h('div.row.spread', title, h('button.btn.link', { onclick: act(async () => { if (!confirm('Delete this video, its clips and its exports? What Pixvids learned from it is worked out again without it.')) return; await api('DELETE', `/api/videos/${id}`); location.hash = '#/'; }) }, 'Delete video')),
    h('div.studio', h('div.stack', player.el, h('div.bar', playBtn, now, h('label.row', { style: { 'margin-left': 'auto', display: 'flex' } }, 'Zoom', h('input', { type: 'range', min: 1, max: 24, step: 0.5, value: 1, style: { width: '120px' }, oninput: (e) => { zoom = +e.target.value; inner.style.width = `${zoom * 100}%`; timeline.scrollLeft = (player.video.currentTime / video.duration_s) * inner.offsetWidth - timeline.offsetWidth / 2; } }))), timeline), side)));
  drawSide();
  poll();
  return () => { gone = true; clearTimeout(timer); flush(); document.removeEventListener('keydown', keys); player.destroy(); };
}
