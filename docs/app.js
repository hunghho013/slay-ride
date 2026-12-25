'use strict';
const $ = s => document.querySelector(s);
const app = $('#app');
const TV = Net.TV;
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const num = n => Number(n).toLocaleString('en-US');
const spaces = n => `${n} ${n === 1 ? 'space' : 'spaces'}`;
const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;

const BETS = [
  ['trot', 'Trot', 'Right: +2', 'Wrong: stay put'],
  ['gallop', 'Gallop', 'Right: +3', 'Wrong: back 1'],
  ['fly', 'Fly', 'Right: +5', 'Wrong: back 4'],
];
const GIFTS = {
  snowball: ['☃️', 'Snowball', 'Knock someone back 3 spaces', true],
  freeze: ['🧊', 'Freeze', 'Someone can’t move this round, even if they’re right', true],
  blizzard: ['🌨️', 'Blizzard', 'Snow blurs someone’s answers for most of the question', true],
  mixup: ['📬', 'Mixed-up mail', 'Someone gets a totally wrong question, but the same answers', true],
  swipe: ['🧤', 'Sticky mittens', 'Steal a gift, or 2 spaces if they have none', true],
  boost: ['🚀', 'Rocket sleigh', 'Move double if you’re right this round', false],
  cocoa: ['☕', 'Hot cocoa', 'Blocks the next attack on you by itself', false],
};

const TWISTS = {
  double: ['✨', 'Double distance', () => 'Every right answer moves you twice as far. Wrong answers cost the same.'],
  lightning: ['⚡', 'Lightning round', () => 'Only 10 seconds to answer! The fastest right answer gets 3 extra spaces.'],
  target: ['🎯', 'Get the leader', n => `Every right answer knocks ${n} back 1 space, unless ${n} is right too.`],
};
const REACTIONS = [['😂', 'Laughing'], ['😱', 'Shocked'], ['🔥', 'On fire'], ['💀', 'Dead']];

let S = null, home = { busy: true }, ui = { animal: null, name: '' }, lastKey = '', phaseKey = '', localDeadline = 0;
const shown = new Map(); // player id -> stitches currently drawn

// ---------- connection (the details live in net.js) ----------
async function act(type, data = {}) {
  const r = await Net.act(type, data);
  if (r.error) toast(r.error);
  return r;
}
const offRoom = () => S && S.room; // true when playing with a room code

let toastTimer;
function toast(text) {
  const t = $('#toast');
  t.textContent = text; t.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { t.hidden = true; }, 3500);
}

// ---------- shared pieces ----------
const me = () => S.you && S.players.find(p => p.id === S.you.id);
const isHost = () => !!S.you && S.hostId === S.you.id;
const byId = id => S.players.find(p => p.id === id) || { name: 'Someone', animal: '🛷', color: 6 };
const who = p => `<span class="who"><span aria-hidden="true">${p.animal}</span> ${esc(p.id === S.you?.id ? 'You' : p.name)}</span>`;
const names = list => list.length < 2 ? list.join('') : list.slice(0, -1).join(', ') + ' and ' + list.at(-1);

const landed = e => e.outcome === 'hit' || e.outcome === 'spaces';
const attacksOnMe = () => S.phase === 'mischief' && S.you ? S.events.filter(e => e.to === S.you.id) : [];
const leftNow = () => S.paused ? S.left : Math.max(0, localDeadline - performance.now());
const BLIZZARD = 0.8; // how much of the question it covers

// Results play out in beats: 0 suspense, 1 the answer, 2 the sleighs move, 3 everyone can continue.
const inReveal = () => /eveal$/.test(S.phase);
const beat = () => inReveal() ? ui.beat ?? 3 : 3;

const twistInfo = () => { const [icon, name, text] = TWISTS[S.twist.type]; return { icon, name, text: text(S.twist.target ? esc(byId(S.twist.target).name) : '') }; };
const twistBar = () => { if (!S.twist) return ''; const t = twistInfo(); return `<p class="twist-bar"><span aria-hidden="true">${t.icon}</span><span><b>${t.name}.</b> ${t.text}</span></p>`; };
const couldWin = () => names(S.close.map(id => id === S.you?.id ? 'you' : esc(byId(id).name))).replace(/^you/, 'You');
const stretchBar = () => !S.stretch ? '' : `<p class="stretch-bar"><b>Final stretch!</b> ${S.close.length ? `${couldWin()} could win this round.` : 'Someone is nearly there.'}</p>`;
const reactBar = () => S.you ? `<div class="reacts" role="group" aria-label="React">${REACTIONS.map(([e, n], i) => `<button data-react="${i}" aria-label="${n}">${e}</button>`).join('')}</div>` : '';

function track(list = S.players) {
  const struck = id => S.phase === 'mischief' ? S.events.filter(e => (e.to === id && landed(e)) || (e.type === 'boost' && e.from === id)) : [];
  return `<section class="track" aria-label="The race">${list.map(p => `
    <div class="lane${p.id === S.you?.id ? ' mine' : ''}${p.online ? '' : ' away'}${struck(p.id).length ? ' struck' : ''}">
      <span class="lane-name">${esc(p.name)}</span>
      <span class="lane-run"><canvas data-lane="${p.id}" aria-hidden="true"></canvas><span class="rider" data-rider="${p.id}" aria-hidden="true">${p.animal}${struck(p.id).map((e, i) => `<i style="--n:${i}">${GIFTS[e.type][0]}</i>`).join('')}</span></span>
      <span class="lane-pos" data-pos="${p.id}"></span>
    </div>`).join('')}
    <p class="track-note${inReveal() && ui.callout ? ' callout' : ''}" data-callout>${inReveal() && ui.callout ? esc(ui.callout) : `First to ${S.finish} wins`}</p></section>`;
}
const timer = () => S.total ? '<div class="timer" aria-hidden="true"><i></i></div>' : '';
const levelTag = l => l ? `<span class="level ${l}">${l[0].toUpperCase() + l.slice(1)}</span>` : '';

