'use strict';
const test = require('node:test'), assert = require('node:assert');
const { Game } = require('../docs/game');
const { loadCategories, indexed, files } = require('../questions');

// A pretend clock, so a 30 minute game plays in milliseconds.
function fakeClock() {
  let t = 0, id = 0; const jobs = new Map();
  return {
    now: () => t, setTimeout: (fn, ms) => { jobs.set(++id, { at: t + ms, fn }); return id; }, clearTimeout: i => jobs.delete(i),
    step() { const [k, j] = [...jobs].sort((a, b) => a[1].at - b[1].at)[0] || []; if (!j) return false; jobs.delete(k); t = j.at; j.fn(); return true; },
  };
}
const make = (n, opts = {}) => {
  const clock = fakeClock();
  const g = new Game({ load: () => loadCategories(() => {}), clock, ...opts });
  for (let i = 0; i < n; i++) g.join('P' + i);
  // Result screens have no clock, so when nothing is scheduled everyone taps ready.
  const tick = clock.step;
  clock.step = () => { if (!tick()) [...g.players].forEach(p => g.act(p, { type: 'ready' })); };
  return { g, clock };
};
const until = (g, clock, phase) => { for (let i = 0; i < 500 && g.phase !== phase; i++) clock.step(); assert.equal(g.phase, phase); };
const toQuestion = (g, bets) => {
  g.choose(0);
  g.players.forEach((p, i) => assert.equal(g.act(p, { type: 'bet', bet: 'trot', ...bets[i] }), undefined));
};
const wrong = g => (g.q.correct + 1) % 4;

// Plays like people do: thinks for a while, is right about 60% of the time.
function playThrough(n, length) {
  const { g, clock } = make(n);
  g.settings.length = length; g.start();
  const rand = (a, b) => a + Math.random() * (b - a);
  let key = '', rounds = 0;
  const watch = () => {
    const k = g.phase + g.round; if (k === key) return; key = k; rounds = Math.max(rounds, g.round);
    const phase = g.phase, round = g.round;
    for (const p of g.players) {
      const go = (ms, fn) => clock.setTimeout(() => { if (g.phase === phase && g.round === round) fn(); }, ms);
      if (phase === 'pick' && p.id === g.pickerId) go(rand(4, 12) * 1e3, () => g.act(p, { type: 'pick', i: rand(0, g.offers.length - 1) | 0 }));
      if (phase === 'bet') go(rand(6, 20) * 1e3, () => { const gift = p.gifts.find(x => x !== 'cocoa'), t = g.players.filter(x => x !== p); g.act(p, { type: 'bet', bet: ['trot', 'gallop', 'fly'][Math.random() * 3 | 0], ...(gift && Math.random() < .6 && { gift, target: t[Math.random() * t.length | 0].id }) }); });
      if (phase === 'question') go(rand(5, 17) * 1e3, () => g.act(p, { type: 'answer', i: Math.random() < .6 ? g.q.correct : wrong(g) }));
      if (phase === 'number') go(rand(10, 25) * 1e3, () => g.act(p, { type: 'guess', n: Math.round(g.q.answer * rand(.5, 1.5)) }));
      if (phase === 'vote') go(rand(5, 18) * 1e3, () => g.act(p, { type: 'vote', id: g.players[Math.random() * n | 0].id }));
      if (/eveal|mischief|twist/.test(phase)) go(rand(7, 18) * 1e3, () => g.act(p, { type: 'ready' }));
    }
  };
  for (let i = 0; i < 20000 && g.phase !== 'final'; i++) {
    watch(); clock.step();
    for (const p of g.players) { assert.ok(p.pos >= 0); assert.ok(p.gifts.length <= 4, 'too many gifts'); }
  }
  assert.equal(g.phase, 'final');
  return { g, min: clock.now() / 60000, rounds };
}

