// Mix review: find every transition in a recorded mix and score it.
// Row layout: [t, posA, rateA, playA, audA, lowA, posB, rateB, playB, audB, lowB, xf]
import {$, esc, fmtT, clamp, beatAt, bpmAt, keyCompat, camelotStr, phase} from './core.js';

const AUD = 0.15, LOUD = 0.3, CLASH_EQ = -0.25;
function trackAt(mix, k, t) { let tr = null; for (const e of mix.events) if (e.k === k && e.t <= t + 0.05) tr = e.tr; return tr; }

export function analyseMix(mix) {
  const R = mix.rows, ov = [];
  let cur = null;
  for (let i = 0; i < R.length; i++) {
    const r = R[i], both = r[4] > AUD && r[9] > AUD;
    if (both) { if (!cur) cur = {i0: i, i1: i}; else cur.i1 = i; }
    else if (cur && r[0] - R[cur.i1][0] > 1.5) { ov.push(cur); cur = null; }
  }
  if (cur) ov.push(cur);
  const trans = ov.filter(o => R[o.i1][0] - R[o.i0][0] >= 3).map((o, n) => transition(mix, o, n + 1));
  const overall = trans.length ? Math.round(trans.reduce((a, t) => a + t.score, 0) / trans.length) : null;
  return {trans, overall, dur: R.length ? R[R.length - 1][0] : 0};
}

function transition(mix, o, n) {
  const R = mix.rows, t0 = R[o.i0][0], t1 = R[o.i1][0];
  const pre = R[Math.max(0, o.i0 - 15)], post = R[Math.min(R.length - 1, o.i1 + 15)];
  const aPre = pre[4] > AUD, bPre = pre[9] > AUD, aPost = post[4] > AUD, bPost = post[9] > AUD;
  const from = aPre && !bPre ? 'A' : bPre && !aPre ? 'B' : (aPost && !bPost ? 'B' : 'A');
  const to = from === 'A' ? 'B' : 'A';
  const trA = trackAt(mix, 'A', t0), trB = trackAt(mix, 'B', t0);
  const gA = trA && trA.grid, gB = trB && trB.grid;
  const offs = []; let clash = 0, gapSum = 0, gapN = 0;
  for (let i = o.i0; i <= o.i1; i++) {
    const r = R[i];
    if (!(r[4] > AUD && r[9] > AUD)) continue;
    if (gA && gB && r[3] && r[8]) {
      const p = phase(gA, r[1], r[2], gB, r[6]);
      offs.push([r[0], p.ms]);
      gapSum += bpmAt(gB, r[6]) * r[7] - bpmAt(gA, r[1]) * r[2]; gapN++;
    }
    if (r[5] > CLASH_EQ && r[10] > CLASH_EQ && r[4] > LOUD && r[9] > LOUD) clash += 1 / (mix.sr || 10);
  }
  const ref = gA ? bpmAt(gA, R[o.i0][1]) * R[o.i0][2] : 124;
  const clashBars = clash * ref / 240;
  const lockPct = offs.length ? offs.filter(x => Math.abs(x[1]) < 15).length / offs.length : null;
  const avgOff = offs.length ? offs.reduce((a, x) => a + Math.abs(x[1]), 0) / offs.length : null;
  const keys = keyCompat(trA && trA.key, trB && trB.key);
  const r0 = R[o.i0];
  const known = gA && gB && gA.src !== 'est' && gB.src !== 'est';
  const bar = known ? phase(gA, r0[1], r0[2], gB, r0[6]).bar : null;
  const score = Math.round(50 * (lockPct ?? 0.5) + 25 * clamp(1 - clashBars / 4, 0, 1) + 15 * (keys == null ? 0.5 : keys === 'clash' ? 0 : 1) + 10 * (bar == null ? 0.5 : bar === 0 ? 1 : 0));
  const issues = [];
  if (lockPct != null && lockPct < 0.8) issues.push([1 - lockPct, avgOff > 25 ? `The beats were apart for much of this blend (average ${avgOff.toFixed(0)} ms). Lock the tempo before you bring the fader up.` : `The beats wandered during the blend. Keep a hand near the jog and correct small drifts early.`]);
  if (clashBars >= 1) issues.push([clashBars / 4, `Both basslines played together for about ${clashBars.toFixed(1)} bars. Cut the low on the incoming track, then swap the lows on a phrase change.`]);
  if (keys === 'clash') issues.push([0.5, `${camelotStr(trA.key) || trA.key} into ${camelotStr(trB.key) || trB.key} clashes harmonically. Try a neighbouring key on the Camelot wheel, or keep this blend short.`]);
  if (bar) issues.push([0.3, `The bars didn’t line up: the incoming 1 landed ${bar} beat${bar > 1 ? 's' : ''} off. Start the new track on the downbeat.`]);
  issues.sort((a, b) => b[0] - a[0]);
  return {n, t0, t1, from, to, fromTr: from === 'A' ? trA : trB, toTr: from === 'A' ? trB : trA, lockPct, avgOff, gap: gapN ? gapSum / gapN : null,
    clashBars, keys, bar, score, offs, tip: issues.length ? issues[0][1] : 'Clean blend: beats locked, lows managed, keys compatible.'};
}

