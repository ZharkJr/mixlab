// Shared helpers: storage, beatgrids, analysis, rekordbox XML, keys, demo tracks.
export const $ = id => document.getElementById(id);
export const mod = (n, m) => ((n % m) + m) % m;
export const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
export const fmtT = s => { s = Math.max(0, s || 0); return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0'); };
export const DESK = !!(window.mixlab && window.mixlab.desktop);
export const norm = s => String(s || '').normalize('NFC').toLowerCase().trim();
export const stripExt = s => s.replace(/\.[^.]+$/, '');
export const dayKey = (ts = Date.now()) => { const d = new Date(ts); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
export const store = {
  get(k, d) { try { const v = localStorage.getItem('mixlab.' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem('mixlab.' + k, JSON.stringify(v)); } catch (e) {} }
};
export const LV = {
  guided: {name: 'Guided', grid: true, wave: true, meter: true, bpmB: true, xp: 1},
  club: {name: 'Club', grid: false, wave: true, meter: false, bpmB: true, xp: 1.5},
  ears: {name: 'Ears only', grid: false, wave: false, meter: false, bpmB: false, xp: 2}
};
export const STEP = {6: 0.02, 10: 0.05, 16: 0.05};

/* ---------- beatgrids ---------- */
export function mkGrid(tempos, src) {
  const t = tempos.filter(x => x.bpm > 0 && isFinite(x.t)).sort((a, b) => a.t - b.t);
  if (!t.length) return null;
  const m = []; let b = 0;
  t.forEach((x, i) => { if (i) b += Math.round((x.t - t[i - 1].t) * t[i - 1].bpm / 60); m.push({t: x.t, bpm: x.bpm, b}); });
  return {m, bat: t[0].bat || 1, src};
}
function seg(g, sec) { let m = g.m[0]; for (const x of g.m) { if (x.t <= sec) m = x; else break; } return m; }
export const beatAt = (g, sec) => { const m = seg(g, sec); return m.b + (sec - m.t) * m.bpm / 60; };
export const bpmAt = (g, sec) => seg(g, sec).bpm;
export function secAt(g, beat) { let m = g.m[0]; for (const x of g.m) { if (x.b <= beat) m = x; else break; } return m.t + (beat - m.b) * 60 / m.bpm; }
export const isDown = (g, k) => mod(k + g.bat - 1, 4) === 0;
export function nextDown(g, sec) { let k = Math.ceil(beatAt(g, sec) - 1e-6); while (!isDown(g, k)) k++; return secAt(g, k); }
// Signed phase difference of b against a in ms, plus how many beats b's bar is off a's bar.
export function phase(gA, posA, rateA, gB, posB) {
  const bA = beatAt(gA, posA), bB = beatAt(gB, posB), eA = bpmAt(gA, posA) * rateA;
  let d = bB - bA; d -= Math.round(d);
  return {ms: d * 60000 / eA, bar: mod(Math.round((bB + gB.bat - 1) - (bA + gA.bat - 1)), 4)};
}

/* ---------- keys (Camelot wheel) ---------- */
const PC = {c: 0, 'c#': 1, db: 1, d: 2, 'd#': 3, eb: 3, e: 4, fb: 4, 'e#': 5, f: 5, 'f#': 6, gb: 6, g: 7, 'g#': 8, ab: 8, a: 9, 'a#': 10, bb: 10, b: 11, cb: 11};
const MINOR = {8: 1, 3: 2, 10: 3, 5: 4, 0: 5, 7: 6, 2: 7, 9: 8, 4: 9, 11: 10, 6: 11, 1: 12};
const MAJOR = {11: 1, 6: 2, 1: 3, 8: 4, 3: 5, 10: 6, 5: 7, 0: 8, 7: 9, 2: 10, 9: 11, 4: 12};
export function camelot(k) {
  const s = String(k || '').trim().replace(/♯/g, '#').replace(/♭/g, 'b');
  let m = s.match(/^(\d{1,2})\s*([ABab])$/);
  if (m && +m[1] >= 1 && +m[1] <= 12) return {n: +m[1], l: m[2].toUpperCase()};
  m = s.match(/^([A-Ga-g])([#b]?)\s*(m|min|minor)?$/);
  if (!m) return null;
  const pc = PC[(m[1] + m[2]).toLowerCase()]; if (pc == null) return null;
  return m[3] ? {n: MINOR[pc], l: 'A'} : {n: MAJOR[pc], l: 'B'};
}
export const camelotStr = k => { const c = camelot(k); return c ? c.n + c.l : ''; };
export function keyCompat(a, b) {
  const x = camelot(a), y = camelot(b);
  if (!x || !y) return null;
  if (x.n === y.n && x.l === y.l) return 'same key';
  if (x.n === y.n) return 'relative key';
  if (x.l === y.l && (mod(x.n - y.n, 12) === 1 || mod(y.n - x.n, 12) === 1)) return 'neighbour key';
  return 'clash';
}

/* ---------- analysis ---------- */
export function analyse(buf) {
  const r = 100, n = Math.ceil(buf.duration * r), pk = new Float32Array(n), lo = new Float32Array(n), step = buf.sampleRate / r;
  const L = buf.getChannelData(0), R = buf.numberOfChannels > 1 ? buf.getChannelData(1) : L;
  const a = 1 - Math.exp(-2 * Math.PI * 160 / buf.sampleRate);
  let y = 0, top = 1e-6;
  for (let i = 0; i < n; i++) {
    const s0 = Math.floor(i * step), s1 = Math.min(L.length, Math.floor((i + 1) * step));
    let mx = 0, ml = 0;
    for (let j = s0; j < s1; j++) { const v = (L[j] + R[j]) * 0.5; y += a * (v - y); const av = v < 0 ? -v : v, ay = y < 0 ? -y : y; if (av > mx) mx = av; if (ay > ml) ml = ay; }
    pk[i] = mx; lo[i] = ml; if (mx > top) top = mx;
  }
  for (let i = 0; i < n; i++) { pk[i] /= top; lo[i] = Math.min(1, lo[i] / top * 1.25); }
  return {pk, lo};
}
export async function detectGrid(buf) {
  const sr = 11025, len = Math.min(60, buf.duration * 0.8), off = Math.max(0, Math.min(buf.duration * 0.3, buf.duration - len));
  const oc = new OfflineAudioContext(1, Math.ceil(len * sr), sr);
  const s = oc.createBufferSource(), f = oc.createBiquadFilter();
  s.buffer = buf; f.type = 'lowpass'; f.frequency.value = 200;
  s.connect(f).connect(oc.destination); s.start(0, off, len);
  const x = (await oc.startRendering()).getChannelData(0);
  const hop = 110, fps = sr / hop, N = Math.floor(x.length / hop);
  const en = new Float32Array(N), on = new Float32Array(N);
  for (let i = 0; i < N; i++) { let e = 0; for (let j = 0; j < hop; j++) { const v = x[i * hop + j]; e += v * v; } en[i] = Math.sqrt(e / hop); }
  for (let i = 1; i < N; i++) on[i] = Math.max(0, en[i] - en[i - 1]);
  const comb = bpm => {
    const P = fps * 60 / bpm; let best = 0, bp = 0;
    for (let ph = 0; ph < P; ph += 0.5) {
      let sum = 0, n = 0;
      for (let t = ph; t < N - 1; t += P) { const i = t | 0, fr = t - i; sum += on[i] * (1 - fr) + on[i + 1] * fr; n++; }
      sum /= n; if (sum > best) { best = sum; bp = ph; }
    }
    return [best, bp];
  };
  let bpm = 120, bs = -1;
  for (let b = 78; b <= 185; b += 0.1) { const w = Math.exp(-0.5 * (Math.log2(b / 125) / 0.6) ** 2), sc = comb(b)[0] * w; if (sc > bs) { bs = sc; bpm = b; } }
  let fine = bpm, fs = -1;
  for (let b = bpm - 0.15; b <= bpm + 0.15; b += 0.01) { const sc = comb(b)[0]; if (sc > fs) { fs = sc; fine = b; } }
  if (Math.abs(fine - Math.round(fine)) < 0.06) fine = Math.round(fine);
  const t0 = off + comb(fine)[1] / fps, per = 60 / fine;
  return mkGrid([{t: t0 - Math.floor(t0 / per) * per, bpm: fine, bat: 1}], 'est');
}

/* ---------- rekordbox XML ---------- */
export function locToPath(loc) {
  let p = String(loc || '').replace(/^file:\/\/localhost/i, '').replace(/^file:\/\//i, '');
  try { p = decodeURIComponent(p); } catch (e) {}
  if (/^\/[A-Za-z]:\//.test(p)) p = p.slice(1);
  return p;
}
export function parseCollection(text) {
  const doc = new DOMParser().parseFromString(text, 'application/xml');
  if (doc.querySelector('parsererror')) throw new Error('bad xml');
  const tracks = doc.querySelectorAll('COLLECTION > TRACK');
  if (!tracks.length) throw new Error('no tracks');
  const byId = new Map(), byFile = new Map(), byLoc = new Map();
  for (const t of tracks) {
    const a = k => t.getAttribute(k);
    const path = locToPath(a('Location'));
    const info = {
      rbId: a('TrackID'), name: a('Name') || stripExt(path.split(/[\\/]/).pop() || ''), artist: a('Artist') || '', key: a('Tonality') || '',
      avg: +a('AverageBpm') || 0, dur: +a('TotalTime') || 0, path, loc: a('Location'),
      grid: mkGrid([...t.getElementsByTagName('TEMPO')].map(x => ({t: +x.getAttribute('Inizio'), bpm: +x.getAttribute('Bpm'), bat: +x.getAttribute('Battito') || 1})), 'rb'),
      cues: [...t.getElementsByTagName('POSITION_MARK')].map(x => ({type: +x.getAttribute('Type'), start: +x.getAttribute('Start'), num: +x.getAttribute('Num')}))
    };
    byId.set(info.rbId, info); byLoc.set(info.loc, info);
    const base = norm(path.split(/[\\/]/).pop());
    if (base) byFile.set(base, info);
  }
  const lists = [];
  const walk = (node, depth) => {
    for (const ch of node.children) {
      if (ch.tagName !== 'NODE') continue;
      if (ch.getAttribute('Type') === '0') { lists.push({folder: true, name: ch.getAttribute('Name'), depth}); walk(ch, depth + 1); }
      else {
        const kt = ch.getAttribute('KeyType');
        const ids = [...ch.getElementsByTagName('TRACK')].map(x => { const k = x.getAttribute('Key'); return kt === '1' ? (byLoc.get(k) || {}).rbId : k; }).filter(Boolean);
        lists.push({name: ch.getAttribute('Name'), depth, ids});
      }
    }
  };
  const root = doc.querySelector('PLAYLISTS > NODE');
  if (root) walk(root, 0);
  return {byId, byFile, lists, count: tracks.length};
}

/* ---------- demo tracks, synthesised straight into sample arrays ---------- */
export function renderDemo(bpm, first, bars, style, sr) {
  const spb = 60 / bpm, len = Math.ceil((first + bars * 4 * spb + 1) * sr), x = new Float32Array(len);
  let seed = 7; const rnd = () => (seed = seed * 16807 % 2147483647) / 1073741823.5 - 1;
  const shot = (dur, fn) => { const n = Math.floor(dur * sr), o = new Float32Array(n); for (let i = 0; i < n; i++) o[i] = fn(i / sr); return o; };
  const kickOf = (f0, f1, d) => { let ph = 0; return shot(d, t => { ph += 2 * Math.PI * (f1 + (f0 - f1) * Math.exp(-t * 28)) / sr; return Math.sin(ph) * Math.exp(-t * 4.6 / d); }); };
  const hp = (src, a) => { let py = 0, px = 0; return src.map(v => { const y = a * (py + v - px); px = v; py = y; return y; }); };
  const nz = (d, tau) => shot(d, t => rnd() * Math.exp(-t / tau));
  const S = {K: kickOf(140, 46, 0.42), k: kickOf(190, 58, 0.26), H: hp(nz(0.05, 0.012), 0.6).map(v => v * 0.35), O: hp(nz(0.22, 0.06), 0.6).map(v => v * 0.22), S: hp(nz(0.04, 0.008), 0.75).map(v => v * 0.2),
    C: shot(0.2, t => rnd() * (t < 0.035 ? (t % 0.012 < 0.006 ? 0.6 : 0.2) : 0.45 * Math.exp(-(t - 0.035) / 0.05)))};
  const bassOf = f => { let ph = 0, y = 0; return shot(0.19, t => { ph = (ph + f / sr) % 1; y += 0.04 * ((2 * ph - 1) - y); return y * Math.min(1, t / 0.004) * Math.exp(-t / 0.06) * 1.4; }); };
  const notes = style ? [55, 55, 43.65, 49] : [55, 55, 49, 41.2], bass = {};
  const add = (smp, t) => { const i0 = Math.round(t * sr); for (let i = 0; i < smp.length && i0 + i < len; i++) x[i0 + i] += smp[i]; };
  for (let s = 0; s < bars * 16; s++) {
    const t = first + s * spb / 4, st = s % 16, bar = Math.floor(s / 16), f = notes[bar % 4];
    const B = () => add(bass[f] || (bass[f] = bassOf(f)), t);
    if (st % 4 === 0) add(style ? S.K : S.k, t);
    if (style) { if (st === 4 || st === 12) add(S.C, t); if (st % 4 === 2) { add(S.H, t); if (bar >= 4) B(); } }
    else { if (st % 2 === 1) add(S.S, t); if (st % 4 === 2) add(S.O, t); if ([3, 6, 11, 14].includes(st) && bar >= 4) B(); }
  }
  let top = 0; for (let i = 0; i < len; i++) top = Math.max(top, Math.abs(x[i]));
  for (let i = 0; i < len; i++) x[i] *= 0.8 / top;
  const buf = new AudioBuffer({length: len, sampleRate: sr, numberOfChannels: 1});
  buf.copyToChannel(x, 0);
  return buf;
}