function waiting() {
  if (beat() < 3) return '';
  const list = S.players.filter(p => p.online && !p.done && !p.waiting).map(p => p.id === S.you?.id ? 'you' : p.name);
  if (list.length > 3) return `Waiting for ${list.includes('you') ? `you and ${list.length - 1} others` : `${list.length} players`}`;
  return list.length ? `Waiting for ${names(list)}` : 'Everyone is in';
}
const waitLine = () => `<p class="wait" data-wait role="status">${esc(waiting())}</p>`;
const readyLabel = () => beat() < 3 ? 'Wait for it…' : S.you.ready ? 'Ready' : S.phase === 'twist' ? 'Bring it on' : S.phase === 'mischief' ? 'Ready for the question' : S.players.some(p => p.pos >= S.finish) ? 'See who won' : 'Ready for the next round';
const readyBar = () => S.you ? `<div class="dock">${S.phase === 'twist' ? '' : reactBar()}<button class="primary" data-act="ready" ${S.you.ready || beat() < 3 ? 'disabled' : ''}>${readyLabel()}</button>${waitLine()}</div>` : waitLine();

// Tapping only highlights a choice. Nothing is sent until they confirm, or the clock is about to run out.
const confirmBar = stuck => `<div class="dock">${stuck ? '' : `<button class="primary" data-act="confirm" ${ui.choice == null ? 'disabled' : ''}>${confirmLabel()}</button>`}${waitLine()}</div>`;
const confirmLabel = () => ui.choice == null ? (S.phase === 'vote' ? 'Pick someone' : 'Pick an answer') : S.phase === 'vote' ? 'Confirm vote' : 'Confirm answer';

const rules = () => `<details class="rules"><summary>How to play</summary>
  <ol>
    <li><b>A random player picks</b> the category and difficulty. Everyone gets a turn before anyone goes twice.</li>
    <li><b>Bet before you see the question.</b> Trot is safe, Gallop is braver, and Fly wins or loses the most.</li>
    <li><b>Answer on your phone.</b> Tap an answer, then confirm it. Right answers move you forward. The fastest right answer gets 1 extra space.</li>
    <li><b>Sabotage your friends.</b> When you bet, you can play a gift on someone. Everyone’s sabotage lands together, right before the question. You start with one random gift, and earn another each time you get 2 right in a row.</li>
    <li><b>Every few rounds</b> there is a closest guess or a “most likely to” vote. Match the group’s vote to move 2 spaces.</li>
    <li><b>Surprise rounds</b> change the rules for one question: double distance, a 10 second lightning round, or everyone against the leader.</li>
    <li><b>Take your time with the results.</b> The next round starts when everyone taps ready.</li>
  </ol>
  <h3>Gifts</h3>
  <ul class="gift-list">${Object.values(GIFTS).map(g => `<li><span aria-hidden="true">${g[0]}</span><span><b>${g[1]}</b><br>${g[2]}</span></li>`).join('')}</ul>
  <p>The first sleigh to ${S.finish} spaces wins. If several people cross in the same round, the one furthest along wins. Ties go to the most right answers, then the fastest.</p></details>`;

const seatedNote = p => `${p.id === S.you?.id ? ' (you)' : ''}${p.bot ? ', robot' : ''}${p.id === S.hostId ? ', host' : ''}${p.online ? '' : ', away'}`;
const invite = () => offRoom()
  ? `<section class="room"><p>Room code</p><p class="sr">${[...S.room].join(' ')}</p><canvas class="sweater" data-knit="${S.room}" aria-hidden="true"></canvas></section>
    <section class="panel invite"><div class="qr">${qr(S.url)}</div>
      <div><h2>${S.open ? 'Bring your friends in' : 'Opening the room…'}</h2><p>Scan this, or open</p><p class="url">${esc(S.site).replace(/\//g, '/<wbr>')}</p><p>and type the code.</p></div>
      ${navigator.share ? '<button class="soft" data-act="share">Send the link</button>' : '<button class="soft" data-act="copy">Copy the link</button>'}</section>`
  : `<section class="panel invite"><div class="qr">${qr(S.url)}</div>
      <div><h2>Bring your friends in</h2><p>On the same wifi, scan this code or open</p><p class="url">${esc(S.url.replace(/^https?:\/\//, ''))}</p></div></section>`;
const qr = url => { try { return SlayQR.qrSvg(url); } catch { return ''; } };

