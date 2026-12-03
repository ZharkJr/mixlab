// Progress: XP, levels, streaks, practice time and per-skill stats, kept on this device.
import {$, esc, store, dayKey, fmtT, LV} from './core.js';

export const P = Object.assign({xp: 0, rounds: [], mixes: [], days: {}}, store.get('progress', {}));
const save = () => store.set('progress', P);
const TITLES = [[1, 'Bedroom'], [3, 'Warm-up DJ'], [6, 'Opener'], [10, 'Resident'], [15, 'Headliner'], [25, 'Legend']];
export const hooks = {changed() {}};

export function levelInfo(xp = P.xp) {
  const lvl = 1 + Math.floor(Math.sqrt(xp / 300)), cur = 300 * (lvl - 1) ** 2, next = 300 * lvl ** 2;
  const title = TITLES.filter(t => t[0] <= lvl).pop()[1];
  return {lvl, title, pct: (xp - cur) / (next - cur), toNext: next - xp};
}
function touch(sec = 0) { const k = dayKey(); P.days[k] = (P.days[k] || 0) + sec; }
export function addRound(r) {
  const xp = Math.round(r.pts * (LV[r.lv] ? LV[r.lv].xp : 1));
  P.rounds.push(Object.assign({t: Date.now(), xp}, r)); if (P.rounds.length > 3000) P.rounds.splice(0, P.rounds.length - 3000);
  P.xp += xp; touch(); save(); hooks.changed(); return xp;
}
export function addMix(meta) {
  const xp = Math.round((meta.trans || []).reduce((a, t) => a + t.score, 0) + meta.dur / 60 * 5);
  meta.xp = xp; P.mixes.unshift(meta); if (P.mixes.length > 300) P.mixes.length = 300;
  P.xp += xp; touch(); save(); hooks.changed(); return xp;
}
export function removeMix(id) { const i = P.mixes.findIndex(m => m.id === id); if (i >= 0) { P.mixes.splice(i, 1); save(); hooks.changed(); } }
export function addPractice(sec) { if (sec > 0) { touch(sec); save(); } }
export function streak() {
  let n = 0; const d = new Date();
  if (P.days[dayKey(d)] == null) d.setDate(d.getDate() - 1);
  while (P.days[dayKey(d)] != null) { n++; d.setDate(d.getDate() - 1); }
  return n;
}
const avg = a => a.length ? a.reduce((x, y) => x + y, 0) / a.length : null;

export function renderPill() {
  const L = levelInfo();
  $('lvlBadge').textContent = L.lvl; $('lvlName').textContent = L.title;
  $('xpFill').style.width = Math.round(L.pct * 100) + '%';
}

