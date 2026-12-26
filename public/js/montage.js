import { ASPECTS, CAPTIONS, focusFor } from '/shared/edit.js';
import { MIN_ITEM, STRUCTURES, TRANSITIONS, beatShare, beatsIn, fitTransitions, layout, montageWords, snapToBeats, totalOf, whyNotTrack } from '/shared/montage.js';
import { act, api, clock, fine, fold, h, replace, select, setup, still, toast, words } from './lib.js';
import { mascot, pixel } from './pixels.js';
import { createMontagePlayer } from './montage-player.js';
import { briefForm, videoPicker } from './montages.js';

const ROLE = { opening: 'Opening', build: 'Builds', peak: 'Peak', breather: 'Breather', ending: 'Ending' };
const LANE = 74, copy = (x) => structuredClone(x), r3 = (n) => Math.round(n * 1000) / 1000;

export async function render(el, id) {
  let [data, tracks, library] = await Promise.all([api('GET', `/api/montages/${id}`), api('GET', '/api/tracks'), api('GET', '/api/videos')]);
  const spoken = { ...data.words };
  let version = null, line = null, chosen = null, timer = 0, saveTimer = 0, saving = Promise.resolve(), gone = false, zoom = 1, snap = true, undo = [], redo = [], lastKey = '', lastAt = 0;
  const videoOf = (v) => data.videos.find((x) => x.id === v), item = () => line?.items.find((x) => x.id === chosen);
  const segmentOf = (x) => videoOf(x.video)?.segments?.find((s) => s.n === x.segment), isSpeech = (x) => segmentOf(x)?.kind === 'speech';
  const track = () => tracks.find((t) => t.id === line?.music?.track);
  const beats = () => { const t = track(); return t?.analysis.bpm ? beatsIn(t.analysis.beats, line.music.from, totalOf(line.items) + 1) : []; };

  // ---------- preview ----------
  const now = h('span.clock'), head = h('div.head'), playBtn = h('button.btn.on', { onclick: () => player.toggle() }, 'Play');
  const player = createMontagePlayer(spoken, (t, on) => { const total = line ? totalOf(line.items) : 0; now.textContent = `${fine(t)} of ${fine(total)}`; head.style.left = `${total ? (t / total) * 100 : 0}%`; playBtn.textContent = on ? 'Pause' : 'Play'; });

  // ---------- changes, undo and saving ----------
  const status = h('span.small.muted'), undoBtn = h('button.btn', { onclick: () => step(undo, redo) }, pixel('undo', 16), 'Undo'), redoBtn = h('button.btn', { onclick: () => step(redo, undo) }, pixel('redo', 16), 'Redo');
  /** Every edit goes through here. Changes with the same `key` close together, such as a drag, undo as one. */
  function change(fn, { key = '', panel = true } = {}) {
    if (!key || key !== lastKey || Date.now() - lastAt > 900) { undo.push(copy(line)); if (undo.length > 100) undo.shift(); }
    redo = []; lastKey = key; lastAt = Date.now();
    fn(line);
    fitTransitions(line.items);
    changed(panel);
  }
  function step(from, to) {
    if (!from.length) return;
    to.push(copy(line));
    line = version.timeline = from.pop();
    lastKey = '';
    if (!item()) chosen = null;
    changed(true);
  }
  function changed(panel) {
    undoBtn.disabled = !undo.length; redoBtn.disabled = !redo.length;
    player.show(line);
    drawTimeline();
    if (panel) drawEditor(); else drawFacts();
    status.textContent = 'Saving…';
    clearTimeout(saveTimer);
    saveTimer = setTimeout(flush, 600);
  }
  function flush() {
    if (!saveTimer) return saving;
    clearTimeout(saveTimer);
    saveTimer = 0;
    const v = version, body = { timeline: copy(line) };
    saving = saving.then(() => api('PUT', `/api/versions/${v.id}`, body)).then(() => { status.textContent = 'Saved'; return true; }, (e) => { status.textContent = 'Not saved'; toast(e.message); return false; });
    return saving;
  }

  // ---------- timeline ----------
  const pieces = h('div'), grips = ['a', 'b'].map(grip), lane = h('div.lane.mt', pieces, grips), wave = h('canvas', { width: 2400, height: 60 });
  const inner = h('div.in', { onclick: (e) => { const r = inner.getBoundingClientRect(); player.seek(((e.clientX - r.left) / r.width) * totalOf(line.items)); } }, lane, wave, head), timeline = h('div.tl', inner);
  function drawTimeline() {
    const at = layout(line.items), total = totalOf(line.items), pct = (t) => `${(t / total) * 100}%`;
    // The grips are never taken off the page: a drag would end if they were.
    replace(pieces, line.items.map((x, i) => {
      const v = videoOf(x.video);
      return h('button.item', { draggable: true, className: `item${x.id === chosen ? ' on' : ''}${x.transition ? ' joined' : ''}`, 'aria-pressed': String(x.id === chosen), title: `${v?.title}: ${clock(x.in)} to ${clock(x.out)}`,
        style: { left: pct(at[i].start), width: pct((at[i + 1]?.start ?? at[i].end) - at[i].start), 'background-image': `url(/api/media/videos/${x.video}/strip)`, 'background-size': `${40 * 117}px ${LANE - 8}px`, 'background-position': `-${Math.min(39, Math.floor((x.in / v.duration_s) * 40)) * 117}px 0` },
        onclick: (e) => { e.stopPropagation(); choose(x.id, at[i].start); },
        ondragstart: (e) => e.dataTransfer.setData('text/plain', x.id), ondragover: (e) => { e.preventDefault(); e.currentTarget.classList.add('over'); }, ondragleave: (e) => e.currentTarget.classList.remove('over'),
        ondrop: (e) => { e.preventDefault(); e.stopPropagation(); const from = line.items.findIndex((y) => y.id === e.dataTransfer.getData('text/plain')); if (from >= 0 && from !== i) { chosen = line.items[from].id; change((l) => l.items.splice(i, 0, ...l.items.splice(from, 1))); } } },
      h('span', `${i + 1}. ${ROLE[x.role] ?? 'Added'}`));
    }));
    const c = line.items.findIndex((x) => x.id === chosen);
    grips.forEach((g, n) => { g.hidden = c < 0; if (c >= 0) g.style.left = pct(n ? at[c].end : at[c].start); });
    drawWave(total);
  }
  function grip(side) {
    let from = null;
    const nudge = (d, key) => { const x = item(); trim(side, (side === 'a' ? x.in : x.out) + d, key); };
    return h(`button.grip.${side}`, { 'aria-label': `${side === 'a' ? 'Start' : 'End'} of this piece. Arrow keys move it.`, onclick: (e) => e.stopPropagation(),
      onpointerdown: (e) => { e.stopPropagation(); e.target.setPointerCapture(e.pointerId); from = { x: e.clientX, at: side === 'a' ? item().in : item().out, scale: totalOf(line.items) / inner.offsetWidth, key: `trim${Date.now()}` }; },
      onpointermove: (e) => { if (from) trim(side, from.at + (e.clientX - from.x) * from.scale, from.key); },
      onpointerup: () => { from = null; drawEditor(); }, onpointercancel: () => { from = null; },
      onkeydown: (e) => { const d = { ArrowLeft: -0.1, ArrowRight: 0.1 }[e.key]; if (d) { e.preventDefault(); e.stopPropagation(); nudge(d * (e.shiftKey ? 5 : 1), `key${side}`); } } });
  }
  /** Moves an edge in the source video. With snapping on, the cut it makes lands on a nearby beat. */
  function trim(side, t, key) {
    const x = item(), i = line.items.indexOf(x), max = videoOf(x.video).duration_s;
    change(() => {
      if (side === 'a') x.in = r3(Math.max(0, Math.min(t, x.out - MIN_ITEM))); else x.out = r3(Math.min(max, Math.max(t, x.in + MIN_ITEM)));
      if (!snap) return;
      const half = (line.items[i + 1]?.transition?.duration ?? 0) / 2, cut = layout(line.items)[i].end - half;
      const b = beats().find((y) => Math.abs(y - cut) < 0.1), d = b == null ? 0 : b - cut;
      if (side === 'a' && x.in - d >= 0 && x.out - x.in + d >= MIN_ITEM) x.in = r3(x.in - d);
      if (side === 'b' && x.out + d <= max && x.out - x.in + d >= MIN_ITEM) x.out = r3(x.out + d);
    }, { key, panel: false });
    const p = layout(line.items)[i];
    player.seek(side === 'a' ? p.start + 0.01 : p.end - 0.05);
  }
  function drawWave(total) {
    const g = wave.getContext('2d'), t = track();
    g.clearRect(0, 0, wave.width, wave.height);
    g.font = '600 22px Inter'; g.fillStyle = '#8f8cb3';
    if (!t) return g.fillText(line.music ? 'Music missing' : 'No music', 12, 38);
    const { bars, downbeats, sections } = t.analysis, X = (s) => ((s - line.music.from) / total) * wave.width;
    bars.forEach((e, i) => { g.fillStyle = sections.some((s) => s.kind === 'drop' && s.start === downbeats[i]) ? '#ff9f1c' : '#4b3d86'; const a = X(downbeats[i]), b = X(downbeats[i + 1] ?? t.duration_s); g.fillRect(a, 60 - e * 0.56, b - a - 2, e * 0.56); });
    g.fillStyle = '#ffffff55';
    for (const b of beats()) g.fillRect((b / total) * wave.width, 48, 2, 12);
    g.fillStyle = '#facc15';
    for (const p of layout(line.items).slice(1)) g.fillRect((p.start / total) * wave.width - 1, 0, 3, 14);
  }
  function choose(x, seekTo) { chosen = x; if (seekTo != null) { player.pause(); player.seek(seekTo + 0.01); } drawTimeline(); drawEditor(); }

  // ---------- panels ----------
  const versionBox = h('div.stack'), pieceBox = h('div.stack'), footageBox = h('div.stack'), musicBox = h('div.stack'), textBox = h('div.stack'), exportBox = h('div.stack.tight'), facts = h('p.small.muted'), planBox = h('div.stack');
  const running = () => ['queued', 'running'].includes(data.montage.status);
  const range = (label, value, min, max, unit, fn, key) => { const out = h('span.muted'); const put = (v) => (out.textContent = ` ${unit(v)}`); put(value); return h('label', h('span', label, out), h('input', { type: 'range', min, max, step: (max - min) / 100, value, oninput: (e) => { put(+e.target.value); change(() => fn(+e.target.value), { key, panel: false }); } })); };

  function drawFacts() {
    const share = beatShare(line.items, beats()), p = setup.platforms.find((x) => x.id === data.montage.brief.platform), total = totalOf(line.items);
    facts.textContent = `${total.toFixed(1)} seconds, ${line.items.length} pieces from ${new Set(line.items.map((x) => x.video)).size} videos.${beats().length ? ` ${share.on} of ${share.of} cuts are on a beat.` : ''}${total > p.length.max ? ` That is long for ${p.name}.` : ''}`;
  }
  function drawVersions() {
    replace(versionBox, data.versions.map((v) => h('button.version', { 'aria-pressed': String(v === version), onclick: act(async () => { await flush(); open(v); }) }, h('strong', v.label), h('span.small.muted', `${STRUCTURES[v.structure]} · ${totalOf(v.timeline.items).toFixed(0)}s`), h('span.small', v.explanation.differs))),
      h('p.small.muted', 'These are suggestions. Nothing can promise how a montage will do.'));
  }
  function drawPlan() {
    const x = version.explanation, m = x.music;
    replace(planBox, h('p', x.why), h('p.small.muted', 'Checked when it was made:'), h('ul.checks', x.checks.map((c) => h('li', { className: c.ok ? 'ok' : '' }, h('b', c.name), c.detail))), x.notes.length ? h('ul.dots.small.muted', x.notes.map((n) => h('li', n))) : null,
      h('p.small', h('strong', 'Music that would suit it: '), `${words(m.wants.mood).toLowerCase()}, ${m.wants.genre}, ${m.wants.bpm_min} to ${m.wants.bpm_max} BPM. ${m.wants.why}`, m.chosen ? h('span.muted', ` "${tracks.find((t) => t.id === m.chosen.track)?.title ?? 'A deleted track'}" was picked${m.chosen.reasons.length ? ` because ${m.chosen.reasons.join(', ')}` : ' as the closest you have'}.`) : null),
      x.influences.length ? h('details', h('summary.small', 'What informed this'), h('ul.dots.small', x.influences.map((i) => h('li', `${i.source === 'personal' ? 'Your preferences' : 'Playbook'}: ${i.what}`)))) : null,
      h('button.btn.link', { onclick: () => change((l) => Object.assign(l, copy(version.proposed))) }, 'Go back to the original proposal'));
  }
  function drawPiece() {
    const x = item();
    if (!x) return replace(pieceBox, facts, h('p.small.muted', 'Click a piece on the timeline to change it. Drag pieces to reorder them.'));
    const i = line.items.indexOf(x), s = segmentOf(x), v = videoOf(x.video);
    const move = (d) => change((l) => l.items.splice(i + d, 0, ...l.items.splice(i, 1)));
    const number = (label, side) => h('label', label, h('input', { type: 'number', step: 0.1, min: 0, max: v.duration_s, value: (side === 'a' ? x.in : x.out).toFixed(2), onchange: (e) => { trim(side, +e.target.value, ''); drawEditor(); } }));
    replace(pieceBox, facts, h('div.row', h('span.shot', { style: still(x.video, (x.in + x.out) / 2, v.duration_s) }), h('div', { style: { flex: 1 } }, h('strong', `${i + 1}. ${ROLE[x.role] ?? 'Added by you'}`), h('p.small.muted', v.title), x.why ? h('p.small', x.why) : null)),
      s?.text ? h('p.small', `"${s.text}"`) : null, s?.issues.length ? h('p.small.bad', `Picture or sound: ${s.issues.join(', ')}`) : null,
      h('div.row', h('button.btn', { disabled: !i, onclick: () => move(-1) }, 'Earlier'), h('button.btn', { disabled: i === line.items.length - 1, onclick: () => move(1) }, 'Later'), h('button.btn.warn', { disabled: line.items.length < 2, onclick: () => { chosen = null; change((l) => l.items.splice(i, 1)); } }, 'Remove')),
      h('div.fields', number('From, seconds', 'a'), number('To, seconds', 'b')),
      range('Its own sound', x.volume, 0, 1.5, (n) => (n ? `${Math.round(n * 100)}%` : 'off'), (n) => (x.volume = n), `vol${x.id}`),
      i ? h('div.fields', h('label', 'Comes in with', select([['cut', 'A straight cut'], ...Object.entries(TRANSITIONS)], x.transition?.type ?? 'cut', (t) => change(() => (x.transition = t === 'cut' ? null : { type: t, duration: x.transition?.duration ?? 0.4 })))), x.transition ? range('Lasting', x.transition.duration, 0.1, 1.5, (n) => `${n.toFixed(1)}s`, (n) => (x.transition.duration = r3(n)), `tr${x.id}`) : null) : null,
      h('div.fields', h('label', 'Fit', select([['crop', 'Fill the frame'], ['blur', 'Whole picture, blurred edges']], x.fit, (f) => change(() => (x.fit = f)))), x.fit === 'crop' ? range('Position', x.focus, 0, 1, (n) => (n < 0.35 ? 'left' : n > 0.65 ? 'right' : 'middle'), (n) => (x.focus = n), `fo${x.id}`) : null));
  }
  let filter = '';
  function drawFootage() {
    const uses = [...new Set(data.videos.flatMap((v) => (v.segments ?? []).flatMap((s) => s.uses ?? [])))];
    const used = new Set(line?.items.map((x) => `${x.video}:${x.segment}`));
    const make = (v, s) => ({ id: `n${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`, video: v.id, segment: s.n, in: s.start, out: s.kind === 'speech' ? s.end : r3(Math.min(s.end, s.start + 3)), focus: focusFor(s.position, line.aspect, v.width, v.height), fit: 'crop', volume: s.kind === 'speech' ? 1 : line.music ? 0 : 0.5, transition: null, role: '', why: '' });
    const add = (v, s) => { const x = make(v, s), i = line.items.findIndex((y) => y.id === chosen); chosen = x.id; change((l) => l.items.splice(i < 0 ? l.items.length : i + 1, 0, x)); };
    const swap = (v, s) => { const old = item(), x = make(v, s); if (s.kind !== 'speech') x.out = r3(Math.min(s.end, s.start + old.out - old.in)); change((l) => { x.transition = old.transition; x.role = old.role; l.items[l.items.indexOf(old)] = x; }); chosen = x.id; choose(x.id); };
    const scroll = footageBox.querySelector('.footage')?.scrollTop ?? 0;
    const list = h('div.footage', data.videos.flatMap((v) => (v.segments ?? []).filter((s) => !filter || s.uses?.includes(filter)).map((s) => h('div', h('span.shot', { style: still(v.id, s.best, v.duration_s) }),
      h('span.small', h('strong', s.note || words(s.kind)), used.has(`${v.id}:${s.n}`) ? h('span.good', ' · in use') : '', h('br'), h('span.muted', `${v.title}, ${clock(s.start)} · ${(s.end - s.start).toFixed(1)}s · ${[...(s.uses ?? []), s.camera !== 'steady' && s.camera, ...s.issues].filter(Boolean).join(', ')}`), s.text ? [h('br'), `"${s.text.slice(0, 90)}"`] : null),
      h('span.stack.tight', h('button.btn', { onclick: () => add(v, s) }, 'Add'), item() ? h('button.btn', { onclick: () => swap(v, s) }, 'Swap in') : null)))));
    replace(footageBox, h('label', 'Show', select([['', 'Everything'], ...uses.map((u) => [u, words(u)])], filter, (f) => { filter = f; drawFootage(); })), h('p.small.muted', item() ? 'Add puts it after the chosen piece. Swap in replaces that piece.' : 'Add puts it at the end.'), list);
    list.scrollTop = scroll;
  }
  function drawMusic() {
    const m = line.music, usable = tracks.filter((t) => !whyNotTrack(t, data.montage.brief)), blocked = tracks.filter((t) => t.status === 'ready' && whyNotTrack(t, data.montage.brief)), t = track();
    replace(musicBox, usable.length || m ? h('label', 'Track', select([['', 'No music'], ...usable.map((x) => [x.id, `${x.title}${x.analysis.bpm ? `, ${Math.round(x.analysis.bpm)} BPM` : ''}`])], m?.track ?? '', (v) => change((l) => (l.music = v ? { gainDb: -8, duck: true, fadeOut: 2, ...m, track: v, from: 0 } : null)))) : h('p.small', 'No track is cleared for this montage yet. ', h('a', { href: '#/montage' }, 'Add music and its rights')),
      m && t && whyNotTrack(t, data.montage.brief) ? h('p.small.bad', `"${t.title}" can't be exported. ${whyNotTrack(t, data.montage.brief)}`) : null,
      m && t ? [range('Volume', m.gainDb, -30, 6, (n) => `${n.toFixed(0)} dB`, (n) => (m.gainDb = r3(n)), 'gain'), range('Starts from', m.from, 0, Math.max(0, t.duration_s - 2), (n) => clock(n), (n) => (m.from = r3(n)), 'from'),
        t.analysis.sections.length ? h('div.row', h('span.small.muted', 'Start at'), [...new Map(t.analysis.sections.filter((s) => ['drop', 'high', 'build'].includes(s.kind)).map((s) => [s.start, s])).values()].slice(0, 5).map((s) => h('button.btn', { onclick: () => change(() => (m.from = s.start)) }, `${{ drop: 'Drop', high: 'Loud part', build: 'Build' }[s.kind]} ${clock(s.start)}`))) : null,
        range('Fade out', m.fadeOut, 0, 6, (n) => `${n.toFixed(1)}s`, (n) => (m.fadeOut = r3(n)), 'fade'),
        h('label.check', h('input', { type: 'checkbox', checked: m.duck, onchange: (e) => change(() => (m.duck = e.target.checked)) }), 'Lower the music under speech'),
        t.analysis.bpm ? [h('label.check', h('input', { type: 'checkbox', checked: snap, onchange: (e) => (snap = e.target.checked) }), 'Snap to the beat when I trim'), h('button.btn', { style: { 'justify-self': 'start' }, onclick: () => change((l) => { snapToBeats(l.items, beats(), (x) => [0, videoOf(x.video).duration_s], isSpeech); }) }, 'Move cuts to the beat')] : h('p.small.muted', 'This track has no steady beat to follow.')] : null,
      blocked.length ? h('details', h('summary.small', `Not usable here (${blocked.length})`), h('ul.dots.small.muted', blocked.map((x) => h('li', `${x.title}: ${whyNotTrack(x, data.montage.brief)}`)))) : null);
  }
  function drawText() {
    const c = line.captions, title = line.texts[0], box = h('div.words'), list = montageWords(line.items, spoken, {}), show = (w) => c.fixes[w.key] ?? w.w;
    replace(box, list.map((w) => h('button', { className: w.key in c.fixes ? 'fixed' : '', title: 'Click to go there, double-click to correct', onclick: () => player.seek(w.t0 + 0.02), ondblclick: () => { const v = prompt('Caption text for this word (empty hides it)', show(w)); if (v != null) change(() => { if (v === w.w) delete c.fixes[w.key]; else c.fixes[w.key] = v.slice(0, 60); }); } }, show(w) || '∅')));
    replace(textBox, h('div.fields', h('label', 'Captions', select([...Object.entries(CAPTIONS).map(([k, s]) => [k, s.name]), ['none', 'No captions']], c.style, (v) => change(() => (c.style = v)))), range('Height', 1 - c.y, 0.08, 0.9, (n) => `${Math.round(n * 100)}%`, (n) => (c.y = r3(1 - n)), 'capy')), list.length ? [box, h('p.small.muted', 'Double-click a word to correct it.')] : h('p.small.muted', 'Nobody speaks in the pieces that have their sound on.'),
      h('label', 'Text at the start', h('input', { value: title?.text ?? '', maxLength: 90, oninput: (e) => change((l) => { if (l.texts[0]) l.texts[0].text = e.target.value; else l.texts.push({ text: e.target.value, start: 0, end: 2.5, y: 0.2 }); }, { key: 'text', panel: false }) })));
  }
  const side2 = select([['1080', '1080p'], ['720', '720p']], '1080'), fps = select([['24', '24 fps'], ['30', '30 fps'], ['60', '60 fps']], '30');
  function drawExport(x = version.export) {
    const v = version;
    const follow = (y) => { v.export = y; if (gone || version !== v) return; drawExport(y); };
    replace(exportBox, h('label', 'Shape', select(Object.keys(ASPECTS).map((a) => [a, a]), line.aspect, (a) => change((l) => (l.aspect = a)))), !x || ['done', 'failed', 'cancelled'].includes(x.status)
      ? [x?.status === 'done' ? h('p.row', h('a.btn.go', { href: `/api/media/exports/${x.id}/download` }, pixel('save', 18), 'Download MP4'), h('span.small.muted', `${(x.bytes / 1e6).toFixed(1)} MB. Later edits need a new export.`)) : x?.status === 'failed' ? h('p.bad.small', x.error) : null,
        h('div.fields', h('label', 'Resolution', side2), h('label', 'Frame rate', fps), h('button.btn.go', { onclick: act(async () => { if ((await flush()) === false) throw new Error('The last change was not saved, so this was not exported.'); follow(await api('POST', `/api/versions/${v.id}/exports`, { side: +side2.value, fps: +fps.value })); }) }, 'Export')), line.music ? h('p.small.muted', 'The rights you stated for the music are checked again when you export.') : null]
      : [h('progress', { max: 1, value: x.progress, 'aria-label': 'Export progress' }), h('button.btn', { onclick: act(() => api('DELETE', `/api/exports/${x.id}`)) }, 'Stop export')]);
    if (x && ['queued', 'running'].includes(x.status) && !v.following) { v.following = true; setTimeout(() => { v.following = false; api('GET', `/api/exports/${x.id}`).then(follow, () => {}); }, 700); }
  }
  function drawEditor() { drawVersions(); drawPlan(); drawPiece(); drawFootage(); drawMusic(); drawText(); drawExport(); drawFacts(); }

  function open(v) {
    version = v; line = v.timeline; chosen = null; undo = []; redo = []; lastKey = '';
    undoBtn.disabled = redoBtn.disabled = true;
    status.textContent = '';
    player.pause(); player.show(line); player.seek(0);
    drawTimeline(); drawEditor();
  }

  // ---------- page ----------
  const make = act(async () => { await flush(); await api('POST', `/api/montages/${id}/generate`); await reload(); });
  const body = h('div');
  function drawPage() {
    const m = data.montage, brief = briefForm(m.brief), picker = videoPicker(library.filter((v) => v.status === 'ready'), data.videos.map((v) => v.id));
    const settings = (open) => fold('ed-brief', 'Videos and settings', { open }, picker.el, brief.el, h('button.btn.go', { disabled: !setup.ai.ready, style: { 'justify-self': 'start' }, onclick: act(async () => { if (data.versions.length && !confirm('Make new versions? The current ones, with your changes and exports, are replaced.')) return; await flush(); await api('PATCH', `/api/montages/${id}`, { brief: brief.read(), videos: picker.read() }); version = null; await make(); }) }, data.versions.length ? 'Make new versions' : 'Make it'));
    if (running()) return replace(body, h('div.panel.stack', h('div.working', mascot(80), h('h2', 'Making your montage')), h('p', { role: 'status', id: 'stage' }, `${m.stage}…`), h('p.small.muted', 'New videos are read first. The next montage with them is quicker.'), h('button.btn', { style: { 'justify-self': 'start' }, onclick: act(async () => { await api('DELETE', `/api/montages/${id}/generate`); await reload(); }) }, 'Stop')));
    if (!data.versions.length) return replace(body, h('div.stack', m.error ? h('p.panel.bad', m.error) : null, settings(true)));
    replace(body, h('div.studio', h('div.stack', player.el, h('div.bar', { style: { 'flex-wrap': 'wrap' } }, playBtn, now, undoBtn, redoBtn, status, h('label.row', { style: { 'margin-left': 'auto', display: 'flex' } }, 'Zoom', h('input', { type: 'range', min: 1, max: 8, step: 0.25, value: zoom, style: { width: '110px' }, oninput: (e) => { zoom = +e.target.value; inner.style.width = `${zoom * 100}%`; } }))), timeline,
      h('p.small.muted', 'The preview shows every transition as a crossfade. The export draws the one you chose.')),
    h('div.stack', m.error ? h('p.panel.bad.small', m.error) : null, m.notes.length ? h('p.note', m.notes.join(' ')) : null, fold('ed-versions', 'Versions', { open: true, hint: `${data.versions.length} to compare` }, versionBox), fold('ed-piece', 'Chosen piece', { open: true }, pieceBox), fold('ed-why', 'Why this order', {}, planBox), fold('ed-footage', 'Footage', { hint: 'add or swap' }, footageBox), fold('ed-music', 'Music', {}, musicBox), fold('ed-text', 'Captions and text', {}, textBox), fold('ed-export', 'Export', { open: true }, exportBox), settings(false))));
    if (!version || !data.versions.includes(version)) open(data.versions[0]);
  }
  async function reload() {
    const was = data.montage.status;
    data = await api('GET', `/api/montages/${id}`);
    if (gone) return;
    Object.assign(spoken, data.words);
    const stage = document.getElementById('stage');
    if (was === data.montage.status && stage) stage.textContent = `${data.montage.stage}…`; else { version = null; drawPage(); }
    poll();
  }
  function poll() { clearTimeout(timer); if (running()) timer = setTimeout(() => reload().catch(poll), 1500); }

  const keys = (e) => {
    if (!version || e.target.closest('input,select,textarea')) return;
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? step(redo, undo) : step(undo, redo); }
    if (e.target.closest('button,summary')) return;
    if (e.key === ' ') { e.preventDefault(); player.toggle(); }
    const d = { ArrowLeft: -1, ArrowRight: 1 }[e.key];
    if (d) { e.preventDefault(); player.seek(player.now() + d); }
  };
  document.addEventListener('keydown', keys);
  replace(el, h('div.stack', h('div.row.spread', h('input', { value: data.montage.title, 'aria-label': 'Montage name', maxLength: 200, style: { 'max-width': '420px', 'font-weight': 800 }, onchange: act(async (e) => { await api('PATCH', `/api/montages/${id}`, { title: e.target.value }); }) }), h('a', { href: '#/montage' }, 'All montages')), body));
  drawPage();
  poll();
  return () => { gone = true; clearTimeout(timer); flush(); document.removeEventListener('keydown', keys); player.destroy(); };
}