// ---------- screens ----------
const screens = {
  home() {
    if (home.busy) return `<h1 class="sr">Slay Ride</h1><canvas class="sweater" data-knit="Slay|Ride" aria-hidden="true"></canvas><p class="lead" role="status">${esc(home.message || 'Getting the sleighs ready…')}</p>${home.cancel ? '<button class="soft" data-act="home">Go back</button>' : ''}`;
    return `<h1 class="sr">Slay Ride</h1><canvas class="sweater plain" data-knit="Slay|Ride" aria-hidden="true"></canvas>
      <p class="lead">Holiday trivia, big bets and terrible friends.</p>
      ${home.message ? `<p class="notice" role="alert">${esc(home.message)}</p>` : ''}
      <form class="panel" data-form="code"><label for="code">Got a room code?</label>
        <input id="code" class="code" maxlength="4" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" enterkeyhint="go" value="${esc(ui.code || '')}">
        <button class="primary">Join the room</button></form>
      <section class="panel"><h2>Be the host</h2><p>Create a room and tell your friends the code. You can also add robots and play alone.</p>
        ${home.resume ? `<button class="soft" data-act="resume-room">Go back to room ${esc(home.resume)}</button>` : ''}
        <button class="soft" data-act="create">Create a room</button></section>`;
  },

  join() {
    const taken = S.players.map(p => p.animal), free = S.animals.filter(a => !taken.includes(a));
    if (!free.includes(ui.animal)) ui.animal = free[0];
    const full = !free.length;
    return `<h1 class="sr">Slay Ride</h1><canvas class="sweater" data-knit="Slay|Ride" aria-hidden="true"></canvas>
      <p class="lead">Holiday trivia, big bets and terrible friends.</p>
      ${full ? '<div class="panel"><h2>All 7 sleighs are taken</h2><p>You can still watch the race.</p><a class="button" href="${Net.watchUrl()}">Watch the race</a></div>' : `
      <form class="panel" data-form="join">
        <label for="name">Your name</label>
        <input id="name" name="name" maxlength="12" autocomplete="off" autocapitalize="words" enterkeyhint="go" value="${esc(ui.name)}">
        <fieldset><legend>Who pulls your sleigh?</legend><div class="animals">${S.animals.map((a, i) => `
          <button type="button" class="animal" data-animal="${a}" aria-label="${['Reindeer', 'Penguin', 'Bear', 'Llama', 'Goat', 'Cat', 'Duck'][i]}" aria-pressed="${a === ui.animal}" ${taken.includes(a) ? 'disabled' : ''} style="--yarn:${Knit.YARN[i]}">${a}</button>`).join('')}</div></fieldset>
        <button class="primary">${S.creating ? 'Open the room' : 'Join the race'}</button>
      </form>`}
      ${offRoom() || S.creating ? '<button class="quiet light" data-act="home">Go back</button>' : ''}`;
  },

  lobby() {
    const host = isHost(), n = S.players.length, on = S.players.filter(p => p.online).length;
    return `<h1 class="sr">Slay Ride lobby</h1>${offRoom() ? '' : '<canvas class="sweater small" data-knit="Slay Ride" aria-hidden="true"></canvas>'}
      <div class="split"><div class="invites">${invite()}</div>
      <section class="panel"><h2>${n} of 7 players</h2><ul class="people">${S.players.map(p => `
        <li style="--yarn:${Knit.YARN[p.color]}"><span class="badge" aria-hidden="true">${p.animal}</span><span>${esc(p.name)}${seatedNote(p)}</span>
        ${host && p.id !== S.you.id ? `<button class="quiet" data-act="kick" data-id="${p.id}" aria-label="Remove ${esc(p.name)}">Remove</button>` : ''}</li>`).join('')}</ul>
        ${host && n < 7 ? '<button class="soft" data-act="robot">Add a robot</button>' : ''}</section></div>
      ${host ? `<section class="panel">${offRoom() ? `<h2>Where is everyone?</h2><div class="choices two" role="group" aria-label="Where is everyone?">${[[false, 'Same room', 'Music on your phone'], [true, 'Far apart', 'Music on every phone']].map(([k, a, b]) => `
        <button data-apart="${k}" aria-pressed="${!!S.settings.apart === k}"><b>${a}</b><span>${b}</span></button>`).join('')}</div>` : ''}<h2>Game length</h2><div class="choices" role="group" aria-label="Game length">${[['short', '15 min', 'First to 25'], ['standard', '30 min', 'First to 50'], ['long', '45 min', 'First to 75']].map(([k, a, b]) => `
        <button data-length="${k}" aria-pressed="${S.settings.length === k}"><b>${a}</b><span>${b}</span></button>`).join('')}</div>
        <h2>Rounds to include</h2><div class="toggles">${S.cats.map(c => `<label><input type="checkbox" data-cat="${esc(c.id)}" ${S.settings.off.includes(c.id) ? '' : 'checked'}><span>${esc(c.name)}</span><small>${c.count}</small></label>`).join('')}</div></section>` : ''}
      ${host && offRoom() ? '<p class="hint">Your phone runs this game, so keep this page open and your screen on until the race is over.</p>' : ''}
      ${rules()}
      ${S.you ? `<div class="dock">${host ? `<button class="primary" data-act="start" ${on < 2 ? 'disabled' : ''}>${on < 2 ? 'Waiting for 1 more player' : 'Start the race'}</button>` : `<p class="wait">${esc(byId(S.hostId).name)} will start the race</p>`}</div>` : ''}`;
  },

  twist() {
    const t = twistInfo();
    return `<section class="surprise"><p>Surprise round!</p><span class="surprise-icon" aria-hidden="true">${t.icon}</span><h1>${t.name}</h1><p>${t.text}</p></section>${stretchBar()}${track()}${readyBar()}`;
  },

  pick() {
    const mine = S.you?.id === S.pickerId, rows = new Map();
    if (!mine) return `${stretchBar()}${twistBar()}${track()}<section class="stage"><h1>${esc(byId(S.pickerId).name)} is picking the question</h1></section>`;
    S.offers.forEach((o, i) => rows.set(o.category, [...(rows.get(o.category) || []), { ...o, i }]));
    const levels = rows.get(ui.cat);
    return `${stretchBar()}${twistBar()}<section class="stage"><h1>Your turn! Pick a category</h1>
      <div class="offers" role="group" aria-label="Category">${[...rows.keys()].map(n => `<button data-choose="${esc(n)}" aria-pressed="${n === ui.cat}">${esc(n)}</button>`).join('')}</div></section>${track()}
      <div class="dock"><div class="levels" role="group" aria-label="Difficulty">${(levels || ['easy', 'medium', 'hard'].map(level => ({ level }))).map(o => `<button class="level ${o.level}" data-pick="${o.i ?? ''}" ${levels ? '' : 'disabled'}>${o.level[0].toUpperCase() + o.level.slice(1)}</button>`).join('')}</div>
      <p class="wait">${levels ? 'Now tap how hard it should be' : 'Then choose how hard it should be'}</p></div>`;
  },

  bet() {
    const y = S.you, head = `<h1>${esc(S.q.category)} ${levelTag(S.q.level)}</h1>`;
    if (!y || y.bet || y.waiting) {
      const bet = y?.bet && BETS.find(b => b[0] === y.bet)[1];
      return `${stretchBar()}${twistBar()}${track()}<section class="stage">${head}<p class="lead">${bet ? `You bet ${bet}${y.gift ? ` and played ${GIFTS[y.gift][1].toLowerCase()}${y.target ? ` on ${esc(byId(y.target).name)}` : ''}` : ''}.` : y ? 'You join in from the next round.' : 'Bets are being placed.'}</p>${waitLine()}</section>`;
    }
    const more = w => S.twist?.type === 'double' ? w.replace(/\d+/, n => n * 2) : w;
    const attacks = y.gifts.some(g => GIFTS[g][3]), gifts = y.gifts.map((g, i) => ({ g, i })), sel = ui.gift != null ? y.gifts[ui.gift] : null, needs = sel && GIFTS[sel][3];
    return `${stretchBar()}${twistBar()}<section class="stage">${head}<p class="lead">How sure are you?</p>
      <div class="bets" role="group" aria-label="Your bet">${BETS.map(([k, a, w, l]) => `<button class="bet ${k}" data-bet="${k}" aria-pressed="${ui.bet === k}"><b>${a}</b><span>${more(w)}</span><span>${l}</span></button>`).join('')}</div>
      ${gifts.length ? `<h2>${attacks ? 'Sabotage someone?' : 'Your gifts'}</h2><p class="hint">${attacks ? 'Tap a gift, then choose who gets it.' : 'You have nothing to throw right now. Get 2 right in a row to earn a gift.'}</p><div class="gifts">${gifts.map(({ g, i }) => `<button data-gift="${i}" aria-pressed="${ui.gift === i}" ${g === 'cocoa' ? 'disabled' : ''}><span class="icon" aria-hidden="true">${GIFTS[g][0]}</span><span><b>${GIFTS[g][1]}</b><br>${GIFTS[g][2]}</span></button>`).join('')}</div>` : '<p class="hint">You have no gifts to sabotage anyone with. Get 2 right in a row to earn one.</p>'}
      ${needs ? `<h2>Who gets it?</h2><div class="targets">${S.players.filter(p => p.id !== y.id).map(p => `<button data-target="${p.id}" aria-pressed="${ui.target === p.id}">${who(p)} <small>at ${p.pos}</small></button>`).join('')}</div>` : ''}
      </section>${track()}<div class="dock"><button class="primary" data-act="lock" ${!ui.bet || (needs && !ui.target) ? 'disabled' : ''}>${!ui.bet ? 'Choose a bet' : needs && !ui.target ? 'Choose who gets it' : 'Lock it in'}</button>${waitLine()}</div>`;
  },

  mischief() {
    const you = S.you?.id, mine = attacksOnMe().filter(e => e.outcome !== 'missed'), hit = mine.some(landed);
    const outcome = e => {
      const b = e.to && byId(e.to), poss = b && (b.id === you ? 'Your' : esc(b.name) + '’s');
      if (e.outcome === 'blocked') return `${poss} hot cocoa blocked it.`;
      if (e.outcome === 'missed') return 'It missed in all the chaos. They keep the gift.';
      return {
        snowball: e.moved ? `Back ${spaces(e.moved)}` : 'Still at the start, so no harm done',
        freeze: `${e.to === you ? 'You' : 'They'} can’t move this round, right or wrong`, mixup: e.to === you ? 'You’ll get the wrong question. The answers are real, so guess!' : 'They get a completely different question', blizzard: 'Good luck reading the answers',
        swipe: e.outcome === 'hit' ? 'One gift stolen' : e.moved ? `No gifts there, so they took ${spaces(e.moved)}` : 'Nothing there to steal',
        boost: 'Double distance for a right answer',
      }[e.type];
    };
    // If it happened to you, it takes over your whole screen.
    const hero = (e, i) => {
      const a = esc(byId(e.from).name);
      const title = e.outcome === 'blocked' ? `You blocked ${a}!` : { snowball: `${a} hit you with a snowball!`, freeze: `${a} froze you!`, blizzard: `${a} sent you a blizzard!`, mixup: `${a} mixed up your mail!`, swipe: `${a} robbed you!` }[e.type];
      return `<div class="attack${landed(e) ? '' : ' safe'}" style="--i:${i}"><span class="attack-icon" aria-hidden="true">${e.outcome === 'blocked' ? '☕' : GIFTS[e.type][0]}</span><h1>${title}</h1><p>${outcome(e)}</p></div>`;
    };
    const line = (e, i) => {
      const A = who(byId(e.from)), B = e.to && who(byId(e.to));
      const main = { snowball: `${A} threw a snowball at ${B}`, freeze: `${A} froze ${B}`, blizzard: `${A} sent a blizzard to ${B}`, mixup: `${A} mixed up the mail of ${B}`, swipe: `${A} tried to rob ${B}`, boost: `${A} fired up a rocket sleigh` }[e.type];
      return `<li class="${e.from === you && (landed(e) || e.type === 'boost') ? 'yours' : ''}" style="--i:${i + mine.length}"><span class="icon" aria-hidden="true">${GIFTS[e.type][0]}</span><span><b>${main}</b><br>${outcome(e)}</span></li>`;
    };
    const rest = S.events.filter(e => !mine.includes(e));
    return `${mine.length ? `<section class="attacks">${mine.map(hero).join('')}</section>` : '<section class="sabotage-head"><h1>Sabotage!</h1></section>'}
      <p class="hint">Players chose these while everyone was betting.</p>
      ${rest.length ? `<section class="stage">${mine.length ? `<h2>${hit ? 'It wasn’t just you' : 'Meanwhile'}</h2>` : ''}<ul class="events">${rest.map(line).join('')}</ul></section>` : ''}${track()}${readyBar()}`;
  },

  question() {
    const y = S.you, stuck = !y || y.waiting || y.answer !== null, snow = y && y.blizzard && y.answer === null && leftNow() > S.total * (1 - BLIZZARD);
    const bet = y && y.bet && !y.waiting ? `${y.boost ? '🚀 ' : ''}You bet ${BETS.find(b => b[0] === y.bet)[1]}` : '';
    const note = !y || y.waiting ? '' : [y.decoy && '📬 Wrong question! But one of these is right.', y.frozen && '🧊 You’re frozen, so you won’t move.'].filter(Boolean).join('<br>');
    return `${S.twist || S.stretch ? `<p class="chips">${S.twist ? `<span>${twistInfo().icon} ${twistInfo().name}</span>` : ''}${S.stretch ? `<span>${S.close.length ? `${couldWin()} could win!` : 'Final stretch!'}</span>` : ''}</p>` : ''}<section class="stage question"><p class="crumb">${esc(S.q.category)} ${levelTag(S.q.level)}${bet ? `<span>${bet}</span>` : ''}</p>
      <h1>${esc(S.q.text)}</h1>${note ? `<p class="hex">${note}</p>` : ''}
      <div class="answers${snow ? ' snowed' : ''}">${S.q.options.map((o, i) => `<button data-answer="${i}" ${stuck ? 'disabled' : ''} class="${y?.answer === i ? 'chosen' : ''}" aria-pressed="${(y?.answer ?? ui.choice) === i}">${esc(o)}</button>`).join('')}${snow ? '<div class="snow" aria-hidden="true"></div>' : ''}</div>${snow ? '<p class="snow-note">🌨️ Blizzard! Squint hard.</p>' : ''}</section>${TV ? track() : ''}${confirmBar(stuck)}`;
  },

  reveal() {
    const p = me(), r = p?.result, q = S.q, b = beat();
    let head = 'Who picked what?', sub = 'Wait for it…';
    if (b && !r) { head = 'Time’s up'; sub = ''; }
    if (b && r) {
      const none = r.answered ? 'Not quite' : 'Out of time';
      head = r.frozen ? `${r.right ? 'Right' : none}, but you’re frozen` : r.right ? `Right! Forward ${spaces(r.moved)}` : r.moved < 0 ? `${r.answered ? 'Not quite' : 'Out of time'}. Back ${spaces(-r.moved)}` : `${r.answered ? 'Not quite' : 'Out of time'}. You stay put`;
      const extra = S.twist?.type === 'lightning' ? 3 : 1, double = S.twist?.type === 'double';
      sub = [r.frozen && 'You didn’t move.', r.right && !r.frozen && (r.boost && double ? 'Rocket sleigh and double distance tripled it.' : r.boost ? 'Rocket sleigh doubled it.' : double && 'Double distance!'), r.first && `Fastest right answer: ${extra} extra ${extra === 1 ? 'space' : 'spaces'}.`,
        r.knocked && `The others knocked you back ${r.knocked} more.`, r.gift && `2 in a row! You earned a gift: ${GIFTS[r.gift][1].toLowerCase()}. Use it when you bet.`].filter(Boolean).join(' ');
    }
    let n = 0;
    const row = (o, i) => `<div class="${!b ? 'hidden-truth' : i === q.correct ? `correct${b === 1 ? ' pop' : ''}` : 'wrong'}"><span>${b && i === q.correct ? '<span class="sr">Correct answer: </span>' : ''}${esc(o)}</span><span class="pickers">${S.players.filter(x => x.answer === i).map(x => `<span title="${esc(x.name)}" style="--i:${n++}">${x.animal}<span class="sr"> ${esc(x.name)}</span></span>`).join('')}</span></div>`;
    return `<section class="result ${!b ? 'hush' : r ? (r.right ? 'good' : 'bad') : ''}"><h1>${head}</h1>${sub ? `<p>${sub}</p>` : ''}</section>${b >= 2 ? track() : ''}
      <section class="stage"><h2>${esc(q.text)}</h2>${r?.decoy ? `<p class="hex">📬 You were asked: “${esc(r.decoy)}”</p>` : ''}<div class="answers shown">${q.options.map(row).join('')}</div>${b ? fact(q) : ''}</section>${readyBar()}`;
  },

  number() {
    const y = S.you, done = y && y.answer !== null, year = /^In what year/.test(S.q.text);
    return `${stretchBar()}<section class="stage question"><p class="crumb">Closest guess wins 3 spaces</p><h1>${esc(S.q.text)}</h1>
      ${!y ? '' : y.waiting ? '<p class="lead">You join in from the next round.</p>' : done ? `<p class="lead">Your guess: ${year ? y.answer : num(y.answer)}</p>` : `<form data-form="guess" class="guess"><label class="sr" for="guess">Your guess</label><input id="guess" inputmode="decimal" autocomplete="off" enterkeyhint="send" placeholder="Your guess" value="${esc(ui.guess || '')}">${S.q.unit ? `<span>${esc(S.q.unit)}</span>` : ''}<button class="primary">Lock it in</button></form><p class="hint">Guess exactly right for 2 extra spaces.</p>`}
      ${waitLine()}</section>${TV ? track() : ''}`;
  },

  numberReveal() {
    const q = S.q, year = /^In what year/.test(q.text), f = n => year ? String(n) : num(n), r = me()?.result;
    const b = beat(), off = p => Math.abs(p.answer - q.answer);
    const list = S.players.filter(p => p.answer !== null).sort((x, y) => b ? off(x) - off(y) : x.answer - y.answer);
    const truth = `${f(q.answer)}${q.unit ? ' ' + esc(q.unit) : ''}`;
    const note = r ? (r.exact ? `Exactly right! Forward ${spaces(r.moved)}.` : r.moved ? `${r.place ? 'Second closest' : 'You were closest'}. Forward ${spaces(r.moved)}.` : 'Someone else was closer.') : '';
    return `<section class="result ${!b ? 'hush' : r?.moved ? 'good' : ''}"><h1>${b ? truth : 'The answer is…'}</h1><p>${b ? note : 'Who got closest?'}</p></section>${b >= 2 ? track() : ''}
      <section class="stage"><h2>${esc(q.text)}</h2>${b ? fact(q) : ''}<ol class="guesses">${list.map((p, i) => `<li style="--i:${i}">${who(p)}<b>${f(p.answer)}</b><span>${b && p.result?.moved ? '+' + p.result.moved : ''}</span></li>`).join('') || '<li>Nobody guessed.</li>'}</ol></section>${readyBar()}`;
  },

  vote() {
    const y = S.you, off = !y || y.waiting || y.answer !== null;
    return `${stretchBar()}<section class="stage question"><p class="crumb">Match the group’s vote to move 2 spaces</p><h1>${esc(S.q.text)}</h1>
      <div class="ballot">${S.players.map(p => `<button data-vote="${p.id}" ${off ? 'disabled' : ''} class="${y?.answer === p.id ? 'chosen' : ''}" aria-pressed="${(y?.answer ?? ui.choice) === p.id}" style="--yarn:${Knit.YARN[p.color]}"><span class="badge" aria-hidden="true">${p.animal}</span>${esc(p.id === y?.id ? 'You' : p.name)}</button>`).join('')}</div></section>${TV ? track() : ''}${confirmBar(off)}`;
  },

  voteReveal() {
    const q = S.q, b = beat(), r = me()?.result, win = q.winners.map(id => id === S.you?.id ? 'You' : byId(id).name);
    const sub = r ? [r.match ? `You matched the group. Forward ${spaces(r.moved)}.` : q.winners.length ? 'You saw it differently, so you stay put.' : 'Nobody moves.', r.gift && `You got a gift: ${GIFTS[r.gift][1].toLowerCase()}.`].filter(Boolean).join(' ') : '';
    if (!b) return `<section class="result hush"><h1>The group says…</h1><p>The votes are in.</p></section><section class="stage"><h2>${esc(q.text)}</h2></section>${readyBar()}`;
    return `<section class="result ${r?.match ? 'good' : ''}"><h1>${win.length ? esc(names(win)) + '!' : 'No agreement at all'}</h1><p>${sub}</p></section>${b >= 2 ? track() : ''}
      <section class="stage"><h2>${esc(q.text)}</h2><ul class="guesses">${S.players.filter(p => q.tally[p.id]).sort((a, b) => q.tally[b.id] - q.tally[a.id]).map(p => `<li>${who(p)}<span class="pickers">${S.players.filter(x => x.answer === p.id).map(x => `<span title="${esc(x.name)}">${x.animal}<span class="sr"> ${esc(x.name)}</span></span>`).join('')}</span><b>${q.tally[p.id]}</b></li>`).join('') || '<li>Nobody voted.</li>'}</ul></section>${readyBar()}`;
  },

  final() {
    const list = S.order.map(byId), w = list[0];
    return `<h1 class="winner${Knit.canKnit(w.name) ? ' sr' : ''}">${esc(w.name)} wins</h1>${Knit.canKnit(w.name) ? `<canvas class="sweater" data-knit="${esc(w.name)}|wins" aria-hidden="true"></canvas>` : ''}
      <p class="lead">${w.id === S.you?.id ? 'Your sleigh made it first. Be unbearable about it.' : `${esc(w.name)} and the ${w.animal} made it first.`}</p>
      ${track(list)}
      <section class="panel"><h2>Awards</h2><ul class="awards">${list.map(p => { const a = S.awards[p.id] || {}; return `<li style="--yarn:${Knit.YARN[p.color]}"><span class="badge" aria-hidden="true">${p.animal}</span><span><b>${esc(a.title)}</b><br>${esc(p.name)}, ${esc(a.why)}</span></li>`; }).join('')}</ul></section>
      ${S.you ? `<div class="dock">${reactBar()}${isHost() ? '<button class="primary" data-act="again">Play again</button>' : `<p class="wait">${esc(byId(S.hostId).name)} can start another race</p>`}</div>` : ''}`;
  },
};
// The site's name is shown, so nobody opens a link without knowing where it goes.
const siteOf = url => { try { const u = new URL(url); return u.protocol === 'https:' ? u.hostname.replace(/^(www|en)\./, '') : ''; } catch { return ''; } };
const fact = q => { const site = siteOf(q.source); return `<p class="fact">${esc(q.fact)} ${site ? `<a href="${esc(q.source)}" target="_blank" rel="noopener noreferrer">Source: ${esc(site)}</a>` : ''}</p>`; };

