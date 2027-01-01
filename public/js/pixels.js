// Pixel art, drawn from rows of characters. Each letter is a colour; a dot is empty.
const INK = { k: '#0b0b16', w: '#f4f1ff', p: '#a78bfa', P: '#6d28d9', D: '#3b0f73', o: '#ff9f1c', O: '#b45309', y: '#facc15', Y: '#a16207', r: '#ff5d5d', R: '#991b1b', g: '#4ade80', G: '#166534', l: '#3a3a66', L: '#24244a', s: '#ffcf9f', c: '#5ad1ff', C: '#1d6fa5', m: '#a5a2c2' };
const ART = {
  film: ['............', 'pppppppppppp', 'pkpwwwwwwpkp', 'pppwooowwppp', 'pkpwoyowwpkp', 'pppwooowwppp', 'pkpwwwwgwpkp', 'pppwggggwppp', 'pkpwwwwwwpkp', 'pppppppppppp', '............', '............'],
  scissors: ['.rr......rr.', 'r..r....r..r', 'r..r....r..r', '.rrr....rrr.', '...rr..rr...', '....wwww....', '.....ww.....', '....wwww....', '...ww..ww...', '..ww....ww..', '.ww......ww.', '.w........w.'],
  brain: ['............', '...pppppp...', '..ppPpppPpp.', '.ppPppPpppp.', '.pPpppPpPpp.', '.pppPpPppPp.', '.pPpppPpppp.', '..ppPpPpPp..', '...pppppp...', '.....PP.....', '....PPPP....', '............'],
  book: ['............', '.oooooooooo.', '.oyyyyyyyyo.', '.oykkkkkkyo.', '.oyyyyyyyyo.', '.oykkkkyyyo.', '.oyyyyyyyyo.', '.oyyyyyyyyo.', '.oooooooooo.', '.OwwwwwwwwO.', '.OOOOOOOOOO.', '............'],
  gear: ['.....mm.....', '.m..mmmm..m.', '..mmmmmmmm..', '..mmmmmmmm..', '.mmmm..mmmm.', 'mmmm....mmmm', 'mmmm....mmmm', '.mmmm..mmmm.', '..mmmmmmmm..', '..mmmmmmmm..', '.m..mmmm..m.', '.....mm.....'],
  play: ['..w.........', '..www.......', '..wwwww.....', '..wwwwwww...', '..wwwwwwwww.', '..wwwwwwwwww', '..wwwwwwwwww', '..wwwwwwwww.', '..wwwwwww...', '..wwwww.....', '..www.......', '..w.........'],
  pause: ['............', '.wwww..wwww.', '.wwww..wwww.', '.wwww..wwww.', '.wwww..wwww.', '.wwww..wwww.', '.wwww..wwww.', '.wwww..wwww.', '.wwww..wwww.', '.wwww..wwww.', '.wwww..wwww.', '............'],
  upload: ['.....kk.....', '....kkkk....', '...kkkkkk...', '..kkkkkkkk..', '....kkkk....', '....kkkk....', '....kkkk....', '....kkkk....', '............', 'kk........kk', 'kkkkkkkkkkkk', 'kkkkkkkkkkkk'],
  star: ['.....yy.....', '.....yy.....', '....yyyy....', '....yyyy....', 'yyyyyyyyyyyy', '.yyyyyyyyyy.', '..yyyyyyyy..', '..yyyyyyyy..', '..yyyyyyyy..', '.yyyyYYyyyy.', '.yyY....Yyy.', '.Y........Y.'],
  note: ['....gggggggg', '....gggggggg', '....g......g', '....g......g', '....g......g', '....g......g', '....g......g', '..ggg....ggg', '.gggg...gggg', '.gggg...gggg', '..gg.....gg.', '............'],
  undo: ['............', '...w........', '..ww........', '.wwwwwwww...', 'wwwwwwwwww..', '.wwwwwwwwww.', '..ww....www.', '...w.....ww.', '.........ww.', '........www.', '...wwwwwww..', '...wwwww....'],
  redo: ['............', '........w...', '........ww..', '...wwwwwwww.', '..wwwwwwwwww', '.wwwwwwwwww.', '.www....ww..', '.ww.....w...', '.ww.........', '.www........', '..wwwwwww...', '....wwwww...'],
  save: ['....kkkk....', '....kkkk....', '....kkkk....', '....kkkk....', '..kkkkkkkk..', '...kkkkkk...', '....kkkk....', '.....kk.....', '............', 'kk........kk', 'kkkkkkkkkkkk', 'kkkkkkkkkkkk'],
  bolt: ['......yyyy..', '.....yyyy...', '....yyyy....', '...yyyy.....', '..yyyyyyyy..', '.yyyyyyyy...', '....yyyy....', '...yyyy.....', '..yyyy......', '..yyy.......', '.yy.........', '.y..........'],
  laugh: ['...yyyyyy...', '.yyyyyyyyyy.', '.yykyyyykyy.', 'yykykyykykyy', 'yyyyyyyyyyyy', 'bbyyyyyyyybb', 'bykkkkkkkkyb', 'yykwwwwwwkyy', '.ykrrrrrrky.', '.yykrrrrkyy.', '..yykkkkyy..', '....yyyy....'],
  clap: ['..y...y...y.', '...y..y..y..', '............', '....oo.oo...', '...oooooooo.', '..oooooooooo', '.ooooooooooo', 'oooooooooooo', 'ooooooooooo.', '.ooooooooo..', '..OOOOOO....', '..OOOOO.....'],
  bell: ['.....yy.....', '....yyyy....', '...yyyyyy...', '..yyyyyyyy..', '..yywyyyyy..', '..ywyyyyyy..', '..yyyyyyyy..', '..yyyyyyyy..', '.yyyyyyyyyy.', 'YYYYYYYYYYYY', '.....YY.....', '............'],
  // The mascot: a clapperboard with a face, 20 by 20.
  clapper: ['.................kk.', '..............kkkwwk', '...........kkkwwwkkk', '........kkkwwwkkkwwk', '.....kkkwwwkkkwwwkk.', '..kkkwwwkkkwwwkkk...', '.kwwwkkkwwwkkk......', '.kkkkwwwkkk.........', '.kkkkkkkkkkkkkkkkkk.', '.kwwkkkwwwkkkwwwkkk.', '.kkkkkkkkkkkkkkkkkk.', '.kPPPPPPPPPPPPPPPPk.', '.kPPwwPPPPPPPPwwPPk.', '.kPPwkPPPPPPPPwkPPk.', '.kPPwkPPPPPPPPwkPPk.', '.kPrrPPwwwwwwPPrrPk.', '.kPPPPPPrrrrPPPPPPk.', '.kDDDDDDDDDDDDDDDDk.', '.kkkkkkkkkkkkkkkkkk.', '...ooo........ooo...'],
  clapperShut: ['....................', '....................', '....................', '....................', '....................', '.kkkkkkkkkkkkkkkkkk.', '.kwwwkkkwwwkkkwwwkk.', '.kkwwwkkkwwwkkkwwwk.', '.kkkkkkkkkkkkkkkkkk.', '.kwwkkkwwwkkkwwwkkk.', '.kkkkkkkkkkkkkkkkkk.', '.kPPPPPPPPPPPPPPPPk.', '.kPPkkPPPPPPPPkkPPk.', '.kPkPPkPPPPPPkPPkPk.', '.kPPPPPPPPPPPPPPPPk.', '.kPrrPPPwwwwPPPrrPk.', '.kPPPPPPPrrPPPPPPPk.', '.kDDDDDDDDDDDDDDDDk.', '.kkkkkkkkkkkkkkkkkk.', '...ooo........ooo...'],
};

