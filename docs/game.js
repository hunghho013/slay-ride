'use strict';
// All the rules of Slay Ride. No networking in here. It runs in the room creator's browser (net.js)
// or on a computer (server.js); they feed it actions and send out its views.
const SlayGame = (() => {
const LEVELS = ['easy', 'medium', 'hard'];

const MIN_PLAYERS = 2, MAX_PLAYERS = 7, MAX_GIFTS = 3, MAX_HITS_PER_ROUND = 2;
const ANIMALS = ['🦌', '🐧', '🐻', '🦙', '🐐', '🐈', '🦆'];
const LENGTHS = { short: 25, standard: 50, long: 75 };
const SECONDS = { pick: 25, bet: 25, question: 20, number: 30, vote: 25 };
const NO_RUSH = ['twist', 'mischief', 'reveal', 'numberReveal', 'voteReveal']; // no clock: these wait until everyone taps ready
// Surprise rounds: every third trivia question comes with a twist.
const TWISTS = ['double', 'lightning', 'target'], TWIST_EVERY = 3, LIGHTNING_SECONDS = 10, LIGHTNING_BONUS = 3;
const CLOSE = 6; // spaces from the finish where the final stretch begins: one brave right answer
const REACTIONS = 4, REACT_GAP = 200;
const LAG = 1500; // the most a slow connection can be forgiven when working out who was fastest
const BETS = { trot: { win: 2, lose: 0 }, gallop: { win: 3, lose: 1 }, fly: { win: 5, lose: 4 } };
const GIFTS = {
  snowball: { target: true }, freeze: { target: true }, blizzard: { target: true }, swipe: { target: true }, mixup: { target: true },
  boost: { target: false }, cocoa: { passive: true },
};

// Robots: how long they think (seconds), and how often they are right.
const ROBOTS = ['Tinsel', 'Nutmeg', 'Jingle', 'Pudding', 'Sprout', 'Figgy'];
const ROBOT_THINKS = { pick: [2, 5], bet: [2, 7], question: [4, 13], number: [4, 12], vote: [3, 8] };
const ROBOT_RIGHT = { easy: 0.8, medium: 0.6, hard: 0.4 };

const randomInt = n => Math.floor(Math.random() * n);
const between = (a, b) => a + Math.random() * (b - a);
const randomId = bytes => [...crypto.getRandomValues(new Uint8Array(bytes))].map(b => b.toString(16).padStart(2, '0')).join('');
const shuffle = list => {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = randomInt(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
};
const pickOne = list => list[randomInt(list.length)];

class Game {
  constructor({ load, used = new Set(), saveUsed = () => {}, onChange = () => {}, onReact = () => {}, clock }) {
    clock = clock || { now: () => Date.now(), setTimeout: (f, ms) => setTimeout(f, ms), clearTimeout: t => clearTimeout(t) };
    Object.assign(this, { load, used, saveUsed, onChange, onReact, clock });
    this.now = clock.now;
    this.players = [];
    this.settings = { length: 'standard', off: [], apart: false };
    this.cats = load();
    this.phase = 'lobby';
    this.round = 0;
    this.picked = [];
    this.twist = null;
    this.twists = [];
    this.quizzes = 0;
    this.paused = false;
    this.deadline = null;
  }

  // ---------- people ----------
  byToken(token) { return token ? this.players.find(p => p.token === token) : undefined; }
  byId(id) { return this.players.find(p => p.id === id); }
  get online() { return this.players.filter(p => p.online); }
  get humans() { return this.online.filter(p => !p.bot); }
  get finish() { return LENGTHS[this.settings.length]; }

  join(name, animal) {
    name = String(name || '').replace(/\s+/g, ' ').trim().slice(0, 12);
    if (!name) return { error: 'Type your name first.' };
    if (this.players.length >= MAX_PLAYERS) return { error: 'All 7 sleighs are taken.' };
    if (this.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return { error: `Someone is already called ${name}. Try a nickname.` };
    const free = ANIMALS.filter(a => !this.players.some(p => p.animal === a));
    if (!free.includes(animal)) animal = free[0];
    const p = this.seat(name, animal);
    // Late arrivals start level with last place, so they are never hopeless.
    if (this.phase !== 'lobby' && this.players.length > 1) p.pos = Math.min(...this.players.filter(x => x !== p).map(x => x.pos));
    p.lateRound = this.phase === 'lobby' ? null : this.round;
    if (!this.byId(this.ownerId)) this.ownerId = p.id;
    if (!this.byId(this.hostId)) this.hostId = p.id;
    this.onChange();
    return { token: p.token };
  }

  seat(name, animal, bot = false) {
    const p = { id: randomId(4), token: randomId(16), name, animal, color: ANIMALS.indexOf(animal), online: true, bot };
    this.resetPlayer(p);
    this.players.push(p);
    return p;
  }

  addRobot() {
    if (this.phase !== 'lobby') return 'Add robots before the race starts.';
    if (this.players.length >= MAX_PLAYERS) return 'All 7 sleighs are taken.';
    const taken = this.players.map(p => p.name.toLowerCase());
    this.seat(ROBOTS.find(n => !taken.includes(n.toLowerCase())), pickOne(ANIMALS.filter(a => !this.players.some(p => p.animal === a))), true);
  }

  resetPlayer(p) {
    Object.assign(p, { pos: 0, gifts: [this.randomGift()], streak: 0, right: 0, asked: 0, speed: 0, flew: 0, thrown: 0, hit: 0, matched: 0, votes: 0, closest: 0, lateRound: null, grudge: null });
    this.clearRound(p);
  }
  clearRound(p) { Object.assign(p, { bet: null, gift: null, target: null, frozen: false, blizzard: false, decoy: null, boost: false, hits: 0, answer: null, answerAt: null, ready: false, result: null }); }
  randomGift() { return pickOne(Object.keys(GIFTS)); }
  giveGift(p) {
    if (p.gifts.length >= MAX_GIFTS) return null;
    const g = this.randomGift();
    p.gifts.push(g);
    return g;
  }

  setOnline(p, online) {
    if (p.online === online) return;
    p.online = online;
    const host = this.byId(this.hostId);
    if ((!host || !host.online) && this.humans.length) this.hostId = this.humans[0].id;
    if (online && p.id === this.ownerId) this.hostId = p.id; // someone covers while the host is away
    if (!this.humans.length && this.phase !== 'lobby' && this.phase !== 'final' && !this.paused) { this.pause(); this.autoPaused = this.paused; }
    else if (online && this.autoPaused) this.resume();
    this.checkDone();
    this.onChange();
  }

  // ---------- timing ----------
  seconds(phase) { return phase === 'question' && this.twist?.type === 'lightning' ? LIGHTNING_SECONDS : SECONDS[phase]; }
  enter(phase) {
    this.clock.clearTimeout(this.timer);
    this.paused = this.autoPaused = false;
    this.phase = phase;
    const seconds = this.seconds(phase);
    this.deadline = seconds ? this.now() + seconds * 1000 : null;
    this.phaseStart = this.now();
    this.players.forEach(p => { p.ready = false; });
    if (this.deadline) this.timer = this.clock.setTimeout(() => this.next(), seconds * 1000);
    this.robotsThink();
    this.onChange();
  }
  pause() {
    if (this.paused || !this.deadline) return;
    this.clock.clearTimeout(this.timer);
    this.paused = true;
    this.left = Math.max(1000, this.deadline - this.now());
  }
  resume() {
    if (!this.paused) return;
    this.paused = this.autoPaused = false;
    this.phaseStart += this.now() - (this.deadline - this.left);
    this.deadline = this.now() + this.left;
    this.timer = this.clock.setTimeout(() => this.next(), this.left);
    this.robotsThink();
  }

  // Each robot makes its move after a believable pause, through the same rules as everyone else.
  robotsThink() {
    (this.robotTimers || []).forEach(t => this.clock.clearTimeout(t));
    this.robotTimers = [];
    const { phase, round } = this, hurry = this.seconds(phase) === LIGHTNING_SECONDS, wait = hurry ? [2, 8] : ROBOT_THINKS[phase];
    if (this.paused) return;
    if (/eveal$/.test(phase)) this.robotsReact();
    if (!wait) return;
    for (const p of this.players.filter(x => x.bot)) {
      if (phase === 'pick' && p.id !== this.pickerId) continue;
      this.robotTimers.push(this.clock.setTimeout(() => {
        if (this.phase === phase && this.round === round && !this.paused && this.players.includes(p)) this.act(p, this.robotMove(p));
      }, between(...wait) * 1000));
    }
  }
  // Robots sometimes react to a result, once the big reveal has played out on everyone's screen.
  robotsReact() {
    const { phase, round } = this;
    for (const p of this.players.filter(x => x.bot && Math.random() < 0.4)) {
      const good = p.result?.right || p.result?.match || p.result?.moved > 0;
      this.robotTimers.push(this.clock.setTimeout(() => {
        if (this.phase === phase && this.round === round && this.players.includes(p)) this.act(p, { type: 'react', i: good ? 2 : pickOne([0, 1, 3]) });
      }, between(7, 11) * 1000));
    }
  }
  // Robots pay back whoever hit them last, or go after whoever is winning.
  robotTarget(p) {
    const others = this.players.filter(x => x !== p), top = Math.max(...others.map(x => x.pos));
    return others.find(x => x.id === p.grudge) || pickOne(others.filter(x => x.pos === top));
  }
  robotMove(p) {
    const q = this.q;
    switch (this.phase) {
      case 'pick': return { type: 'pick', i: randomInt(this.offers.length) };
      case 'bet': {
        const gift = p.gifts.find(g => !GIFTS[g].passive), use = gift && Math.random() < (p.grudge ? 0.7 : 0.35);
        const bet = pickOne({ easy: ['gallop', 'fly', 'fly'], medium: ['trot', 'gallop', 'fly'], hard: ['trot', 'trot', 'gallop'] }[q.level]);
        return { type: 'bet', bet, ...(use && { gift, target: this.robotTarget(p).id }) };
      }
      case 'question': return { type: 'answer', i: Math.random() < (p.decoy ? 0.3 : ROBOT_RIGHT[q.level] * (p.blizzard ? 0.6 : 1)) ? q.correct : pickOne([0, 1, 2, 3].filter(i => i !== q.correct)) };
      case 'number': {
        const year = q.answer > 1500 && q.answer < 2100 && Number.isInteger(q.answer) && !q.unit;
        return { type: 'guess', n: Math.round(year ? q.answer + between(-30, 30) : q.answer * between(0.5, 1.6)) };
      }
      case 'vote': return { type: 'vote', id: pickOne(this.players).id };
    }
  }

  // ---------- saving ----------
  // Lets the room creator's phone reload the page without ending everyone's game.
  save() {
    const { settings, phase, round, q, events, pickerId, picked, hostId, ownerId, order, awards, twist, twists, quizzes } = this;
    return JSON.parse(JSON.stringify({
      settings, phase, round, q, events, pickerId, picked, hostId, ownerId, order, awards, twist, twists, quizzes,
      offers: (this.offers || []).map(o => ({ cat: o.cat.id, level: o.level })),
      players: this.players.map(({ offTimer, ...p }) => p),
      left: this.deadline ? (this.paused ? this.left : Math.max(1000, this.deadline - this.now())) : null,
      elapsed: this.now() - (this.phaseStart || this.now()),
      hold: this.paused && !this.autoPaused,
    }));
  }
  restore({ offers, left, elapsed, hold, ...rest }) {
    Object.assign(this, rest);
    // Games saved by an older version don't have these.
    this.picked = rest.picked || []; this.twist = rest.twist || null; this.twists = rest.twists || []; this.quizzes = rest.quizzes || 0;
    this.offers = offers.map(o => ({ cat: this.cats.find(c => c.id === o.cat), level: o.level })).filter(o => o.cat);
    this.phaseStart = this.now() - elapsed;
    if (left === null) return;
    Object.assign(this, { left, deadline: this.now() + left, paused: true });
    if (!hold) this.resume();
  }

  // Move on early once every connected player has done their part.
  checkDone() {
    if (this.paused || !this.humans.length) return;
    const ready = p => p.ready || p.bot;
    const done = NO_RUSH.includes(this.phase) ? ready : {
      bet: p => p.bet, question: p => p.answer !== null, number: p => p.answer !== null, vote: p => p.answer !== null,
    }[this.phase];
    if (done && this.online.every(p => done(p) || this.sittingOut(p))) this.next();
  }
  sittingOut(p) { return p.lateRound === this.round; }

  next() {
    switch (this.phase) {
      case 'pick': return this.choose(randomInt(this.offers.length));
      case 'twist': return this.enter('pick');
      case 'bet': return this.resolveGifts();
      case 'mischief': return this.enter('question');
      case 'question': return this.scoreQuiz();
      case 'number': return this.scoreNumber();
      case 'vote': return this.scoreVote();
      default: return this.afterRound();
    }
  }

  // ---------- rounds ----------
  start() {
    this.cats = this.load();
    this.settings.off = this.settings.off.filter(id => this.cats.some(c => c.id === id));
    if (!this.pool('quiz').length) return;
    this.players.forEach(p => this.resetPlayer(p));
    this.round = 0;
    this.pickerId = null;
    this.picked = [];
    this.twists = [];
    this.quizzes = 0;
    this.startRound();
  }

  pool(type) { return this.cats.filter(c => c.type === type && !this.settings.off.includes(c.id)); }
  fresh(cat, level) {
    const all = cat.questions.filter(q => !level || q.level === level);
    let left = all.filter(q => !this.used.has(q.question));
    if (!left.length) { all.forEach(q => this.used.delete(q.question)); left = all; }
    return left;
  }
  draw(cat, level) {
    const q = pickOne(this.fresh(cat, level));
    this.used.add(q.question);
    this.saveUsed(this.used);
    return q;
  }

  startRound() {
    this.round++;
    this.players.forEach(p => this.clearRound(p));
    this.events = [];
    this.q = null;
    this.twist = null;
    const special = { 3: 'number', 0: 'vote' }[this.round % 5];
    const cats = special ? this.pool(special) : [];
    if (cats.length) {
      const cat = pickOne(cats);
      this.q = { ...this.draw(cat), category: cat.name };
      return this.enter(special);
    }
    this.pickerId = this.nextPicker().id;
    this.offers = this.makeOffers();
    if (++this.quizzes % TWIST_EVERY === 0) this.twist = this.nextTwist();
    this.enter(this.twist ? 'twist' : 'pick');
  }

  // Each surprise comes up once before any repeats.
  nextTwist() {
    const top = Math.max(...this.players.map(p => p.pos)), leaders = this.players.filter(p => p.pos === top);
    const fits = t => t !== 'target' || leaders.length < this.players.length; // someone has to be winning
    if (!this.twists.some(fits)) this.twists = [...this.twists, ...shuffle(TWISTS)];
    const type = this.twists.find(fits);
    this.twists.splice(this.twists.indexOf(type), 1);
    return { type, ...(type === 'target' && { target: pickOne(leaders).id }) };
  }

  // Random, but everyone gets a turn before anyone picks twice.
  nextPicker() {
    const here = this.online.length ? this.online : this.players;
    let left = here.filter(p => !this.picked.includes(p.id));
    if (!left.length) {
      this.picked = [];
      left = here.length > 1 ? here.filter(p => p.id !== this.pickerId) : here;
    }
    const p = pickOne(left);
    this.picked.push(p.id);
    return p;
  }

  // Every category and difficulty that has questions. The picker chooses freely.
  makeOffers() {
    return this.pool('quiz').flatMap(cat => LEVELS.filter(level => cat.questions.some(q => q.level === level)).map(level => ({ cat, level })));
  }
  choose(i) {
    const { cat, level } = this.offers[i];
    const q = this.draw(cat, level);
    const options = shuffle([q.answer, ...q.wrong]);
    this.q = { ...q, category: cat.name, options, correct: options.indexOf(q.answer) };
    this.enter('bet');
  }

  move(p, by) { const from = p.pos; p.pos = Math.max(0, p.pos + by); return p.pos - from; }

  resolveGifts() {
    this.players.forEach(p => { if (!p.bet) p.bet = 'trot'; });
    for (const p of shuffle(this.players.filter(x => x.gift))) {
      const type = p.gift, t = this.byId(p.target);
      const slot = p.gifts.indexOf(type);
      if (slot < 0) continue;
      if (!GIFTS[type].target) {
        p.gifts.splice(slot, 1);
        p.boost = true;
        this.events.push({ type, from: p.id });
        continue;
      }
      if (!t) continue;
      if (t.hits >= MAX_HITS_PER_ROUND) { this.events.push({ type, from: p.id, to: t.id, outcome: 'missed' }); continue; } // they keep the gift
      p.gifts.splice(slot, 1);
      p.thrown++;
      t.hits++;
      if (p.grudge === t.id) p.grudge = null;
      t.grudge = p.id;
      const cocoa = t.gifts.indexOf('cocoa');
      if (cocoa >= 0) {
        t.gifts.splice(cocoa, 1);
        this.events.push({ type, from: p.id, to: t.id, outcome: 'blocked' });
        continue;
      }
      t.hit++;
      const e = { type, from: p.id, to: t.id, outcome: 'hit' };
      if (type === 'snowball') e.moved = -this.move(t, -3);
      if (type === 'freeze') t.frozen = true;
      if (type === 'blizzard') t.blizzard = true;
      if (type === 'mixup') t.decoy = this.wrongQuestion();
      if (type === 'swipe') {
        // Gifts already in play this round can't be stolen.
        const loose = [...t.gifts];
        if (t.gift && loose.includes(t.gift)) loose.splice(loose.indexOf(t.gift), 1);
        if (loose.length) {
          const g = pickOne(loose);
          t.gifts.splice(t.gifts.indexOf(g), 1);
          p.gifts.push(g);
        } else { e.moved = -this.move(t, -2); this.move(p, e.moved); e.outcome = 'spaces'; }
      }
      this.events.push(e);
    }
    this.enter(this.events.length ? 'mischief' : 'question');
  }

  // A question from somewhere else entirely. Its victim still sees the real answers.
  wrongQuestion() {
    const all = this.pool('quiz'), other = all.filter(c => c.name !== this.q.category);
    return pickOne(pickOne(other.length ? other : all).questions.filter(q => q.question !== this.q.question)).question;
  }

  // Frozen sleighs can't move at all, forward or back, whatever happens with the question.
  scoreQuiz() {
    const right = this.players.filter(p => p.answer === this.q.correct).sort((a, b) => a.answerAt - b.answerAt);
    const twist = this.twist?.type, fastest = right.length > 1 ? right.find(p => !p.frozen) : null;
    for (const p of this.players) {
      if (this.sittingOut(p)) continue;
      const bet = BETS[p.bet] || BETS.trot, won = right.includes(p);
      const r = { right: won, answered: p.answer !== null, bet: p.bet, first: p === fastest, frozen: p.frozen, decoy: p.decoy };
      p.asked++;
      if (p.bet === 'fly') p.flew++;
      if (won) {
        p.right++; p.streak++; p.speed += p.answerAt;
        r.boost = p.boost;
        r.moved = p.frozen ? 0 : this.move(p, bet.win * this.times(p) + (r.first ? this.firstBonus : 0));
        if (p.streak % 2 === 0) r.gift = this.giveGift(p);
      } else { p.streak = 0; r.moved = p.frozen ? 0 : this.move(p, -bet.lose); }
      p.result = r;
    }
    const t = twist === 'target' && this.byId(this.twist.target);
    if (t?.result && !t.frozen && !right.includes(t) && right.length) t.result.knocked = -this.move(t, -right.length);
    this.enter('reveal');
  }
  get firstBonus() { return this.twist?.type === 'lightning' ? LIGHTNING_BONUS : 1; }
  times(p) { return 1 + (p.boost ? 1 : 0) + (this.twist?.type === 'double' ? 1 : 0); } // both together: triple

  // Who could cross the line this round? Uses only what everyone can already see.
  canWin(p) {
    if (this.sittingOut(p)) return false;
    const seen = ['mischief', 'question'].includes(this.phase), quiz = seen || ['twist', 'pick', 'bet'].includes(this.phase);
    if (seen && p.frozen) return false;
    const most = quiz ? BETS.fly.win * this.times({ boost: seen && p.boost }) + this.firstBonus : { number: 5, vote: 2 }[this.phase] || 0;
    return most > 0 && p.pos + most >= this.finish;
  }

  scoreNumber() {
    const guesses = this.players.filter(p => p.answer !== null).map(p => ({ p, off: Math.abs(p.answer - this.q.answer) }));
    const ranks = [...new Set(guesses.map(g => g.off))].sort((a, b) => a - b);
    this.players.forEach(p => { if (!this.sittingOut(p)) p.result = { moved: 0 }; });
    for (const { p, off } of guesses) {
      const place = ranks.indexOf(off);
      if (place === 0) p.closest++;
      const points = place === 0 ? 3 + (off === 0 ? 2 : 0) : place === 1 && this.players.length >= 4 ? 1 : 0;
      p.result = { moved: this.move(p, points), exact: off === 0, place };
    }
    this.enter('numberReveal');
  }

  scoreVote() {
    const tally = {};
    this.players.forEach(p => { if (p.answer !== null) tally[p.answer] = (tally[p.answer] || 0) + 1; });
    const most = Math.max(0, ...Object.values(tally));
    this.q.tally = tally;
    this.q.winners = most >= 2 ? Object.keys(tally).filter(id => tally[id] === most) : [];
    const low = Math.min(...this.players.map(p => p.pos));
    for (const p of this.players) {
      if (this.sittingOut(p)) continue;
      const match = this.q.winners.includes(p.answer), last = p.pos === low;
      if (p.answer !== null) p.votes++;
      if (match) p.matched++;
      p.result = { match };
      if (this.q.winners.includes(p.id) || last) p.result.gift = this.giveGift(p);
      p.result.moved = match ? this.move(p, 2) : 0;
    }
    this.enter('voteReveal');
  }

  afterRound() {
    if (this.players.some(p => p.pos >= this.finish)) return this.endGame();
    this.startRound();
  }

  ranking() {
    const pace = p => p.right ? p.speed / p.right : Infinity;
    return [...this.players].sort((a, b) => b.pos - a.pos || b.right - a.right || pace(a) - pace(b));
  }
  endGame() {
    this.paused = this.autoPaused = false;
    this.order = this.ranking().map(p => p.id);
    this.awards = this.makeAwards();
    this.enter('final');
  }

  // Everyone goes home with exactly one award.
  makeAwards() {
    const list = [
      ['Brightest bulb', p => p.right, n => `${n} right ${n === 1 ? 'answer' : 'answers'}`],
      ['Biggest menace', p => p.thrown, n => `${n} ${n === 1 ? 'attack' : 'attacks'} on friends`],
      ['Snowball magnet', p => p.hit, n => `hit ${n} ${n === 1 ? 'time' : 'times'}`],
      ['High flyer', p => p.flew, n => `bet Fly ${n} ${n === 1 ? 'time' : 'times'}`],
      ['Mind reader', p => p.matched, n => `matched the group ${n} ${n === 1 ? 'time' : 'times'}`],
      ['Human calculator', p => p.closest, n => `closest guess ${n} ${n === 1 ? 'time' : 'times'}`],
      ['Quickest mittens', p => p.right ? 1 / (p.speed / p.right) : 0, n => `${(1 / n / 1000).toFixed(1)} seconds per right answer`],
    ];
    const out = {}, left = new Set(this.players), open = new Set(list);
    while (left.size && open.size) {
      let best = null;
      for (const a of open) {
        const top = Math.max(...this.players.map(a[1]));
        for (const p of left) {
          const v = a[1](p), share = top > 0 ? v / top : 0;
          if (v > 0 && (!best || share > best.share)) best = { a, p, v, share };
        }
      }
      if (!best) break;
      out[best.p.id] = { title: best.a[0], why: best.a[2](best.v) };
      open.delete(best.a); left.delete(best.p);
    }
    left.forEach(p => { out[p.id] = { title: 'Holiday spirit', why: 'here for the snacks' }; });
    return out;
  }

  // ---------- player actions ----------
  act(p, m) {
    const host = p.id === this.hostId;
    if (m.type === 'react') return this.react(p, m.i);
    if (this.paused && !['resume', 'end', 'kick'].includes(m.type)) return 'The game is paused.';
    if (this.sittingOut(p) && ['bet', 'answer', 'guess', 'vote'].includes(m.type)) return 'You join in from the next round.';
    switch (m.type) {
      case 'pick':
        if (this.phase !== 'pick' || p.id !== this.pickerId || !this.offers[m.i]) return 'Too late to pick.';
        this.choose(m.i); return;
      case 'bet':
        if (this.phase !== 'bet' || p.bet) return 'Bets are closed.';
        if (!Object.hasOwn(BETS, m.bet)) return 'Choose a bet first.';
        if (m.gift) {
          if (!Object.hasOwn(GIFTS, m.gift) || !p.gifts.includes(m.gift) || GIFTS[m.gift].passive) return 'You can’t play that gift.';
          if (GIFTS[m.gift].target && (!this.byId(m.target) || m.target === p.id)) return 'Choose who to use it on.';
          p.gift = m.gift; p.target = GIFTS[m.gift].target ? m.target : null;
        }
        p.bet = m.bet; break;
      case 'answer':
        if (this.phase !== 'question' || p.answer !== null) return 'Answers are closed.';
        if (![0, 1, 2, 3].includes(m.i)) return 'Pick one of the answers.';
        p.answer = m.i; p.answerAt = this.took(m.ms); break;
      case 'guess':
        if (this.phase !== 'number' || p.answer !== null) return 'Guesses are closed.';
        if (!Number.isFinite(m.n) || Math.abs(m.n) > 1e12) return 'Type a number.';
        p.answer = m.n; break;
      case 'vote':
        if (this.phase !== 'vote' || p.answer !== null) return 'Voting is closed.';
        if (!this.byId(m.id)) return 'Pick a player.';
        p.answer = m.id; break;
      case 'ready': if (!NO_RUSH.includes(this.phase)) return; p.ready = true; break;
      case 'leave': this.remove(p); return;
      default: return host ? this.hostAct(m) : 'Only the host can do that.';
    }
    this.checkDone();
    this.onChange();
  }

  // Friends far away see the question a moment later, so their phone says how long they really took.
  took(ms) {
    const here = this.now() - this.phaseStart;
    return Number.isFinite(ms) ? Math.max(0, here - LAG, Math.min(here, ms)) : here;
  }

  // Reactions fly across every screen and are gone, so they aren't part of the saved game.
  react(p, i) {
    if (!Number.isInteger(i) || i < 0 || i >= REACTIONS) return 'Unknown reaction.';
    if (!NO_RUSH.includes(this.phase) && this.phase !== 'final') return;
    if (this.now() - (p.reactedAt ?? -Infinity) < REACT_GAP) return;
    p.reactedAt = this.now();
    this.onReact({ from: p.id, i });
  }

  hostAct(m) {
    switch (m.type) {
      case 'settings':
        if (this.phase !== 'lobby') return;
        if (Object.hasOwn(LENGTHS, m.length)) this.settings.length = m.length;
        if (typeof m.apart === 'boolean') this.settings.apart = m.apart;
        if (Array.isArray(m.off)) {
          const off = m.off.filter(id => this.cats.some(c => c.id === id));
          if (!this.cats.some(c => c.type === 'quiz' && !off.includes(c.id))) return 'Keep at least one trivia category on.';
          this.settings.off = off;
        }
        break;
      case 'start':
        if (this.phase !== 'lobby') return;
        if (this.online.length < MIN_PLAYERS) return 'You need at least 2 players.';
        this.start(); return;
      case 'pause': this.pause(); break;
      case 'resume': this.resume(); this.checkDone(); break;
      case 'robot': { const e = this.addRobot(); if (e) return e; break; }
      case 'skip': if (this.phase !== 'lobby' && this.phase !== 'final') this.next(); return;
      case 'end': if (this.phase !== 'lobby' && this.phase !== 'final') this.endGame(); return;
      case 'again': if (this.phase === 'final') { this.cats = this.load(); this.players.forEach(p => this.resetPlayer(p)); this.round = 0; this.enter('lobby'); } return;
      case 'kick': { const t = this.byId(m.id); if (t && t.id !== this.hostId) this.remove(t); return; }
      default: return 'Unknown action.';
    }
    this.onChange();
  }

  remove(p) {
    this.players = this.players.filter(x => x !== p);
    if (!this.players.some(x => !x.bot)) this.players = []; // robots don't play without people
    if (this.hostId === p.id) this.hostId = (this.humans[0] || this.players.find(x => !x.bot) || {}).id;
    if (this.phase !== 'lobby' && this.players.length < MIN_PLAYERS) {
      this.clock.clearTimeout(this.timer);
      this.paused = this.autoPaused = false;
      this.players.forEach(x => this.resetPlayer(x));
      this.enter('lobby');
      return;
    }
    if (this.phase === 'final') { this.order = this.order.filter(id => id !== p.id); delete this.awards[p.id]; }
    if (this.twist?.target === p.id) this.twist = this.phase === 'twist' ? { type: 'double' } : null;
    if (this.phase === 'twist' && this.pickerId === p.id) this.pickerId = this.nextPicker().id;
    if (this.phase === 'pick' && this.pickerId === p.id) return this.next();
    this.checkDone();
    this.onChange();
  }

  // ---------- what each phone is allowed to see ----------
  view(me) {
    const ph = this.phase, shown = ['reveal', 'numberReveal', 'voteReveal'].includes(ph), q = this.q;
    const v = {
      phase: ph, round: this.round, finish: this.finish, paused: this.paused, hostId: this.hostId, now: this.now(),
      left: this.deadline ? (this.paused ? this.left : Math.max(0, this.deadline - this.now())) : null,
      total: this.seconds(ph) ? this.seconds(ph) * 1000 : null,
      twist: this.twist, stretch: ph !== 'lobby' && ph !== 'final' && this.players.some(p => p.pos >= this.finish - CLOSE),
      close: this.players.filter(p => this.canWin(p)).map(p => p.id),
      settings: this.settings, animals: ANIMALS,
      cats: ph !== 'lobby' ? [] : this.cats.map(c => ({ id: c.id, name: c.name, type: c.type, count: c.questions.length })),
      players: this.players.map(p => ({
        id: p.id, name: p.name, animal: p.animal, color: p.color, pos: p.pos, gifts: p.gifts.length, online: p.online, bot: p.bot,
        waiting: this.sittingOut(p),
        done: ph === 'bet' ? !!p.bet : NO_RUSH.includes(ph) ? p.ready || p.bot : p.answer !== null,
        ...(shown && { result: p.result, answer: p.answer }),
      })),
    };
    if (ph === 'pick') { v.pickerId = this.pickerId; if (me?.id === this.pickerId) v.offers = this.offers.map(o => ({ category: o.cat.name, level: o.level })); }
    if (q && ph !== 'lobby' && ph !== 'final') {
      v.q = { category: q.category, level: q.level };
      if (ph !== 'bet' && ph !== 'mischief') Object.assign(v.q, { text: ph === 'question' && me?.decoy || q.question, options: q.options, unit: q.unit });
      if (shown) Object.assign(v.q, { correct: q.correct, answer: q.answer, fact: q.fact, source: q.source, tally: q.tally, winners: q.winners });
    }
    if (ph === 'mischief') v.events = this.events;
    if (ph === 'final') { v.order = this.order; v.awards = this.awards; }
    if (me) v.you = { id: me.id, gifts: me.gifts, bet: me.bet, gift: me.gift, target: me.target, frozen: me.frozen, blizzard: me.blizzard, decoy: ph === 'mischief' ? null : me.decoy, boost: me.boost, answer: me.answer, ready: me.ready, waiting: this.sittingOut(me), streak: me.streak };
    return v;
  }
}

// What arrives from someone else's phone must only ever be text, never page content. A dishonest host could
// otherwise plant links or send a friend's phone to another site. Characters that build HTML become lookalikes.
const LOOKALIKE = { '<': '\u2039', '>': '\u203a', '"': '\u201d', "'": '\u2019', '`': '\u2019' };
function harmless(x) {
  if (typeof x === 'string') return /^https:\/\//.test(x) ? x.replace(/[<>"'`]/g, c => '%' + c.charCodeAt(0).toString(16)) : x.replace(/[<>"'`]/g, c => LOOKALIKE[c]);
  if (Array.isArray(x)) return x.map(harmless);
  if (x && typeof x === 'object') return Object.fromEntries(Object.entries(x).map(([k, v]) => [harmless(k), harmless(v)]));
  return x;
}

return { Game, LEVELS, harmless };
})();
if (typeof module !== 'undefined') module.exports = SlayGame;