export const summary = (mix, an) => ({id: mix.id, t: mix.t, dur: an.dur, score: an.overall,
  trans: an.trans.map(t => ({score: t.score, lockPct: t.lockPct, clashBars: t.clashBars, keys: t.keys}))});

let raf = 0;
export function openReview(mix, an, audioUrl, actions) {
  const el = $('review');
  const name = t => t ? esc(t.name) : 'Unknown track';
  el.innerHTML = `
  <div class="shd"><div><p class="lab">Mix review, ${new Date(mix.t).toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'})}</p>
    <h2>${an.overall == null ? 'No transitions found' : `Mix score ${an.overall}`}</h2></div>
    <div class="tr">${actions.exportAudio ? '<button class="btn" data-act="export">Save audio</button>' : ''}${actions.remove ? '<button class="btn" data-act="delete">Delete</button>' : ''}<button class="btn" data-act="close">Close</button></div></div>
  <div class="sbody">
    <div class="tiles">
      <div class="tile"><span>Length</span><b>${fmtT(an.dur)}</b></div>
      <div class="tile"><span>Transitions</span><b>${an.trans.length}</b></div>
      <div class="tile"><span>Beats locked in blends</span><b>${pct(avg(an.trans.map(t => t.lockPct)))}</b></div>
      <div class="tile"><span>Bass clash time</span><b>${an.trans.reduce((a, t) => a + t.clashBars, 0).toFixed(1)} bars</b></div>
    </div>
    <section class="pn tl">
      <div class="tlh"><button class="btn play" id="rvPlay" ${audioUrl ? '' : 'disabled'}>Play</button><span class="n" id="rvTime">0:00 / ${fmtT(an.dur)}</span>
        <span class="lab">${audioUrl ? 'Click the timeline to jump.' : 'Audio wasn’t saved for this mix.'}</span>
        <span class="lgd"><i style="background:#4cc2ff"></i>Deck A<i style="background:#ff5c8a"></i>Deck B<i style="background:#ff6b6b"></i>Bass clash</span></div>
      <div class="fig"><canvas id="rvCv"></canvas></div>
      ${audioUrl ? `<audio id="rvAudio" src="${audioUrl}" preload="auto"></audio>` : ''}
    </section>
    ${an.trans.length ? `<div class="tcards">${an.trans.map(t => `
      <article class="pn tcard">
        <div class="tch"><b>Transition ${t.n}</b><span class="n">${fmtT(t.t0)} to ${fmtT(t.t1)}</span><span class="tsc ${t.score >= 80 ? 'g' : t.score >= 55 ? 'w' : 'r'}">${t.score}</span></div>
        <p class="tnames"><span class="d${t.from}">${t.from}</span>${name(t.fromTr)} <em>into</em> <span class="d${t.to}">${t.to}</span>${name(t.toTr)}</p>
        <div class="facts">
          <span>Beats locked<b>${pct(t.lockPct)}${t.avgOff != null ? `, avg ${t.avgOff.toFixed(0)} ms` : ''}</b></span>
          <span>Tempo gap<b>${t.gap == null ? '—' : (t.gap >= 0 ? '+' : '−') + Math.abs(t.gap).toFixed(2) + ' BPM'}</b></span>
          <span>Bass clash<b>${t.clashBars < 0.25 ? 'none' : t.clashBars.toFixed(1) + ' bars'}</b></span>
          <span>Keys<b>${t.keys == null ? 'unknown' : esc((camelotStr(t.fromTr.key) || t.fromTr.key) + ' to ' + (camelotStr(t.toTr.key) || t.toTr.key) + ', ' + t.keys)}</b></span>
          <span>Bars<b>${t.bar == null ? 'needs rekordbox grids' : t.bar === 0 ? 'lined up' : t.bar + ' beat' + (t.bar > 1 ? 's' : '') + ' off'}</b></span>
          <span>Length<b>${fmtT(t.t1 - t.t0)}</b></span>
        </div>
        <p class="msg">${esc(t.tip)}</p>
        ${audioUrl ? `<button class="btn xs" data-jump="${Math.max(0, t.t0 - 4)}">Listen from ${fmtT(Math.max(0, t.t0 - 4))}</button>` : ''}
      </article>`).join('')}</div>` : '<p class="lab" style="padding:8px 2px">A transition is when both decks are audible for a few seconds. Bring the second track in over the first and the review will break it down.</p>'}
  </div>`;
  el.hidden = false;
  const cv = $('rvCv'), au = $('rvAudio');
  const draw = () => drawTimeline(cv, mix, an, au ? au.currentTime : -1);
  const ro = new ResizeObserver(draw); ro.observe(cv);
  const loop = () => { draw(); if (au) $('rvTime').textContent = `${fmtT(au.currentTime)} / ${fmtT(an.dur)}`; raf = requestAnimationFrame(loop); };
  cancelAnimationFrame(raf); raf = requestAnimationFrame(loop);
  const close = () => { cancelAnimationFrame(raf); ro.disconnect(); if (au) au.pause(); el.hidden = true; el.innerHTML = ''; if (actions.closed) actions.closed(); };
  if (au) { au.onplay = au.onpause = () => { $('rvPlay').textContent = au.paused ? 'Play' : 'Pause'; $('rvPlay').classList.toggle('on', !au.paused); }; }
  el.onclick = async e => {
    const a = e.target.closest('[data-act]'), j = e.target.closest('[data-jump]');
    if (a && a.dataset.act === 'close') close();
    if (a && a.dataset.act === 'export') actions.exportAudio();
    if (a && a.dataset.act === 'delete') { if (!a.dataset.sure) { a.dataset.sure = 1; a.textContent = 'Click again to delete'; setTimeout(() => { if (a.isConnected) { delete a.dataset.sure; a.textContent = 'Delete'; } }, 4000); } else if (await actions.remove()) close(); }
    if (j && au) { au.currentTime = +j.dataset.jump; au.play().catch(() => {}); }
    if (e.target.id === 'rvPlay' && au) { au.paused ? au.play().catch(() => {}) : au.pause(); }
  };
  cv.onclick = e => { if (!au) return; const r = cv.getBoundingClientRect(); au.currentTime = clamp((e.clientX - r.left) / r.width, 0, 1) * an.dur; };
}
const avg = a => { const v = a.filter(x => x != null); return v.length ? v.reduce((x, y) => x + y, 0) / v.length : null; };
const pct = v => v == null ? '—' : Math.round(v * 100) + '%';