for (const n of [2, 3, 4, 5, 6, 7]) test(`a full game with ${n} players ends with one winner and an award each`, () => {
  const { g } = playThrough(n, 'standard');
  assert.equal(g.order.length, n);
  assert.ok(g.byId(g.order[0]).pos >= g.finish);
  assert.equal(Object.keys(g.awards).length, n);
});

test('game lengths are close to what the lobby promises', t => {
  for (const [len, want] of [['short', 15], ['standard', 30], ['long', 45]]) for (const n of [2, 4, 7]) {
    const runs = Array.from({ length: 60 }, () => playThrough(n, len));
    const avg = k => runs.reduce((s, r) => s + r[k], 0) / runs.length;
    t.diagnostic(`${len} (${want} min), ${n} players: ${avg('min').toFixed(0)} min, ${avg('rounds').toFixed(0)} rounds`);
    assert.ok(Math.abs(avg('min') - want) < want * 0.35, `${len} with ${n} took ${avg('min').toFixed(1)} min`);
  }
});

test('needs 2 players to start and allows at most 7', () => {
  const { g } = make(1);
  assert.match(g.act(g.players[0], { type: 'start' }), /at least 2/);
  for (let i = 1; i < 7; i++) assert.ok(g.join('Q' + i).token);
  assert.match(g.join('Eighth').error, /7/);
  assert.equal(new Set(g.players.map(p => p.animal)).size, 7);
});

test('bets move sleighs by the right amount, with a bonus for the fastest', () => {
  const { g } = make(3); g.start(); g.players.forEach(p => { p.pos = 10; p.gifts = []; });
  toQuestion(g, [{ bet: 'fly' }, { bet: 'gallop' }, { bet: 'fly' }]);
  const [a, b, c] = g.players;
  g.act(a, { type: 'answer', i: g.q.correct }); g.act(b, { type: 'answer', i: g.q.correct }); g.act(c, { type: 'answer', i: wrong(g) });
  assert.deepEqual([a.pos, b.pos, c.pos], [16, 13, 6]);
});

test('gifts: snowball, freeze, cocoa, swipe, rocket', () => {
  const { g } = make(5); g.start(); g.players.forEach(p => { p.pos = 10; p.gifts = []; });
  const [a, b, c, d, e] = g.players;
  a.gifts = ['snowball']; b.gifts = ['freeze']; c.gifts = ['swipe']; d.gifts = ['snowball']; e.gifts = ['boost', 'cocoa'];
  toQuestion(g, [{ gift: 'snowball', target: b.id }, { gift: 'freeze', target: c.id }, { gift: 'swipe', target: a.id, bet: 'fly' }, { gift: 'snowball', target: e.id }, { gift: 'boost', bet: 'fly' }]);
  assert.equal(b.pos, 7);
  assert.equal(c.frozen, true); assert.equal(c.bet, 'fly');
  assert.deepEqual([a.pos, c.pos], [8, 12]);
  assert.equal(e.pos, 10); assert.deepEqual(e.gifts, []);
  until(g, { step: () => g.next() }, 'question');
  g.players.forEach(p => g.act(p, { type: 'answer', i: p === e ? g.q.correct : wrong(g) }));
  assert.equal(e.pos, 20);
  assert.equal(c.pos, 12, 'frozen, so a wrong Fly bet costs nothing');
});

test('freeze: no moving in any direction, but a right answer still counts', () => {
  const { g, clock } = make(3); g.start(); const [a, b, c] = g.players; g.players.forEach(p => { p.pos = 10; p.gifts = []; });
  b.gifts = ['freeze']; a.streak = 1;
  g.twist = { type: 'target', target: a.id };
  toQuestion(g, [{ bet: 'fly' }, { bet: 'trot', gift: 'freeze', target: a.id }, { bet: 'trot' }]); until(g, { step: () => g.next() }, 'question');
  const all = right => [a, b, c].forEach((p, i) => { clock.setTimeout(() => {}, 500); clock.step(); g.act(p, { type: 'answer', i: right[i] ? g.q.correct : wrong(g) }); });
  const saved = g.save(); all([1, 1, 1]);
  assert.deepEqual([a.pos, b.pos, c.pos], [10, 13, 12], 'the bonus goes to the fastest sleigh that can move');
  assert.equal(a.streak, 2); assert.equal(a.gifts.length, 1); assert.equal(a.result.frozen, true); assert.equal(a.result.moved, 0);
  const again = make(0); again.g.restore(saved); again.g.players.forEach((p, i) => again.g.act(p, { type: 'answer', i: i ? again.g.q.correct : wrong(again.g) }));
  assert.equal(again.g.players[0].pos, 10, 'ganging up on a frozen leader does nothing');
});

