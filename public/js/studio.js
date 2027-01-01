import { ASPECTS, CAPTIONS, cutsIn, lengthOf, seenOf } from '/shared/edit.js';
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
  const source = { words: spoken, levels: [], heard: [], width: video.width, height: video.height, runs: (c) => (looked && looked.start <= c.start_s + 0.001 && looked.end >= c.end_s - 0.001 ? looked.runs : null) };
  let looked = null, lookTimer = 0, look = { state: 'idle' }, ears = { state: 'working' }, earTimer = 0;
  let moment = null, clip = null, timer = 0, saveTimer = 0, zoom = 1, saving = Promise.resolve(), gone = false;

  // ---------- player and timeline ----------
  const now = h('span.clock');
  const player = createPlayer(`/api/media/videos/${id}/play`, source, (t) => {
    now.textContent = clip ? `${fine(t)} · clip ${fine(clip.start_s)} to ${fine(clip.end_s)}` : `${fine(t)} of ${clock(video.duration_s)}`;
    head.style.left = pct(t);
    playBtn.textContent = player.video.paused ? 'Play' : 'Pause';
  });
  const pct = (t) => `${(t / video.duration_s) * 100}%`;
  const playBtn = h('button.btn.on', { onclick: () => player.toggle() }, 'Play');
  const head = h('div.head'), wave = h('canvas', { width: 2400, height: 88 }), momentLane = h('div.lane', { 'data-name': 'Moments' }), clipLane = h('div.lane', { 'data-name': 'Clips' }), soundLane = h('div.lane.low', { 'data-name': 'Reactions', hidden: true });
  const at = (e) => { const r = inner.getBoundingClientRect(); return ((e.clientX - r.left) / r.width) * video.duration_s; };
  const span = h('div.span', { hidden: true });
  for (const side of ['a', 'b']) {
    span.append(h(`button.grip.${side}`, { 'aria-label': side === 'a' ? 'Clip start. Arrow keys move it.' : 'Clip end. Arrow keys move it.',
      onpointerdown: (e) => { e.stopPropagation(); e.target.setPointerCapture(e.pointerId); },
      onpointermove: (e) => { if (e.target.hasPointerCapture(e.pointerId)) bound(side, at(e)); },
      onpointerup: (e) => e.stopPropagation(), onclick: (e) => e.stopPropagation(),
      onkeydown: (e) => { const d = { ArrowLeft: -0.1, ArrowRight: 0.1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); bound(side, (side === 'a' ? clip.start_s : clip.end_s) + d * (e.shiftKey ? 10 : 1)); } } }));
  }
  const inner = h('div.in', { onclick: (e) => player.seek(at(e)) }, h('div.strip', { style: { 'background-image': `url(/api/media/videos/${id}/strip)` } }), wave, soundLane, momentLane, clipLane, span, head);
  const timeline = h('div.tl', inner);
  function bound(side, t) {
    t = Math.round(Math.max(0, Math.min(video.duration_s, t)) * 100) / 100;
    if (side === 'a') clip.start_s = Math.min(t, clip.end_s - 0.5); else clip.end_s = Math.max(t, clip.start_s + 0.5);
    player.seek(side === 'a' ? clip.start_s : clip.end_s - 0.05);
    save();
  }
  fetch(`/api/media/videos/${id}/signals`).then((r) => r.json()).then(({ levels, cuts }) => {
    source.levels = levels;
    refresh();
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

  // ---------- what the machine hears and sees itself ----------
  /** New facts about the video change what a clip looks like: redraw what shows it, without closing anything. */
  function refresh() { if (gone || !clip) return; player.show(clip); drawFacts(); drawClean(); drawFollow(); }
  const SOUNDS = { laughter: ['laugh', 'Laughter'], applause: ['clap', 'Applause'], cheering: ['star', 'Cheering'], music: ['note', 'Music'] };
  async function listenIn(retry = '') {
    clearTimeout(earTimer);
    ears = await api('GET', `/api/videos/${id}/sounds${retry}`).catch((e) => ({ state: 'failed', error: e.message }));
    if (gone) return;
    if (ears.state === 'working') { earTimer = setTimeout(listenIn, 1500); return; }
    source.heard = ears.found ?? [];
    soundLane.hidden = ears.state === 'done' && !source.heard.length;
    replace(soundLane, ears.state === 'failed' ? h('button.btn.link', { onclick: (e) => { e.stopPropagation(); listenIn('?retry=1'); } }, 'Could not listen for reactions. Try again')
      : source.heard.filter((s) => s.kind !== 'cheering' || !source.heard.some((x) => x.kind === 'applause' && x.start < s.end && x.end > s.start)).map((s) => { const both = s.kind === 'applause' && source.heard.some((x) => x.kind === 'cheering' && x.start < s.end && x.end > s.start), [icon, name] = both ? ['clap', 'Applause and cheering'] : SOUNDS[s.kind], say = `${s.sure < 0.35 && s.kind !== 'music' ? 'Probably ' + name.toLowerCase() : name}, ${clock(s.start)} to ${clock(s.end)}`; return h('button', { className: `heard ${s.kind}`, style: { left: pct(s.start), width: pct(s.end - s.start) }, title: say, 'aria-label': say, onclick: (e) => { e.stopPropagation(); player.seek(s.start); } }, pixel(icon, 20)); }));
    refresh();
  }
  listenIn();
  /** Finds who to follow for the clip on screen. It is asked again until the answer is there. */
  async function lookIn(retry = '') {
    clearTimeout(lookTimer);
    const c = clip;
    if (!c?.edit.follow || c.edit.fit !== 'crop' || seenOf(c.edit.aspect, video.width, video.height) === 1 || source.runs(c)) return drawFollow();
    const start = c.start_s, end = c.end_s;
    look = await api('GET', `/api/videos/${id}/follow?start=${start}&end=${end}${retry}`).catch((e) => ({ state: 'failed', error: e.message }));
    if (gone) return;
    if (look.state === 'done') { looked = { start, end, runs: look.found }; refresh(); if (clip && !source.runs(clip)) lookIn(); return; }
    drawFollow();
    if (look.state === 'working') lookTimer = setTimeout(lookIn, 700);
  }
  const followSays = h('p.small.muted', { role: 'status' });
  function drawFollow() {
    if (!clip) return;
    const { edit } = clip, runs = source.runs(clip), wide = seenOf(edit.aspect, video.width, video.height) < 1;
    replace(followSays, !wide ? 'This shape shows the whole width, so there is nothing to follow.' : !edit.follow ? 'The picture stays where you put it.'
      : runs ? (runs.some((r) => r.end > clip.start_s && r.start < clip.end_s) ? 'The picture moves with whoever seems to be talking. Where no face is seen, it stays at the position below.' : 'No faces were found here, so the picture stays at the position below.')
      : look.state === 'failed' ? ['Faces could not be looked for. ', h('button.btn.link', { onclick: () => lookIn('&retry=1') }, 'Try again')] : `Looking for faces…${look.progress ? ` ${Math.round(look.progress * 100)}%` : ''}`);
  }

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
    lanes(); player.show(clip); drawFacts(); drawClean(); drawFollow();
    clearTimeout(lookTimer); lookTimer = setTimeout(lookIn, 400);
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
  // ---------- clean-up ----------
  const cleanBody = h('div.stack.tight'), cleanHint = h('span');
  function drawClean() {
    const c = clip, e = c.edit, all = cutsIn(source, c.start_s, c.end_s, { ...e, tighten: true, fillers: true, spare: [] }), on = e.tighten && e.fillers;
    const cuts = cutsIn(source, c.start_s, c.end_s, e), sum = (list) => list.reduce((s, x) => s + x.out - x.in, 0), ums = all.filter((x) => x.kind === 'filler').length, saved = sum(cuts.filter((x) => !x.off));
    cleanHint.textContent = saved ? `saves ${saved.toFixed(1)}s` : all.length ? 'off' : 'nothing to cut';
    const check = (key, label) => h('label.check', h('input', { type: 'checkbox', checked: e[key], onchange: (ev) => { e[key] = ev.target.checked; save(); } }), label);
    const list = cleanBody.querySelector('.cuts')?.scrollTop ?? 0;
    replace(cleanBody,
      all.length ? h('button', { className: `btn ${on ? '' : 'go'}`, onclick: () => { e.tighten = e.fillers = !on; if (!on) e.spare = []; save(); } }, on ? 'Undo the clean-up' : `Clean up: ${sum(all).toFixed(1)}s shorter`) : h('p.small.muted', video.audio_codec ? 'There are no long silences here.' : 'This video has no sound.'),
      check('tighten', 'Cut silences'), check('fillers', `Cut "um" and "uh"${ums ? ` (${ums})` : ''}`),
      !data.evidence ? h('p.small.muted', 'Finding "um" and "uh" needs a transcript. Analyse the video first. Silences work without one.') : !data.evidence.fillers ? h('p.small.muted', 'This transcript was made before Pixvids wrote down "um" and "uh". Analyse the video again to find them.') : null,
      cuts.length ? h('ul.cuts', cuts.map((x) => h('li', { className: x.off ? 'off' : '' }, h('button.btn.link', { title: 'Play from just before', onclick: () => { player.seek(Math.max(c.start_s, x.in - 1)); player.video.play(); } }, fine(x.in)), h('span', `${x.kind === 'pause' ? 'Silence' : `"${x.text.replace(/[^\p{L}\p{N}]+$/u, '')}"`}, ${(x.out - x.in).toFixed(1)}s`),
        h('button.btn.link', { onclick: () => { e.spare = x.off ? e.spare.filter((t) => t < x.in - 0.06 || t > x.out + 0.06) : [...(e.spare ?? []), Math.round((x.in + x.out) * 50) / 100]; save(); } }, x.off ? 'Cut it' : 'Put it back')))) : null,
      cuts.length ? h('p.small.muted', 'Where Pixvids hears laughter or applause, nothing is cut.') : null);
    const now = cleanBody.querySelector('.cuts');
    if (now) now.scrollTop = list;
  }
  function drawClip() {
    const c = clip, e = c.edit, cap = e.captions;
    const set = (fn) => (v) => { fn(v); save(); };
    const range = (label, value, min, max, step, fn) => h('label', label, h('input', { type: 'range', min, max, step, value, oninput: (ev) => set(fn)(+ev.target.value) }));
    const wordBox = h('div.words');
    const drawWords = () => replace(wordBox, spoken.flatMap((w, i) => w.t0 >= c.start_s - 0.05 && w.t1 <= c.end_s + 0.05 ? [h('button', { className: `${w.um ? 'um ' : ''}${cap.emphasis.some((x) => x.toLowerCase() === bare(cap.fixes[i] ?? w.w)) ? 'hot' : ''} ${i in cap.fixes ? 'fixed' : ''}`, title: w.um ? 'Left out of the captions. Double-click to write something for it.' : 'Click to highlight, double-click to correct',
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
      e.fit === 'crop' ? [h('label.check', h('input', { type: 'checkbox', checked: Boolean(e.follow), onchange: (ev) => set((v) => (e.follow = v))(ev.target.checked) }), 'Follow the speaker'), followSays, range('Position, left to right', e.focus, 0, 1, 0.01, (v) => (e.focus = v))] : null),
    fold('c-clean', 'Clean up speech', { hint: cleanHint }, cleanBody),
    fold('c-captions', 'Captions', {}, spoken.length ? [
      h('div.fields', h('label', 'Style', select([...Object.entries(CAPTIONS).map(([k, s]) => [k, s.name]), ['none', 'No captions']], cap.style, set((v) => (cap.style = v)))), range('Height', 1 - cap.y, 0.08, 0.9, 0.01, (v) => (cap.y = 1 - v))),
      wordBox, h('p.small.muted', 'Click a word to highlight it. Double-click to correct it.')] : h('p.small.muted', 'Captions need a transcript. Analyse the video first.')),
    fold('c-hook', 'Hook text', {}, h('label.check', h('input', { type: 'checkbox', checked: e.hook.on, onchange: (ev) => set((v) => (e.hook.on = v))(ev.target.checked) }), 'Show for the first 2.5 seconds'), h('input', { value: e.hook.text, maxLength: 90, 'aria-label': 'Hook text', oninput: (ev) => set((v) => (e.hook.text = v))(ev.target.value) })),
    fold('c-export', 'Export', { open: true }, exportBox),
    h('button.btn.warn', { onclick: act(async () => { if (!confirm('Delete this clip and its exports?')) return; clearTimeout(saveTimer); saveTimer = 0; await api('DELETE', `/api/clips/${c.id}`); data.clips = data.clips.filter((x) => x !== c); clip = null; drawSide(); }) }, 'Delete clip'));
    drawFacts(); drawClean(); drawFollow();
    if (!source.runs(c)) look = { state: 'working' };
    lookIn();
  }
  const bare = (w) => w.toLowerCase().replace(/[^\p{L}\p{N}']/gu, '');

  async function reload() {
    const before = data.run?.id, had = spoken.length;
    data = await api('GET', `/api/videos/${id}`);
    if (gone) return;
    if (data.run?.id !== before) { moment = null; if (data.evidence) spoken.splice(0, had, ...data.evidence.words); }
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
  return () => { gone = true; clearTimeout(timer); clearTimeout(lookTimer); clearTimeout(earTimer); flush(); document.removeEventListener('keydown', keys); player.destroy(); };
}