const soundLabel = () => Sound.audible() ? 'Sound on' : 'Sound off';
const soundButton = () => `<button class="sound" data-act="sound">${soundLabel()}</button>`;
function menu() {
  if (!S.you || S.phase === 'lobby' || S.phase === 'final') return '';
  return `<details class="menu"${ui.menu ? ' open' : ''}><summary>Menu</summary><div>${isHost() ? `
    ${S.total ? `<button data-act="${S.paused ? 'resume' : 'pause'}">${S.paused ? 'Resume' : 'Pause'}</button>` : ''}
    <button data-act="skip" ${S.paused ? 'disabled' : ''}>${S.total ? 'Skip this step' : 'Move on without waiting'}</button><button data-act="end">End the game now</button>` : ''}
    ${offRoom() ? `<p>Room code: <b>${S.room}</b></p>` : ''}<button data-act="leave">${Net.hosting() ? 'Close the room' : 'Leave the game'}</button></div></details>`;
}

// ---------- drawing ----------
function render(force) {
  if (!S) {
    Sound.sync(null, null); document.documentElement.classList.remove('attacked', 'stretch');
    const key = 'home' + JSON.stringify(home);
    if (key === lastKey && !force) return;
    lastKey = key; phaseKey = '';
    app.className = 'is-home'; app.innerHTML = screens.home(); paintStatic();
    return;
  }
  if (!inReveal()) ui.before = new Map(S.players.map(p => [p.id, p.pos])); // where the sleighs stood before the result
  const joined = !!S.you, name = !joined && !TV ? 'join' : S.phase;
  const pk = [S.phase, S.round, joined].join();
  const newPhase = pk !== phaseKey;
  if (newPhase) {
    const fresh = !phaseKey;
    phaseKey = pk;
    Object.assign(ui, { bet: null, gift: null, target: null, guess: '', menu: false, choice: null, cat: null });
    if (attacksOnMe().some(landed)) navigator.vibrate?.([120, 60, 120, 60, 300]);
    startBeats(fresh);
    playEffect();
  }
  // Rebuild only when this person's screen really changes, so typing and scrolling are never interrupted.
  const people = S.players.map(p => [p.id, p.online, p.name]);
  const key = JSON.stringify([name, pk, S.paused, S.hostId, S.you, people, S.phase === 'lobby' && [S.settings, S.cats.length], S.room, S.open, S.twist, S.close, S.stretch]);
  if (key !== lastKey || force) {
    lastKey = key;
    const focus = document.activeElement?.id, sel = document.activeElement?.dataset || {}, y = scrollY;
    const again = Object.entries(sel).map(([k, v]) => `[data-${k}="${CSS.escape(v)}"]`)[0];
    app.className = (TV ? 'tv ' : '') + 'is-' + name;
    app.innerHTML = (S.paused && joined ? `<div class="paused"><p>Paused</p>${isHost() ? '<button data-act="resume">Resume</button>' : `<p>${esc(byId(S.hostId).name)} can resume the game</p>`}</div>` : '')
      + (joined || TV ? `<header>${timer()}${S.phase === 'lobby' ? '' : soundButton()}${menu()}</header>` : '') + screens[name]();
    paintStatic();
    if (newPhase) { scrollTo(0, 0); if (joined) app.focus({ preventScroll: true }); }
    else { scrollTo(0, y); const el = (focus && focus !== 'app' && document.getElementById(focus)) || (again && $(again)); if (el) { el.focus({ preventScroll: true }); el.setSelectionRange?.(el.value.length, el.value.length); } }
    clearTimeout(ui.snowTimer);
    if ($('.snowed') && !S.paused) ui.snowTimer = setTimeout(() => { $('.snowed')?.classList.remove('snowed'); $('.snow')?.remove(); $('.snow-note')?.remove(); }, leftNow() - S.total * (1 - BLIZZARD));
  }
  document.documentElement.classList.toggle('attacked', attacksOnMe().some(landed));
  // The room turns to night for the final stretch, but not until the sleighs have finished moving.
  if (beat() === 3) {
    const was = ui.stretch; ui.stretch = S.stretch;
    if (S.stretch && was === false) Sound.effect('stretch');
  }
  document.documentElement.classList.toggle('stretch', !!ui.stretch);
  playMusic();
  lastCall();
  const w = $('[data-wait]');
  if (w) { const t = waiting(); if (w.textContent !== t) w.textContent = t; }
  tickTimer();
  animateLanes();
}