test('mixed-up mail: only the victim gets another question, with the real answers, and can still be right', () => {
  const { g } = make(3); g.start(); const [a, b] = g.players; g.players.forEach(p => { p.pos = 10; p.gifts = []; });
  a.gifts = ['mixup'];
  toQuestion(g, [{ gift: 'mixup', target: b.id }]); assert.equal(g.phase, 'mischief');
  assert.ok(!JSON.stringify(g.view(b)).includes(JSON.stringify(b.decoy)), 'no peeking at it early');
  until(g, { step: () => g.next() }, 'question');
  const real = g.q.question, va = g.view(a).q, vb = g.view(b).q;
  assert.equal(va.text, real); assert.notEqual(vb.text, real); assert.deepEqual(vb.options, va.options);
  assert.ok(!JSON.stringify(g.view(b)).includes(JSON.stringify(real)), 'the real question must not reach the victim');
  assert.ok(!JSON.stringify(g.view(a)).includes(JSON.stringify(vb.text)));
  const saved = make(0); saved.g.restore(JSON.parse(JSON.stringify(g.save()))); assert.equal(saved.g.view(saved.g.players[1]).q.text, vb.text, 'survives a reload');
  g.players.forEach(p => g.act(p, { type: 'answer', i: g.q.correct }));
  assert.equal(b.pos, 12); assert.equal(g.view(b).q.text, real); assert.equal(b.result.decoy, vb.text);
});

test('a slow connection is forgiven a little when working out who was fastest', () => {
  const { g, clock } = make(2); g.start(); g.players.forEach(p => { p.gifts = []; }); const [near, far] = g.players;
  toQuestion(g, [{}]); const wait = ms => { clock.setTimeout(() => {}, ms); clock.step(); };
  wait(5000); g.act(near, { type: 'answer', i: g.q.correct, ms: 5000 }); wait(400);
  assert.equal(g.took(1), 3900, 'nobody can claim to be much faster than they were');
  assert.equal(g.took(99999), 5400); assert.equal(g.took(NaN), 5400); assert.equal(g.took(undefined), 5400);
  g.act(far, { type: 'answer', i: g.q.correct, ms: 4800 });
  assert.deepEqual([near.pos, far.pos], [2, 3]);
});

test('backup route: packets are split and joined correctly', () => {
  const { packet, read } = require('../docs/relay'), long = new Uint8Array(20000).fill(7), seen = [];
  const all = [...packet(0x30, [1, 2]), ...packet(0xd0), ...packet(0x30, long)];
  let left = new Uint8Array(0);
  for (let i = 0; i < all.length; i += 777) left = read(new Uint8Array([...left, ...all.slice(i, i + 777)]), (type, body) => seen.push([type, body.length]));
  assert.deepEqual(seen, [[3, 2], [13, 0], [3, 20000]]); assert.equal(left.length, 0);
});

test('nobody is hit more than twice in a round, and extra attackers keep their gift', () => {
  const { g } = make(7); g.start(); const [t, ...rest] = g.players;
  t.pos = 20; t.gifts = []; rest.forEach(p => { p.gifts = ['snowball']; });
  toQuestion(g, [{}, ...rest.map(() => ({ gift: 'snowball', target: t.id }))]);
  assert.equal(t.pos, 14);
  assert.equal(rest.filter(p => p.gifts.length).length, 4);
});

