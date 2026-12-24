'use strict';
// Small QR code maker (byte mode, error level L, versions 1-5), so the game needs no downloads.
const SlayQR = (() => {
const VERSIONS = [null, [19, 7], [34, 10], [55, 15], [80, 20], [108, 26]];
const EXP = [], LOG = [];
for (let i = 0, x = 1; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = x << 1 ^ (x & 128 ? 0x11d : 0); }
const mul = (a, b) => a && b ? EXP[(LOG[a] + LOG[b]) % 255] : 0;

function errorCodes(data, count) {
  let gen = [1];
  for (let i = 0; i < count; i++) {
    const next = Array(gen.length + 1).fill(0);
    gen.forEach((g, j) => { next[j] ^= g; next[j + 1] ^= mul(g, EXP[i]); });
    gen = next;
  }
  const rem = [...data, ...Array(count).fill(0)];
  for (let i = 0; i < data.length; i++) {
    const f = rem[i];
    if (f) gen.forEach((g, j) => { rem[i + j] ^= mul(g, f); });
  }
  return rem.slice(data.length);
}

function qrMatrix(text) {
  const bytes = [...new TextEncoder().encode(text)];
  const v = VERSIONS.findIndex((x, i) => i && bytes.length + 2 <= x[0]);
  if (v < 1) throw new Error('Link is too long for a QR code');
  const [dataLen, ecLen] = VERSIONS[v], n = 17 + 4 * v;
  let bits = '0100' + bytes.length.toString(2).padStart(8, '0') + bytes.map(b => b.toString(2).padStart(8, '0')).join('');
  bits += '0'.repeat(Math.min(4, dataLen * 8 - bits.length));
  bits += '0'.repeat((8 - bits.length % 8) % 8);
  const data = bits.match(/.{8}/g).map(b => parseInt(b, 2));
  for (let i = 0; data.length < dataLen; i++) data.push(i % 2 ? 0x11 : 0xec);
  const stream = [...data, ...errorCodes(data, ecLen)].map(b => b.toString(2).padStart(8, '0')).join('');

  const m = Array.from({ length: n }, () => Array(n).fill(null));
  const set = (r, c, val) => { if (r >= 0 && c >= 0 && r < n && c < n) m[r][c] = val ? 1 : 0; };
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]])
    for (let r = -1; r < 8; r++) for (let c = -1; c < 8; c++) {
      const d = Math.max(Math.abs(r - 3), Math.abs(c - 3));
      set(r0 + r, c0 + c, d !== 2 && d !== 4);
    }
  if (v > 1) for (let r = -2; r < 3; r++) for (let c = -2; c < 3; c++)
    set(n - 7 + r, n - 7 + c, Math.max(Math.abs(r), Math.abs(c)) !== 1);
  for (let i = 8; i < n - 8; i++) { set(6, i, i % 2 === 0); set(i, 6, i % 2 === 0); }
  const fmt = '111011111000100'; // level L, mask 0
  for (let i = 0; i < 15; i++) {
    const b = +fmt[i];
    if (i < 6) set(8, i, b); else if (i === 6) set(8, 7, b); else if (i === 7) set(8, 8, b); else if (i === 8) set(7, 8, b); else set(14 - i, 8, b);
    if (i < 7) set(n - 1 - i, 8, b); else set(8, n - 15 + i, b);
  }
  set(n - 8, 8, 1);
  let k = 0;
  for (let right = n - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let i = 0; i < n; i++) for (let j = 0; j < 2; j++) {
      const r = up ? n - 1 - i : i, c = right - j;
      if (m[r][c] === null) { const b = +(stream[k++] || 0); m[r][c] = (r + c) % 2 === 0 ? b ^ 1 : b; }
    }
  }
  return m;
}

function qrSvg(text) {
  const m = qrMatrix(text), n = m.length + 8;
  let d = '';
  m.forEach((row, r) => row.forEach((x, c) => { if (x) d += `M${c + 4} ${r + 4}h1v1h-1z`; }));
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges"><path fill="#fff" d="M0 0h${n}v${n}H0z"/><path fill="#1c1b3a" d="${d}"/></svg>`;
}

function qrText(text) {
  const m = qrMatrix(text), n = m.length, at = (r, c) => (m[r] && m[r][c]) || 0;
  let out = '';
  for (let r = -2; r < n + 2; r += 2) {
    for (let c = -2; c < n + 2; c++) out += at(r, c) ? (at(r + 1, c) ? ' ' : '▄') : (at(r + 1, c) ? '▀' : '█');
    out += '\n';
  }
  return out;
}
return { qrSvg, qrText };
})();
if (typeof module !== 'undefined') module.exports = SlayQR;