// The host's phone (or the big screen) is the speaker, unless people are far apart or choose otherwise.
const speaker = () => TV || isHost() || !!S.settings.apart;
function playMusic() {
  Sound.setDefault(speaker());
  const on = ['question', 'number'].includes(S.phase) && !S.paused && leftNow() > 300;
  Sound.sync(S.phase + S.round, on ? (S.total - leftNow()) / 1000 : null, S.total / 1000, S.stretch || S.twist?.type === 'lightning');
  const b = $('.sound');
  if (b) b.textContent = soundLabel();
}
const undecided = () => S && ['question', 'vote'].includes(S.phase) && S.you && !S.you.waiting && S.you.answer === null;
function choose(b, value) {
  ui.choice = value;
  app.querySelectorAll('[data-answer], [data-vote]').forEach(x => x.setAttribute('aria-pressed', x === b));
  const c = $('[data-act=confirm]');
  if (c) { c.disabled = false; c.textContent = confirmLabel(); }
  lastCall();
}
async function confirmChoice() {
  if (ui.choice == null || ui.sending || !undecided()) return;
  ui.sending = true;
  app.querySelectorAll('[data-answer], [data-vote], [data-act=confirm]').forEach(x => { x.disabled = true; });
  const r = await (S.phase === 'vote' ? act('vote', { id: ui.choice }) : act('answer', { i: ui.choice, ms: Math.round(S.total - leftNow()) }));
  ui.sending = false;
  if (r.error) render(true);
}
// Forgot to confirm? Whatever is highlighted goes in just before time runs out.
function lastCall() {
  clearTimeout(ui.lastCall);
  if (ui.choice != null && undecided() && !S.paused) ui.lastCall = setTimeout(confirmChoice, Math.max(0, leftNow() - 1000));
}
function playEffect() {
  Sound.sync(null, null);
  if (S.phase === 'twist') Sound.effect('surprise');
  if (S.phase === 'mischief') Sound.effect(attacksOnMe().some(landed) ? 'hit' : 'mischief');
  if (S.phase === 'final') Sound.effect('win');
}

