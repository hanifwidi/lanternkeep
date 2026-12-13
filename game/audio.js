// audio.js — procedural WebAudio feedback: no audio files, just
// oscillators and noise shaped per event. Muted until the first
// user gesture creates the context; a mute toggle lives in the UI.

let ctx = null;
let muted = false;

export function setMuted(m) { muted = m; }
export function isMuted() { return muted; }

function ac() {
  if (muted) return null;
  if (!ctx) {
    try { ctx = new (window.AudioContext || window.webkitAudioContext)(); } catch { return null; }
  }
  if (ctx.state === 'suspended') ctx.resume();
  return ctx;
}

function tone(freq, dur, type, gain, slideTo) {
  const c = ac(); if (!c) return;
  const t = c.currentTime;
  const osc = c.createOscillator();
  const g = c.createGain();
  osc.type = type || 'sine';
  osc.frequency.setValueAtTime(freq, t);
  if (slideTo) osc.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
  g.gain.setValueAtTime(gain || 0.12, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  osc.connect(g).connect(c.destination);
  osc.start(t); osc.stop(t + dur + 0.02);
}

function noise(dur, gain, filterFreq) {
  const c = ac(); if (!c) return;
  const t = c.currentTime;
  const len = Math.floor(c.sampleRate * dur);
  const buf = c.createBuffer(1, len, c.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
  const src = c.createBufferSource(); src.buffer = buf;
  const f = c.createBiquadFilter(); f.type = 'lowpass'; f.frequency.value = filterFreq || 800;
  const g = c.createGain();
  g.gain.setValueAtTime(gain || 0.15, t);
  g.gain.exponentialRampToValueAtTime(0.001, t + dur);
  src.connect(f).connect(g).connect(c.destination);
  src.start(t);
}

export function playSound(kind) {
  switch (kind) {
    case 'select': tone(660, 0.06, 'sine', 0.06); break;
    case 'move': tone(320, 0.05, 'triangle', 0.05, 380); break;
    case 'hit': noise(0.12, 0.2, 500); tone(140, 0.12, 'square', 0.08, 70); break;
    case 'miss': noise(0.15, 0.08, 2400); break;
    case 'death': tone(220, 0.3, 'sawtooth', 0.08, 55); break;
    case 'drown': noise(0.4, 0.15, 600); tone(300, 0.35, 'sine', 0.08, 60); break;
    case 'nova': noise(0.5, 0.25, 900); tone(90, 0.5, 'sine', 0.18, 40); break;
    case 'heal': tone(523, 0.15, 'sine', 0.08); setTimeout(() => tone(784, 0.2, 'sine', 0.08), 90); break;
    case 'shove': noise(0.1, 0.15, 700); tone(180, 0.1, 'square', 0.07, 90); break;
    case 'spawn': tone(196, 0.15, 'triangle', 0.07, 147); break;
    case 'turn': tone(440, 0.08, 'sine', 0.06); break;
    case 'victory': [523, 659, 784, 1047].forEach((f, i) => setTimeout(() => tone(f, 0.25, 'sine', 0.1), i * 120)); break;
    case 'defeat': [392, 330, 262, 196].forEach((f, i) => setTimeout(() => tone(f, 0.3, 'sine', 0.1), i * 140)); break;
    case 'error': tone(160, 0.1, 'square', 0.05); break;
  }
}
