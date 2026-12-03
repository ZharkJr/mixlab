// Controller support over Web MIDI: learn any control by moving it, then route messages.
import {$, esc, store, DESK} from './core.js';

const PER_DECK = [['tempo', 'tempo fader', 'fader'], ['jog', 'jog wheel', 'jog'], ['play', 'play/pause', 'button'], ['cue', 'cue', 'button'], ['mt', 'master tempo', 'button'],
  ['vol', 'channel fader', 'fader'], ['hi', 'EQ hi', 'fader'], ['mid', 'EQ mid', 'fader'], ['low', 'EQ low', 'fader']];
export const TARGETS = [
  ...['A', 'B'].flatMap((k, i) => PER_DECK.map(([id, label, kind]) => ({id: k + '.' + id, group: `Deck ${i + 1} (${k})`, label, kind}))),
  {id: 'xf', group: 'Mixer and app', label: 'Crossfader', kind: 'fader'},
  {id: 'lock', group: 'Mixer and app', label: 'Lock in (any spare button)', kind: 'button'},
  {id: 'rec', group: 'Mixer and app', label: 'Record mix (any spare button)', kind: 'button'}
];
let midi = null, port = null, maps = store.get('maps2', {}), learn = null, wizard = false, H = {}, flashT = 0;
const hold = {};