test('phones never receive the answer, or other people’s choices, before the reveal', () => {
  const { g } = make(3); g.start(); const [a, b] = g.players;
  const seen = () => JSON.stringify(g.view(b));
  g.choose(0);
  assert.ok(!seen().includes(JSON.stringify(g.q.question)), 'question shown during betting');
  g.act(a, { type: 'bet', bet: 'fly' });
  assert.ok(!seen().includes('"fly"'));
  g.players.forEach(p => { p.gift = null; g.act(p, { type: 'bet', bet: 'trot' }); });
  g.act(a, { type: 'answer', i: 2 });
  const v = g.view(b);
  assert.equal(v.q.correct, undefined); assert.equal(v.q.answer, undefined); assert.equal(v.q.fact, undefined);
  assert.equal(v.players[0].answer, undefined);
  assert.ok(!seen().includes(a.token));
});

test('closest guess and group vote score properly', () => {
  const { g } = make(4); g.start(); g.players.forEach(p => { p.pos = 0; p.gifts = []; });
  g.q = { question: 'x', answer: 100 }; g.enter('number');
  [100, 90, 90, 5].forEach((n, i) => g.act(g.players[i], { type: 'guess', n }));
  assert.deepEqual(g.players.map(p => p.pos), [5, 1, 1, 0]);
  g.players.forEach(p => g.clearRound(p)); g.q = { question: 'y' }; g.enter('vote'); const [a, b, c, d] = g.players;
  g.act(a, { type: 'vote', id: d.id }); g.act(b, { type: 'vote', id: d.id }); g.act(c, { type: 'vote', id: a.id }); g.act(d, { type: 'vote', id: b.id });
  assert.deepEqual(g.players.map(p => p.pos), [7, 3, 1, 0]);
  assert.equal(d.gifts.length, 1);
});

test('locked phones do not hold up the game, and the host role moves on', () => {
  const { g } = make(3); g.start(); const [a, b, c] = g.players;
  g.choose(0);
  g.act(b, { type: 'bet', bet: 'trot' }); g.act(c, { type: 'bet', bet: 'trot' });
  assert.equal(g.phase, 'bet');
  g.setOnline(a, false);
  assert.notEqual(g.phase, 'bet');
  assert.equal(g.hostId, b.id);
  g.setOnline(b, false); g.setOnline(c, false);
  assert.equal(g.paused, true);
  g.setOnline(b, true);
  assert.equal(g.paused, false);
  g.setOnline(a, true);
  assert.equal(g.hostId, a.id, 'the original host gets the controls back');
});

test('results and mischief wait for everyone to tap ready, with no clock', () => {
  const { g, clock } = make(3); g.start(); const [a, b, c] = g.players;
  a.gifts = ['snowball'];
  toQuestion(g, [{ gift: 'snowball', target: b.id }]);
  for (const phase of ['mischief', 'reveal']) {
    if (phase === 'reveal') g.players.forEach(p => g.act(p, { type: 'answer', i: 0 }));
    assert.equal(g.phase, phase);
    assert.equal(g.view(a).left, null); assert.equal(g.view(a).total, null);
    assert.ok(g.players.every(p => !p.ready), 'ready taps must not carry over');
    g.act(a, { type: 'ready' }); g.act(b, { type: 'ready' });
    assert.equal(g.phase, phase);
    if (phase === 'mischief') g.act(c, { type: 'ready' }); else g.setOnline(c, false); // a dead phone doesn't block
    assert.notEqual(g.phase, phase);
  }
  g.choose(0); g.next(); g.next(); if (g.phase === 'question') g.next();
  g.setOnline(a, false); g.setOnline(b, false);
  const { phase } = g; for (let i = 0; i < 3; i++) g.checkDone();
  assert.equal(g.phase, phase, 'an empty room stays put');
});

