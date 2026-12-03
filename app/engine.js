// Audio engine: two decks (time-stretching worklets), a 2-channel DJ mixer with 3-band EQ,
// crossfader, headphone cue routing and a master recorder.
import {clamp, store, STEP, bpmAt} from './core.js';

const mk = (k, col) => ({k, col, entry: null, node: null, loaded: false, dur: 0, playing: false, pos: 0, rep: {pos: 0, t: 0},
  pitch: 0, bend: 0, range: 10, kl: true, cue: 0, vol: 0.85, eq: {hi: 0, mid: 0, low: 0}, lockTempo: false});
export const decks = {A: mk('A', '#4cc2ff'), B: mk('B', '#ff5c8a')};
export const E = {ac: null, xf: 0.5, split: store.get('split', false), cue4: store.get('cue4', true), hooks: {ui() {}, ended() {}}};
let decoder = null, meterBuf = null;

export const xfGain = (k, x = E.xf) => Math.min(1, (k === 'A' ? Math.cos(x * Math.PI / 2) : Math.sin(x * Math.PI / 2)) * Math.SQRT2);
export const volGain = v => v * v * 1.15;
export const audible = d => d.playing ? volGain(d.vol) * xfGain(d.k) : 0;
const eqDb = v => v <= -0.98 ? -60 : v < 0 ? v * 26 : v * 6;

export async function initEngine() {
  const ac = E.ac = new (window.AudioContext || window.webkitAudioContext)({latencyHint: 'interactive'});
  await ac.audioWorklet.addModule('deck-worklet.js');
  E.mBus = ac.createGain(); E.cBus = ac.createGain(); E.comp = ac.createDynamicsCompressor();
  E.comp.threshold.value = -6; E.comp.ratio.value = 4;
  E.recDest = ac.createMediaStreamDestination();
  meterBuf = new Float32Array(512);
  for (const d of Object.values(decks)) {
    d.node = new AudioWorkletNode(ac, 'mixlab-deck', {numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [2]});
    d.node.port.onmessage = e => onReport(d, e.data);
    d.eqL = ac.createBiquadFilter(); d.eqL.type = 'lowshelf'; d.eqL.frequency.value = 180;
    d.eqM = ac.createBiquadFilter(); d.eqM.type = 'peaking'; d.eqM.frequency.value = 1000; d.eqM.Q.value = 0.6;
    d.eqH = ac.createBiquadFilter(); d.eqH.type = 'highshelf'; d.eqH.frequency.value = 5000;
    d.ch = ac.createGain(); d.an = ac.createAnalyser(); d.an.fftSize = 512;
    d.mst = ac.createGain(); d.pan = ac.createStereoPanner(); d.cueG = ac.createGain(); d.cuePan = ac.createStereoPanner();
    d.node.connect(d.eqL).connect(d.eqM).connect(d.eqH).connect(d.ch).connect(d.mst).connect(d.pan).connect(E.mBus);
    d.ch.connect(d.an);
    d.eqH.connect(d.cueG).connect(d.cuePan).connect(E.cBus);
    setVol(d, d.vol);
  }
  decoder = new OfflineAudioContext(2, 1, ac.sampleRate);
  const sink = store.get('out', '');
  if (sink && ac.setSinkId) { try { await ac.setSinkId(sink === 'default' ? '' : sink); } catch (e) {} }
  route();
}
export const decode = data => decoder.decodeAudioData(data);
export const resume = () => { if (E.ac && E.ac.state !== 'running') E.ac.resume().catch(() => {}); };

/* ---------- routing ---------- */
export const maxChannels = () => E.ac ? E.ac.destination.maxChannelCount : 2;
export function route() {
  const ac = E.ac; if (!ac) return;
  try { E.mBus.disconnect(); E.cBus.disconnect(); E.comp.disconnect(); if (E.merger) E.merger.disconnect(); } catch (e) {}
  const four = E.cue4 && maxChannels() >= 4;
  E.mBus.connect(E.comp); E.comp.connect(E.recDest);
  if (four) {
    ac.destination.channelCount = 4; ac.destination.channelCountMode = 'explicit'; ac.destination.channelInterpretation = 'discrete';
    E.merger = ac.createChannelMerger(4);
    const sm = ac.createChannelSplitter(2), sc = ac.createChannelSplitter(2);
    E.comp.connect(sm); E.cBus.connect(sc);
    sm.connect(E.merger, 0, 0); sm.connect(E.merger, 1, 1); sc.connect(E.merger, 0, 2); sc.connect(E.merger, 1, 3);
    E.merger.connect(ac.destination);
  } else {
    ac.destination.channelCount = 2; ac.destination.channelInterpretation = 'speakers';
    E.comp.connect(ac.destination);
  }
  mix();
}
export function mix() {
  if (!E.ac) return;
  const t = E.ac.currentTime, four = E.cue4 && maxChannels() >= 4, sp = E.split;
  for (const d of Object.values(decks)) {
    d.mst.gain.setTargetAtTime(xfGain(d.k), t, 0.01);
    d.pan.pan.setTargetAtTime(!four && sp ? (d.k === 'A' ? -1 : 1) : 0, t, 0.02);
    d.cueG.gain.setTargetAtTime(four && (d.k === 'B' || sp) ? 1 : 0, t, 0.02);
    d.cuePan.pan.value = sp ? (d.k === 'A' ? -1 : 1) : 0;
  }
}
export function setXf(x) { E.xf = clamp(x, 0, 1); mix(); }
export function setSplit(v) { E.split = v; store.set('split', v); mix(); }
export function setCue4(v) { E.cue4 = v; store.set('cue4', v); route(); }
export async function setOutput(id) {
  store.set('out', id);
  if (!E.ac || !E.ac.setSinkId) return false;
  try { await E.ac.setSinkId(id === 'default' ? '' : id); } catch (e) { return false; }
  route(); return true;
}