const suspense = () => 1000 + (S.phase === 'reveal' ? 180 * S.players.filter(p => p.answer !== null).length : 600);
function startBeats(fresh) {
  clearTimeout(ui.beatTimer); cancelAnimationFrame(raf);
  Object.assign(ui, { racing: false, callout: '', beat: 3 });
  if (!inReveal() || fresh || calm) return;
  ui.beat = 0; ui.starts = new Map(S.players.map(p => [p.id, ui.before?.get(p.id) ?? p.pos]));
  ui.starts.forEach((pos, id) => shown.set(id, pos));
  Sound.effect('drumroll', suspense() / 1000);
  ui.beatTimer = setTimeout(() => {
    setBeat(1);
    const r = me()?.result;
    Sound.effect(S.phase === 'reveal' && r ? (r.right ? 'right' : 'wrong') : r?.moved > 0 ? 'right' : 'gong');
    ui.beatTimer = setTimeout(() => setBeat(2), 1200);
  }, suspense());
}
function setBeat(n) {
  if (!S || !inReveal()) return;
  ui.beat = n; render(true);
  if (n === 2) scrollTo({ top: 0, behavior: 'smooth' });
}

function paintStatic() {
  document.querySelectorAll('[data-knit]').forEach(c => Knit.sweater(c, c.dataset.knit.split('|'), c.classList.contains('small') ? { minCols: 57, border: false } : c.classList.contains('plain') ? { border: false } : {}));
}
function tickTimer() {
  const bar = $('.timer i');
  if (!bar || S.left === null) return;
  const left = leftNow();
  bar.style.transition = 'none';
  bar.style.transform = `scaleX(${left / S.total})`;
  if (S.paused) return;
  bar.getBoundingClientRect();
  bar.style.transition = `transform ${left}ms linear`;
  bar.style.transform = 'scaleX(0)';
}