test('the picker is random, and everyone gets a turn before anyone picks twice', () => {
  const { g } = make(4); g.start(); const picks = [];
  for (let i = 0; i < 40; i++) picks.push(g.nextPicker().id);
  const orders = new Set();
  g.picked = [];
  for (let i = 0; i < 30; i++) { const four = [0, 1, 2, 3].map(() => g.nextPicker().id); assert.equal(new Set(four).size, 4); orders.add(four.join()); }
  assert.ok(orders.size > 5, 'always the same order');
});

test('a game saved before random pickers existed still carries on', () => {
  for (const phase of ['question', 'reveal']) {
    const a = make(3); a.g.start(); until(a.g, a.clock, phase);
    const { picked, twist, twists, quizzes, ...old } = JSON.parse(JSON.stringify(a.g.save()));
    assert.ok(picked.length);
    const b = make(0); b.g.restore(old); b.g.players.forEach(p => b.g.setOnline(p, true));
    const r = b.g.round; for (let i = 0; i < 40; i++) b.clock.step();
    assert.ok(b.g.round > r);
  }
});

test('the picker can choose any category at any difficulty', () => {
  const { g } = make(3); g.start();
  const cats = g.pool('quiz');
  assert.equal(g.offers.length, cats.length * 3);
  const picker = g.byId(g.pickerId), other = g.players.find(p => p !== picker);
  const i = g.offers.length - 1, want = g.offers[i];
  assert.ok(g.act(other, { type: 'pick', i }), 'only the picker may choose');
  g.act(picker, { type: 'pick', i });
  assert.equal(g.q.category, want.cat.name); assert.equal(g.q.level, want.level);
});

test('every third trivia question is a surprise, and all three come up before a repeat', () => {
  const { g } = make(3); g.start(); const seen = [];
  for (let i = 0; i < 40 && seen.length < 6; i++) {
    g.players.forEach((p, k) => { p.pos = k; });
    if (g.phase === 'twist') { seen.push(g.twist.type); assert.equal(g.quizzes % 3, 0); if (g.twist.target) assert.equal(g.twist.target, g.players[2].id); }
    const r = g.round; for (let n = 0; n < 9 && g.round === r; n++) g.next();
  }
  assert.equal(seen.length, 6);
  assert.equal(new Set(seen.slice(0, 3)).size, 3); assert.equal(new Set(seen.slice(3)).size, 3);
});

test('surprise rounds score properly', () => {
  const play = (twist, bets, right, setup = () => {}) => {
    const { g, clock } = make(3); g.start(); g.players.forEach(p => { p.pos = 10; p.gifts = []; }); setup(g);
    g.twist = twist(g); g.choose(0);
    g.players.forEach((p, i) => g.act(p, { type: 'bet', ...bets[i] })); until(g, { step: () => g.next() }, 'question');
    const total = g.view(null).total;
    g.players.forEach((p, i) => { clock.setTimeout(() => {}, 500); clock.step(); g.act(p, { type: 'answer', i: right[i] ? g.q.correct : wrong(g) }); });
    return { pos: g.players.map(p => p.pos), total, g };
  };
  const all = [{ bet: 'fly' }, { bet: 'gallop' }, { bet: 'fly' }];
  assert.deepEqual(play(() => ({ type: 'double' }), all, [1, 1, 0]).pos, [21, 16, 6], 'wins double, losses do not');
  assert.deepEqual(play(() => ({ type: 'double' }), [{ bet: 'trot', gift: 'boost' }, ...all.slice(1)], [1, 0, 0], g => { g.players[0].gifts = ['boost']; }).pos, [16, 9, 6], 'double plus rocket is triple');
  const l = play(() => ({ type: 'lightning' }), all, [1, 1, 0]);
  assert.equal(l.total, 10000); assert.deepEqual(l.pos, [18, 13, 6]);
  const leader = g => { g.players[0].pos = 15; };
  assert.deepEqual(play(g => ({ type: 'target', target: g.players[0].id }), all, [0, 1, 1], leader).pos, [9, 14, 15], 'leader wrong: 4 lost on the bet, 2 knocked back');
  assert.deepEqual(play(g => ({ type: 'target', target: g.players[0].id }), all, [1, 1, 1], leader).pos, [21, 13, 15], 'leader right: safe');
});