/** A drawing as an SVG, sharp at any size. `size` is its height in CSS pixels. */
export function pixel(name, size = 24, title = '') {
  const NS = 'http://www.w3.org/2000/svg', rows = ART[name], svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${rows[0].length} ${rows.length}`); svg.setAttribute('height', size); svg.setAttribute('width', (size * rows[0].length) / rows.length);
  svg.setAttribute('shape-rendering', 'crispEdges'); svg.setAttribute('class', 'px');
  if (title) { svg.setAttribute('role', 'img'); svg.setAttribute('aria-label', title); } else svg.setAttribute('aria-hidden', 'true');
  const by = {};
  rows.forEach((r, y) => { for (let x = 0; x < r.length;) { const c = r[x]; let n = 1; while (r[x + n] === c) n++; if (c !== '.') (by[c] ??= []).push(`M${x} ${y}h${n}v1h${-n}z`); x += n; } });
  for (const [c, d] of Object.entries(by)) { const p = document.createElementNS(NS, 'path'); p.setAttribute('fill', INK[c]); p.setAttribute('d', d.join('')); svg.append(p); }
  return svg;
}

/** The mascot, clapping. Still for people who asked for less movement. */
export function mascot(size = 80) {
  const el = document.createElement('span');
  el.className = 'mascot';
  el.setAttribute('aria-hidden', 'true');
  el.append(pixel('clapper', size), pixel('clapperShut', size));
  return el;
}

const put = (g, name, x, y) => ART[name].forEach((r, j) => [...r].forEach((c, i) => { if (c !== '.') { g.fillStyle = INK[c]; g.fillRect(x + i, y + j, 1, 1); } }));
/** The banner: a city at night, 256 by 72 real pixels, with a film strip running through it. */
export function scene() {
  const W = 256, H = 72, el = document.createElement('canvas'), g = el.getContext('2d');
  el.width = W; el.height = H; el.className = 'scene'; el.setAttribute('role', 'img'); el.setAttribute('aria-label', 'Pixel art of a city at night, with a film strip and a clapperboard');
  let seed = 7;
  const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const stars = Array.from({ length: 46 }, () => [Math.floor(rnd() * W), Math.floor(rnd() * 34), rnd()]);
  const row = (min, max, wide) => { const out = []; for (let x = -4; x < W;) { const w = 9 + Math.floor(rnd() * wide), h = min + Math.floor(rnd() * (max - min)); out.push({ x, w, h, lit: Array.from({ length: 60 }, () => rnd()) }); x += w + 1; } return out; };
  const far = row(14, 34, 12), near = row(8, 22, 16);
  const sky = ['#120b2e', '#1a0f42', '#2a1259', '#451a78', '#6b2590', '#a13a8d', '#e0607a', '#ff9f5c'];
  function draw(f) {
    sky.forEach((c, i) => { g.fillStyle = c; g.fillRect(0, i * 7, W, 7); if (i) { g.fillStyle = sky[i - 1]; for (let x = i % 2; x < W; x += 2) g.fillRect(x, i * 7, 1, 1); } });
    for (const [x, y, s] of stars) { if ((f + Math.floor(s * 20)) % 20 < 2) continue; g.fillStyle = s > 0.8 ? '#facc15' : '#f4f1ff'; g.fillRect(x, y, 1, 1); }
    g.fillStyle = '#ffe9b0'; for (let y = -8; y < 8; y++) { const w = Math.round(Math.sqrt(66 - (y + 0.5) ** 2)); g.fillRect(216 - w, 17 + y, w * 2, 1); }
    g.fillStyle = '#f0c987'; g.fillRect(212, 13, 3, 2); g.fillRect(218, 18, 2, 2); g.fillRect(214, 21, 2, 1);
    for (const [list, wall, light] of [[far, '#2b1650', '#7a4aa8'], [near, '#160c30', '#facc15']]) for (const b of list) {
      g.fillStyle = wall; g.fillRect(b.x, 58 - b.h, b.w, b.h);
      let n = 0;
      for (let y = 60 - b.h; y < 55; y += 4) for (let x = b.x + 2; x < b.x + b.w - 2; x += 3) if (b.lit[n++ % 60] > 0.55 && !(b.lit[(n * 7) % 60] > 0.96 && f % 8 < 4)) { g.fillStyle = light; g.fillRect(x, y, 1, 2); }
    }
    g.fillStyle = '#0b0b16'; g.fillRect(0, 54, W, 18);
    g.fillStyle = '#24244a'; g.fillRect(0, 56, W, 14);
    const step = f % 24;
    for (let x = -step - 24; x < W; x += 24) {
      const c = [['#6d28d9', '#a78bfa'], ['#b45309', '#ff9f1c'], ['#166534', '#4ade80'], ['#1d6fa5', '#5ad1ff']][(((x + step) / 24 + Math.floor(f / 24)) % 4 + 4) % 4];
      g.fillStyle = c[0]; g.fillRect(x + 2, 59, 20, 8); g.fillStyle = c[1]; g.fillRect(x + 4, 64, 6, 3); g.fillRect(x + 10, 62, 5, 5); g.fillRect(x + 17, 60, 2, 2);
      g.fillStyle = '#f4f1ff'; for (let i = 0; i < 4; i++) { g.fillRect(x + 2 + i * 6, 57, 2, 1); g.fillRect(x + 2 + i * 6, 68, 2, 1); }
    }
    put(g, f % 16 < 13 ? 'clapper' : 'clapperShut', 24, 35 + (f % 8 < 4 ? 0 : 1));
    put(g, 'scissors', 180, 40 + (f % 6 < 3 ? 0 : 1));
  }
  let f = 0, timer = 0;
  draw(0);
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) timer = setInterval(() => { if (!el.isConnected) { if (f > 20) clearInterval(timer); f++; return; } if (!document.hidden) draw(++f); }, 125);
  return el;
}
