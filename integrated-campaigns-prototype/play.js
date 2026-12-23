// play.js: the one-year play view. Campaigns play out delivery by delivery across the district.
// The generator is pure (no DOM) so it can be tested in Node. start() draws the page.

import { WORLD, generateTile, schedule, drawGround } from './ground.js';

export const YEAR_DAYS = 365;

// Each disease has its own colour. An integrated campaign shows two or more colours.
export const DISEASES = {
  smc: { name: 'Malaria (SMC)', color: '#E4572E', ctype: 'Drug administration' },
  polio: { name: 'Polio', color: '#2E86AB', ctype: 'Vaccination' },
  bednets: { name: 'Bednets', color: '#3BB273', ctype: 'Vector control' }
};

// The seed geography. Positions come from the seed household coordinates; the map is schematic (no base map).
export const VILLAGES = [
  { id: 'A', name: 'Village A', lat: -12.97, lng: 28.63, pop: 90000, nudge: [-30, 10], label: 'below' },
  { id: 'B', name: 'Village B', lat: -12.98, lng: 28.64, pop: 60000, nudge: [34, -8], label: 'above' },
  { id: 'M', name: 'Mansa', lat: -11.20, lng: 28.88, pop: 110000, nudge: [0, 0] },
  { id: 'Sa', name: 'Samfya', lat: -11.36, lng: 29.55, pop: 80000, nudge: [0, 0] },
  { id: 'K', name: 'Kasama', lat: -10.21, lng: 31.18, pop: 100000, nudge: [0, 0] },
  { id: 'Ch', name: 'Chinsali', lat: -10.55, lng: 32.07, pop: 60000, nudge: [0, 0] }
];

// District reference: 500,000 people, 150,000 of them children. A third of children are under 5 (assumed), and SMC and polio target under-5s.
export const DISTRICT = { pop: 500000, children: 150000, under5: 50000 };
const UNDER5_SHARE = 0.1; // under-5s as a share of all people (a third of the 30% who are children)

// Playback speeds. The first is the default for the demo.
export const SPEEDS = [
  { id: 'demo', label: 'Demo: one year in about 90 s', daysPerSec: YEAR_DAYS / 90 },
  { id: 'slow', label: 'Slow: one year in about 6 min', daysPerSec: YEAR_DAYS / 360 },
  { id: 'x200', label: '200x real time: one year in about 44 h', daysPerSec: 200 / 86400 }
];

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Day 0 is 1 January 2027.
export function dateOf(day) {
  return new Date(Date.UTC(2027, 0, 1 + Math.floor(day))).toISOString().slice(0, 10);
}

// 34 campaigns across the year. The first 20 are integrated (two or three diseases each); the other 14 are single-disease.
export function generate(seed = 42) {
  const r = mulberry32(seed);
  const shuffle = arr => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a;
  };
  const PROGS = Object.keys(DISEASES);
  const VIDS = VILLAGES.map(v => v.id);
  const N = 34, INTEGRATED = 20;
  const campaigns = [];
  for (let i = 0; i < N; i++) {
    const lead = PROGS[i % PROGS.length];
    const others = PROGS.filter(p => p !== lead);
    const n = i < INTEGRATED ? (r() < 0.35 ? 3 : 2) : 1;
    const progs = [lead, ...shuffle(others).slice(0, n - 1)];
    const vils = shuffle(VIDS).slice(0, 1 + Math.floor(r() * 3)).sort();
    const dur = 14 + Math.floor(r() * 17);
    const start = Math.min(YEAR_DAYS - dur, Math.floor((i / N) * 330 + r() * 15));
    campaigns.push({
      id: 'D' + String(i + 1).padStart(2, '0'), lead, progs, villages: vils,
      start, dur, end: start + dur - 1, integrated: progs.length > 1
    });
  }
  // One delivery event per campaign, village, programme and day. Each carries its doses and a visual batch size.
  const events = [];
  for (const c of campaigns) {
    for (const v of c.villages) {
      const pop = VILLAGES.find(x => x.id === v).pop;
      for (const p of c.progs) {
        const share = 0.6 + 0.3 * r();
        const perDay = Math.round((pop * share * (p === 'bednets' ? 1 : UNDER5_SHARE)) / c.dur);
        for (let d = c.start; d <= c.end; d++) {
          events.push({ day: d, v, p, c: c.id, doses: perDay, batch: 2 + Math.floor(r() * 4), rx: r(), ry: r() });
        }
      }
    }
  }
  events.sort((a, b) => a.day - b.day || a.c.localeCompare(b.c));
  return { campaigns, events };
}