// The race: each sleigh knits its lane forward, or unravels, stitch by stitch.
let raf;
function paintLanes() {
  for (const p of S.players) {
    const cv = $(`[data-lane="${p.id}"]`);
    if (!cv) continue;
    const at = shown.get(p.id), drawn = Math.min(S.finish, Math.round(at)), key = drawn + ':' + S.finish + ':' + cv.clientWidth;
    if (cv.dataset.drawn !== key) { cv.dataset.drawn = key; Knit.lane(cv, { pos: drawn, finish: S.finish, color: p.color }); }
    $(`[data-rider="${p.id}"]`).style.left = Math.min(1, at / S.finish) * 100 + '%';
    $(`[data-pos="${p.id}"]`).textContent = Math.round(at);
  }
}
function animateLanes() {
  S.players.forEach(p => { if (!shown.has(p.id)) shown.set(p.id, p.pos); });
  if (beat() === 2) return race();
  if (!$('[data-lane]')) return; // keep old positions, so the move is seen when the track comes back
  cancelAnimationFrame(raf);
  if (S.phase === 'pick' && S.round === 1) S.players.forEach(p => shown.set(p.id, 0));
  const moves = S.players.map(p => ({ p, from: shown.get(p.id), to: p.pos }));
  const t0 = performance.now(), ms = calm ? 0 : 1100;
  const frame = t => {
    const k = ms ? Math.min(1, Math.max(0, (t - t0) / ms)) : 1, ease = 1 - (1 - k) ** 3;
    moves.forEach(({ p, from, to }) => shown.set(p.id, k === 1 ? to : from + (to - from) * ease));
    paintLanes();
    if (k < 1) raf = requestAnimationFrame(frame);
  };
  if (document.hidden) frame(t0 + ms + 1); else frame(t0);
}

function say(text) {
  ui.callout = text;
  const el = $('[data-callout]');
  if (!el) return;
  const fresh = el.cloneNode(); fresh.className = 'track-note callout pop'; fresh.textContent = text; el.replaceWith(fresh);
}
const leader = at => { const top = Math.max(...S.players.map(at)), l = S.players.filter(p => at(p) === top); return l.length === 1 ? l[0] : null; };
// After a result, sleighs move one at a time, last place first, so every overtake gets its moment.
function race() {
  if (ui.racing) return paintLanes();
  ui.racing = true;
  const start = p => ui.starts.get(p.id) ?? p.pos;
  const movers = S.players.filter(p => start(p) !== p.pos).sort((a, b) => a.pos - b.pos || start(a) - start(b));
  const slot = Math.min(800, 3200 / movers.length), was = leader(start), now = leader(p => p.pos);
  const phase = phaseKey;
  const announce = p => {
    const passed = S.players.filter(x => x !== p && start(p) < start(x) && p.pos > x.pos).map(x => x.name), by = p.pos - start(p);
    if (p.pos >= S.finish) say(`${p.name} crosses the finish line!`);
    else if (p === now && p !== was) say(`${p.name} takes the lead!`);
    else if (passed.length) say(`${p.name} passes ${passed.length > 2 ? `${passed.length} sleighs` : names(passed)}!`);
    else say(by > 0 ? `${p.name} moves up ${by}` : `${p.name} slips back ${-by}`);
  };
  const finish = skipped => {
    S.players.forEach(p => shown.set(p.id, p.pos)); paintLanes();
    document.querySelectorAll('.moving').forEach(x => x.classList.remove('moving'));
    if (!movers.length) say('Nobody moved!');
    else if (skipped) announce(movers.at(-1));
    else if (now && now !== was && start(now) === now.pos) say(`${now.name} is in front now!`);
    ui.beatTimer = setTimeout(() => { if (phaseKey === phase) setBeat(3); }, 350);
  };
  let i = -1, t0 = 0, told = true;
  const frame = t => {
    if (!ui.racing || phaseKey !== phase) return;
    if (i < 0 || t - t0 >= slot) {
      document.querySelectorAll('.moving').forEach(x => x.classList.remove('moving'));
      i++; t0 = t; told = false;
      if (i >= movers.length || document.hidden) return finish(i < movers.length);
      Sound.effect(movers[i].pos > start(movers[i]) ? 'whoosh' : 'slip');
    }
    // A player can leave or be renamed mid-race, so look them up again each time.
    const p = S.players.find(x => x.id === movers[i].id);
    if (p) {
      const k = Math.min(1, (t - t0) / (slot * 0.6)), from = start(p);
      shown.set(p.id, k === 1 ? p.pos : from + (p.pos - from) * (1 - (1 - k) ** 3));
      paintLanes();
      $(`[data-lane="${p.id}"]`)?.closest('.lane').classList.add('moving');
      if (k > 0.55 && !told) { told = true; announce(movers[i]); }
    }
    raf = requestAnimationFrame(frame);
  };
  paintLanes();
  if (document.hidden) finish(true); else raf = requestAnimationFrame(frame);
}