test('the final stretch says who could win, and never says it wrongly', () => {
  const { g } = make(3); g.settings.length = 'short'; g.start(); const [a, b, c] = g.players;
  a.pos = 19; b.pos = 18; c.pos = 3;
  assert.equal(g.view(a).stretch, true); assert.deepEqual(g.view(a).close, [a.id]);
  g.twist = { type: 'double' }; assert.deepEqual(g.view(a).close, [a.id, b.id]);
  g.twist = null; g.choose(0); a.gifts = b.gifts = []; c.gifts = ['freeze'];
  g.act(a, { type: 'bet', bet: 'fly' }); g.act(b, { type: 'bet', bet: 'fly' }); g.act(c, { type: 'bet', bet: 'trot', gift: 'freeze', target: a.id });
  assert.equal(g.phase, 'mischief'); assert.deepEqual(g.view(a).close, [], 'frozen players can’t move');
  a.pos = 10; assert.equal(g.view(a).stretch, false);
});

test('reactions reach everyone, are limited, and change nothing in the game', () => {
  const seen = [], { g, clock } = make(2, { onReact: r => seen.push(r) }); g.start(); const [a, b] = g.players;
  g.act(a, { type: 'react', i: 0 }); assert.equal(seen.length, 0, 'not while picking');
  g.enter('reveal'); const before = JSON.stringify(g.save());
  g.act(a, { type: 'react', i: 0 }); g.act(a, { type: 'react', i: 1 }); g.act(b, { type: 'react', i: 3 });
  assert.deepEqual(seen, [{ from: a.id, i: 0 }, { from: b.id, i: 3 }]);
  assert.equal(g.phase, 'reveal'); a.reactedAt = b.reactedAt = undefined; assert.equal(JSON.stringify(g.save()), before);
  for (const i of [-1, 4, 1.5, 'x', undefined]) assert.equal(typeof g.act(a, { type: 'react', i }), 'string');
});

test('robots strike back at whoever hit them, and otherwise go for the leader', () => {
  const { g } = make(3); g.start(); const [a, b, c] = g.players; a.pos = 9; b.pos = 4; c.pos = 1;
  assert.equal(g.robotTarget(c), a);
  b.gifts = ['snowball']; c.gifts = [];
  toQuestion(g, [{}, { gift: 'snowball', target: c.id }]);
  assert.equal(g.robotTarget(c), b);
});

test('late arrivals start level with last place and wait for the next round', () => {
  const { g } = make(2); g.start(); g.players[0].pos = 9; g.players[1].pos = 5;
  g.join('Late'); const l = g.players[2];
  assert.equal(l.pos, 5);
  g.choose(0);
  assert.match(g.act(l, { type: 'bet', bet: 'fly' }), /next round/);
});

test('pausing keeps the time left, and bad input is refused', () => {
  const { g } = make(2); g.start(); const [a] = g.players; g.choose(0);
  for (const m of [{ type: 'bet', bet: '__proto__' }, { type: 'bet', bet: 'fly', gift: 'constructor' }, { type: 'nope' }, { type: 'answer', i: 1 }]) assert.equal(typeof g.act(a, m), 'string');
  g.act(a, { type: 'pause' }); assert.equal(g.paused, true);
  assert.match(g.act(g.players[1], { type: 'bet', bet: 'fly' }), /paused/);
  g.act(a, { type: 'resume' }); assert.equal(g.paused, false);
});

test('questions do not repeat until a category runs out', () => {
  const used = new Set(), { g } = make(2, { used }); const cat = g.cats.find(c => c.id === 'christmas');
  const asked = cat.questions.map(() => g.draw(cat).question);
  assert.equal(new Set(asked).size, cat.questions.length);
});