// ---- Browser page ----

export function start(doc) {
  if (typeof doc === 'undefined' || !doc.getElementById('map')) return;
  const { campaigns, events } = generate(42);
  const tile = generateTile(11);
  const sched = schedule(tile, campaigns, 'A', 7);
  const weight = VILLAGES.find(v => v.id === 'A').pop / tile.people; // real people behind each dot
  const vilA = VILLAGES.find(v => v.id === 'A');
  const colors = Object.fromEntries(Object.entries(DISEASES).map(([k, d]) => [k, d.color]));
  const mapCv = doc.getElementById('map'), tlCv = doc.getElementById('timeline');
  const mctx = mapCv.getContext('2d'), tctx = tlCv.getContext('2d');
  const dpr = Math.max(1, Math.min(2, (typeof devicePixelRatio === 'number' ? devicePixelRatio : 1)));
  const $ = id => doc.getElementById(id);
  const st = { t: 0, playing: false, speed: SPEEDS[0], ptr: 0, dosesBy: {}, vp: {}, lastDay: -1, last: performance.now(), cam: { cx: WORLD.w / 2, cy: WORLD.h / 2, s: null } };
  Object.keys(DISEASES).forEach(p => { st.dosesBy[p] = 0; });
  VILLAGES.forEach(v => { st.vp[v.id] = {}; Object.keys(DISEASES).forEach(p => { st.vp[v.id][p] = 0; }); });
  // Unique people reached, estimated per village: target people covered by doses, saturating at the target.
  const targetOf = (v, p) => (p === 'bednets' ? v.pop : v.pop * UNDER5_SHARE);
  const uniqueReached = p => VILLAGES.reduce((a, v) => { const T = targetOf(v, p); return a + T * (1 - Math.exp(-st.vp[v.id][p] / T)); }, 0);
  const districtTarget = p => (p === 'bednets' ? DISTRICT.pop : DISTRICT.under5);

  // Controls
  $('speed').innerHTML = SPEEDS.map((s, i) => `<option value="${i}">${s.label}</option>`).join('');
  $('legend').innerHTML = Object.entries(DISEASES).map(([k, d]) => `<span class="key"><i style="background:${d.color}"></i>${d.name}</span>`).join('')
    + `<span class="key"><i class="ring" style="border-color:#9A9A9A"></i>no campaign running</span>`
    + `<span class="key"><i class="ring dash" style="border-color:#1F1F1F"></i>campaign running</span>`
    + `<span class="key"><i class="ring" style="border-color:#1F1F1F;border-style:solid"></i>everyone eligible reached</span>`
    + `<span class="key"><i class="dot"></i>person, not yet reached</span>`;
  const setPlay = on => { st.playing = on; $('play').textContent = on ? 'Pause' : 'Play'; };
  $('play').onclick = () => {
    if (st.t >= YEAR_DAYS - 0.01) seek(0);
    setPlay(!st.playing);
  };
  $('reset').onclick = () => { setPlay(false); seek(0); };
  $('speed').onchange = e => { st.speed = SPEEDS[Number(e.target.value)]; };
  $('scrub').oninput = e => { setPlay(false); seek(Number(e.target.value)); };
  tlCv.onclick = e => {
    const { w } = size(tlCv);
    const x = e.clientX - tlCv.getBoundingClientRect().left;
    setPlay(false);
    seek(Math.max(0, Math.min(YEAR_DAYS - 0.01, (x / w) * YEAR_DAYS)));
  };

  // Zoom and pan: buttons, the mouse wheel, and dragging.
  const fitScale = () => Math.min(mapCv.clientWidth / WORLD.w, mapCv.clientHeight / WORLD.h);
  const zoomBy = f => { if (st.cam.s == null) st.cam.s = fitScale() * 1.5; st.cam.s = Math.max(0.6, Math.min(8, st.cam.s * f)); };
  $('zin').onclick = () => zoomBy(1.25);
  $('zout').onclick = () => zoomBy(0.8);
  $('zfit').onclick = () => { st.cam = { cx: WORLD.w / 2, cy: WORLD.h / 2, s: null }; };
  mapCv.addEventListener('wheel', e => { e.preventDefault(); zoomBy(e.deltaY < 0 ? 1.12 : 1 / 1.12); }, { passive: false });
  let drag = null;
  mapCv.addEventListener('pointerdown', e => { drag = { x: e.clientX, y: e.clientY }; mapCv.setPointerCapture(e.pointerId); });
  mapCv.addEventListener('pointermove', e => {
    if (!drag) return;
    if (st.cam.s == null) st.cam.s = fitScale() * 1.5;
    st.cam.cx -= (e.clientX - drag.x) / st.cam.s; st.cam.cy -= (e.clientY - drag.y) / st.cam.s;
    drag = { x: e.clientX, y: e.clientY };
  });
  mapCv.addEventListener('pointerup', () => { drag = null; });

  function size(cv) {
    const w = cv.clientWidth, h = cv.clientHeight;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) {
      cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr);
    }
    return { w, h };
  }

  // Counters for every delivery up to `to`.
  function advance(to) {
    while (st.ptr < events.length && events[st.ptr].day < to) {
      const e = events[st.ptr++];
      st.dosesBy[e.p] += e.doses;
      st.vp[e.v][e.p] += e.doses;
    }
    st.t = to;
  }
  function seek(to) {
    st.ptr = 0;
    Object.keys(st.dosesBy).forEach(p => { st.dosesBy[p] = 0; });
    VILLAGES.forEach(v => Object.keys(st.vp[v.id]).forEach(p => { st.vp[v.id][p] = 0; }));
    st.t = 0;
    advance(to);
    st.lastDay = -1;
  }

  function activeAt(t) {
    return campaigns.filter(c => t >= c.start && t < c.end + 1);
  }

  function drawMap() {
    const { w, h } = size(mapCv);
    mctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (st.cam.s == null) st.cam.s = fitScale() * 1.5;
    const activeProgs = [...new Set(activeAt(st.t).filter(c => c.villages.includes('A')).flatMap(c => c.progs))];
    drawGround(mctx, w, h, tile, st.cam, st.t, sched, colors, activeProgs, st.headline || '');
  }

  function drawTimeline() {
    const { w, h } = size(tlCv);
    tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    tctx.clearRect(0, 0, w, h);
    tctx.fillStyle = '#FFFFFF'; tctx.fillRect(0, 0, w, h);
    const left = 110, right = w - 12, top = 26, laneH = (h - top - 10) / 3;
    const X = day => left + (day / YEAR_DAYS) * (right - left);
    tctx.font = '11px system-ui, sans-serif'; tctx.fillStyle = '#6B6B6B'; tctx.textAlign = 'left';
    ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'].forEach((m, i) => {
      const day = [0,31,59,90,120,151,181,212,243,273,304,334][i];
      tctx.fillText(m, X(day) + 2, 14);
      tctx.strokeStyle = '#EEEBE6'; tctx.beginPath(); tctx.moveTo(X(day), top); tctx.lineTo(X(day), h); tctx.stroke();
    });
    Object.entries(DISEASES).forEach(([p, d], li) => {
      const y0 = top + li * laneH;
      tctx.fillStyle = '#1F1F1F'; tctx.font = '600 12px system-ui, sans-serif';
      tctx.fillText(d.name, 8, y0 + laneH / 2 + 4);
      tctx.strokeStyle = '#E6E3DE'; tctx.beginPath(); tctx.moveTo(left, y0 + laneH); tctx.lineTo(right, y0 + laneH); tctx.stroke();
      for (const c of campaigns) {
        if (!c.progs.includes(p)) continue;
        const state = st.t >= c.end + 1 ? 'past' : st.t >= c.start ? 'now' : 'future';
        tctx.globalAlpha = state === 'now' ? 1 : state === 'past' ? 0.55 : 0.28;
        tctx.fillStyle = d.color;
        const x0 = X(c.start), x1 = X(c.end + 1);
        tctx.fillRect(x0, y0 + 8, Math.max(3, x1 - x0), laneH - 16);
        if (x1 - x0 > 26) {
          tctx.fillStyle = '#FFFFFF'; tctx.font = '11px system-ui, sans-serif';
          tctx.fillText(c.id, x0 + 4, y0 + laneH / 2 + 4);
        }
        tctx.globalAlpha = 1;
      }
    });
    tctx.strokeStyle = '#1F1F1F'; tctx.lineWidth = 2;
    tctx.beginPath(); tctx.moveTo(X(st.t), 18); tctx.lineTo(X(st.t), h); tctx.stroke();
    tctx.lineWidth = 1;
  }

  function updatePanels() {
    const day = Math.floor(st.t);
    $('date').textContent = `${dateOf(st.t)} · day ${day + 1} of 365`;
    $('scrub').value = st.t;
    if (day === st.lastDay) return;
    st.lastDay = day;
    const act = activeAt(st.t);
    const integrated = act.filter(c => c.integrated).length;
    $('active').innerHTML = act.length
      ? act.map(c => `<div class="row"><b>${c.id}</b> ${c.progs.map(p => `<span class="chip" style="background:${DISEASES[p].color}">${DISEASES[p].name}</span>`).join('')}<div class="muted small">${c.villages.map(v => VILLAGES.find(x => x.id === v).name).join(', ')} · ${dateOf(c.start)} to ${dateOf(c.end)}</div></div>`).join('')
      : '<p class="muted small">No campaign is running today.</p>';
    // People reached in the tile, scaled to Village A.
    const seenAll = new Set(), seenU5 = new Set();
    for (const e of sched) {
      if (e.day > st.t) break;
      seenAll.add(e.pid);
      if (e.prog !== 'bednets') seenU5.add(e.pid);
    }
    const fmtN = n => Math.round(n).toLocaleString('en-GB');
    st.headline = `Covered so far: ${fmtN(seenAll.size * weight)} of ${fmtN(vilA.pop)} people`;
    $('tilestat').innerHTML = `Village A: ${fmtN(vilA.pop)} people, of whom <b>${fmtN(seenU5.size * weight)}</b> under-5s covered so far. Each dot is about ${fmtN(weight)} people.`;
    $('totals').innerHTML = `<span><b>${act.length}</b> running, <b>${integrated}</b> integrated</span>`;
    // Always-visible strip: covered and not covered, per disease, for the district.
    $('coverage').innerHTML = Object.entries(DISEASES).map(([p, d]) => {
      const T = districtTarget(p), C = uniqueReached(p), N = Math.max(0, T - C), pct = T ? (C / T) * 100 : 0;
      const who = p === 'bednets' ? 'people' : 'under-5s';
      return `<div class="cov"><div class="cov-h"><i style="background:${d.color}"></i><b>${d.name}</b> <span class="muted small">${who}</span></div>`
        + `<div class="cov-n"><span><b>${fmtN(C)}</b> covered</span><span><b>${fmtN(N)}</b> not covered</span></div>`
        + `<div class="bar"><span style="width:${pct.toFixed(1)}%;background:${d.color}"></span></div>`
        + `<div class="muted small">of ${fmtN(T)} ${who} · ${pct.toFixed(1)}%</div></div>`;
    }).join('');
  }

  function renderList() {
    $('list').innerHTML = campaigns.map(c => `<div class="row small"><b>${c.id}</b> ${c.progs.map(p => `<span class="chip" style="background:${DISEASES[p].color}">${DISEASES[p].name}</span>`).join('')} <span class="muted">${dateOf(c.start)} to ${dateOf(c.end)}</span></div>`).join('');
  }

  function loop(now) {
    const dt = Math.min(0.1, (now - st.last) / 1000);
    st.last = now;
    if (st.playing) {
      let to = st.t + dt * st.speed.daysPerSec;
      if (to >= YEAR_DAYS - 0.01) { to = YEAR_DAYS - 0.01; setPlay(false); }
      advance(to);
    }
    drawMap(); drawTimeline(); updatePanels();
    requestAnimationFrame(loop);
  }

  $('speed').value = '0';
  renderList();
  seek(0);
  requestAnimationFrame(loop);
}
