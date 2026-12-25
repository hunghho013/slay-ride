'use strict';
// The backup route, for phones that can't connect to each other directly: different homes, mobile data, strict wifi.
// Messages pass through a free public message service (MQTT over a secure WebSocket). Anyone could listen in there,
// so everything is encrypted between the two phones first: each pair agrees on a key (ECDH) and uses AES-GCM.
// Connections look like PeerJS ones: open, send(), close(), on('open' | 'data' | 'close').
const Relay = (() => {
  const SERVICES = ['wss://broker.emqx.io:8084/mqtt', 'wss://broker.hivemq.com:8884/mqtt'];
  const CONNECT_WAIT = 7000, ANSWER_WAIT = 3500, BEAT = 20000, MAX_CONNS = 30, MAX_SIZE = 200000, RESEND = 1200, MAX_UNSURE = 300, BUNDLE = 130;
  const CURVE = { name: 'ECDH', namedCurve: 'P-256' };
  const text = new TextEncoder(), untext = new TextDecoder();
  const pack = buf => { let s = ''; for (const b of new Uint8Array(buf)) s += String.fromCharCode(b); return btoa(s); };
  const unpack = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const randomId = () => [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join('');
  const supported = () => !!(globalThis.crypto?.subtle && globalThis.WebSocket);

  // ---------- just enough MQTT 3.1.1 ----------
  const str = s => { const b = text.encode(s); return [b.length >> 8, b.length & 255, ...b]; };
  function packet(head, ...parts) {
    const size = parts.reduce((n, p) => n + p.length, 0), len = [];
    let n = size;
    do { const b = n % 128; n = n >> 7; len.push(n ? b | 128 : b); } while (n);
    const out = new Uint8Array(1 + len.length + size);
    out[0] = head; out.set(len, 1);
    let at = 1 + len.length;
    for (const p of parts) { out.set(p, at); at += p.length; }
    return out;
  }
  // Splits what has arrived into whole packets. Returns the leftover bytes.
  function read(buf, each) {
    let at = 0;
    while (buf.length - at >= 2) {
      let size = 0, shift = 0, i = at + 1, b;
      do { if (i >= buf.length) return buf.slice(at); b = buf[i++]; size += (b & 127) << shift; shift += 7; } while (b & 128 && shift < 28);
      if (i + size > buf.length) return buf.slice(at);
      each(buf[at] >> 4, buf.subarray(i, i + size), buf[at]);
      at = i + size;
    }
    return buf.slice(at);
  }
  function line(url, from, to, { ready, message, down }) {
    let ws, buf = new Uint8Array(0), over = false, up = false, heard = Date.now(), beat;
    const end = () => { if (over) return; over = true; up = false; clearTimeout(slow); clearInterval(beat); try { ws?.close(); } catch { /* already closed */ } down?.(); };
    const slow = setTimeout(end, CONNECT_WAIT);
    const put = bytes => { if (ws.readyState === 1) ws.send(bytes); };
    try { ws = new WebSocket(url, 'mqtt'); } catch { setTimeout(end); return { send() {}, wake() {}, close: end, get up() { return false; } }; }
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => put(packet(0x10, str('MQTT'), [4, 2, 0, 60], str('slay-' + randomId())));
    ws.onclose = ws.onerror = end;
    ws.onmessage = e => {
      heard = Date.now();
      const more = new Uint8Array(e.data), all = new Uint8Array(buf.length + more.length);
      all.set(buf); all.set(more, buf.length);
      if (all.length > MAX_SIZE * 4) return end();
      buf = read(all, (type, body, head) => {
        if (type === 2) { if (body[1] !== 0) return end(); put(packet(0x82, [0, 1], str(from), [0])); }
        if (type === 9) { if (body[2] === 0x80) return end(); clearTimeout(slow); up = true; ready(); }
        if (type === 3 && body.length < MAX_SIZE) {
          const skip = 2 + (body[0] << 8 | body[1]) + (head & 6 ? 2 : 0);
          let list; try { list = JSON.parse(untext.decode(body.subarray(skip))); } catch { return; }
          if (Array.isArray(list)) list.forEach(m => { if (m && typeof m === 'object') message(m); });
        }
      });
    };
    beat = setInterval(() => { if (Date.now() - heard > BEAT * 2.5) end(); else if (up) put(packet(0xc0)); }, BEAT);
    // A busy sender gets cut off at about 10 messages a second, so everything waiting goes out as one bundle.
    let waiting = [], bundle = null, last = 0;
    const flush = () => {
      bundle = null; last = Date.now();
      for (let part = [], size = 0; waiting.length;) {
        const m = waiting.shift();
        part.push(m); size += m.length;
        if (size > MAX_SIZE / 3 || !waiting.length) { if (up) put(packet(0x30, str(to), text.encode('[' + part.join() + ']'))); part = []; size = 0; }
      }
    };
    return {
      send: m => { waiting.push(JSON.stringify(m)); bundle ||= setTimeout(flush, Math.max(10, last + BUNDLE - Date.now())); },
      // A phone that was asleep may hold a dead line without knowing it.
      wake: () => { if (!up) return; const asked = Date.now(); put(packet(0xc0)); setTimeout(() => { if (heard < asked) end(); }, 3000); },
      close: end, get up() { return up; },
    };
  }

  // ---------- keeping it private ----------
  // The room code itself is never sent, only a fingerprint of it.
  async function topicFor(code) {
    const hash = await crypto.subtle.digest('SHA-256', text.encode('slay-ride-holiday/' + code));
    return 'slay-ride/' + [...new Uint8Array(hash)].slice(0, 10).map(b => b.toString(16).padStart(2, '0')).join('');
  }
  async function keys() {
    const pair = await crypto.subtle.generateKey(CURVE, false, ['deriveBits']);
    return { secret: pair.privateKey, open: pack(await crypto.subtle.exportKey('raw', pair.publicKey)) };
  }
  async function agree(secret, theirs, code) {
    const other = await crypto.subtle.importKey('raw', unpack(theirs), CURVE, false, []);
    const bits = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: other }, secret, 256));
    const mixed = await crypto.subtle.digest('SHA-256', new Uint8Array([...bits, ...text.encode(code)]));
    return crypto.subtle.importKey('raw', mixed, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }

  // One friend's private channel. "side" stops a message from being bounced back to whoever sent it.
  // The free services drop messages when they are busy, so both ends say what they have received (a),
  // and anything that isn't confirmed is sent again. Messages are always handed over in order.
  class Conn {
    constructor() { Object.assign(this, { open: false, done: false, fns: {}, sent: 0, got: 0, unsure: [], out: Promise.resolve(), in: Promise.resolve() }); }
    on(name, fn) { this.fns[name] = fn; }
    emit(name, x) { this.fns[name]?.(x); }
    start(key, side, deliver) { Object.assign(this, { key, side, deliver, open: true }); this.emit('open'); }
    send(m) {
      if (!this.open) return;
      const item = { n: ++this.sent, body: JSON.stringify(m) };
      this.unsure.push(item);
      if (this.unsure.length > MAX_UNSURE) return this.finish();
      this.ship(item);
    }
    ship({ n, body }) {
      clearTimeout(this.ackSoon); this.ackSoon = null;
      if (n) this.again ||= setTimeout(() => { this.again = null; this.unsure.slice(0, 10).forEach(x => this.ship(x)); }, RESEND);
      this.out = this.out.then(async () => {
        const a = this.got, iv = crypto.getRandomValues(new Uint8Array(12));
        const d = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: text.encode([this.side, n, a].join()) }, this.key, text.encode(body));
        this.deliver({ n, a, v: pack(iv), d: pack(d) });
      }).catch(() => {});
    }
    take({ n, a, v, d }) {
      this.in = this.in.then(async () => {
        if (this.done || !this.key || !Number.isInteger(n) || !Number.isInteger(a)) return;
        const from = this.side === 'host' ? 'guest' : 'host';
        const body = untext.decode(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unpack(v), additionalData: text.encode([from, n, a].join()) }, this.key, unpack(d)));
        const before = this.unsure.length;
        this.unsure = this.unsure.filter(x => x.n > a);
        if (this.unsure.length < before) { clearTimeout(this.again); this.again = this.unsure.length ? setTimeout(() => { this.again = null; this.unsure.slice(0, 10).forEach(x => this.ship(x)); }, RESEND) : null; }
        if (!n) return; // only a confirmation
        if (this.open) this.ackSoon ||= setTimeout(() => this.ship({ n: 0, body: '' }), 250); // unless something else goes out first
        if (n !== this.got + 1) return; // seen before, or one is missing and will come again
        this.got = n;
        const m = JSON.parse(body);
        if (m && m.bye) this.finish(); else this.emit('data', m);
      }).catch(() => {}); // not from our friend: ignore it
    }
    finish() { if (this.done) return; this.done = true; this.open = false; clearTimeout(this.again); clearTimeout(this.ackSoon); this.emit('close'); this.after?.(); }
    close() { if (this.done) return; if (this.open) { this.send({ bye: 1 }); this.open = false; this.out.then(() => setTimeout(() => this.finish(), 200)); } else this.finish(); }
  }

  // ---------- the host waits on every service, so friends can use whichever works for them ----------
  function host(code, onConn, onReady) {
    const conns = new Map(), lines = [];
    let over = false;
    if (supported()) (async () => {
      const topic = await topicFor(code), mine = await keys();
      const listen = i => {
        if (over) return;
        lines[i] = line(SERVICES[i], topic + '/up', topic + '/down', {
          ready: () => { if (!over) onReady(); },
          down: () => { if (!over) setTimeout(() => listen(i), 3000); },
          message: async m => {
            if (over || typeof m.f !== 'string' || !/^[0-9a-f]{16}$/.test(m.f)) return;
            const id = m.f, known = conns.get(id);
            if (m.k === undefined) { if (known) { known.via = i; known.take(m); } else lines[i].send({ f: id, gone: 1 }); return; } // answer on whichever service they chose
            const welcome = () => lines[i].send({ f: id, k: mine.open });
            if (known) { if (known.theirs === m.k && known.open) welcome(); return; }
            if (conns.size >= MAX_CONNS) return;
            const c = new Conn(); c.theirs = m.k; c.via = i; conns.set(id, c);
            c.after = () => conns.delete(id);
            try {
              const key = await agree(mine.secret, m.k, code);
              if (over) return;
              c.start(key, 'host', x => lines[c.via].send({ f: id, ...x }));
              onConn(c); welcome();
            } catch { conns.delete(id); }
          },
        });
      };
      SERVICES.forEach((_, i) => listen(i));
    })().catch(() => {});
    return { close() { over = true; lines.forEach(l => l?.close()); }, wake() { lines.forEach(l => l?.wake()); }, get up() { return lines.some(l => l?.up); } };
  }

  // ---------- a friend asks on every service, and keeps the first that answers ----------
  // If nobody answers it closes; "absent" then says whether the services worked and the room simply wasn't there.
  function join(code) {
    const c = new Conn(), id = randomId(), lines = [];
    let won = null, waiting = SERVICES.length;
    c.absent = false;
    const stop = () => lines.forEach(l => l?.close());
    c.after = stop;
    const lost = i => { if (won === i) return c.finish(); if (won === null && --waiting === 0) c.finish(); };
    if (!supported()) { setTimeout(() => c.finish()); return c; }
    (async () => {
      const topic = await topicFor(code), mine = await keys();
      if (c.done) return;
      SERVICES.forEach((url, i) => {
        let ask, giveUp;
        lines[i] = line(url, topic + '/down', topic + '/up', {
          ready: () => {
            if (won !== null || c.done) return lines[i].close();
            const hello = () => lines[i].send({ f: id, k: mine.open });
            hello(); ask = setInterval(hello, 1200);
            giveUp = setTimeout(() => {
              if (won !== null) return;
              c.absent = true; lines[i].close();
              setTimeout(() => { if (won === null) c.finish(); }, 1000); // don't wait long for a slower service
            }, ANSWER_WAIT);
          },
          down: () => { clearInterval(ask); clearTimeout(giveUp); lost(i); },
          message: async m => {
            if (m.f !== id) return; // for another friend
            if (m.gone) { if (won === i) c.finish(); return; } // the host's page reloaded and forgot us: start over
            if (typeof m.k !== 'string') { if (won === i) c.take(m); return; }
            if (won !== null || c.done) return;
            won = i; clearInterval(ask); clearTimeout(giveUp);
            lines.forEach((l, j) => { if (j !== i) l?.close(); });
            try { c.start(await agree(mine.secret, m.k, code), 'guest', x => lines[i].send({ f: id, ...x })); } catch { c.finish(); }
          },
        });
      });
    })().catch(() => c.finish());
    return c;
  }

  return { host, join, supported, packet, read, SERVICES };
})();
if (typeof module !== 'undefined') module.exports = Relay;
