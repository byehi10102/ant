// Small WebAudio cue set: notification blips for events and a soft wind bed.
// Created lazily after the first user gesture (browser autoplay policy).
export class Audio2 {
  constructor() { this.ctx = null; this.muted = false; this.wind = null; }

  ensure() {
    if (this.ctx) return this.ctx;
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return null;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = 0.25;
    this.master.connect(this.ctx.destination);
    return this.ctx;
  }

  tone(freq, dur = 0.12, type = 'sine', vol = 0.3, when = 0) {
    if (this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;
    const t0 = ctx.currentTime + when;
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type; o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(0.0001, t0);
    g.gain.exponentialRampToValueAtTime(vol, t0 + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
    o.connect(g); g.connect(this.master);
    o.start(t0); o.stop(t0 + dur + 0.02);
  }

  cue(level) {
    if (level === 'danger') { this.tone(220, 0.25, 'sawtooth', 0.15); this.tone(165, 0.3, 'sawtooth', 0.15, 0.18); }
    else if (level === 'warn') this.tone(440, 0.15, 'triangle', 0.2);
    else if (level === 'good') { this.tone(660, 0.1, 'sine', 0.2); this.tone(880, 0.14, 'sine', 0.18, 0.09); }
  }

  startWind() {
    if (this.wind || this.muted) return;
    const ctx = this.ensure();
    if (!ctx) return;
    const len = ctx.sampleRate * 2;
    const buf = ctx.createBuffer(1, len, ctx.sampleRate);
    const d = buf.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { last = (last + (Math.random() * 2 - 1) * 0.02) * 0.995; d[i] = last * 8; }
    const src = ctx.createBufferSource();
    src.buffer = buf; src.loop = true;
    const g = ctx.createGain(); g.gain.value = 0.12;
    src.connect(g); g.connect(this.master);
    src.start();
    this.wind = src;
  }

  setMuted(m) {
    this.muted = m;
    if (this.master) this.master.gain.value = m ? 0 : 0.25;
  }
}
