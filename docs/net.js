'use strict';
// Gets everyone's phone into the same game. Two ways:
//  - Room codes (the web version): the creator's browser runs the game, and friends connect straight to it.
//    A free public service (PeerJS) only introduces the phones to each other. When they can't reach each other
//    directly, which is common across the internet, messages take the encrypted backup route in relay.js.
//  - Server (npm start): a computer on the wifi runs the game, see server.js.
const Net = (() => {
  const params = new URLSearchParams(location.search);
  const SERVER = 'server' in document.documentElement.dataset;
  const TV = location.pathname === '/tv' || params.has('tv');
  const PREFIX = 'slay-ride-holiday-', LETTERS = 'BCDFGHJKLMNPQRSTVWXZ'; // no vowels, so codes never spell anything
  const PING = 3000, SILENT = 10000, KEEP_ROOM = 6 * 3600 * 1000;
  const CLOSED = 'The host closed the room.';
  const BACKUP_AFTER = 2500, DIRECT_WAIT = 12000;
  const ONLY_RELAY = params.has('relay'); // for testing: act as if a direct connection never works
  // These only tell a phone its own public address, so that phones on different networks can find each other.
  const ICE = { iceServers: [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478'] }] };
  let cb = {};

  const disk = {
    get(k) { try { return JSON.parse(localStorage.getItem('slay-ride-' + k)); } catch { return null; } },
    set(k, v) { try { v === null ? localStorage.removeItem('slay-ride-' + k) : localStorage.setItem('slay-ride-' + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  // A seat or a room belongs to one tab at a time, so two tabs in one browser can be two players.
  const claims = new Map();
  function claim(name) {
    if (!navigator.locks || claims.has(name)) return Promise.resolve(true);
    return new Promise(resolve => {
      navigator.locks.request('slay-ride-' + name, { ifAvailable: true }, lock => {
        resolve(!!lock);
        if (lock) return new Promise(release => claims.set(name, release));
      }).catch(() => resolve(true));
    });
  }
  function unclaim(name) { claims.get(name)?.(); claims.delete(name); }
  const site = location.host + location.pathname.replace(/index\.html$/, '').replace(/\/$/, '');
  const roomUrl = code => `${location.origin}${location.pathname}?room=${code}`;
  const setAddress = code => history.replaceState(null, '', code ? '?room=' + code + (TV ? '&tv' : '') + (ONLY_RELAY ? '&relay' : '') : location.pathname);

  // ---------- a room in someone's browser: the host ----------
  const host = {
    async open(saved) {
      Object.assign(this, { conns: new Set(), game: null, peer: null, relay: null, token: null });
      let cats;
      try { cats = await SlayQuestions.fetchCategories(); } catch { return goHome('The questions didn’t load. Check your connection and try again.'); }
      if (role !== this) return;
      if (!cats.length) return goHome('There are no questions to play with.');
      this.live = false; // can friends find the room yet?
      this.code = saved ? saved.code : Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
      this.fixed = !!saved; // a room that already has players must keep its code
      this.game = new SlayGame.Game({
        load: () => cats, used: new Set(disk.get('used') || []), saveUsed: u => disk.set('used', [...u]), onChange: () => this.changed(),
        onReact: r => { if (role !== this) return; cb.onReact(r); this.conns.forEach(c => { if (c.hello && c.conn.open) c.conn.send({ t: 'react', r }); }); },
      });
      if (saved) {
        this.token = saved.token;
        this.game.restore(saved.state);
        this.game.players.forEach(p => { if (!p.bot && p.token !== this.token) this.away(p); });
        this.connect();
      }
      this.pulse = setInterval(() => this.check(), 2000);
      this.changed();
    },
    changed() {
      if (this.queued) return;
      this.queued = true;
      queueMicrotask(() => {
        this.queued = false;
        if (role !== this) return;
        if (this.token) { disk.set('host', { code: this.code, token: this.token, at: Date.now(), state: this.game.save() }); setAddress(this.code); }
        cb.onState({ ...this.dress(this.token), creating: !this.token });
        this.conns.forEach(c => this.show(c));
      });
    },
    dress(token) {
      const v = JSON.parse(JSON.stringify(this.game.view(this.game.byToken(token))));
      return { ...v, room: this.token ? this.code : null, open: this.live, url: roomUrl(this.code), site };
    },
    show(c) { if (c.hello && c.conn.open) c.conn.send({ t: 'state', s: this.dress(c.token) }); },

    connect() {
      const peer = this.peer = new Peer(PREFIX + this.code, { debug: 0, config: ICE });
      clearTimeout(this.relayTimer);
      this.relayTimer = setTimeout(() => this.listen(), 6000); // the introduction service may be down
      const mine = () => role === this && this.peer === peer;
      peer.on('open', () => { if (mine()) { this.opened(); this.listen(); } });
      peer.on('connection', conn => { if (mine()) this.greet(conn); else conn.close(); });
      peer.on('disconnected', () => { if (mine()) setTimeout(() => { if (mine() && !peer.destroyed && peer.disconnected) peer.reconnect(); }, 2000); });
      peer.on('error', e => {
        if (!mine()) return;
        if (e.type === 'unavailable-id' && !this.fixed) { // someone else has this code right now
          this.code = Array.from({ length: 4 }, () => LETTERS[Math.floor(Math.random() * LETTERS.length)]).join('');
          peer.destroy(); return this.connect();
        }
        if (['browser-incompatible', 'webrtc'].includes(e.type) && !this.live) { cb.onLink('This browser can’t open rooms. Try Chrome or Safari.'); return; }
        if (!this.live) cb.onLink('Opening the room is taking a while. Still trying…');
        setTimeout(() => { if (mine() && (peer.destroyed || (!this.live && !peer.open))) { peer.destroy(); this.connect(); } }, 3000); // never drop a live room: friends stay connected without the service
      });
    },
    opened() { this.live = this.fixed = true; cb.onLink(null); this.changed(); },
    // Friends who can't connect directly come in through the backup route.
    listen() {
      clearTimeout(this.relayTimer);
      if (role !== this || this.relay) return;
      const relay = this.relay = Relay.host(this.code, conn => { if (role === this && this.relay === relay) this.greet(conn); else conn.close(); },
        () => { if (role === this && this.relay === relay && !this.live) this.opened(); });
    },
    greet(conn) {
      if (this.conns.size >= 30) return conn.close(); // far more than a full room and its big screens
      const c = { conn, token: null, last: Date.now(), hello: false };
      this.conns.add(c);
      conn.on('data', m => { c.last = Date.now(); if (m && typeof m === 'object') this.hear(c, m); });
      conn.on('close', () => this.drop(c));
      conn.on('error', () => this.drop(c));
    },
    hear(c, m) {
      const reply = r => { if (c.conn.open) c.conn.send({ t: 'reply', id: m.id, r }); };
      if (m.t === 'ping') return void (c.conn.open && c.conn.send({ t: 'pong' }));
      if (m.t === 'hello') {
        c.hello = true;
        const p = typeof m.token === 'string' && m.token !== this.token ? this.game.byToken(m.token) : null;
        if (p) { c.token = p.token; clearTimeout(p.offTimer); this.game.setOnline(p, true); }
        return this.show(c);
      }
      if (m.t === 'join') {
        if (c.token && this.game.byToken(c.token)) return reply({ error: 'You are already in this room.' });
        const r = this.game.join(m.name, m.animal);
        if (r.token) c.token = r.token;
        return reply(r);
      }
      if (m.t === 'act' && m.a && typeof m.a === 'object') {
        const p = this.game.byToken(c.token);
        if (!p) return reply({ error: 'You are not in this game. Join again.' });
        const error = this.game.act(p, m.a);
        reply(error ? { error } : { ok: true });
      }
    },
    drop(c) {
      if (!this.conns.delete(c)) return;
      const p = c.token && this.game.byToken(c.token);
      if (p) this.away(p);
    },
    // A locked phone drops out. Give it a few seconds before the game stops waiting for it.
    away(p) {
      clearTimeout(p.offTimer);
      p.offTimer = setTimeout(() => { if (role === this && ![...this.conns].some(c => c.token === p.token)) this.game.setOnline(p, false); }, 5000);
    },
    check() { for (const c of [...this.conns]) if (Date.now() - c.last > SILENT) { c.conn.close(); this.drop(c); } },
    wake() { this.relay?.wake(); if (this.peer && !this.peer.destroyed && this.peer.disconnected) this.peer.reconnect(); },

    join({ name, animal }) {
      const r = this.game.join(name, animal);
      if (r.token) { this.token = r.token; claim('host-' + this.code); this.connect(); }
      return r;
    },
    act(m) {
      const p = this.game.byToken(this.token), error = p ? this.game.act(p, m) : 'Join first.';
      return error ? { error } : { ok: true };
    },
    close() {
      this.conns.forEach(c => { if (c.conn.open) c.conn.send({ t: 'closed' }); });
      clearInterval(this.pulse);
      if (this.game) [this.game.timer, ...(this.game.robotTimers || []), ...this.game.players.map(p => p.offTimer)].forEach(t => clearTimeout(t));
      if (this.token) disk.set('host', null);
      unclaim('host-' + this.code);
      clearTimeout(this.relayTimer);
      const { peer, relay } = this; this.peer = this.relay = null;
      setTimeout(() => { peer?.destroy(); relay?.close(); }, 600); // let the goodbye go out
    },
  };

  // ---------- a room in someone's browser: a friend ----------
  const guest = {
    async open(code) {
      Object.assign(this, { code, token: null, seen: false, tries: 0, waiting: new Map(), nextId: 1, conn: null, peer: null, viaRelay: ONLY_RELAY });
      cb.onHome({ busy: true, cancel: true, message: `Looking for room ${code}…` });
      setAddress(code);
      const seat = TV ? null : disk.get('seat-' + code);
      if (seat && await claim('seat-' + seat)) this.token = seat;
      if (role !== this || this.code !== code) return;
      this.pulse = setInterval(() => this.check(), PING);
      this.attempt();
    },
    // One try at reaching the host: directly first, then also by the backup route. Whichever opens first is used.
    attempt() {
      const go = this.go = {}, out = {};
      const current = () => role === this && this.go === go;
      clearTimeout(this.backupTimer); clearTimeout(this.directTimer);
      this.relay?.close(); this.relay = null; this.conn = null;
      const backup = () => {
        if (!current() || this.conn || this.relay) return;
        const conn = this.relay = Relay.join(this.code);
        conn.on('open', () => take(conn, true));
        conn.on('close', () => failed('relay', conn.absent ? 'absent' : 'blocked'));
      };
      const failed = (route, why) => {
        if (!current() || this.conn || out[route]) return;
        out[route] = why;
        if (route === 'direct') backup();
        if (!out.direct || !out.relay) return;
        this.go = null;
        if (!this.seen && (++this.tries >= 2 || out.direct === 'absent' && out.relay === 'absent')) {
          return goHome(out.direct === 'absent' || out.relay === 'absent' ? `There’s no room ${this.code} right now. Check the code, and that your host has the room open.`
            : `Your phone can’t reach room ${this.code}. Check your internet connection, or switch between wifi and mobile data, then try again.`);
        }
        setTimeout(() => { if (role === this && !this.go) this.attempt(); }, 1500);
      };
      const take = (conn, relayed) => {
        if (!current() || this.conn) return conn.close();
        clearTimeout(this.backupTimer); clearTimeout(this.directTimer);
        this.conn = conn; this.viaRelay = relayed; this.last = Date.now();
        if (!relayed) { this.relay?.close(); this.relay = null; }
        const mine = () => role === this && this.conn === conn;
        conn.on('data', m => { if (mine() && m && typeof m === 'object') { this.last = Date.now(); this.hear(m); } });
        conn.on('close', () => { if (mine()) this.lost(); });
        conn.send({ t: 'hello', token: this.token });
      };
      if (ONLY_RELAY) return failed('direct', 'blocked');
      this.backupTimer = setTimeout(backup, this.viaRelay ? 0 : BACKUP_AFTER); // go straight to what worked last time
      this.directTimer = setTimeout(() => failed('direct', 'blocked'), DIRECT_WAIT);
      const dial = () => {
        const conn = this.peer.connect(PREFIX + this.code, { reliable: true, serialization: 'json' });
        if (!conn) return failed('direct', 'blocked');
        conn.on('open', () => take(conn, false));
        conn.on('error', () => failed('direct', 'blocked'));
      };
      this.absent = () => failed('direct', 'absent');
      this.noDirect = () => failed('direct', 'blocked');
      if (this.peer?.open && !this.peer.disconnected) return dial();
      this.peer?.destroy();
      const peer = this.peer = new Peer({ debug: 0, config: ICE });
      const mine = () => role === this && this.peer === peer;
      peer.on('open', () => { if (mine() && current()) dial(); });
      peer.on('error', e => { if (mine()) e.type === 'peer-unavailable' ? this.absent() : this.noDirect(); });
    },
    lost() {
      this.conn = null;
      cb.onLink('Lost the room. Trying again…');
      const go = this.go = {};
      setTimeout(() => { if (role === this && this.go === go) this.attempt(); }, 800);
    },
    hear(m) {
      m = SlayGame.harmless(m);
      if (m.t === 'state' && m.s) { this.seen = true; this.tries = 0; cb.onLink(null); cb.onState(m.s); }
      if (m.t === 'react' && m.r) cb.onReact(m.r);
      if (m.t === 'reply') { this.waiting.get(m.id)?.(m.r || {}); this.waiting.delete(m.id); }
      if (m.t === 'closed') { disk.set('seat-' + this.code, null); goHome(CLOSED); }
    },
    check() {
      const conn = this.conn;
      if (!conn) return;
      if (conn.open) conn.send({ t: 'ping' });
      if (Date.now() - this.last <= SILENT) return;
      this.lost(); conn.close();
    },
    wake() { this.check(); },
    ask(message) {
      if (!this.conn?.open) return Promise.resolve({ error: 'Not connected to the room yet. Try again in a moment.' });
      const id = this.nextId++;
      return new Promise(resolve => {
        this.waiting.set(id, resolve);
        setTimeout(() => { if (this.waiting.delete(id)) resolve({ error: 'The room didn’t answer. Try again.' }); }, 6000);
        this.conn.send({ ...message, id });
      });
    },
    async join({ name, animal }) {
      const r = await this.ask({ t: 'join', name, animal });
      if (r.token) { this.token = r.token; disk.set('seat-' + this.code, r.token); claim('seat-' + r.token); }
      return r;
    },
    act(a) { return this.ask({ t: 'act', a }); },
    close(forget) {
      if (forget) { if (this.conn?.open) this.conn.send({ t: 'act', a: { type: 'leave' }, id: 0 }); disk.set('seat-' + this.code, null); }
      clearInterval(this.pulse);
      if (this.token) unclaim('seat-' + this.token);
      clearTimeout(this.backupTimer); clearTimeout(this.directTimer);
      const { peer, relay } = this; this.peer = this.conn = this.relay = this.go = null;
      setTimeout(() => { peer?.destroy(); relay?.close(); }, 400);
    },
  };

  // ---------- a computer on the wifi ----------
  const server = {
    open() {
      this.es?.close();
      const t = TV ? null : disk.get('token');
      const es = this.es = new EventSource('/events' + (t ? '?token=' + encodeURIComponent(t) : ''));
      es.onmessage = e => { cb.onLink(null); cb.onState(JSON.parse(e.data)); };
      es.addEventListener('react', e => cb.onReact(JSON.parse(e.data)));
      es.onerror = () => { cb.onLink('Lost the connection. Trying again…'); if (es.readyState === 2) setTimeout(() => { if (this.es === es) this.open(); }, 2000); };
    },
    async post(path, data) {
      try {
        const r = await (await fetch(path, { method: 'POST', body: JSON.stringify(data) })).json();
        if (r.gone) { disk.set('token', null); this.open(); }
        return r;
      } catch { return { error: 'No connection. Check the wifi and try again.' }; }
    },
    async join(who) { const r = await this.post('/join', who); if (r.token) { disk.set('token', r.token); this.open(); } return r; },
    act(m) { return this.post('/act', { token: disk.get('token'), ...m }); },
    wake() { this.open(); },
  };

  // ---------- which one are we? ----------
  let role = null;
  const savedRoom = () => { const h = disk.get('host'); return h && h.state && Date.now() - h.at < KEEP_ROOM ? h : null; };
  function goHome(message) {
    const was = role; role = null;
    was?.close?.();
    setAddress(null);
    cb.onLink(null);
    cb.onHome({ message, resume: savedRoom()?.code });
  }
  function become(next, arg) { const was = role; role = next; if (was && was !== next) was.close(); return next.open(arg); }

  return {
    TV,
    async start(callbacks) {
      cb = callbacks;
      document.addEventListener('visibilitychange', () => { if (!document.hidden) role?.wake(); });
      if (SERVER) return become(server);
      const code = (params.get('room') || '').toUpperCase(), saved = savedRoom();
      if (!/^[A-Z]{4}$/.test(code)) return goHome();
      if (!TV && saved && saved.code === code && await claim('host-' + code)) return become(host, saved);
      become(guest, code);
    },
    create() { cb.onHome({ busy: true }); become(host); },
    async resume() {
      const saved = savedRoom();
      if (!saved) return goHome('That room has ended.');
      if (!await claim('host-' + saved.code)) return goHome('That room is open in another tab.');
      become(host, saved);
    },
    enter(code) { become(guest, code); },
    home() { goHome(); },
    async leave() {
      if (role === server) { await server.act({ type: 'leave' }); disk.set('token', null); return server.open(); }
      if (role === guest) { const g = role; role = null; g.close(true); }
      goHome();
    },
    join: who => Promise.resolve(role.join(who)),
    act: (type, data) => Promise.resolve(role ? role.act({ type, ...data }) : { error: 'Not in a game.' }),
    hosting: () => role === host,
    watchUrl: () => role === guest ? `?room=${guest.code}&tv` : '/tv',
  };
})();