/* ---------- mixer ---------- */
export function setVol(d, v) { d.vol = clamp(v, 0, 1); if (d.ch) d.ch.gain.setTargetAtTime(volGain(d.vol), E.ac.currentTime, 0.01); }
export function setEq(d, band, v) {
  d.eq[band] = clamp(v, -1, 1);
  const f = band === 'low' ? d.eqL : band === 'mid' ? d.eqM : d.eqH;
  if (f) f.gain.setTargetAtTime(eqDb(d.eq[band]), E.ac.currentTime, 0.01);
}
export function meter(d) {
  if (!d.an) return 0;
  d.an.getFloatTimeDomainData(meterBuf); let m = 0;
  for (let i = 0; i < meterBuf.length; i++) { const v = Math.abs(meterBuf[i]); if (v > m) m = v; }
  return m;
}

/* ---------- transport ---------- */
export const rate = d => (1 + d.pitch / 100) * (1 + d.bend);
export const livePos = d => d.playing && E.ac ? d.rep.pos + Math.max(0, E.ac.currentTime - d.rep.t) * rate(d) : d.pos;
export const effBpm = d => d.entry && d.entry.grid ? bpmAt(d.entry.grid, livePos(d)) * (1 + d.pitch / 100) : 0;
function onReport(d, m) {
  if (m.ended) { d.playing = false; d.pos = d.dur; E.hooks.ended(d); E.hooks.ui(); return; }
  if (d.playing && m.playing) d.rep = {pos: m.pos, t: m.t};
  else if (!d.playing && !m.playing) d.pos = m.pos;
}
const post = (d, m, tr) => d.node && d.node.port.postMessage(m, tr || []);
function rebase(d) { if (d.playing) d.rep = {pos: livePos(d), t: Math.max(E.ac.currentTime, d.rep.t)}; }
function sendRate(d) { post(d, {cmd: 'rate', rate: rate(d)}); }
export function loadDeck(d, entry, buf) {
  stopDeck(d);
  const L = buf.getChannelData(0).slice(), R = buf.numberOfChannels > 1 ? buf.getChannelData(1).slice() : null;
  post(d, {cmd: 'load', L, R, pos: 0}, R ? [L.buffer, R.buffer] : [L.buffer]);
  d.entry = entry; d.loaded = true; d.dur = buf.duration; d.pos = 0; d.rep = {pos: 0, t: 0}; d.bend = 0;
  sendRate(d); post(d, {cmd: 'kl', on: d.kl});
}
export function seekDeck(d, sec) {
  d.pos = clamp(sec, 0, d.dur || 0); d.rep = {pos: d.pos, t: E.ac.currentTime};
  post(d, {cmd: 'seek', pos: d.pos});
}
export function playDeck(d) {
  if (!d.loaded || d.playing || d.pos >= d.dur - 0.05) return;
  resume();
  const t0 = E.ac.currentTime + 0.03;
  d.rep = {pos: d.pos, t: t0}; d.playing = true;
  post(d, {cmd: 'play', at: t0}); E.hooks.ui();
}
export function stopDeck(d) {
  if (!d.playing) return;
  d.pos = livePos(d); d.playing = false;
  post(d, {cmd: 'stop'}); E.hooks.ui();
}
export function setBend(d, v) { rebase(d); d.bend = v; sendRate(d); }
export function setPitch(d, v) {
  const st = STEP[d.range];
  rebase(d); d.pitch = clamp(Math.round(v / st) * st, -d.range, d.range); sendRate(d);
}
export function setRange(d, r) { d.range = r; setPitch(d, d.pitch); }
export function setKeylock(d, on) { d.kl = on; post(d, {cmd: 'kl', on}); }

/* ---------- recorder ---------- */
let rec = null, chunks = [];
export function startRec() {
  chunks = [];
  const types = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
  const type = types.find(t => window.MediaRecorder && MediaRecorder.isTypeSupported(t));
  if (!type) return false;
  rec = new MediaRecorder(E.recDest.stream, {mimeType: type, audioBitsPerSecond: 160000});
  rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
  rec.start(1000); return true;
}
export function stopRec() {
  return new Promise(res => {
    if (!rec) return res(null);
    rec.onstop = () => { const b = new Blob(chunks, {type: rec.mimeType}); rec = null; res(b); };
    rec.stop();
  });
}