export function openProgress(openMix) {
  const L = levelInfo(), s = streak(), R = P.rounds, recent = R.slice(-20);
  const total = Object.values(P.days).reduce((a, b) => a + b, 0);
  const byLv = k => R.filter(r => r.lv === k);
  const best = k => { const a = byLv(k); return a.length ? Math.max(...a.map(r => r.pts)) : null; };
  const trans = P.mixes.flatMap(m => m.trans || []);
  const days = [...Array(14)].map((_, i) => { const d = new Date(); d.setDate(d.getDate() - 13 + i); return {k: dayKey(d), d, v: P.days[dayKey(d)] || 0}; });
  const dmax = Math.max(600, ...days.map(x => x.v));
  const lockAvg = avg(recent.map(r => Math.abs(r.ms))), gapAvg = avg(recent.map(r => Math.abs(r.gap))), timeAvg = avg(recent.map(r => r.secs));
  const tile = (label, v, sub) => `<div class="tile"><span>${label}</span><b>${v}</b>${sub ? `<small>${sub}</small>` : ''}</div>`;
  const trend = R.slice(-60);
  $('progress').innerHTML = `
  <div class="shd"><div><p class="lab">Your progress</p><h2>Level ${L.lvl}, ${esc(L.title)}</h2></div><button class="btn" data-close>Close</button></div>
  <div class="sbody">
    <div class="lvlrow"><div class="xpbig"><i style="width:${Math.round(L.pct * 100)}%"></i></div><span>${P.xp.toLocaleString()} XP, ${L.toNext.toLocaleString()} to level ${L.lvl + 1}</span></div>
    <div class="tiles">
      ${tile('Streak', s + (s === 1 ? ' day' : ' days'), s ? 'Practise today to keep it' : 'Start one today')}
      ${tile('Practice time', fmtH(total), 'All time, decks playing')}
      ${tile('Beatmatch rounds', R.length.toLocaleString(), recent.length ? `Last 20 average ${Math.round(avg(recent.map(r => r.pts)))}` : 'None yet')}
      ${tile('Mixes recorded', P.mixes.length, trans.length ? `${trans.length} transition${trans.length === 1 ? '' : 's'} reviewed` : 'Record one in Mix mode')}
    </div>
    <div class="cols2">
      <section class="pn"><h3>Practice, last 14 days</h3>
        <div class="bars">${days.map(x => `<div title="${x.k}: ${fmtH(x.v)}"><i style="height:${Math.round(x.v / dmax * 100)}%"></i><span>${x.d.toLocaleDateString(undefined, {weekday: 'narrow'})}</span></div>`).join('')}</div>
      </section>
      <section class="pn"><h3>Beatmatch score trend</h3>
        ${trend.length > 1 ? `<svg class="trend" viewBox="0 0 300 100" preserveAspectRatio="none"><polyline fill="none" stroke="#7de2a8" stroke-width="2" vector-effect="non-scaling-stroke" points="${trend.map((r, i) => `${(i / (trend.length - 1) * 300).toFixed(1)},${(100 - r.pts).toFixed(1)}`).join(' ')}"/></svg><p class="lab">Last ${trend.length} rounds, 0 to 100</p>` : '<p class="lab">Play a few rounds in Train mode to see your trend.</p>'}
      </section>
    </div>
    <div class="cols2">
      <section class="pn"><h3>Beatmatching</h3>
        <ul class="stat">
          <li><span>Best on Guided / Club / Ears only</span><b>${[best('guided'), best('club'), best('ears')].map(v => v ?? '—').join(' / ')}</b></li>
          <li><span>Average beat offset, last 20</span><b>${lockAvg == null ? '—' : lockAvg.toFixed(0) + ' ms'}</b></li>
          <li><span>Average tempo gap, last 20</span><b>${gapAvg == null ? '—' : gapAvg.toFixed(2) + ' BPM'}</b></li>
          <li><span>Average time to lock, last 20</span><b>${timeAvg == null ? '—' : timeAvg.toFixed(1) + ' s'}</b></li>
        </ul>
      </section>
      <section class="pn"><h3>Mixing</h3>
        <ul class="stat">
          <li><span>Average transition score</span><b>${trans.length ? Math.round(avg(trans.map(t => t.score))) : '—'}</b></li>
          <li><span>Beats locked during blends</span><b>${trans.length ? Math.round(avg(trans.filter(t => t.lockPct != null).map(t => t.lockPct)) * 100) + '%' : '—'}</b></li>
          <li><span>Transitions with a bass clash</span><b>${trans.length ? Math.round(trans.filter(t => t.clashBars >= 1).length / trans.length * 100) + '%' : '—'}</b></li>
          <li><span>Harmonic transitions</span><b>${trans.filter(t => t.keys).length ? Math.round(trans.filter(t => t.keys && t.keys !== 'clash').length / trans.filter(t => t.keys).length * 100) + '%' : '—'}</b></li>
        </ul>
      </section>
    </div>
    <section class="pn"><h3>Recorded mixes</h3>
      ${P.mixes.length ? `<div class="mixlist">${P.mixes.slice(0, 30).map(m => `<button data-mix="${esc(m.id)}"><span>${new Date(m.t).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'})}</span><span>${fmtT(m.dur)}, ${(m.trans || []).length} transition${(m.trans || []).length === 1 ? '' : 's'}</span><b>${m.score ?? '—'}</b></button>`).join('')}</div>` : '<p class="lab">Switch to Mix mode, press Record and play a mix. You’ll get a review of every transition.</p>'}
    </section>
  </div>`;
  $('progress').hidden = false;
  $('progress').onclick = e => {
    if (e.target.closest('[data-close]')) $('progress').hidden = true;
    const m = e.target.closest('[data-mix]'); if (m) { $('progress').hidden = true; openMix(m.dataset.mix); }
  };
}
const fmtH = s => s < 3600 ? Math.round(s / 60) + ' min' : (s / 3600).toFixed(1) + ' h';