test('robots play a whole game against one person, without breaking any rules', () => {
  const { g, clock } = make(1); const [me] = g.players;
  for (let i = 0; i < 6; i++) assert.equal(g.act(me, { type: 'robot' }), undefined);
  assert.match(g.act(me, { type: 'robot' }), /taken/);
  assert.equal(new Set(g.players.map(p => p.name)).size, 7);
  const real = g.act.bind(g), refused = [];
  g.act = (p, m) => { const e = real(p, m); if (e && p.bot) refused.push(m.type + ': ' + e); return e; };
  g.settings.length = 'short'; real(me, { type: 'start' });
  for (let i = 0; i < 20000 && g.phase !== 'final'; i++) clock.step();
  assert.equal(g.phase, 'final');
  assert.deepEqual(refused, []);
  assert.ok(g.players.some(p => p.bot && p.right > 0));
});

test('robots never become host, wait while paused, and stop when people leave', () => {
  const { g, clock } = make(1); const [me] = g.players; g.act(me, { type: 'robot' }); g.act(me, { type: 'start' });
  g.setOnline(me, false);
  assert.equal(g.hostId, me.id); assert.equal(g.paused, true);
  for (let i = 0; i < 20; i++) clock.step();
  assert.equal(g.paused, true);
  g.setOnline(me, true); assert.equal(g.paused, false);
  g.act(me, { type: 'leave' });
  assert.equal(g.players.length, 0); assert.equal(g.phase, 'lobby');
});

test('a reloaded room carries on where it was', () => {
  for (const stop of ['lobby', 'pick', 'bet', 'question', 'reveal', 'number', 'vote']) {
    const a = make(3); if (stop !== 'lobby') { a.g.start(); until(a.g, a.clock, stop); }
    a.g.players.forEach(p => { p.pos = 7; });
    const saved = JSON.parse(JSON.stringify(a.g.save())), b = make(0);
    b.g.restore(saved);
    assert.equal(b.g.phase, stop); assert.equal(b.g.paused, false);
    assert.deepEqual(b.g.players.map(p => [p.token, p.pos]), a.g.players.map(p => [p.token, 7]));
    if (stop !== 'lobby') { const r = b.g.round; for (let i = 0; i < 30; i++) b.clock.step(); assert.ok(b.g.round > r); }
  }
});

test('nothing a host sends can become page content', () => {
  const { harmless } = require('../docs/game');
  const out = harmless({ players: [{ animal: '<meta http-equiv="refresh" content="0;url=//bad">', id: `"x' onclick=\`` }], '<b>': 1, n: 5, off: null, on: true });
  assert.doesNotMatch(out.players[0].id + out.players[0].animal + Object.keys(out).join(), /[<>"'`]/);
  assert.deepEqual([out.n, out.off, out.on], [5, null, true]);
  assert.equal(harmless("https://en.wikipedia.org/wiki/Schindler's_List"), 'https://en.wikipedia.org/wiki/Schindler%27s_List'); // links still work
  for (const c of loadCategories()) for (const q of c.questions) assert.doesNotMatch(JSON.stringify([q.question, q.answer, q.wrong, q.fact, q.unit]).replace(/\\"/g, ''), /[<>`]/);
});

test('the web version knows about every question file', () => assert.deepEqual(indexed(), files(), 'Run: npm run questions'));

test('every question is complete and has a source', () => {
  const problems = []; const cats = loadCategories(m => problems.push(m));
  assert.deepEqual(problems, []);
  for (const c of cats) if (c.type !== 'vote') for (const q of c.questions) {
    // Anime links are left out when the only page about it would spoil the manga.
    if (c.id !== 'anime' || q.source) assert.match(q.source, /^https:\/\//, q.question);
    assert.ok(q.fact, q.question);
  }
  const all = cats.flatMap(c => c.questions.map(q => q.question));
  assert.equal(new Set(all).size, all.length);
});
