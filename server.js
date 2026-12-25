'use strict';
const http = require('http'), fs = require('fs'), os = require('os'), path = require('path');
const { Game } = require('./docs/game');
const { loadCategories, writeIndex } = require('./questions');
const { qrText } = require('./docs/qr');

const PORT = Number(process.env.PORT) || 3000;
const USED_FILE = process.env.USED_FILE || path.join(__dirname, 'used-questions.json');
const OFFLINE_AFTER = 8000;

const FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/tv': ['index.html', 'text/html; charset=utf-8'],
  ...Object.fromEntries(['app.js', 'net.js', 'relay.js', 'sound.js', 'knit.js', 'qr.js', 'game.js', 'questions.js', 'vendor/peerjs.min.js'].map(f => ['/' + f, [f, 'text/javascript; charset=utf-8']])),
  '/style.css': ['style.css', 'text/css; charset=utf-8'],
};

// Questions already asked are remembered between games, so replays stay fresh.
let used = new Set();
try { used = new Set(JSON.parse(fs.readFileSync(USED_FILE, 'utf8'))); } catch { /* first game */ }
const saveUsed = set => fs.writeFile(USED_FILE, JSON.stringify([...set], null, 1), err => { if (err) console.warn('Could not save used questions:', err.message); });

const streams = new Set(); // { res, token }
const game = new Game({ load: loadCategories, used, saveUsed, onChange: broadcast, onReact: r => streams.forEach(s => s.res.write(`event: react\ndata: ${JSON.stringify(r)}\n\n`)) });

let queued = false;
function broadcast() {
  if (queued) return;
  queued = true;
  setImmediate(() => { queued = false; streams.forEach(send); });
}
function send(s) { s.res.write(`data: ${JSON.stringify({ ...game.view(game.byToken(s.token)), url: s.url })}\n\n`); }

function lanAddress() {
  const nets = Object.entries(os.networkInterfaces()).flatMap(([name, list]) => list.map(n => ({ name, ...n })))
    .filter(n => n.family === 'IPv4' && !n.internal && !n.address.startsWith('169.254.'));
  const best = nets.find(n => /^en\d/.test(n.name)) || nets.find(n => /^(192\.168|10|172)\./.test(n.address)) || nets[0];
  return best ? best.address : 'localhost';
}
// The link friends should open. On this computer "localhost" is swapped for its wifi address.
function joinUrl(req) {
  if (process.env.PUBLIC_URL) return process.env.PUBLIC_URL;
  const host = req && req.headers.host;
  if (host && !/^(localhost|127\.|\[::1\])/.test(host)) return `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${host}`;
  return `http://${lanAddress()}:${PORT}`;
}

function body(req) {
  return new Promise((resolve, reject) => {
    let raw = '';
    req.on('data', c => { raw += c; if (raw.length > 4096) { reject(new Error('too big')); req.destroy(); } });
    req.on('end', () => { try { const m = JSON.parse(raw); m && typeof m === 'object' ? resolve(m) : reject(new Error('bad')); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}

const server = http.createServer(async (req, res) => {
  let url;
  try { url = new URL(req.url, 'http://x'); } catch { res.writeHead(400); return res.end(); }
  const json = (code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };

  if (req.method === 'GET' && FILES[url.pathname]) {
    const [file, type] = FILES[url.pathname];
    res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-cache' });
    // The page behaves differently here than on the web: no room codes, this computer is the room.
    if (file === 'index.html') return res.end(fs.readFileSync(path.join(__dirname, 'docs', file), 'utf8').replace('<html ', '<html data-server '));
    return fs.createReadStream(path.join(__dirname, 'docs', file)).pipe(res);
  }
  if (req.method === 'GET' && url.pathname === '/events') {
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache, no-transform', 'X-Accel-Buffering': 'no', Connection: 'keep-alive' });
    const s = { res, token: url.searchParams.get('token'), url: joinUrl(req) };
    streams.add(s);
    const p = game.byToken(s.token);
    if (p) { clearTimeout(p.offTimer); game.setOnline(p, true); }
    send(s);
    req.on('close', () => { streams.delete(s); watchOffline(s.token); });
    return;
  }
  if (req.method === 'POST' && (url.pathname === '/join' || url.pathname === '/act')) {
    let m;
    try { m = await body(req); } catch { return json(400, { error: 'That did not go through. Try again.' }); }
    if (url.pathname === '/join') {
      const r = game.join(m.name, m.animal);
      if (r.token) watchOffline(r.token);
      return json(200, r);
    }
    const p = game.byToken(m.token);
    if (!p) return json(200, { error: 'You are not in this game. Join again.', gone: true });
    const error = game.act(p, m);
    return json(200, error ? { error } : { ok: true });
  }
  res.writeHead(404); res.end('Not found');
});

// A locked phone drops its connection. Give it a few seconds before the game stops waiting for it.
function watchOffline(token) {
  const p = game.byToken(token);
  if (!p) return;
  clearTimeout(p.offTimer);
  p.offTimer = setTimeout(() => { if (![...streams].some(s => s.token === token)) game.setOnline(p, false); }, OFFLINE_AFTER);
}
setInterval(() => streams.forEach(s => s.res.write(': hi\n\n')), 15000).unref();

server.on('error', e => {
  console.error(e.code === 'EADDRINUSE' ? `\nPort ${PORT} is busy. The game may already be running. Otherwise run: PORT=3001 npm start\n` : e);
  process.exit(1);
});
server.listen(PORT, () => {
  writeIndex();
  const link = joinUrl();
  let code = '';
  try { code = qrText(link); } catch { /* link too long to draw */ }
  console.log(`\n${code}\n  Slay Ride is ready.\n\n  Players: scan the code, or open ${link}\n  Big screen (optional): ${link}/tv\n\n  Everyone must be on the same wifi as this computer.\n  Keep this window open while you play. Press Control+C to stop.\n`);
});
