'use strict';
// Original question music and sound effects, all made on the spot by the browser. No audio files.
const Sound = (() => {
  const VOLUME = 0.9, KEY = 'slay-ride-music';
  let ctx = null, playing = null, pref = null, byDefault = false, changed = () => {};
  try { pref = JSON.parse(localStorage.getItem(KEY)); } catch { /* private mode */ }

  const hz = midi => 440 * 2 ** ((midi - 69) / 12);
  const noises = new WeakMap();
  function noise(c) {
    if (!noises.has(c)) {
      const b = c.createBuffer(1, c.sampleRate, c.sampleRate), d = b.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
      noises.set(c, b);
    }
    return noises.get(c);
  }
  // One note: a quick rise to `level`, then a fade over `len` seconds.
  function envelope(c, out, at, len, level) {
    const g = c.createGain();
    g.gain.setValueAtTime(0.0001, at);
    g.gain.exponentialRampToValueAtTime(level, at + 0.006);
    g.gain.exponentialRampToValueAtTime(0.0001, at + len);
    g.connect(out);
    return g;
  }
  function tone(c, out, at, { type = 'triangle', from, to, len, level, cutoff }) {
    const o = c.createOscillator();
    let g = envelope(c, out, at, len, level);
    o.type = type; o.frequency.setValueAtTime(from, at);
    if (to) o.frequency.exponentialRampToValueAtTime(to, at + len);
    if (cutoff) { const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = cutoff; f.Q.value = 6; f.connect(g); g = f; }
    o.connect(g); o.start(at); o.stop(at + len + 0.02);
  }
  function hiss(c, out, at, { freq, q = 1, len, level, type = 'bandpass' }) {
    const s = c.createBufferSource(), f = c.createBiquadFilter();
    s.buffer = noise(c); s.loop = true; f.type = type; f.frequency.value = freq; f.Q.value = q;
    s.connect(f); f.connect(envelope(c, out, at, len, level));
    s.start(at, Math.random() * 0.5); s.stop(at + len + 0.02);
  }

  // The question theme. It builds as time runs out: more bells, then a ticking clock and a higher key.
  const CHORDS = [[50, 53, 57, 62], [46, 50, 53, 58], [43, 46, 50, 55], [45, 49, 52, 57]]; // Dm, Bb, Gm, A
  const BASS = [0, 0, 12, 0, 0, 7, 12, 7], PLUCK = [0, -1, 2, 1, -1, 3, -1, 2, 1, -1, 3, 2, -1, 1, 2, 3];
  // `hot` is for lightning rounds and the final stretch: faster, higher and busier from the start.
  function compose(c, out, start, elapsed, total, hot) {
    const STEP = 60 / (hot ? 152 : 126) / 4; // one step = a sixteenth note
    const steps = Math.floor(total / STEP), hurry = Math.max(total * 0.7, total - 7);
    for (let i = Math.ceil(elapsed / STEP); i < steps; i++) {
      const t = i * STEP, at = start + t - elapsed, k = hot ? 0.5 + t / total / 2 : t / total, late = t >= hurry, lift = (late ? 2 : 0) + (hot ? 3 : 0);
      const chord = CHORDS[Math.floor(i / 16) % 4], s = i % 16;
      if (s % 4 === 0) tone(c, out, at, { type: 'sine', from: 140, to: 42, len: 0.2, level: 0.75 }); // kick
      if (s % 8 === 4 && k > 0.15) hiss(c, out, at, { freq: 1800, q: 0.8, len: 0.13, level: 0.6 }); // clap
      if (s % 2 === 0) { // bass
        const n = chord[0] - 12 + BASS[s / 2] + lift;
        tone(c, out, at, { type: 'sawtooth', from: hz(n), len: STEP * 1.8, level: 0.34, cutoff: 260 + 900 * k });
      }
      if (s % 4 === 2 || (k > 0.35 && s % 2 === 1)) hiss(c, out, at, { freq: 7800, q: 7, len: 0.07, level: s % 4 === 2 ? 0.8 : 0.45 }); // sleigh bells
      if (PLUCK[s] >= 0) tone(c, out, at, { from: hz(chord[PLUCK[s]] + 12 + lift), len: 0.24, level: 0.42 + 0.28 * k });
      if (k > 0.35 && s % 16 === 14) tone(c, out, at, { type: 'square', from: hz(chord[2] + 24 + lift), len: 0.14, level: 0.12 });
      if (late && s % 2 === 0) tone(c, out, at, { type: 'square', from: s % 4 ? 1250 : 1750, len: 0.045, level: 0.3 }); // tick tock
    }
  }

  function bus(c, volume) {
    const g = c.createGain(), squash = c.createDynamicsCompressor();
    g.gain.value = volume; g.connect(squash); squash.connect(c.destination);
    return g;
  }
  const wants = () => pref ?? byDefault;
  const running = () => !!ctx && ctx.state === 'running';

  function stop() {
    if (!playing) return;
    const { out } = playing; playing = null;
    out.gain.cancelScheduledValues(ctx.currentTime);
    out.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
    setTimeout(() => out.disconnect(), 250);
  }
  // Called on every update. `now` is null, or how far into the question we are, in seconds.
  function sync(key, now, total, hot) {
    if (now === null || !wants() || !running()) return stop();
    if (playing && playing.key === key) return;
    stop();
    playing = { key, out: bus(ctx, VOLUME) };
    compose(ctx, playing.out, ctx.currentTime + 0.04, now, total, hot);
  }

  const EFFECTS = {
    drumroll(c, out, t, len) {
      for (let x = 0; x < len; x += 0.052) hiss(c, out, t + x, { freq: 420, q: 0.7, len: 0.075, level: 0.25 + 0.7 * (x / len) });
      hiss(c, out, t + len, { freq: 5200, q: 0.4, len: 0.9, level: 0.7 }); // cymbal
    },
    whoosh(c, out, t) { tone(c, out, t, { type: 'sine', from: 330, to: 880, len: 0.3, level: 0.3 }); hiss(c, out, t, { freq: 7800, q: 7, len: 0.12, level: 0.8 }); },
    slip(c, out, t) { tone(c, out, t, { type: 'triangle', from: 520, to: 150, len: 0.42, level: 0.35 }); },
    surprise(c, out, t) {
      [62, 65, 68, 71, 74, 77].forEach((n, i) => tone(c, out, t + i * 0.07, { from: hz(n), len: 0.2, level: 0.35 }));
      [62, 68, 74, 80].forEach(n => tone(c, out, t + 0.48, { type: 'sawtooth', from: hz(n), len: 0.9, level: 0.16, cutoff: 2400 }));
    },
    stretch(c, out, t) { // a siren of bells: this is it
      [0, 0.32, 0.64].forEach(x => { tone(c, out, t + x, { type: 'sawtooth', from: hz(50), len: 0.3, level: 0.4, cutoff: 900 }); tone(c, out, t + x, { from: hz(74), len: 0.28, level: 0.35 }); tone(c, out, t + x, { from: hz(81), len: 0.28, level: 0.25 }); });
    },
    win(c, out, t) { [62, 62, 62, 66, 69, 66, 69, 74].forEach((n, i) => { const x = t + [0, 0.12, 0.24, 0.36, 0.54, 0.72, 0.84, 0.96][i]; tone(c, out, x, { from: hz(n + 12), len: i === 7 ? 1.3 : 0.2, level: 0.35 }); tone(c, out, x, { type: 'sawtooth', from: hz(n), len: i === 7 ? 1.3 : 0.2, level: 0.18, cutoff: 1400 }); }); },
    right(c, out, t) { [62, 66, 69, 74].forEach((n, i) => tone(c, out, t + i * 0.08, { from: hz(n + 12), len: 0.45, level: 0.3 })); },
    wrong(c, out, t) { [57, 53, 50].forEach((n, i) => tone(c, out, t + i * 0.14, { type: 'sawtooth', from: hz(n), len: 0.34, level: 0.25, cutoff: 700 })); },
    gong(c, out, t) { [50, 57, 62].forEach(n => tone(c, out, t, { from: hz(n), len: 1.1, level: 0.25 })); },
    hit(c, out, t) { // a whistle in, then the splat
      tone(c, out, t, { type: 'sine', from: 1500, to: 260, len: 0.38, level: 0.3 });
      tone(c, out, t + 0.38, { type: 'sine', from: 170, to: 34, len: 0.5, level: 0.9 });
      hiss(c, out, t + 0.38, { freq: 900, q: 0.5, len: 0.4, level: 0.8, type: 'lowpass' });
    },
    mischief(c, out, t) { [0, 1, 2, 3, 4].forEach(i => hiss(c, out, t + i * 0.09, { freq: 7800, q: 7, len: 0.09, level: 1 })); tone(c, out, t, { type: 'sawtooth', from: 90, to: 200, len: 0.5, level: 0.25, cutoff: 600 }); },
  };
  function effect(name, len = 1) {
    if (!wants() || !running()) return;
    const out = bus(ctx, 1.1);
    EFFECTS[name](ctx, out, ctx.currentTime + 0.02, len);
    setTimeout(() => out.disconnect(), 2500 + len * 1000);
  }

  // Browsers only allow sound after a tap, so every tap tries this.
  function unlock() {
    if (!wants() || running()) return;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    try {
      if (navigator.audioSession) navigator.audioSession.type = 'playback'; // iPhones: play even with the silent switch on
      ctx = ctx || new Ctx();
      ctx.onstatechange = () => changed();
      ctx.resume().then(() => changed(), () => {});
    } catch { /* no sound on this device */ }
  }
  function toggle() {
    const on = !(wants() && running());
    pref = on;
    try { localStorage.setItem(KEY, JSON.stringify(on)); } catch { /* private mode */ }
    if (on) unlock();
    else { stop(); if (ctx) ctx.suspend().catch(() => {}); if (navigator.audioSession) navigator.audioSession.type = 'auto'; }
    changed();
  }
  return { sync, effect, unlock, toggle, compose, bus, EFFECTS, VOLUME, audible: () => wants() && running(), setDefault: v => { byDefault = v; }, onChange: f => { changed = f; } };
})();
