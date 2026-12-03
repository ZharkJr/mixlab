// Mixlab deck player. Runs on the audio thread.
// Plays one track with variable tempo. With Master Tempo (key lock) on it time-stretches
// with WSOLA so pitch stays put; with it off it resamples like vinyl.
// Position is reported back to the main thread so beat/phase maths stays exact.
class MixlabDeck extends AudioWorkletProcessor {
  constructor() {
    super();
    this.L = null; this.R = null; this.len = 0;
    this.pos = 0; this.rate = 1; this.playing = false; this.startAt = 0; this.kl = true;
    this.N = 2 * Math.round(0.023 * sampleRate); // ~46 ms frames
    this.H = this.N / 2;                          // 50% overlap
    this.D = Math.round(0.006 * sampleRate);      // ±6 ms similarity search
    this.win = new Float32Array(this.N);
    for (let i = 0; i < this.N; i++) this.win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / this.N);
    this.olaL = new Float32Array(this.N); this.olaR = new Float32Array(this.N);
    this.rdL = new Float32Array(this.H); this.rdR = new Float32Array(this.H);
    this.ri = this.H; this.prev = 0; this.fresh = true; this.tick = 0;
    this.port.onmessage = e => this.msg(e.data);
  }
  msg(m) {
    switch (m.cmd) {
      case 'load': this.L = m.L; this.R = m.R || m.L; this.len = this.L.length; this.pos = (m.pos || 0) * sampleRate; this.playing = false; this.reset(); this.report(); break;
      case 'play': this.playing = true; this.startAt = m.at; this.reset(); break;
      case 'stop': this.playing = false; this.report(); break;
      case 'seek': this.pos = Math.max(0, m.pos * sampleRate); this.reset(); this.report(); break;
      case 'rate': this.rate = m.rate; break;
      case 'kl': this.kl = !!m.on; this.reset(); break;
    }
  }
  reset() { this.olaL.fill(0); this.olaR.fill(0); this.ri = this.H; this.fresh = true; }
  report() {
    const t = Math.max(currentTime + 128 / sampleRate, this.playing ? this.startAt : 0);
    this.port.postMessage({pos: this.pos / sampleRate, t, playing: this.playing});
  }
  frame() {
    const N = this.N, H = this.H, L = this.L, R = this.R, len = this.len;
    let s = Math.round(this.pos);
    if (!this.fresh) {
      const tgt = this.prev + H;
      let best = -Infinity, bd = 0;
      for (let d = -this.D; d <= this.D; d += 2) {
        const c = s + d; let xy = 0, yy = 1e-9;
        for (let k = 0; k < H; k += 4) {
          const ci = c + k, ti = tgt + k;
          if (ci < 0 || ci >= len || ti < 0 || ti >= len) continue;
          const y = L[ci] + R[ci], x = L[ti] + R[ti];
          xy += x * y; yy += y * y;
        }
        const sc = xy / Math.sqrt(yy);
        if (sc > best) { best = sc; bd = d; }
      }
      s += bd;
    }
    this.fresh = false; this.prev = s;
    const w = this.win, oL = this.olaL, oR = this.olaR;
    for (let k = 0; k < N; k++) { const i = s + k; if (i < 0 || i >= len) continue; oL[k] += L[i] * w[k]; oR[k] += R[i] * w[k]; }
    this.rdL.set(oL.subarray(0, H)); this.rdR.set(oR.subarray(0, H));
    oL.copyWithin(0, H); oR.copyWithin(0, H); oL.fill(0, N - H); oR.fill(0, N - H);
    this.ri = 0;
  }
  interp(a, p) { const i = Math.floor(p); if (i < 0 || i + 1 >= this.len) return 0; return a[i] + (a[i + 1] - a[i]) * (p - i); }
  process(inputs, outputs) {
    const out = outputs[0], oL = out[0], oR = out[1] || out[0], n = oL.length;
    if (!this.L) { oL.fill(0); if (oR !== oL) oR.fill(0); return true; }
    for (let j = 0; j < n; j++) {
      if (!this.playing || currentTime + j / sampleRate < this.startAt) { oL[j] = 0; oR[j] = 0; continue; }
      if (this.pos >= this.len) {
        oL[j] = 0; oR[j] = 0; this.playing = false;
        this.port.postMessage({ended: true, pos: this.len / sampleRate, t: currentTime, playing: false});
        continue;
      }
      if (this.kl) {
        if (this.ri >= this.H) this.frame();
        oL[j] = this.rdL[this.ri]; oR[j] = this.rdR[this.ri]; this.ri++;
      } else {
        oL[j] = this.interp(this.L, this.pos); oR[j] = this.interp(this.R, this.pos);
      }
      this.pos += this.rate;
    }
    if (this.playing && ++this.tick % 3 === 0) this.report();
    return true;
  }
}
registerProcessor('mixlab-deck', MixlabDeck);
