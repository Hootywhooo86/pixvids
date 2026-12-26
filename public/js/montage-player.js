// Plays a montage straight from the original videos: two video elements take turns, so the next clip is ready when its cut comes.
import { ASPECTS, captionsFrom } from '/shared/edit.js';
import { layout, montageWords } from '/shared/montage.js';
import { h } from './lib.js';
import { drawCaption, drawText } from './player.js';

export function createMontagePlayer(words, onTime) {
  const decks = [0, 1].map(() => ({ el: h('video', { playsInline: true, preload: 'auto' }), item: null }));
  const back = h('canvas', { width: 64, height: 64, hidden: true }), cap = h('div.cap'), text = h('div.cap'), audio = h('audio', { preload: 'auto' });
  const frame = h('div.frame.cut.duo', back, decks.map((d) => d.el), cap, text), stage = h('div.stage', frame);
  let line = null, at = [], total = 0, captions = [], t = 0, playing = false, last = 0, raf = 0;

  /** Puts an item on a deck, at the right place in its source. */
  function load(deck, i, time) {
    const x = line.items[i], src = `/api/media/videos/${x.video}/play`, want = x.in + Math.max(0, time - at[i].start);
    if (deck.src !== src) (deck.el.src = src), (deck.src = src);
    deck.item = x.id;
    if (Math.abs(deck.el.currentTime - want) > (playing ? 0.3 : 0.02)) deck.el.currentTime = want;
    deck.el.style.objectFit = x.fit === 'crop' ? 'cover' : 'contain';
    deck.el.style.objectPosition = `${x.focus * 100}% 50%`;
  }
  function sync() {
    if (!line?.items.length) return;
    let i = at.findLastIndex((p) => t >= p.start);
    if (i < 0) i = 0;
    const x = line.items[i], into = x.transition ? (t - at[i].start) / x.transition.duration : 1;
    const show = decks[i % 2], other = decks[(i + 1) % 2], blending = into < 1 && i > 0;
    if (show.item !== x.id || !playing || Math.abs(show.el.currentTime - x.in - (t - at[i].start)) > 0.3) load(show, i, t);
    if (blending) { if (other.item !== line.items[i - 1].id) load(other, i - 1, t); }
    else if (i + 1 < line.items.length && other.item !== line.items[i + 1].id) load(other, i + 1, at[i + 1].start);
    show.el.style.zIndex = 2; other.el.style.zIndex = 1;
    show.el.style.opacity = blending ? Math.max(0, into) : 1; other.el.style.opacity = blending ? 1 : 0;
    show.el.volume = Math.min(1, x.volume) * (blending ? Math.max(0, into) : 1);
    if (blending) other.el.volume = Math.min(1, line.items[i - 1].volume) * (1 - Math.max(0, into));
    if (playing) { if (show.el.paused) show.el.play().catch(() => {}); if (blending ? other.el.paused : !other.el.paused) blending ? other.el.play().catch(() => {}) : other.el.pause(); }
    else for (const d of decks) if (!d.el.paused) d.el.pause();

    back.hidden = x.fit !== 'blur';
    if (!back.hidden && show.el.readyState >= 2) back.getContext('2d').drawImage(show.el, 0, 0, 64, 64);
    const c = captions.find((y) => t >= y.start && t < y.end), title = line.texts.find((y) => y.text.trim() && t >= y.start && t < y.end);
    cap.hidden = !c; text.hidden = !title;
    if (c) drawCaption(cap, line.captions.style, line.captions.y, c, t, line.captions.emphasis);
    if (title) drawText(text, title.text, title.y);

    const m = line.music;
    if (!m) { if (!audio.paused) audio.pause(); return; }
    const src = `/api/media/tracks/${m.track}/play`;
    if (audio.dataset.src !== src) (audio.src = src), (audio.dataset.src = src);
    const talking = m.duck && x.volume >= 0.3 && (words[x.video] ?? []).some((w) => w.t0 - 0.15 < x.in + t - at[i].start && w.t1 + 0.3 > x.in + t - at[i].start);
    audio.volume = Math.min(1, 10 ** (m.gainDb / 20) * (talking ? 0.35 : 1) * (m.fadeOut ? Math.min(1, (total - t) / m.fadeOut) : 1));
    if (Math.abs(audio.currentTime - m.from - t) > (playing ? 0.12 : 0.02) && !audio.seeking) audio.currentTime = m.from + t;
    if (playing && audio.paused && !audio.ended) audio.play().catch(() => {}); else if (!playing && !audio.paused) audio.pause();
  }
  function tick(now) {
    if (playing) {
      // The picture leads: the clock waits while a clip is still loading.
      const i = Math.max(0, at.findLastIndex((p) => t >= p.start)), v = decks[i % 2];
      if (v.item === line.items[i].id && v.el.readyState >= 3) t += Math.min(0.1, (now - last) / 1000);
      if (t >= total) { t = 0; playing = false; }
      sync();
      onTime(t, playing);
    }
    last = now;
    raf = requestAnimationFrame(tick);
  }
  raf = requestAnimationFrame(tick);
  const seek = (to) => { t = Math.max(0, Math.min(Math.max(0, total - 0.02), to)); sync(); onTime(t, playing); };
  return {
    el: stage, seek, now: () => t, playing: () => playing,
    show(timeline) {
      line = timeline; at = layout(line.items); total = at.at(-1)?.end ?? 0;
      const [w, h2] = ASPECTS[line.aspect];
      frame.style.setProperty('--ar', w / h2);
      captions = captionsFrom(montageWords(line.items, words, line.captions.fixes), line.captions.style);
      seek(t);
    },
    toggle() { playing = !playing; last = performance.now(); sync(); onTime(t, playing); },
    pause() { playing = false; sync(); onTime(t, playing); },
    destroy() { cancelAnimationFrame(raf); for (const e of [...decks.map((d) => d.el), audio]) { e.pause(); e.removeAttribute('src'); e.load(); } },
  };
}