function drawTimeline(cv, mix, an, now) {
  const W = cv.clientWidth, H = cv.clientHeight, dpr = window.devicePixelRatio || 1;
  if (!W || !H) return;
  if (cv.width !== Math.round(W * dpr)) { cv.width = Math.round(W * dpr); cv.height = Math.round(H * dpr); }
  const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
  const R = mix.rows, dur = Math.max(1, an.dur), x = t => t / dur * W;
  const lA = [8, 34], lB = [46, 34], pl = [100, H - 128], ax = H - 18;
  g.font = '12px Inter, sans-serif';
  for (const t of an.trans) { g.fillStyle = 'rgba(255,255,255,.05)'; g.fillRect(x(t.t0), 0, Math.max(2, x(t.t1) - x(t.t0)), ax); g.fillStyle = '#8d929c'; g.fillText(String(t.n), x(t.t0) + 4, pl[0] + 14); }
  const lane = ([y, h], col, ia, ilow) => {
    g.fillStyle = '#121317'; g.fillRect(0, y, W, h);
    g.fillStyle = col;
    for (let i = 0; i < R.length; i++) { const r = R[i], v = Math.min(1, r[ia]); if (v <= 0.01) continue; const w = Math.max(1, W / R.length + 0.5); g.globalAlpha = 0.25 + 0.75 * (r[ilow] > CLASH_EQ ? 1 : 0.4); g.fillRect(x(r[0]), y + h - v * h, w, v * h); }
    g.globalAlpha = 1;
  };
  lane(lA, '#4cc2ff', 4, 5); lane(lB, '#ff5c8a', 9, 10);
  g.fillStyle = '#8d929c'; g.fillText('A', 4, lA[0] + 13); g.fillText('B', 4, lB[0] + 13);
  // bass clash bands
  g.fillStyle = 'rgba(255,107,107,.75)';
  for (const r of R) if (r[4] > LOUD && r[9] > LOUD && r[5] > CLASH_EQ && r[10] > CLASH_EQ) g.fillRect(x(r[0]), lB[0] + lB[1] + 3, Math.max(1, W / R.length + 0.5), 5);
  // offset plot
  const [py, ph] = pl, mid = py + ph / 2, sc = ph / 2 / 40;
  g.fillStyle = '#0d0e11'; g.fillRect(0, py, W, ph);
  g.fillStyle = 'rgba(125,226,168,.08)'; g.fillRect(0, mid - 15 * sc, W, 30 * sc);
  g.strokeStyle = '#2f323a'; g.beginPath(); g.moveTo(0, mid); g.lineTo(W, mid); g.stroke();
  g.fillStyle = '#5d626c'; g.fillText('+40 ms', W - 46, py + 12); g.fillText('−40 ms', W - 46, py + ph - 4); g.fillText('Beat offset in blends', 8, py + ph - 4);
  for (const t of an.trans) {
    for (let i = 1; i < t.offs.length; i++) {
      const [ta, a] = t.offs[i - 1], [tb, b] = t.offs[i];
      if (tb - ta > 0.5) continue;
      const m = Math.max(Math.abs(a), Math.abs(b));
      g.strokeStyle = m < 15 ? '#7de2a8' : m < 30 ? '#ffbf5a' : '#ff6b6b'; g.lineWidth = 2;
      g.beginPath(); g.moveTo(x(ta), mid - clamp(a, -40, 40) * sc); g.lineTo(x(tb), mid - clamp(b, -40, 40) * sc); g.stroke();
    }
  }
  g.lineWidth = 1;
  // time axis
  g.fillStyle = '#5d626c'; const step = dur > 1800 ? 300 : dur > 600 ? 120 : dur > 180 ? 60 : 15;
  for (let t = 0; t <= dur; t += step) { const xx = x(t); g.fillRect(xx, ax, 1, 4); if (xx < W - 30) g.fillText(fmtT(t), xx + 3, H - 3); }
  if (now >= 0) { g.fillStyle = '#fff'; g.fillRect(x(now) - 1, 0, 2, ax); }
}
