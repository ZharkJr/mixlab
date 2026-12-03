// Mixlab main screen: library, two decks around a mixer, Train rounds, the mix recorder and live coaching.
import {$, mod, clamp, esc, fmtT, DESK, norm, stripExt, store, LV, STEP, mkGrid, beatAt, bpmAt, secAt, isDown, nextDown, phase, analyse, detectGrid, parseCollection, renderDemo} from './core.js';
import {decks, E, initEngine, decode, resume, maxChannels, setXf, setSplit, setCue4, setOutput, setVol, setEq, meter, rate, livePos, effBpm,
  loadDeck as engineLoad, seekDeck, playDeck, stopDeck, setBend, setPitch, setRange, setKeylock, startRec, stopRec, audible} from './engine.js';
import * as midi from './midi.js';
import * as prog from './progress.js';
import {analyseMix, summary, openReview} from './review.js';

const A = decks.A, B = decks.B, DK = [A, B];
const say = t => { $('msg').textContent = t; };
let mode = store.get('mode', 'train'), level = store.get('level', 'guided'), sens = store.get('sens', 1);
const flags = () => mode === 'mix' || !started ? {grid: true, wave: true, meter: true, bpmB: true} : LV[level];
const tempoLocked = d => mode === 'train' && d.k === 'A';

/* ================= library ================= */
const lib = [];
let uid = 0, coll = null, view = 'all', sortK = '', sortD = 1, pending = 0, procQ = Promise.resolve();
const bpmOf = e => e.avg || (e.grid ? e.grid.m[0].bpm : 0);
const loading = {A: null, B: null};