// Reactions drift up everyone's screen, with the name of whoever sent them.
function float({ from, i }) {
  const box = $('#floats');
  if (!S || !REACTIONS[i] || box.children.length > 40) return;
  const el = document.createElement('div'), tag = document.createElement('span');
  el.textContent = REACTIONS[i][0]; tag.textContent = from === S.you?.id ? 'You' : byId(from).name; el.append(tag);
  el.style.left = 6 + Math.random() * 74 + '%'; el.style.setProperty('--sway', (Math.random() * 80 - 40).toFixed(0) + 'px');
  box.append(el);
  setTimeout(() => el.remove(), 2800);
}
addEventListener('resize', () => { paintStatic(); animateLanes(); });

// ---------- input ----------
app.addEventListener('click', async e => {
  const b = e.target.closest('button');
  if (!b || b.disabled) return;
  const d = b.dataset;
  if (d.animal) { ui.animal = d.animal; return render(true); }
  if (d.bet) { ui.bet = d.bet; return render(true); }
  if (d.gift) { const i = +d.gift; ui.gift = ui.gift === i ? null : i; ui.target = S.players.length === 2 ? S.players.find(p => p.id !== S.you.id).id : null; render(true); $('.targets')?.scrollIntoView({ block: 'center', behavior: calm ? 'auto' : 'smooth' }); return; }
  if (d.target) { ui.target = d.target; return render(true); }
  if (d.length) return act('settings', { length: d.length });
  if (d.apart) return act('settings', { apart: d.apart === 'true' });
  if (d.choose) { ui.cat = d.choose; return render(true); }
  if (d.pick) return act('pick', { i: +d.pick });
  if (d.vote) return choose(b, d.vote);
  if (d.react) return act('react', { i: +d.react });
  if (d.answer) return choose(b, +d.answer);
  if (d.act === 'confirm') return confirmChoice();
  if (d.act === 'lock') return act('bet', { bet: ui.bet, ...(ui.gift != null && { gift: S.you.gifts[ui.gift], target: ui.target }) });
  if (d.act === 'end' && !confirm('End the game now? Whoever is ahead wins.')) return;
  if (d.act === 'leave') { if (confirm(Net.hosting() ? 'Close the room? This ends the game for everyone.' : 'Leave the game? You lose your place.')) Net.leave(); return; }
  if (d.act === 'create') return Net.create();
  if (d.act === 'resume-room') return Net.resume();
  if (d.act === 'home') return Net.home();
  if (d.act === 'sound') return Sound.toggle();
  if (d.act === 'share') { navigator.share({ title: 'Slay Ride', text: `Join my race. The room code is ${S.room}.`, url: S.url }).catch(() => {}); return; }
  if (d.act === 'copy') return navigator.clipboard.writeText(S.url).then(() => toast('Link copied. Send it to your friends.'), () => toast(S.url));
  if (d.act) act(d.act, d.id ? { id: d.id } : {});
});
app.addEventListener('change', e => {
  if (e.target.dataset.cat === undefined) return;
  act('settings', { off: [...app.querySelectorAll('[data-cat]')].filter(x => !x.checked).map(x => x.dataset.cat) }).then(r => { if (r.error) render(true); });
});
app.addEventListener('input', e => { if (e.target.id === 'name') ui.name = e.target.value; if (e.target.id === 'code') ui.code = e.target.value; if (e.target.id === 'guess') ui.guess = e.target.value; });
app.addEventListener('toggle', e => { if (e.target.classList?.contains('menu')) ui.menu = e.target.open; }, true);
app.addEventListener('submit', async e => {
  e.preventDefault();
  if (e.target.dataset.form === 'join') {
    const r = await Net.join({ name: ui.name, animal: ui.animal });
    if (r.error) toast(r.error);
  } else if (e.target.dataset.form === 'code') {
    const code = (ui.code || '').toUpperCase().replace(/[^A-Z]/g, '');
    if (code.length !== 4) return toast('Room codes are 4 letters.');
    Net.enter(code);
  } else {
    const n = Number(String(ui.guess || '').replace(/[,\s]/g, ''));
    if (!ui.guess || !Number.isFinite(n)) return toast('Type a number, like 42.');
    act('guess', { n });
  }
});

// Keep the screen on during a game, where the browser allows it.
let awake = null;
async function keepAwake() {
  if (awake || document.hidden || !S || !S.you || !navigator.wakeLock) return;
  try { awake = await navigator.wakeLock.request('screen'); awake.addEventListener('release', () => { awake = null; }); } catch { awake = null; }
}
document.addEventListener('visibilitychange', keepAwake);
app.addEventListener('click', keepAwake);
app.addEventListener('click', e => { if (S && !e.target.closest('.sound')) { Sound.setDefault(speaker()); Sound.unlock(); } });
Sound.onChange(() => { if (S) playMusic(); });

Net.start({
  onState(state) { S = state; if (S.left !== null) localDeadline = performance.now() + S.left; render(); },
  onReact(r) { float(r); },
  onHome(info) { S = null; home = info; shown.clear(); render(); },
  onLink(problem) { const el = $('#lost'); el.textContent = problem || ''; el.hidden = !problem; },
});
