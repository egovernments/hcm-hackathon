// ground.js: a simulated village tile for the zoomed play view. Compounds, houses, people, a health centre,
// a school, a market, water points, fields and roads are generated, not mapped from a real place.

const K = 2; // the tile is twice the earlier width and height
export const WORLD = { w: 1000 * K, h: 800 * K };

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Catmull-Rom spline through control points, sampled into a polyline.
function spline(pts, steps = 14) {
  const out = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    for (let s = 0; s < steps; s++) {
      const t = s / steps, t2 = t * t, t3 = t2 * t;
      const f = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(pts[pts.length - 1]);
  return out;
}

const ROADS_BASE = [
  [[-30, 170], [200, 230], [360, 380], [520, 400], [700, 330], [1030, 200]],
  [[430, -30], [470, 160], [500, 300], [520, 400]],
  [[520, 400], [540, 560], [500, 700], [470, 830]],
  [[520, 400], [330, 470], [170, 600], [-30, 700]]
];
const ROADS = ROADS_BASE.map(rd => rd.map(([x, y]) => [x * K, y * K]));
const FIELDS_BASE = [[90, 70, 170, 105], [700, 40, 190, 115], [760, 520, 175, 125], [50, 520, 165, 120], [300, 640, 135, 100], [860, 380, 110, 115]];
const FIELDS = FIELDS_BASE.map(([x, y, w, h]) => [x * K, y * K, w * K, h * K]);
const PONDS = [[600, 240, 34], [250, 600, 30], [880, 110, 26]].map(([x, y, r]) => [x * K, y * K, r * 1.5]);
export const FACILITIES = [
  { kind: 'health', name: 'Health centre', x: 400 * K, y: 300 * K, w: 78 * 1.2, h: 52 * 1.2 },
  { kind: 'school', name: 'Primary school', x: 660 * K, y: 560 * K, w: 100 * 1.2, h: 62 * 1.2 },
  { kind: 'market', name: 'Market', x: 360 * K, y: 530 * K, w: 66 * 1.2, h: 42 * 1.2 }
];
const ROOFS = ['#B8BCC1', '#A8704C', '#D9C49A', '#8F9A7A', '#C9B9A0'];
// House offsets inside a compound, by number of households.
const PATTERNS = { 1: [[0, -4]], 2: [[-9, -6], [9, 4]], 3: [[-12, -8], [10, -6], [0, 10]] };

export function generateTile(seed = 11) {
  const r = rng(seed);
  const roadPts = ROADS.flatMap(rd => spline(rd));
  const distRoad = (x, y) => {
    let m = Infinity;
    for (const [a, b] of roadPts) { const d = (a - x) ** 2 + (b - y) ** 2; if (d < m) m = d; }
    return Math.sqrt(m);
  };
  const blocked = (x, y, m) => {
    if (x < 30 || x > WORLD.w - 30 || y < 30 || y > WORLD.h - 30) return true;
    if (distRoad(x, y) < m + 16) return true;
    for (const f of FACILITIES) if (Math.abs(x - f.x) < f.w / 2 + m + 10 && Math.abs(y - f.y) < f.h / 2 + m + 10) return true;
    for (const [fx, fy, fw, fh] of FIELDS) if (x > fx - m && x < fx + fw + m && y > fy - m && y < fy + fh + m) return true;
    for (const [px, py, pr] of PONDS) if ((x - px) ** 2 + (y - py) ** 2 < (pr + m + 8) ** 2) return true;
    return false;
  };

  // Compounds: placed by rejection sampling so they keep their distance from roads, facilities and each other.
  const comps = [];
  for (let tries = 0; tries < 80000 && comps.length < 150; tries++) {
    const x = 30 + r() * (WORLD.w - 60), y = 30 + r() * (WORLD.h - 60);
    if (blocked(x, y, 24)) continue;
    if (comps.some(c => (c.cx - x) ** 2 + (c.cy - y) ** 2 < 62 ** 2)) continue;
    comps.push({ cx: x, cy: y, R: 22 + r() * 8 });
  }

  const households = [];
  const compounds = comps.map((c, ci) => {
    const poly = [];
    const n = 11;
    for (let k = 0; k < n; k++) {
      const a = (k / n) * Math.PI * 2, rad = c.R * (0.9 + 0.2 * r());
      poly.push([c.cx + Math.cos(a) * rad, c.cy + Math.sin(a) * rad * 0.85]);
    }
    const nh = 1 + Math.floor(r() * 3);
    const hhIds = [];
    PATTERNS[nh].forEach(([ox, oy]) => {
      const hx = c.cx + ox + (r() - 0.5) * 3, hy = c.cy + oy + (r() - 0.5) * 3;
      const size = 2 + Math.floor(r() * 6);
      const members = [];
      for (let k = 0; k < size; k++) {
        // About 30% of people are children under 15, and a third of those are under 5.
        const age = k === 0 ? 28 + Math.floor(r() * 26) : r() < 0.4 ? 1 + Math.floor(r() * 14) : 15 + Math.floor(r() * 40);
        members.push({
          id: `P${households.length + 1}-${k + 1}`,
          age,
          x: hx - 6 + (k % 3) * 6,
          y: hy + 9 + Math.floor(k / 3) * 5
        });
      }
      const hh = { id: 'H' + (households.length + 1), x: hx, y: hy, roof: ROOFS[Math.floor(r() * ROOFS.length)], members };
      households.push(hh);
      hhIds.push(households.length - 1);
    });
    return { cx: c.cx, cy: c.cy, R: c.R, poly, hh: hhIds };
  });

  // Ground texture: soft patches and trees, drawn once.
  const patches = [];
  for (let i = 0; i < 500; i++) patches.push({ x: r() * WORLD.w, y: r() * WORLD.h, r: 20 + r() * 60, dark: r() < 0.5 });
  const trees = [];
  for (let tries = 0; tries < 8000 && trees.length < 420; tries++) {
    const x = r() * WORLD.w, y = r() * WORLD.h;
    if (blocked(x, y, 14)) continue;
    trees.push({ x, y, r: 3 + r() * 4 });
  }

  return {
    seed,
    roads: ROADS.map(spline),
    fields: FIELDS.map(([x, y, w, h]) => ({ x, y, w, h })),
    ponds: PONDS.map(([x, y, r]) => ({ x, y, r })),
    facilities: FACILITIES,
    compounds,
    households,
    patches,
    trees,
    people: households.reduce((a, h) => a + h.members.length, 0),
    stats: {
      households: households.length,
      compounds: compounds.length,
      people: households.reduce((a, h) => a + h.members.length, 0),
      children: households.reduce((a, h) => a + h.members.filter(m => m.age < 15).length, 0),
      under5: households.reduce((a, h) => a + h.members.filter(m => m.age < 5).length, 0)
    }
  };
}

// Doses for the tile's people. Under-5s get SMC and polio, everyone gets bednets. The first dose per person and programme counts.
// Each campaign reaches about 60% of households, so repeat campaigns add up to fuller coverage.
export function schedule(tile, campaigns, villageId = 'A', seed = 7) {
  const r = rng(seed);
  const out = [];
  const got = new Set();
  for (const c of campaigns.filter(c => c.villages.includes(villageId))) {
    for (const p of c.progs) {
      for (const hh of tile.households) {
        if (r() > 0.6) continue;
        const d0 = c.start + Math.floor(r() * c.dur);
        for (const m of hh.members) {
          if (p !== 'bednets' && m.age >= 5) continue;
          const key = m.id + '|' + p;
          if (got.has(key)) continue;
          got.add(key);
          out.push({ day: Math.min(c.end, d0 + Math.floor(r() * 2)), pid: m.id, prog: p, c: c.id });
        }
      }
    }
  }
  out.sort((a, b) => a.day - b.day);
  return out;
}

// Draw the tile. cam = { cx, cy, s } with s in screen pixels per world unit. Coordinates are CSS pixels; the caller sets the DPR transform.
export function drawGround(ctx, w, h, tile, cam, t, sched, colors, activeProgs, headline) {
  const sx = x => w / 2 + (x - cam.cx) * cam.s;
  const sy = y => h / 2 + (y - cam.cy) * cam.s;
  const sc = v => v * cam.s;

  ctx.fillStyle = '#D9CDB0';
  ctx.fillRect(0, 0, w, h);
  for (const p of tile.patches) {
    ctx.beginPath();
    ctx.arc(sx(p.x), sy(p.y), Math.max(4, sc(p.r)), 0, Math.PI * 2);
    ctx.fillStyle = p.dark ? 'rgba(150,130,90,0.16)' : 'rgba(235,225,195,0.22)';
    ctx.fill();
  }
  for (const f of tile.fields) {
    ctx.fillStyle = '#C8B47A';
    ctx.fillRect(sx(f.x), sy(f.y), sc(f.w), sc(f.h));
    ctx.strokeStyle = 'rgba(120,100,50,0.35)'; ctx.lineWidth = 1;
    for (let yy = f.y + 6; yy < f.y + f.h; yy += 10) {
      ctx.beginPath(); ctx.moveTo(sx(f.x), sy(yy)); ctx.lineTo(sx(f.x + f.w), sy(yy)); ctx.stroke();
    }
  }
  for (const road of tile.roads) {
    const line = () => {
      ctx.beginPath();
      road.forEach(([x, y], i) => (i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y))));
    };
    line(); ctx.strokeStyle = '#A99677'; ctx.lineWidth = Math.max(3, sc(12)); ctx.stroke();
    line(); ctx.strokeStyle = '#EFE4C6'; ctx.lineWidth = Math.max(2, sc(9)); ctx.stroke();
  }
  for (const p of tile.ponds) {
    ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), sc(p.r), 0, Math.PI * 2);
    ctx.fillStyle = '#86B9D2'; ctx.fill();
    ctx.strokeStyle = '#5F95B3'; ctx.lineWidth = 2; ctx.stroke();
  }
  for (const tr of tile.trees) {
    ctx.beginPath(); ctx.arc(sx(tr.x), sy(tr.y), Math.max(2, sc(tr.r)), 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(78,104,60,0.75)'; ctx.fill();
  }

  // Who has a dose so far, and which diseases.
  const reached = new Map();
  const pulses = [];
  for (const e of sched) {
    if (e.day > t) break;
    if (!reached.has(e.pid)) reached.set(e.pid, new Set());
    reached.get(e.pid).add(e.prog);
    if (t - e.day < 0.8) pulses.push(e);
  }
  const personOf = new Map();
  tile.households.forEach(hh => hh.members.forEach(m => personOf.set(m.id, { m, hh })));

  // Compound status: grey = no campaign running; red = running and nobody reached; amber = partly reached; green = all reached.
  const active = new Set(activeProgs);
  tile.compounds.forEach(c => {
    const pts = c.hh.flatMap(i => tile.households[i].members);
    const eligible = pts.filter(m => [...active].some(p => p === 'bednets' || m.age < 5));
    const covered = eligible.filter(m => reached.has(m.id) && [...reached.get(m.id)].some(p => active.has(p)));
    let status = 'none';
    if (active.size) status = eligible.length && covered.length === eligible.length ? 'done' : 'running';
    ctx.beginPath();
    c.poly.forEach(([x, y], i) => (i ? ctx.lineTo(sx(x), sy(y)) : ctx.moveTo(sx(x), sy(y))));
    ctx.closePath();
    ctx.fillStyle = 'rgba(232,222,196,0.5)'; ctx.fill();
    if (status === 'none') { ctx.setLineDash([4, 6]); ctx.strokeStyle = '#9A9A9A'; ctx.lineWidth = 1.5; }
    else if (status === 'running') { ctx.setLineDash([8, 5]); ctx.strokeStyle = '#1F1F1F'; ctx.lineWidth = 2.5; }
    else { ctx.setLineDash([]); ctx.strokeStyle = '#1F1F1F'; ctx.lineWidth = 2.5; }
    ctx.stroke(); ctx.setLineDash([]);
  });

  // Houses
  for (const hh of tile.households) {
    const x = sx(hh.x - 7), y = sy(hh.y - 6), ww = sc(14), hgt = sc(12);
    ctx.fillStyle = 'rgba(60,45,25,0.25)'; ctx.fillRect(x + 2, y + 2, ww, hgt);
    ctx.fillStyle = hh.roof; ctx.fillRect(x, y, ww, hgt);
    ctx.strokeStyle = '#4A3F2E'; ctx.lineWidth = 1; ctx.strokeRect(x, y, ww, hgt);
  }

  // Facilities
  for (const f of tile.facilities) {
    const x = sx(f.x - f.w / 2), y = sy(f.y - f.h / 2), ww = sc(f.w), hgt = sc(f.h);
    if (f.kind === 'health') {
      ctx.fillStyle = '#FFFFFF'; ctx.fillRect(x, y, ww, hgt);
      ctx.strokeStyle = '#8C8273'; ctx.lineWidth = 1.5; ctx.strokeRect(x, y, ww, hgt);
      ctx.fillStyle = '#D7412B';
      const cx = sx(f.x), cy = sy(f.y);
      ctx.fillRect(cx - sc(3), cy - sc(9), sc(6), sc(18));
      ctx.fillRect(cx - sc(9), cy - sc(3), sc(18), sc(6));
    } else if (f.kind === 'school') {
      ctx.fillStyle = '#E9E2CF'; ctx.fillRect(x, y, ww, hgt);
      ctx.fillStyle = '#3C6E9C'; ctx.fillRect(x + sc(6), y + sc(8), ww - sc(12), hgt - sc(16));
      ctx.strokeStyle = '#8C8273'; ctx.lineWidth = 1.5; ctx.strokeRect(x, y, ww, hgt);
    } else {
      ctx.fillStyle = '#E9E2CF'; ctx.fillRect(x, y, ww, hgt);
      ctx.fillStyle = '#C9824A';
      for (let i = 0; i < 4; i++) ctx.fillRect(x + sc(4 + i * 15), y + sc(6), sc(9), sc(10));
    }
    const label = f.name;
    ctx.font = '600 12px system-ui, sans-serif';
    const tw = ctx.measureText(label).width + 12;
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.fillRect(sx(f.x) - tw / 2, y + hgt + 4, tw, 18);
    ctx.fillStyle = '#1F1F1F'; ctx.textAlign = 'center';
    ctx.fillText(label, sx(f.x), y + hgt + 17);
  }

  // People: a white dot if nobody has reached them yet; otherwise a dot split into one slice per disease received.
  const dr = Math.max(2.6, sc(2.4));
  for (const [id, { m }] of personOf) {
    const x = sx(m.x), y = sy(m.y);
    const set = reached.get(id);
    if (!set || !set.size) {
      ctx.beginPath(); ctx.arc(x, y, dr, 0, Math.PI * 2);
      ctx.fillStyle = '#FFFFFF'; ctx.fill(); ctx.strokeStyle = '#4A4A4A'; ctx.lineWidth = 1; ctx.stroke();
    } else {
      const list = [...set];
      list.forEach((p, i) => {
        const seg = (Math.PI * 2) / list.length;
        ctx.beginPath(); ctx.moveTo(x, y);
        ctx.arc(x, y, dr, -Math.PI / 2 + i * seg, -Math.PI / 2 + (i + 1) * seg);
        ctx.closePath(); ctx.fillStyle = colors[p]; ctx.fill();
      });
      ctx.beginPath(); ctx.arc(x, y, dr, 0, Math.PI * 2); ctx.strokeStyle = '#1F1F1F'; ctx.lineWidth = 0.8; ctx.stroke();
    }
  }

  // Deliveries happening right now: a ring that spreads and fades.
  for (const e of pulses) {
    const p = personOf.get(e.pid); if (!p) continue;
    const k = Math.min(1, (t - e.day) / 0.8);
    ctx.beginPath(); ctx.arc(sx(p.m.x), sy(p.m.y), dr + sc(6) * k, 0, Math.PI * 2);
    ctx.strokeStyle = colors[e.prog]; ctx.globalAlpha = 1 - k; ctx.lineWidth = 2; ctx.stroke(); ctx.globalAlpha = 1;
  }
  // The one number on the map: total people covered so far, top right.
  if (headline) {
    ctx.font = '600 13px system-ui, sans-serif';
    const tw = ctx.measureText(headline).width + 20;
    const bx = w - tw - 12, by = 12;
    ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.strokeStyle = '#1F1F1F'; ctx.lineWidth = 1;
    ctx.fillRect(bx, by, tw, 28); ctx.strokeRect(bx, by, tw, 28);
    ctx.fillStyle = '#1F1F1F'; ctx.textAlign = 'center';
    ctx.fillText(headline, bx + tw / 2, by + 18);
    ctx.textAlign = 'start';
  }
}