function entryFromInfo(info, extra) {
  return Object.assign({id: ++uid, rbId: info.rbId, name: info.name, artist: info.artist, key: info.key, avg: info.avg, dur: info.dur,
    grid: info.grid, cues: info.cues, src: info.grid ? 'rb' : 'none', status: 'idle'}, extra);
}
async function connectXml(path, quiet) {
  try {
    const c = parseCollection(await window.mixlab.readText(path));
    coll = c; coll.path = path; coll.time = await window.mixlab.fileTime(path);
    const keep = lib.filter(e => e.demo);
    lib.length = 0; lib.push(...keep);
    for (const info of c.byId.values()) if (info.path) lib.push(entryFromInfo(info, {path: info.path}));
    for (const d of DK) {
      if (!d.entry || !d.entry.rbId) continue;
      const ne = lib.find(e => e.rbId === d.entry.rbId);
      if (ne) { ne.peaks = d.entry.peaks; ne.status = d.entry.status; if (d.entry.src === 'est' && ne.src === 'none') { ne.grid = d.entry.grid; ne.src = 'est'; } d.entry = ne; }
    }
    store.set('xml', path);
    if (!quiet) say(`rekordbox collection loaded: ${c.count.toLocaleString()} tracks, ${c.lists.filter(l => !l.folder).length} playlists.`);
  } catch (err) {
    if (!quiet) say('Couldn’t read that file as a rekordbox collection. In rekordbox use File › Export Collection in xml format.');
  }
  renderAll();
}
async function webXml(file) {
  try {
    coll = parseCollection(await file.text()); coll.path = file.name;
    lib.forEach(matchWeb);
    say(`rekordbox XML read: ${coll.count.toLocaleString()} tracks. Now add the audio files you want to practise with.`);
  } catch (err) { say('That file doesn’t look like a rekordbox collection export.'); }
  renderAll();
}
function matchWeb(e) {
  if (!coll || e.demo || !e.file) return;
  const info = coll.byFile.get(norm(e.file.name)); if (!info) return;
  Object.assign(e, {rbId: info.rbId, name: info.name, artist: info.artist, key: info.key, avg: info.avg, cues: info.cues});
  if (info.grid) { e.grid = info.grid; e.src = 'rb'; }
}
function addFiles(files) {
  for (const f of files) {
    if (/\.xml$/i.test(f.name)) { DESK ? say('Use Setup › Choose rekordbox XML in the desktop app.') : webXml(f); continue; }
    if (!/^audio\//.test(f.type) && !/\.(mp3|wav|aiff?|flac|m4a|ogg|aac)$/i.test(f.name)) continue;
    const e = {id: ++uid, file: f, name: stripExt(f.name), artist: '', key: '', cues: [], grid: null, src: 'none', status: 'queued'};
    matchWeb(e); lib.push(e); pending++;
    procQ = procQ.then(() => prepare(e).catch(() => {})).then(() => { pending--; renderAll(); });
  }
  renderAll();
}
async function decodeEntry(e) {
  if (e.buffer) return e.buffer;
  const data = e.file ? await e.file.arrayBuffer() : await window.mixlab.readAudio(e.path);
  return decode(data);
}
async function prepare(e, keep) {
  if (e.buffer && e.peaks) return e.buffer;
  e.status = 'loading'; renderTable();
  try {
    const buf = await decodeEntry(e);
    e.dur = buf.duration;
    if (!e.peaks) e.peaks = analyse(buf);
    if (!e.grid) { e.grid = await detectGrid(buf); e.src = 'est'; }
    e.status = 'ready'; renderTable();
    return keep ? buf : null;
  } catch (err) { e.status = 'error'; renderTable(); throw err; }
}
function addDemo(name, bpm, first, style, key) {
  const buf = renderDemo(bpm, first, 40, style, E.ac.sampleRate);
  const e = {id: ++uid, demo: true, name, artist: 'Mixlab sample', key, cues: [], buffer: buf, dur: buf.duration, peaks: analyse(buf),
    grid: mkGrid([{t: first, bpm, bat: 1}], 'demo'), src: 'demo', status: 'ready'};
  lib.push(e); return e;
}

/* ================= decks ================= */
const RANGES = [6, 10, 16];
function deckHTML(k) {
  return `<div class="dh"><span class="dl">${k}</span><div class="ti"><b id="t${k}">No track</b><span id="ar${k}"></span></div><span class="rem" id="rem${k}">—</span></div>
  <div class="dbody">
    <div>
      <div class="dm">
        <div><div class="big" id="bpm${k}">—</div><div class="unit" id="pitch${k}">+0.00% tempo</div></div>
        <div class="kv"><span>Key</span><b id="k${k}">—</b><span>Grid</span><b id="g${k}">—</b>
          <span>Range</span><span class="seg" id="rg${k}">${RANGES.map(r => `<button data-k="${k}" data-r="${r}" aria-pressed="false">±${r}</button>`).join('')}</span></div>
      </div>
      <div class="beats" id="beats${k}"><i></i><i></i><i></i><i></i></div>
      <div class="tr"><button class="btn cue" id="cue${k}">Cue</button><button class="btn play" id="play${k}">Play</button><button class="btn mt" id="mt${k}" title="Master Tempo keeps the key when you change the tempo">Master Tempo</button></div>
      <div class="tr"><button class="btn" id="slow${k}" aria-label="Nudge Deck ${k} back">− Nudge</button><button class="btn" id="fast${k}" aria-label="Nudge Deck ${k} forward">Nudge +</button></div>
    </div>
    <div class="jogc"><div class="jog" id="jog${k}" role="img" aria-label="Deck ${k} jog wheel"><div class="mk" id="mk${k}"></div></div><button class="btn xs" id="reset${k}">Reset tempo</button></div>
    <label class="fad" title="Double-click to reset"><span>−</span><input type="range" class="tempo" id="tempo${k}" min="-10" max="10" step="0.05" value="0" aria-label="Deck ${k} tempo"><span>+</span></label>
  </div>`;
}
const BANDS = [['hi', 'HI'], ['mid', 'MID'], ['low', 'LOW']];
const stripHTML = k => `<div class="strip" data-k="${k}"><div class="knobs">${BANDS.map(([b, l]) =>
  `<div class="kn"><div class="knob" id="kn${k}${b}" data-k="${k}" data-b="${b}" tabindex="0" role="slider" aria-label="Deck ${k} EQ ${l}" aria-valuemin="-1" aria-valuemax="1" aria-valuenow="0"><i></i></div>${l}</div>`).join('')}</div>
  <div class="vf"><div class="meter"><i id="mtr${k}"></i></div><input type="range" class="vol" id="vol${k}" min="0" max="1" step="0.005" value="0.85" aria-label="Deck ${k} channel fader"></div></div>`;

function pitch(d, v) { setPitch(d, v); $('tempo' + d.k).value = d.pitch; }
function range(d, r) {
  setRange(d, r);
  const t = $('tempo' + d.k); t.min = -r; t.max = r; t.step = STEP[r]; t.value = d.pitch;
  document.querySelectorAll(`#rg${d.k} button`).forEach(b => b.setAttribute('aria-pressed', +b.dataset.r === r));
}
function eq(k, b, v) {
  setEq(decks[k], b, v); v = decks[k].eq[b];
  const el = $('kn' + k + b);
  el.style.setProperty('--p', ((v + 1) / 2 * 100).toFixed(1));
  el.firstChild.style.transform = `rotate(${v * 135}deg)`;
  el.classList.toggle('kill', v <= -0.98);
  el.setAttribute('aria-valuenow', v.toFixed(2));
}
function vol(k, v) { setVol(decks[k], v); $('vol' + k).value = decks[k].vol; }
function xf(v) { setXf(v); $('xf').value = E.xf; }
function mt(d, on) { setKeylock(d, on); store.set('kl', {A: A.kl, B: B.kl}); ui(); }

const startPoint = e => Math.max(0, nextDown(e.grid, e.dur * 0.3));
function cuePoint(e) {
  const c = (e.cues || []).filter(x => x.type === 0 && x.start < e.dur * 0.8).sort((x, y) => x.start - y.start)[0];
  return c ? c.start : e.grid ? Math.max(0, nextDown(e.grid, Math.max(0.01, e.grid.m[0].t))) : 0;
}
async function load(d, e) {
  loading[d.k] = e; ui();
  try {
    const buf = await prepare(e, true);
    if (loading[d.k] !== e) return; // a newer load replaced this one
    engineLoad(d, e, buf);
    d.cue = cuePoint(e); seekDeck(d, d.cue);
    if (rec) rec.events.push({t: recT(), k: d.k, tr: trInfo(e)});
  } finally { if (loading[d.k] === e) loading[d.k] = null; renderTable(); ui(); }
}
const toggle = d => { if (d.playing) stopDeck(d); else { resume(); playDeck(d); } };
function cue(d) {
  if (!d.loaded) return;
  if (d.playing) { stopDeck(d); seekDeck(d, d.cue); } else d.cue = livePos(d);
  ui();
}

/* ================= Train rounds ================= */
let round = {n: 0, locked: true, start: 0}, started = false, busy = false;
const hist = [];
function pool() {
  const ids = typeof view === 'number' && coll ? new Set(coll.lists[view].ids) : null;
  return lib.filter(e => e.status !== 'error' && bpmOf(e) > 0 && (view === 'demo' ? e.demo : ids ? ids.has(e.rbId) : !e.demo || lib.every(x => x.demo)));
}
function pickPair(list) {
  if (list.length === 1) return [list[0], list[0]];
  let fb = null;
  for (let i = 0; i < 400; i++) {
    const a = list[Math.floor(Math.random() * list.length)], b = list[Math.floor(Math.random() * list.length)];
    if (a === b) continue;
    fb = fb || [a, b];
    const pct = Math.abs(bpmOf(b) / bpmOf(a) - 1) * 100;
    if (pct <= 8 && pct >= 0.3) return [a, b];
  }
  return fb;
}
async function startRound(shuffle) {
  if (busy || mode !== 'train') return;
  let a = A.entry, b = B.entry;
  if (shuffle || !a || !b) {
    const list = pool();
    if (!list.length) { say('No tracks with a tempo in this view. Pick another playlist or load tracks onto the decks.'); return; }
    [a, b] = pickPair(list);
  }
  resume(); busy = true; say('Loading tracks…');
  try {
    if (A.entry !== a) await load(A, a);
    if (B.entry !== b) await load(B, b);
  } catch (err) { busy = false; say('Couldn’t load one of those tracks. The file may have moved since your last rekordbox export.'); return; }
  stopDeck(A); stopDeck(B);
  pitch(A, 0); setBend(A, 0); setBend(B, 0);
  seekDeck(A, startPoint(a)); B.cue = cuePoint(b); seekDeck(B, B.cue);
  const need = (bpmAt(a.grid, A.pos) / bpmAt(b.grid, B.pos) - 1) * 100;
  const offset = a === b ? (Math.random() < 0.5 ? -1 : 1) * (1.5 + Math.random() * 3) : 0;
  range(B, RANGES.find(r => Math.abs(need) <= r - 0.3 && Math.abs(offset) <= r) || 16);
  pitch(B, offset);
  playDeck(A);
  round = {n: round.n + 1, locked: false, start: E.ac.currentTime};
  started = true; busy = false;
  $('go').hidden = true; $('res').hidden = true;
  say(Math.abs(need) > 16 ? 'These two are too far apart for the tempo fader. Shuffle for a closer pair.'
    : a === b ? 'Same track on both decks with Deck B’s fader knocked off. Start it on the 1, then bring the tempo back.'
    : 'Deck B is cued. Start it on the 1 of Deck A’s bar, then ride the fader until the kicks stay together.');
  ui();
}
const fmtGap = g => (g >= 0 ? '+' : '−') + Math.abs(g).toFixed(2) + ' BPM';
function lockIn() {
  if (mode !== 'train' || !round.n || round.locked) return;
  if (!B.playing || !A.playing) { say('Both decks need to be playing. Start Deck B on the beat first.'); return; }
  const gA = A.entry.grid, gB = B.entry.grid, pA = livePos(A), pB = livePos(B), rA = 1 + A.pitch / 100;
  const eA = bpmAt(gA, pA) * rA, eB = bpmAt(gB, pB) * (1 + B.pitch / 100), gap = eB - eA;
  const ph = phase(gA, pA, rA, gB, pB), ms = ph.ms, secs = E.ac.currentTime - round.start;
  const known = gA.src !== 'est' && gB.src !== 'est';
  const pts = Math.round(60 * Math.max(0, 1 - Math.max(0, Math.abs(gap) - 0.05) / 1.2) + 40 * Math.max(0, 1 - Math.max(0, Math.abs(ms) - 5) / 45));
  const grade = pts >= 95 ? 'Locked' : pts >= 85 ? 'Tight' : pts >= 70 ? 'Close' : pts >= 50 ? 'Loose' : 'Train wreck';
  const drift = Math.abs(64 * gap / eA) * 60000 / eA;
  round.locked = true;
  const xp = prog.addRound({lv: level, pts, gap, ms, secs, bar: known ? ph.bar : null});
  $('pts').textContent = pts; $('grade').textContent = grade;
  $('grade').style.color = pts >= 85 ? 'var(--ok)' : pts >= 50 ? 'var(--warn)' : 'var(--bad)';
  $('rn2').textContent = `Round ${round.n}, +${xp} XP`;
  $('rTempo').textContent = fmtGap(gap);
  $('rPhase').textContent = Math.abs(ms).toFixed(0) + ' ms' + (Math.abs(ms) < 1 ? '' : ms > 0 ? ' early' : ' late');
  $('rBar').textContent = !known ? 'needs grids' : ph.bar === 0 ? 'on the 1' : `${ph.bar} beat${ph.bar > 1 ? 's' : ''} off`;
  $('rTime').textContent = secs.toFixed(1) + ' s';
  say(Math.abs(gap) > 0.3 ? 'Tempo is the bigger problem. Let both run a few bars, hear which way the kicks slide, then move the fader that way in small steps.'
    : Math.abs(ms) > 20 ? 'Tempo is close, phase is not. Nudge the jog until the two kicks merge into one.'
    : known && ph.bar ? `Beats locked, bars not: your 1 lands on their ${ph.bar + 1}. Start Deck B on the downbeat so phrases line up.`
    : drift > 40 ? 'Lined up for now, but it would drift during a long blend. Fine-tune the fader.'
    : 'Clean. That would hold through a 32-bar blend.');
  $('res').hidden = false;
  hist.push(pts); renderChips(); ui();
}
function renderChips() {
  const best = prog.P.rounds.filter(r => r.lv === level).reduce((m, r) => Math.max(m, r.pts), -1);
  $('chips').innerHTML = '<span>Session</span>' + hist.slice(-10).map(p => `<em class="${p >= 85 ? 'g' : p >= 50 ? 'w' : 'r'}">${p}</em>`).join('')
    + (best >= 0 ? `<span style="margin-left:auto">Best on ${LV[level].name}: ${best}</span>` : '');
}
function setLevel(lv) {
  level = lv; store.set('level', lv);
  document.querySelectorAll('[data-lv]').forEach(b => b.setAttribute('aria-pressed', b.dataset.lv === lv));
  renderChips(); ui();
}

/* ================= Mix mode: recorder ================= */
let rec = null;
const memMixes = new Map();
const recT = () => E.ac.currentTime - rec.t0;
const trInfo = e => ({name: e.name, artist: e.artist, key: e.key, grid: e.grid, bpm: bpmOf(e)});
const r3 = v => Math.round(v * 1000) / 1000;
function sample() {
  const row = [r3(recT())];
  for (const d of DK) row.push(r3(livePos(d)), Math.round((1 + d.pitch / 100) * 1e5) / 1e5, d.playing ? 1 : 0, r3(audible(d)), Math.round(d.eq.low * 100) / 100);
  row.push(r3(E.xf)); rec.rows.push(row);
}
async function toggleRec() {
  if (mode !== 'mix') { say('Switch to Mix mode to record a mix.'); return; }
  if (!rec) {
    resume();
    if (!startRec()) { say('Recording isn’t supported here.'); return; }
    rec = {id: Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7), t: Date.now(), t0: E.ac.currentTime, sr: 10, rows: [], events: []};
    for (const d of DK) if (d.entry) rec.events.push({t: 0, k: d.k, tr: trInfo(d.entry)});
    rec.timer = setInterval(sample, 100);
    say('Recording. Mix like it’s a set: bring tracks in, swap the lows, ride the faders. Stop when you’re done for a full review.');
    ui(); return;
  }
  clearInterval(rec.timer);
  const r = rec; rec = null; ui();
  const blob = await stopRec();
  const mix = {id: r.id, t: r.t, sr: r.sr, rows: r.rows, events: r.events};
  const an = analyseMix(mix);
  if (an.dur < 10) { say('That recording was under 10 seconds, so it wasn’t saved.'); return; }
  const xp = prog.addMix(summary(mix, an));
  if (DESK) {
    try { await window.mixlab.mixSave(mix.id, JSON.stringify(mix), blob ? await blob.arrayBuffer() : null); }
    catch (err) { say('The mix was reviewed, but saving it to disk failed.'); }
  } else memMixes.set(mix.id, {mix, blob});
  say(`Mix recorded: ${fmtT(an.dur)}, ${an.trans.length} transition${an.trans.length === 1 ? '' : 's'}, +${xp} XP.`);
  showReview(mix, an, blob);
}
function showReview(mix, an, blob) {
  const url = blob ? URL.createObjectURL(blob) : null;
  openReview(mix, an, url, {
    exportAudio: blob ? () => exportMix(mix, blob) : null,
    remove: async () => {
      if (!confirm('Delete this mix and its recording?')) return false;
      if (DESK) { try { await window.mixlab.mixDelete(mix.id); } catch (e) {} }
      memMixes.delete(mix.id); prog.removeMix(mix.id); return true;
    },
    closed: () => { if (url) URL.revokeObjectURL(url); }
  });
}
function exportMix(mix, blob) {
  const name = 'Mixlab mix ' + new Date(mix.t).toISOString().slice(0, 16).replace('T', ' ').replace(':', '.');
  if (DESK) { window.mixlab.mixExport(mix.id, name).catch(() => say('Couldn’t save the audio file.')); return; }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name + '.webm'; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function openMix(id) {
  let m = memMixes.get(id);
  if (!m && DESK) {
    try { const r = await window.mixlab.mixLoad(id); m = {mix: JSON.parse(r.json), blob: r.audio ? new Blob([r.audio], {type: 'audio/webm'}) : null}; } catch (e) {}
  }
  if (!m) { say(DESK ? 'That mix’s recording isn’t on this computer any more.' : 'In the browser, recordings are kept until you close the page. The desktop app saves them.'); return; }
  showReview(m.mix, analyseMix(m.mix), m.blob);
}
function renderMixes() {
  const ms = prog.P.mixes.slice(0, 5);
  $('mixes').innerHTML = ms.length ? ms.map(m => `<button data-mix="${esc(m.id)}"><span>${new Date(m.t).toLocaleString(undefined, {dateStyle: 'short', timeStyle: 'short'})}, ${fmtT(m.dur)}</span><b>${m.score ?? '—'}</b></button>`).join('')
    : '<p class="lab">None yet. Press Record mix, play a few tracks into each other, then stop.</p>';
}

/* ================= mode ================= */
function setMode(m) {
  if (rec && m !== mode) { say('Stop recording before switching mode.'); return; }
  mode = m; store.set('mode', m);
  document.querySelectorAll('[data-mode]').forEach(b => b.setAttribute('aria-pressed', b.dataset.mode === m));
  const tr = m === 'train';
  $('trainPanel').hidden = !tr; $('trainBtns').hidden = !tr; $('chips').hidden = !tr; $('lvSeg').hidden = !tr;
  $('mixPanel').hidden = tr;
  if (tr) {
    if (!round.locked) round.locked = true;
    $('go').hidden = false; $('go').textContent = round.n ? 'Next round' : 'Start round';
    pitch(A, 0);
    say('Train mode. Deck A plays at its own tempo; your job is to match Deck B to it by ear and by hand, then lock in.');
  } else {
    $('go').hidden = true;
    say('Mix mode. Both decks and the mixer are yours. Press Record mix, play a set, and you’ll get a review of every transition.');
  }
  ui();
}

/* ================= library view ================= */
let sel = null;
function visible() {
  const q = norm($('q').value);
  const ids = typeof view === 'number' && coll && coll.lists[view] ? coll.lists[view].ids : null;
  let rows;
  if (ids) { const m = new Map(lib.filter(e => e.rbId).map(e => [e.rbId, e])); rows = ids.map(i => m.get(i)).filter(Boolean); }
  else { const own = lib.some(e => !e.demo); rows = lib.filter(e => view === 'demo' ? e.demo : !e.demo || !own); }
  if (q) rows = rows.filter(e => norm(`${e.name} ${e.artist} ${e.key} ${bpmOf(e).toFixed(1)}`).includes(q));
  if (sortK) rows = rows.slice().sort((x, y) => { const f = sortK === 'bpm' ? e => bpmOf(e) : sortK === 'dur' ? e => e.dur || 0 : e => norm(e[sortK]); const a = f(x), b = f(y); return (a > b ? 1 : a < b ? -1 : 0) * sortD; });
  return rows;
}
function renderSide() {
  const own = lib.filter(e => !e.demo).length, demo = lib.filter(e => e.demo).length;
  let h = `<h3>Library</h3><button data-v="all" aria-current="${view === 'all'}"><span>Collection</span><em>${(own || demo).toLocaleString()}</em></button><button data-v="demo" aria-current="${view === 'demo'}"><span>Demo grooves</span><em>${demo}</em></button>`;
  if (coll && coll.lists.length) {
    h += '<h3>Playlists</h3>' + coll.lists.map((l, i) => l.folder
      ? `<div class="fold" style="padding-left:${8 + l.depth * 12}px">${esc(l.name)}</div>`
      : `<button data-v="${i}" aria-current="${view === i}" style="padding-left:${8 + l.depth * 12}px"><span>${esc(l.name)}</span><em>${l.ids.length}</em></button>`).join('');
  }
  $('side').innerHTML = h;
}
function renderTable() {
  const rows = visible(), max = 500;
  const tag = e => e.status === 'error' ? '<span class="tag err">Missing</span>' : e.status === 'loading' || e.status === 'queued' ? '<span class="tag">Analysing</span>'
    : e.src === 'rb' ? '<span class="tag rb">rekordbox</span>' : e.src === 'est' ? '<span class="tag est">Estimated</span>' : e.src === 'demo' ? '<span class="tag">Demo</span>' : '<span class="tag">Not analysed</span>';
  const head = `<div class="cols thd">${[['name', 'Title'], ['artist', 'Artist'], ['bpm', 'BPM', 1], ['key', 'Key'], ['dur', 'Time', 1], ['', 'Grid'], ['', 'Load', 1]].map(([k, t, r]) =>
    k ? `<button data-s="${k}" class="${sortK === k ? 'on' : ''}" style="${r ? 'text-align:right' : ''}">${t}${sortK === k ? (sortD > 0 ? ' ↑' : ' ↓') : ''}</button>` : `<button style="${r ? 'text-align:right' : ''}" tabindex="-1">${t}</button>`).join('')}</div>`;
  const body = rows.slice(0, max).map(e => {
    const la = A.entry === e, lb = B.entry === e, dis = e.status === 'error' || e.status === 'loading' || e.status === 'queued' ? 'disabled' : '';
    return `<div class="cols row${la ? ' la' : ''}${lb ? ' lb' : ''}" data-id="${e.id}"><span>${esc(e.name)}</span><span class="a2">${esc(e.artist)}</span><span class="r">${bpmOf(e) ? bpmOf(e).toFixed(2) : '—'}</span><span>${esc(e.key || '—')}</span><span class="r">${e.dur ? fmtT(e.dur) : '—'}</span>${tag(e)}<span class="ld"><button class="btn xs" data-k="A" ${dis} aria-label="Load to Deck A">A</button><button class="btn xs" data-k="B" ${dis} aria-label="Load to Deck B">B</button></span></div>`;
  }).join('');
  const empty = !rows.length ? `<div class="empty">${lib.some(e => !e.demo) || view === 'demo' ? 'No tracks match.' : DESK ? '<b>Connect your rekordbox collection.</b> Open Setup and choose the XML you exported from rekordbox with File › Export Collection in xml format. Your tracks and playlists appear here and load straight from your drive.' : '<b>Add your music.</b> Drop audio files and your rekordbox XML on this page, or use Add tracks. The desktop app reads your whole rekordbox collection automatically.'}</div>` : '';
  $('tbl').innerHTML = head + body + empty + (rows.length > max ? `<div class="empty">Showing ${max} of ${rows.length.toLocaleString()}. Search or pick a playlist to narrow it down.</div>` : '');
  $('count').textContent = `${rows.length.toLocaleString()} track${rows.length === 1 ? '' : 's'}` + (pending ? `, analysing ${pending}` : '');
}
function renderLib() {
  const own = lib.filter(e => !e.demo).length;
  $('libName').textContent = coll ? `rekordbox, ${coll.count.toLocaleString()} tracks` : own ? `${own} tracks` : 'Demo crate';
  $('libDot').className = 'dot' + (coll ? ' on' : '');
  if (DESK) {
    $('libStatus').innerHTML = coll ? `<b>${coll.count.toLocaleString()} tracks, ${coll.lists.filter(l => !l.folder).length} playlists</b> from ${esc(coll.path)}` : 'No collection connected yet.';
    $('reloadXml').disabled = !coll;
  }
}
function renderAll() { renderSide(); renderTable(); renderLib(); ui(); }

/* ================= status text ================= */
function ui() {
  const L = flags();
  for (const d of DK) {
    const k = d.k, e = d.entry, ld = loading[k];
    const role = mode === 'train' ? (k === 'A' ? 'On air' : 'In your headphones') : 'Deck ' + (k === 'A' ? 1 : 2);
    $('t' + k).textContent = ld ? ld.name : e ? e.name : 'No track';
    $('ar' + k).textContent = ld ? 'Loading…' : e && e.artist ? e.artist : role;
    $('k' + k).textContent = e && e.key && (k === 'A' || L.bpmB) ? e.key : '—';
    $('g' + k).textContent = e ? ({rb: 'rekordbox', est: 'estimated', demo: 'demo'}[e.src] || '—') : '—';
    $('play' + k).textContent = d.playing ? 'Pause' : 'Play'; $('play' + k).classList.toggle('on', d.playing);
    $('mt' + k).classList.toggle('on', d.kl); $('mt' + k).setAttribute('aria-pressed', d.kl);
    const lock = tempoLocked(d);
    $('tempo' + k).disabled = lock; $('reset' + k).disabled = lock;
    document.querySelectorAll(`#rg${k} button`).forEach(b => { b.disabled = lock; });
    $('tempo' + k).title = lock ? 'Deck A is the reference in Train mode. Match Deck B to it.' : '';
  }
  $('status').textContent = round.n ? `Round ${round.n}, ${LV[level].name}` : `Ready, ${LV[level].name}`;
  $('guide').hidden = !L.meter || round.locked;
  $('lock').disabled = !round.n || round.locked;
  $('recBtn').textContent = rec ? 'Stop and review' : 'Record mix'; $('recBtn').classList.toggle('on', !!rec);
  $('recStatus').textContent = rec ? 'Recording' : 'Mix recorder';
}

/* ================= waveform display and meters ================= */
const cv = $('cv'), g = cv.getContext('2d');
const beatPrev = {A: -1, B: -1}, jogS = {A: {on: false, t: 0, last: 0}, B: {on: false, t: 0, last: 0}}, lvl = {A: 0, B: 0};
const ovCache = new WeakMap();
function overview(e, W) {
  const c = ovCache.get(e); if (c && c.W === W) return c.v;
  const v = new Float32Array(W), pk = e.peaks.pk, n = pk.length;
  for (let x = 0; x < W; x++) { let m = 0; const s0 = Math.floor(x / W * n), s1 = Math.floor((x + 1) / W * n); for (let i = s0; i < s1; i++) if (pk[i] > m) m = pk[i]; v[x] = m; }
  ovCache.set(e, {W, v}); return v;
}
function lane(d, y, h, oy, oh, W) {
  const L = flags(), mid = y + h / 2, e = d.entry;
  g.fillStyle = '#0d0e11'; g.fillRect(0, y, W, h);
  g.fillStyle = '#0a0b0d'; g.fillRect(0, oy, W, oh);
  if (d.loaded && e && e.peaks && !loading[d.k]) {
    const p = livePos(d), r = rate(d), win = 3.2, pps = W / (2 * win), pk = e.peaks.pk, lo = e.peaks.lo;
    if (L.wave) {
      for (let x = 0; x < W; x += 2) {
        const sec = p + (x - W / 2) / pps * r; if (sec < 0 || sec > e.dur) continue;
        const i = (sec * 100) | 0, hv = (pk[i] || 0) * h * 0.46, lv = (lo[i] || 0) * h * 0.46, past = x < W / 2;
        g.globalAlpha = past ? 0.22 : 0.42; g.fillStyle = d.col; g.fillRect(x, mid - hv, 2, hv * 2);
        g.globalAlpha = past ? 0.5 : 1; g.fillRect(x, mid - lv, 2, lv * 2);
      }
      g.globalAlpha = 1;
      const ov = overview(e, Math.floor(W)), px = p / e.dur * W;
      for (let x = 0; x < ov.length; x++) { const hv = ov[x] * (oh - 4) / 2; g.fillStyle = x < px ? '#4a4f59' : d.col; g.globalAlpha = x < px ? 1 : 0.55; g.fillRect(x, oy + oh / 2 - hv, 1, hv * 2); }
      g.globalAlpha = 1; g.fillStyle = '#fff'; g.fillRect(px - 1, oy, 2, oh);
      const cx = d.cue / e.dur * W; g.fillStyle = '#ffbf5a'; g.fillRect(cx - 1, oy, 2, oh);
    } else {
      g.fillStyle = '#5d626c'; g.font = '500 13px Inter, sans-serif'; g.textAlign = 'center';
      g.fillText('Waveform hidden on this level', W * 0.75, mid + 4); g.textAlign = 'left';
    }
    if (L.grid && e.grid) {
      const k0 = Math.floor(beatAt(e.grid, p - win * r)), k1 = Math.ceil(beatAt(e.grid, p + win * r));
      for (let k = k0; k <= k1; k++) {
        const x = W / 2 + (secAt(e.grid, k) - p) / r * pps, dn = isDown(e.grid, k);
        g.fillStyle = dn ? 'rgba(255,255,255,.8)' : 'rgba(255,255,255,.28)';
        if (dn) g.fillRect(x - 1, y + 3, 2, h - 6); else { g.fillRect(x - 0.5, y + 3, 1, 7); g.fillRect(x - 0.5, y + h - 10, 1, 7); }
      }
    }
    const x = W / 2 + (d.cue - p) / r * pps;
    if (x > -10 && x < W + 10) { g.fillStyle = '#ffbf5a'; g.beginPath(); g.moveTo(x - 6, y + h); g.lineTo(x + 6, y + h); g.lineTo(x, y + h - 9); g.fill(); }
  } else {
    g.fillStyle = '#5d626c'; g.font = '500 13px Inter, sans-serif';
    g.fillText(loading[d.k] ? 'Loading and analysing…' : 'Load a track from the browser below', W / 2 + 14, mid + 4);
  }
  g.font = '600 12px "Inter Tight", Inter, sans-serif';
  g.fillStyle = d.col; g.beginPath(); g.roundRect ? g.roundRect(8, y + 8, 20, 20, 5) : g.rect(8, y + 8, 20, 20); g.fill();
  g.fillStyle = '#0b0c0e'; g.textAlign = 'center'; g.fillText(d.k, 18, y + 22); g.textAlign = 'left';
}
function frame() {
  const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
  if (cv.width !== Math.round(W * dpr) || cv.height !== Math.round(H * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const oh = 18, lh = (H - oh * 2 - 3) / 2;
  lane(A, oh + 1, lh, 0, oh, W);
  lane(B, oh + 2 + lh, lh, H - oh, oh, W);
  g.fillStyle = '#fff'; g.fillRect(W / 2 - 1, oh, 2, H - oh * 2);
  const now = performance.now(), L = flags();
  for (const d of DK) {
    const k = d.k, s = jogS[k];
    if (s.on && now - s.t > 70) { setBend(d, 0); s.on = false; }
    const m = meter(d), db = m > 0 ? 20 * Math.log10(m) : -99;
    lvl[k] = Math.max(clamp((db + 42) / 42, 0, 1), lvl[k] - 0.025);
    $('mtr' + k).style.height = (lvl[k] * 100).toFixed(1) + '%';
    if (!d.entry || !d.loaded) continue;
    const pos = livePos(d);
    if (d.entry.grid) {
      const bt = mod(Math.floor(beatAt(d.entry.grid, pos)) + d.entry.grid.bat - 1, 4);
      if (bt !== beatPrev[k]) { beatPrev[k] = bt; [...$('beats' + k).children].forEach((x, i) => x.classList.toggle('on', i === bt)); }
    }
    $('rem' + k).textContent = '−' + fmtT((d.dur || 0) - pos);
    $('mk' + k).style.transform = `rotate(${(pos / 1.8 * 360) % 360}deg)`;
    $('bpm' + k).textContent = k === 'A' || L.bpmB ? effBpm(d).toFixed(2) : '—';
    $('pitch' + k).textContent = (d.pitch >= 0 ? '+' : '−') + Math.abs(d.pitch).toFixed(2) + '% tempo';
  }
  if (mode === 'train' && round.n && !round.locked) {
    $('clock').textContent = (E.ac.currentTime - round.start).toFixed(1) + 's';
    if (L.meter && A.entry && B.entry) {
      $('gap').textContent = fmtGap(effBpm(B) - effBpm(A));
      const p = phase(A.entry.grid, livePos(A), 1 + A.pitch / 100, B.entry.grid, livePos(B));
      $('needle').style.left = (50 + clamp(p.ms, -60, 60) / 60 * 48) + '%';
      $('needle').style.opacity = B.playing ? 1 : 0.25;
    }
  }
  if (mode === 'mix') {
    const aA = audible(A), aB = audible(B), both = aA > 0.15 && aB > 0.15 && A.entry && B.entry && A.entry.grid && B.entry.grid;
    $('liveBlend').hidden = !both;
    if (both) {
      const p = phase(A.entry.grid, livePos(A), 1 + A.pitch / 100, B.entry.grid, livePos(B)), gp = effBpm(B) - effBpm(A);
      $('liveOff').textContent = `B ${Math.abs(p.ms).toFixed(0)} ms ${Math.abs(p.ms) < 1 ? '' : p.ms > 0 ? 'early' : 'late'}, ${fmtGap(gp)}`;
      $('needle2').style.left = (50 + clamp(p.ms, -60, 60) / 60 * 48) + '%';
      $('clashWarn').hidden = !(A.eq.low > -0.25 && B.eq.low > -0.25 && aA > 0.3 && aB > 0.3);
    }
    if (rec) $('recClock').textContent = fmtT(recT());
  }
  requestAnimationFrame(frame);
}

/* ================= controller ================= */
function jogTicks(k, dt) {
  const d = decks[k], s = jogS[k], now = performance.now();
  if (d.playing) { const el = Math.max(3, now - s.last); setBend(d, clamp(dt / el * 0.02 * sens, -0.12, 0.12)); s.on = true; s.t = now; }
  else if (d.loaded) seekDeck(d, d.pos + dt * 0.004 * sens);
  s.last = now;
}
const midiHandlers = {
  fire(id) {
    const [k, c] = id.split('.');
    if (c) { const d = decks[k]; if (c === 'play') toggle(d); else if (c === 'cue') cue(d); else if (c === 'mt') mt(d, !d.kl); }
    else if (id === 'lock') lockIn(); else if (id === 'rec') toggleRec();
  },
  value(id, v) {
    if (id === 'xf') { xf(v); return; }
    const [k, c] = id.split('.'), d = decks[k];
    if (c === 'tempo') { if (tempoLocked(d)) return; let x = (v - 0.5) * 2; if (Math.abs(x) < 0.004) x = 0; pitch(d, x * d.range); }
    else if (c === 'vol') vol(k, v);
    else { let x = v * 2 - 1; if (Math.abs(x) < 0.02) x = 0; eq(k, c, x); }
  },
  jog: jogTicks
};

/* ================= setup drawer ================= */
async function listOutputs() {
  if (!navigator.mediaDevices || !navigator.mediaDevices.enumerateDevices) { $('outSel').disabled = true; return; }
  try {
    const outs = (await navigator.mediaDevices.enumerateDevices()).filter(d => d.kind === 'audiooutput');
    const saved = store.get('out', '');
    $('outSel').innerHTML = outs.map((d, i) => `<option value="${esc(d.deviceId)}">${esc(d.label || (d.deviceId === 'default' ? 'System default' : 'Output ' + (i + 1)))}</option>`).join('') || '<option value="">System default</option>';
    if (saved && outs.some(d => d.deviceId === saved)) $('outSel').value = saved;
  } catch (e) {}
  chNote();
}
function chNote() {
  const max = maxChannels();
  $('chNote').textContent = max >= 4 ? `This output has ${max} channels: master on 1 and 2, headphone cue on 3 and 4.` : 'This output has 2 channels. Turn on split cue to hear Deck A in one ear and Deck B in the other.';
  $('cue4').disabled = max < 4;
}
function openSetup(open) { $('drawer').hidden = !open; $('scrim').hidden = !open; if (open) listOutputs(); else midi.cancel(); }

/* ================= wiring ================= */
function wire() {
  for (const d of DK) {
    const k = d.k;
    $('play' + k).addEventListener('click', () => toggle(d));
    $('cue' + k).addEventListener('click', () => cue(d));
    $('mt' + k).addEventListener('click', () => mt(d, !d.kl));
    $('reset' + k).addEventListener('click', () => pitch(d, 0));
    $('tempo' + k).addEventListener('input', e => pitch(d, +e.target.value));
    $('tempo' + k).addEventListener('dblclick', () => { if (!tempoLocked(d)) pitch(d, 0); });
    $('vol' + k).addEventListener('input', e => vol(k, +e.target.value));
    $('rg' + k).addEventListener('click', e => { const b = e.target.closest('[data-r]'); if (b && !tempoLocked(d)) range(d, +b.dataset.r); });
    for (const [id, v] of [['slow', -0.04], ['fast', 0.04]]) {
      const el = $(id + k);
      el.addEventListener('pointerdown', e => { el.setPointerCapture(e.pointerId); el.classList.add('held'); setBend(d, v); });
      const up = () => { el.classList.remove('held'); setBend(d, 0); };
      el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    }
    const jog = $('jog' + k); let la = null, lt = 0;
    const ang = e => { const r = jog.getBoundingClientRect(); return Math.atan2(e.clientY - r.top - r.height / 2, e.clientX - r.left - r.width / 2); };
    jog.addEventListener('pointerdown', e => { jog.setPointerCapture(e.pointerId); la = ang(e); lt = performance.now(); });
    jog.addEventListener('pointermove', e => {
      if (la === null) return;
      const a = ang(e), now = performance.now();
      let da = a - la; if (da > Math.PI) da -= 2 * Math.PI; if (da < -Math.PI) da += 2 * Math.PI;
      if (d.playing) { setBend(d, clamp(da / Math.max(8, now - lt) * 4, -0.1, 0.1)); jogS[k].on = true; jogS[k].t = now; }
      else if (d.loaded) seekDeck(d, d.pos + da / (2 * Math.PI) * 1.8);
      la = a; lt = now;
    });
    const end = () => { la = null; setBend(d, 0); jogS[k].on = false; };
    jog.addEventListener('pointerup', end); jog.addEventListener('pointercancel', end);
  }
  // EQ knobs: drag up and down, scroll, arrow keys, double-click to reset
  let drag = null;
  const mx = $('mx');
  mx.addEventListener('pointerdown', e => { const kn = e.target.closest('.knob'); if (!kn) return; kn.setPointerCapture(e.pointerId); drag = {kn, y: e.clientY, v: decks[kn.dataset.k].eq[kn.dataset.b]}; });
  mx.addEventListener('pointermove', e => { if (!drag) return; let v = clamp(drag.v + (drag.y - e.clientY) * 0.008, -1, 1); if (Math.abs(v) < 0.03) v = 0; eq(drag.kn.dataset.k, drag.kn.dataset.b, v); });
  const endDrag = () => { drag = null; };
  mx.addEventListener('pointerup', endDrag); mx.addEventListener('pointercancel', endDrag);
  mx.addEventListener('dblclick', e => { const kn = e.target.closest('.knob'); if (kn) eq(kn.dataset.k, kn.dataset.b, 0); });
  mx.addEventListener('wheel', e => { const kn = e.target.closest('.knob'); if (!kn) return; e.preventDefault(); const k = kn.dataset.k, b = kn.dataset.b; eq(k, b, decks[k].eq[b] - Math.sign(e.deltaY) * 0.05); }, {passive: false});
  mx.addEventListener('keydown', e => {
    const kn = e.target.closest('.knob'); if (!kn) return;
    const dir = {ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1}[e.key];
    if (e.key === 'Home') { e.preventDefault(); e.stopPropagation(); eq(kn.dataset.k, kn.dataset.b, 0); }
    if (!dir) return;
    e.preventDefault(); e.stopPropagation();
    const k = kn.dataset.k, b = kn.dataset.b; eq(k, b, decks[k].eq[b] + dir * (e.shiftKey ? 0.01 : 0.05));
  });
  $('xf').addEventListener('input', e => xf(+e.target.value));
  $('xf').addEventListener('dblclick', () => xf(0.5));

  document.querySelectorAll('[data-mode]').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));
  document.querySelectorAll('[data-lv]').forEach(b => b.addEventListener('click', () => setLevel(b.dataset.lv)));
  $('go').addEventListener('click', () => startRound(false));
  $('lock').addEventListener('click', lockIn);
  $('restart').addEventListener('click', () => startRound(false));
  $('shuffle').addEventListener('click', () => startRound(true));
  $('recBtn').addEventListener('click', toggleRec);
  $('mixes').addEventListener('click', e => { const m = e.target.closest('[data-mix]'); if (m) openMix(m.dataset.mix); });
  $('progPill').addEventListener('click', () => { flushPractice(); prog.openProgress(openMix); });

  $('setupBtn').addEventListener('click', () => openSetup(true));
  $('libPill').addEventListener('click', () => openSetup(true));
  $('ctlPill').addEventListener('click', () => openSetup(true));
  $('closeSetup').addEventListener('click', () => openSetup(false));
  $('scrim').addEventListener('click', () => openSetup(false));
  $('pickXml').addEventListener('click', async () => { const p = await window.mixlab.pickXml(); if (p) connectXml(p); });
  $('reloadXml').addEventListener('click', () => coll && connectXml(coll.path));
  $('addXmlWeb').addEventListener('click', () => $('fXml').click());
  $('addAudioWeb').addEventListener('click', () => $('fAudio').click());
  $('addTracks').addEventListener('click', () => $('fAudio').click());
  $('fAudio').addEventListener('change', e => { addFiles([...e.target.files]); e.target.value = ''; });
  $('fXml').addEventListener('change', e => { if (e.target.files[0]) webXml(e.target.files[0]); e.target.value = ''; });
  $('midiIn').addEventListener('change', e => midi.pickPort(e.target.value));
  $('maps').addEventListener('click', midi.mapsClick);
  $('maps').addEventListener('change', midi.mapsChange);
  $('outSel').addEventListener('change', async e => { if (!(await setOutput(e.target.value))) $('chNote').textContent = 'Couldn’t switch to that output.'; else chNote(); });
  $('cue4').addEventListener('change', e => { setCue4(e.target.checked); chNote(); });
  $('split').addEventListener('change', e => setSplit(e.target.checked));
  $('sens').addEventListener('input', e => { sens = +e.target.value; store.set('sens', sens); });

  $('side').addEventListener('click', e => { const b = e.target.closest('[data-v]'); if (!b) return; const v = b.dataset.v; view = v === 'all' || v === 'demo' ? v : +v; renderSide(); renderTable(); });
  $('q').addEventListener('input', renderTable);
  const tryLoad = async (d, en) => {
    if (mode === 'mix' && d.playing && audible(d) > 0.15) { say(`Deck ${d.k} is on air. Pause it or pull its fader down before loading another track.`); return; }
    try { await load(d, en); say(mode === 'train' ? 'Loaded. Press Restart to start a round with the tracks on the decks.' : `Loaded on Deck ${d.k}, parked on the first cue.`); }
    catch (err) { say(DESK ? 'Couldn’t open that file. It may have moved since your last rekordbox export.' : 'Couldn’t decode that file in this browser.'); }
  };
  $('tbl').addEventListener('click', e => {
    const s = e.target.closest('[data-s]'); if (s) { if (sortK === s.dataset.s) sortD = -sortD; else { sortK = s.dataset.s; sortD = 1; } renderTable(); return; }
    const row = e.target.closest('.row'), b = e.target.closest('button[data-k]'); if (!row || !b) return;
    const en = lib.find(x => x.id === +row.dataset.id); if (en) tryLoad(decks[b.dataset.k], en);
  });
  $('tbl').addEventListener('dblclick', e => {
    const row = e.target.closest('.row'); if (!row || e.target.closest('button')) return;
    const en = lib.find(x => x.id === +row.dataset.id); if (en) tryLoad(B, en);
  });
  window.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragging'); });
  window.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
  window.addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('dragging'); addFiles([...e.dataTransfer.files]); });

  // keyboard: Deck B on the arrows, Deck A on WASD
  let viaPointer = true;
  window.addEventListener('pointerdown', () => { viaPointer = true; resume(); });
  const held = {};
  const NUDGE = {ArrowLeft: [B, -1, 'slowB'], ArrowRight: [B, 1, 'fastB'], a: [A, -1, 'slowA'], d: [A, 1, 'fastA']};
  const TEMPO = {ArrowUp: [B, 1], ArrowDown: [B, -1], w: [A, 1], s: [A, -1]};
  window.addEventListener('keydown', e => {
    if (e.key === 'Tab') { viaPointer = false; return; }
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const tg = e.target, k = e.key.length === 1 ? e.key.toLowerCase() : e.key;
    if (!$('review').hidden || !$('progress').hidden) {
      if (k === 'Escape') { const c = document.querySelector('#review [data-act=close]'); if (!$('review').hidden && c) c.click(); else $('progress').hidden = true; }
      return;
    }
    if (!$('drawer').hidden || tg.tagName === 'SELECT' || (tg.tagName === 'INPUT' && tg.type !== 'range') || (!viaPointer && tg.tagName === 'BUTTON' && (k === ' ' || k === 'Enter'))) { if (k === 'Escape') openSetup(false); return; }
    resume();
    if (TEMPO[k]) { e.preventDefault(); const [d, s] = TEMPO[k]; if (!tempoLocked(d)) pitch(d, d.pitch + s * STEP[d.range] * (e.shiftKey ? 1 : 5)); }
    else if (NUDGE[k]) { e.preventDefault(); const [d, s, id] = NUDGE[k]; if (!held[k]) { held[k] = 1; setBend(d, s * 0.04); $(id).classList.add('held'); } }
    else if (k === ' ') { e.preventDefault(); if (!e.repeat) toggle(B); }
    else if (k === 'x') { if (!e.repeat) toggle(A); }
    else if (k === 'c') cue(B);
    else if (k === 'z') cue(A);
    else if (k === 'Enter') { e.preventDefault(); lockIn(); }
    else if (k === 'r') { if (!e.repeat) mode === 'train' ? startRound(false) : toggleRec(); }
    else if (k === 'n') { if (mode === 'train') startRound(true); }
  });
  const release = k => { if (held[k]) { held[k] = 0; const [d, , id] = NUDGE[k]; setBend(d, 0); $(id).classList.remove('held'); } };
  window.addEventListener('keyup', e => release(e.key.length === 1 ? e.key.toLowerCase() : e.key));
  window.addEventListener('blur', () => Object.keys(NUDGE).forEach(release));
  window.addEventListener('focus', async () => {
    if (!DESK || !coll || !coll.path) return;
    const t = await window.mixlab.fileTime(coll.path);
    if (t && coll.time && t > coll.time) { await connectXml(coll.path, true); say('Picked up your new rekordbox export.'); }
  });
  if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', listOutputs);
}