export async function initMidi(handlers) {
  H = handlers;
  render();
  if (!navigator.requestMIDIAccess) { note('This browser has no MIDI access. Use the Mixlab desktop app to train with your controller.'); return; }
  try { midi = await navigator.requestMIDIAccess({sysex: false}); }
  catch (e) { note(DESK ? `Couldn’t open MIDI (${e.message}). Reconnect the controller, close rekordbox and restart Mixlab.` : 'MIDI isn’t available on this web page. Use the Mixlab desktop app to train with your controller.'); return; }
  midi.onstatechange = ports; ports();
}
const note = t => { $('midiNote').textContent = t; status(); };
function ports() {
  const ins = [...midi.inputs.values()], saved = store.get('midiIn', '');
  $('midiIn').innerHTML = '<option value="">No controller</option>' + ins.map(p => `<option value="${esc(p.id)}">${esc(p.name)}</option>`).join('');
  use(ins.find(p => p.name === saved) || ins.find(p => /rx3|xdj|pioneer|ddj|alphatheta/i.test(p.name)) || null);
}
export function pickPort(id) { use(midi && id ? midi.inputs.get(id) : null); }
function use(p) {
  if (port) port.onmidimessage = null;
  port = p; if (port) { port.onmidimessage = onMsg; store.set('midiIn', port.name); }
  $('midiIn').value = port ? port.id : '';
  status(); render();
}
function status() {
  $('ctlName').textContent = port ? port.name : midi ? 'No controller' : 'Controller off';
  $('ctlDot').className = 'dot' + (port ? ' on' : '');
}
const desc = m => {
  if (!m) return 'Not set';
  const ch = (m.st & 15) + 1, ty = m.st & 0xF0;
  if (m.type === 'pb') return `Pitch bend, ch ${ch}` + (m.inv ? ', inverted' : '');
  return `${ty === 0x90 ? 'Note' : 'CC'} ${m.d1}, ch ${ch}` + (m.lsb ? ', 14-bit' : '') + (m.type === 'rel' ? ', relative' : '') + (m.inv ? ', inverted' : '');
};
export function render() {
  const set = TARGETS.filter(t => maps[t.id]).length;
  let html = `<div class="wiz">${wizard && learn ? `<b>Move: ${esc(TARGETS.find(t => t.id === learn.id).group)} ${esc(TARGETS.find(t => t.id === learn.id).label)}</b><span class="tr"><button class="btn xs" data-wiz="skip">Skip</button><button class="btn xs" data-wiz="stop">Stop</button></span>`
    : `<span>${set} of ${TARGETS.length} controls learned</span><button class="btn xs pri" data-wiz="start" ${port ? '' : 'disabled'}>Learn all</button>`}</div>`;
  let g = '';
  for (const t of TARGETS) {
    if (t.group !== g) { g = t.group; html += `<div class="mapg">${esc(g)}</div>`; }
    const m = maps[t.id], l = learn && learn.id === t.id;
    html += `<div class="map${l ? ' learning' : ''}"><div>${esc(t.label)}<small class="${m ? 'ok' : ''}">${l ? 'Move it now…' : esc(desc(m))}</small></div>
      ${t.kind === 'fader' && m ? `<label class="chk" style="margin:0"><input type="checkbox" data-inv="${t.id}" ${m.inv ? 'checked' : ''}> Invert</label>` : '<span></span>'}
      <span class="tr" style="flex-wrap:nowrap"><button class="btn xs" data-learn="${t.id}" ${port ? '' : 'disabled'}>${l ? 'Cancel' : 'Learn'}</button>${m ? `<button class="btn xs" data-clear="${t.id}">Clear</button>` : ''}</span></div>`;
  }
  $('maps').innerHTML = html;
}
export function mapsClick(e) {
  const w = e.target.closest('[data-wiz]'), l = e.target.closest('[data-learn]'), c = e.target.closest('[data-clear]');
  if (w) {
    if (w.dataset.wiz === 'start') { wizard = true; learn = {id: TARGETS[0].id, buf: []}; }
    else if (w.dataset.wiz === 'skip') advance();
    else { wizard = false; cancel(); }
    render(); return;
  }
  if (l) { wizard = false; if (learn && learn.id === l.dataset.learn) cancel(); else learn = {id: l.dataset.learn, buf: []}; render(); }
  if (c) { delete maps[c.dataset.clear]; store.set('maps2', maps); render(); }
}
export function mapsChange(e) { const i = e.target.dataset.inv; if (i && maps[i]) { maps[i].inv = e.target.checked; store.set('maps2', maps); render(); } }
export function cancel() { if (learn) clearTimeout(learn.timer); learn = null; wizard = false; render(); }
export const learning = () => !!learn;
function advance() {
  if (learn) clearTimeout(learn.timer);
  const i = TARGETS.findIndex(t => t.id === (learn && learn.id));
  learn = wizard && i >= 0 && i < TARGETS.length - 1 ? {id: TARGETS[i + 1].id, buf: [], quiet: performance.now()} : null;
  if (!learn) wizard = false;
  render();
}
function onMsg(ev) {
  const [st, d1, d2 = 0] = ev.data;
  if (st >= 0xF0) return;
  const now = performance.now();
  if (now - flashT > 120) { flashT = now; $('ctlDot').classList.add('flash'); setTimeout(() => $('ctlDot').classList.remove('flash'), 80); }
  if (learn) {
    if (learn.quiet && now - learn.quiet < 600) return; // ignore the tail of the previous control in the wizard
    learn.buf.push([st, d1, d2]); learnTick(); return;
  }
  dispatch(st, d1, d2);
}
function learnTick() {
  const t = TARGETS.find(x => x.id === learn.id);
  if (t.kind === 'button') {
    const m = learn.buf.find(m => ((m[0] & 0xF0) === 0x90 || (m[0] & 0xF0) === 0xB0) && m[2] > 0);
    if (m) done({type: 'btn', st: m[0], d1: m[1]});
    return;
  }
  clearTimeout(learn.timer);
  learn.timer = setTimeout(() => done(analyse(t.kind, learn.buf)), learn.buf.length > 40 ? 300 : 800);
}
function analyse(kind, buf) {
  const cnt = new Map();
  for (const m of buf) {
    const ty = m[0] & 0xF0;
    if (ty !== 0xB0 && ty !== 0xE0) continue;
    if (ty === 0xB0 && m[1] >= 32 && m[1] < 64 && buf.some(x => x[0] === m[0] && x[1] === m[1] - 32)) continue;
    const k = ty === 0xE0 ? m[0] + ':pb' : m[0] + ':' + m[1];
    cnt.set(k, (cnt.get(k) || 0) + 1);
  }
  if (!cnt.size) return null;
  const [k] = [...cnt.entries()].sort((a, b) => b[1] - a[1])[0];
  const [sts, d] = k.split(':'), st = +sts;
  if (d === 'pb') return kind === 'jog' ? null : {type: 'pb', st};
  const d1 = +d, vals = buf.filter(m => m[0] === st && m[1] === d1).map(m => m[2]);
  if (kind === 'jog') return {type: 'rel', st, d1, enc: vals.every(v => Math.abs(v - 64) <= 30) ? '64' : '2c'};
  return {type: 'cc', st, d1, lsb: d1 < 32 && buf.some(x => x[0] === st && x[1] === d1 + 32)};
}
function done(m) {
  if (!learn) return;
  if (m) {
    for (const [id, o] of Object.entries(maps)) if (id !== learn.id && o && o.st === m.st && o.d1 === m.d1 && o.type === m.type) delete maps[id];
    maps[learn.id] = m; store.set('maps2', maps);
  }
  if (wizard) advance(); else { learn = null; render(); }
}
function dispatch(st, d1, d2) {
  for (const [id, m] of Object.entries(maps)) {
    if (!m) continue;
    if (m.type === 'btn') { if (st === m.st && d1 === m.d1 && d2 > 0) H.fire(id); }
    else if (m.type === 'pb') { if (st === m.st) val(id, (d1 | (d2 << 7)) / 16383, m); }
    else if (m.type === 'cc') {
      if (st === m.st && d1 === m.d1) { hold[id + 'm'] = d2; val(id, m.lsb ? ((d2 << 7) | (hold[id + 'l'] || 0)) / 16383 : d2 / 127, m); }
      else if (m.lsb && st === m.st && d1 === m.d1 + 32) { hold[id + 'l'] = d2; val(id, (((hold[id + 'm'] || 0) << 7) | d2) / 16383, m); }
    }
    else if (m.type === 'rel') { if (st === m.st && d1 === m.d1) H.jog(id[0], m.enc === '64' ? d2 - 64 : (d2 < 64 ? d2 : d2 - 128)); }
  }
}
const val = (id, v, m) => H.value(id, m.inv ? 1 - v : v);
