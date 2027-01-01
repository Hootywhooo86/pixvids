// The preview: a video element inside a frame of the finished shape, with the captions the export will draw.
import { ASPECTS, CAPTIONS, cameraAt, cameraPath, captionsFrom, isHot, keep, toOutput, wordsOut } from '/shared/edit.js';
import { h, replace } from './lib.js';

/** `text`: [{ text, y, hot }] lines drawn the way the exporter draws them. */
export function drawCaption(el, style, y, caption, t, emphasis) {
  const s = CAPTIONS[style];
  el.style.cssText = `top:${y * 100}cqh;font-family:'${s.font}',sans-serif;font-size:${s.size * 100}cqmin;color:${s.color};`;
  replace(el, caption.lines.map((l) => h('div', h(s.box ? 'span.box' : 'span', { style: s.box ? { background: s.box } : { '-webkit-text-stroke': `${s.size * 18}cqmin ${s.outline}`, 'paint-order': 'stroke fill' } },
    l.flatMap((w, i) => [i ? ' ' : '', h('span', { style: isHot(style, w, t, emphasis) ? { color: s.hot } : {} }, s.upper ? w.w.toUpperCase() : w.w)])))));
}
export function drawText(el, text, y) {
  el.style.cssText = `top:${y * 100}cqh;font-family:Inter,sans-serif;font-size:6.2cqmin;color:#0b0b16;`;
  const lines = [''];
  for (const w of text.trim().split(/\s+/)) (lines.at(-1) + ' ' + w).length > 24 && lines.at(-1) ? lines.push(w) : (lines[lines.length - 1] = `${lines.at(-1)} ${w}`.trim());
  replace(el, lines.map((l) => h('div', h('span.box', { style: { background: '#facc15' } }, l))));
}

/** `source`: { words, levels, heard, width, height, runs(clip) }. It may fill up later: call show() again. */
export function createPlayer(src, source, onTime) {
  const video = h('video', { src, playsInline: true, preload: 'auto' });
  const back = h('canvas', { width: 64, height: 64, hidden: true }), cap = h('div.cap'), hook = h('div.cap');
  const frame = h('div.frame', back, video, cap, hook), stage = h('div.stage', frame);
  let clip = null, parts = [], captions = [], path = null, raf = 0;

  function update() {
    const t = video.currentTime;
    cap.hidden = hook.hidden = true;
    if (clip) {
      const { edit } = clip;
      const now = toOutput(parts, t);
      if (path) frame.style.setProperty('--focus', `${cameraAt(path, t) * 100}%`);
      if (!video.paused) {
        if (t >= clip.end_s - 0.02) { video.pause(); video.currentTime = clip.start_s; }
        else if (now == null) { const next = parts.find((p) => p.in > t); if (next) video.currentTime = next.in; }
      }
      if (now != null) {
        const c = captions.find((x) => now >= x.start && now < x.end);
        if (c) { cap.hidden = false; drawCaption(cap, edit.captions.style, edit.captions.y, c, now, edit.captions.emphasis); }
        if (edit.hook.on && edit.hook.text.trim() && now < 2.5) { hook.hidden = false; drawText(hook, edit.hook.text, 0.2); }
      }
      if (edit.fit === 'blur' && video.readyState >= 2) back.getContext('2d').drawImage(video, 0, 0, 64, 64);
    }
    onTime(t);
    raf = requestAnimationFrame(update);
  }
  raf = requestAnimationFrame(update);
  return {
    el: stage, video,
    /** Shows a clip as it will be exported, or the whole video when null. */
    show(c) {
      clip = c;
      path = null;
      frame.className = 'frame';
      back.hidden = true;
      if (!c) return;
      const [w, h2] = ASPECTS[c.edit.aspect];
      frame.classList.add('cut');
      frame.classList.toggle('fill', c.edit.fit === 'crop');
      frame.style.setProperty('--ar', w / h2);
      frame.style.setProperty('--focus', `${c.edit.focus * 100}%`);
      back.hidden = c.edit.fit !== 'blur';
      const runs = c.edit.follow && c.edit.fit === 'crop' ? source.runs(c) : null;
      if (runs) path = cameraPath(runs, { aspect: c.edit.aspect, width: source.width, height: source.height, focus: c.edit.focus, start: c.start_s, end: c.end_s });
      parts = keep(source, c.start_s, c.end_s, c.edit);
      captions = captionsFrom(wordsOut(source.words, parts, c.edit.captions.fixes), c.edit.captions.style);
    },
    parts: () => parts,
    toggle() {
      if (!video.paused) return video.pause();
      if (clip && (video.currentTime < clip.start_s || video.currentTime >= clip.end_s - 0.05)) video.currentTime = clip.start_s;
      video.play();
    },
    seek(t) { video.currentTime = Math.max(0, Math.min(video.duration || t, t)); },
    destroy() { cancelAnimationFrame(raf); video.removeAttribute('src'); video.load(); },
  };
}