/* ================= practice time ================= */
let practice = 0, lastTick = performance.now();
const flushPractice = () => { if (practice >= 1) { prog.addPractice(Math.round(practice)); practice = 0; } };
setInterval(() => { const now = performance.now(); if (A.playing || B.playing) practice += (now - lastTick) / 1000; lastTick = now; if (practice >= 30) flushPractice(); }, 1000);
window.addEventListener('beforeunload', flushPractice);

/* ================= boot ================= */
async function boot() {
  $('deckA').innerHTML = deckHTML('A'); $('deckB').innerHTML = deckHTML('B');
  $('mx').innerHTML = stripHTML('A') + stripHTML('B');
  $('libDesk').hidden = !DESK; $('libWeb').hidden = DESK; $('addTracks').hidden = DESK;
  $('split').checked = E.split; $('cue4').checked = E.cue4; $('sens').value = sens;
  const kl = store.get('kl', {A: true, B: true}); A.kl = kl.A !== false; B.kl = kl.B !== false;
  wire();
  for (const d of DK) { range(d, d.range); for (const [b] of BANDS) eq(d.k, b, 0); }
  prog.hooks.changed = () => { prog.renderPill(); renderMixes(); };
  prog.renderPill(); renderMixes();
  setLevel(level); setMode(mode === 'mix' ? 'mix' : 'train');
  renderAll();
  try { await initEngine(); }
  catch (err) { say('Couldn’t start the audio engine (' + err.message + '). Restart Mixlab; if it keeps happening, check your audio output.'); return; }
  E.hooks.ui = ui; E.hooks.ended = () => ui();
  for (const d of DK) { setVol(d, d.vol); setKeylock(d, d.kl); }
  chNote();
  try {
    const a = addDemo('Demo groove 124', 124, 0.25, 1, 'Am'), b = addDemo('Demo groove 127', 127, 0.1, 0, 'Em');
    await load(A, a); await load(B, b);
  } catch (err) { say('Couldn’t build the demo tracks.'); }
  if (mode === 'train') say('Two demo grooves are loaded. Press Start round, or open Setup to connect your rekordbox library and controller.');
  renderAll();
  requestAnimationFrame(frame);
  midi.initMidi(midiHandlers);
  if (DESK) {
    const p = store.get('xml', '');
    if (p) connectXml(p, true).then(() => { if (coll) say(`rekordbox collection ready: ${coll.count.toLocaleString()} tracks. Pick a playlist and press Shuffle, or load two tracks.`); });
  }
}
boot();
