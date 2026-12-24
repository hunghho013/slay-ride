'use strict';
// Draws everything that looks knitted: the title sweater, the race lanes and the winner's name.
const Knit = (() => {
  const YARN = ['#0b6b4f', '#2450c8', '#d99400', '#7b2d8e', '#e2571e', '#1590b8', '#3b3f52'];
  const LIGHT = ['#86c9b1', '#a3b8f7', '#ffdc85', '#cda3d9', '#fbb79a', '#9bd6ec', '#a4a9bd'];
  const WOOL = '#ffffff', RED = '#a5122a', SHADE = '#8d0d22', EMPTY = '#e3e8f1';
  // Each colour also gets its own pattern, so nobody has to rely on colour alone.
  const PATTERN = [
    (c, r) => (c + r) % 4 === 0,
    (c, r) => c % 4 === 1 && r % 2 === 1,
    (c, r) => c % 5 < 1,
    (c, r) => Math.abs((c % 6) - 3) === r % 4,
    (c, r) => (c - r + 40) % 5 === 0,
    (c, r) => r === 1 && c % 2 === 0,
    (c, r) => c % 6 < 2 && r % 2 === 0,
  ];
  const FONT = { A: '7E1111117E', B: '7F49494936', C: '3E41414122', D: '7F4141221C', E: '7F49494941', F: '7F09090901', G: '3E4149497A', H: '7F0808087F', I: '417F41', J: '2040413F01', K: '7F08142241', L: '7F40404040', M: '7F020C027F', N: '7F0408107F', O: '3E4141413E', P: '7F09090906', Q: '3E4151215E', R: '7F09192946', S: '4649494931', T: '01017F0101', U: '3F4040403F', V: '1F2040201F', W: '3F4038403F', X: '6314081463', Y: '0708700807', Z: '6151494543', 0: '3E5149453E', 1: '427F40', 2: '4261514946', 3: '2141454B31', 4: '1814127F10', 5: '2745454539', 6: '3C4A494930', 7: '0171090503', 8: '3649494936', 9: '064949291E', ' ': '0000' };

  const cache = new Map();
  function stitch(color, w, h, dpr) {
    const key = [color, w.toFixed(2), h.toFixed(2), dpr].join();
    if (cache.has(key)) return cache.get(key);
    const pad = 2, cv = document.createElement('canvas');
    cv.width = Math.ceil((w + pad * 2) * dpr); cv.height = Math.ceil((h * 1.5 + pad * 2) * dpr);
    const x = cv.getContext('2d');
    x.scale(dpr, dpr); x.translate(pad, pad);
    x.lineCap = 'round'; x.strokeStyle = color; x.lineWidth = Math.max(1.2, w * 0.4);
    for (const s of [-1, 1]) {
      x.beginPath(); x.moveTo(w / 2 + s * w * 0.31, h * 0.16); x.lineTo(w / 2 + s * w * 0.13, h * 0.98); x.stroke();
    }
    const tile = { cv, pad };
    cache.set(key, tile);
    return tile;
  }
  function fit(canvas, w, h) {
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) { canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr); canvas.style.height = h + 'px'; }
    const x = canvas.getContext('2d');
    x.setTransform(dpr, 0, 0, dpr, 0, 0); x.clearRect(0, 0, w, h);
    return { x, dpr };
  }
  function put(x, dpr, color, c, r, w, h) {
    const t = stitch(color, w, h, dpr);
    x.drawImage(t.cv, c * w - t.pad, r * h - t.pad, t.cv.width / dpr, t.cv.height / dpr);
  }

  // One stitch is one space, or two on the long track so stitches stay visible.
  function lane(canvas, { pos, finish, color }) {
    const w = canvas.clientWidth, h = canvas.clientHeight || 24;
    if (!w) return;
    const { x, dpr } = fit(canvas, w, h);
    const per = finish > 60 ? 2 : 1, cols = Math.round(finish / per), sw = w / cols, rows = Math.max(2, Math.round(h / Math.min(sw * 0.95, h / 3))), sh = h / (rows + 0.3), full = Math.round(pos / per);
    for (let c = 0; c < cols; c++) for (let r = 0; r < rows; r++) {
      const mine = c < full;
      put(x, dpr, mine ? (PATTERN[color](c, r) ? LIGHT[color] : YARN[color]) : c === cols - 1 ? RED : EMPTY, c, r, sw, sh);
    }
  }

  function wordCells(word) {
    const cols = [];
    [...word].forEach((ch, i) => {
      if (i) cols.push(0);
      FONT[ch].match(/../g).forEach(b => cols.push(parseInt(b, 16)));
    });
    return cols;
  }
  const plain = s => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/đ/g, 'd').replace(/Đ/g, 'D').toUpperCase();
  const canKnit = s => plain(s).length > 0 && [...plain(s)].every(ch => FONT[ch]);

  // A band of sweater with words in the middle and a row of fir trees above.
  function sweater(canvas, words, { minCols = 27, border = true } = {}) {
    const w = canvas.clientWidth;
    if (!w) return;
    const lines = words.map(s => wordCells(plain(s)));
    const cols = Math.max(minCols, ...lines.map(l => l.length + 4));
    const sw = w / cols, sh = sw * 0.86, edge = border ? 7 : 1, foot = border ? 3 : 1, rows = edge + foot + lines.length * 9 - 2;
    const { x, dpr } = fit(canvas, w, Math.round(rows * sh + sh * 0.4));
    const mid = Math.floor(cols / 2);
    const trim = (c, d) => { // d = rows in from the edge
      if (d === 0) return (c - mid + 400) % 2 === 0;
      if (d === 5) return (c - mid + 400) % 2 === 0;
      const k = Math.abs(((c - mid + 403) % 6) - 3); // little fir trees
      return d >= 1 && d <= 4 ? (d === 4 ? k === 0 : k < d && d < 4 && k <= d - 1) : false;
    };
    for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
      let on = false;
      if (border && r < edge) on = trim(c, r);
      else if (border && r === rows - 1) on = trim(c, 0);
      else {
        const line = Math.floor((r - edge) / 9), bit = (r - edge) % 9, l = lines[line];
        const at = l ? c - Math.floor((cols - l.length) / 2) : -1;
        on = !!l && bit < 7 && at >= 0 && at < l.length && !!(l[at] >> bit & 1);
      }
      put(x, dpr, on ? WOOL : SHADE, c, r, sw, sh);
    }
  }
  return { YARN, lane, sweater, canKnit };
})();
