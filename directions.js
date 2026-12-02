// Directions: from A to B on foot, by bike, by car or by bus (T789 / T815 and the UM shuttles, along their real routes),
// on the OpenStreetMap footpaths and roads in campus.json. Start → explore.js follows the route in third person.
/* global maplibregl */

const WALK_SPEED = 1.35;                 // m/s
const BIKE_SPEED = { road: 4.5, path: 3.5 }; // m/s cycling: ~16 km/h on roads, slower on shared footpaths
const BUS_SPEED = 5.5;                   // m/s average on campus roads, stops excluded
const BUS_DWELL = 15;                    // s per intermediate stop
const MAX_WALK_TO_STOP = 1500;           // m
const DRIVE_KMH = { motorway: 80, motorway_link: 50, trunk: 60, trunk_link: 40, primary: 50, primary_link: 35, secondary: 40, secondary_link: 30, tertiary: 35, tertiary_link: 30 };
const NO_WALK = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link']);
const NO_BIKE = new Set(['motorway', 'motorway_link', 'trunk', 'trunk_link', 'steps']);
const NO_DRIVE = new Set(['footway', 'path', 'pedestrian', 'steps', 'cycleway', 'track', 'corridor', 'bridleway']);

// ----------------------------------------------------------------------------- graph
class Graph {
  constructor(ways, { directed = false, cost = (len) => len } = {}) {
    this.id = new Map(); this.x = []; this.y = []; this.adj = [];
    const node = (x, y) => {
      const k = Math.round(x * 10) + ',' + Math.round(y * 10);
      let i = this.id.get(k);
      if (i == null) { i = this.x.length; this.id.set(k, i); this.x.push(x); this.y.push(y); this.adj.push([]); }
      return i;
    };
    for (const r of ways) {
      const p = r.p;
      for (let i = 0; i + 5 < p.length; i += 3) {
        const a = node(p[i], p[i + 1]), b = node(p[i + 3], p[i + 4]);
        if (a === b) continue;
        const len = Math.hypot(p[i + 3] - p[i], p[i + 4] - p[i + 1]), w = cost(len, r);
        this.adj[a].push([b, w, len, r]);
        if (!(directed && r.o)) this.adj[b].push([a, w, len, r]);
      }
    }
    // biggest connected piece (treating every edge as two-way), so start / end snap onto the main network
    const comp = new Int32Array(this.x.length).fill(-1), sizes = [];
    const und = this.x.map(() => []);
    this.adj.forEach((es, a) => es.forEach(([b]) => { und[a].push(b); und[b].push(a); }));
    for (let s = 0; s < this.x.length; s++) {
      if (comp[s] >= 0) continue;
      const c = sizes.length; let n = 0; const st = [s]; comp[s] = c;
      while (st.length) { const v = st.pop(); n++; for (const w of und[v]) if (comp[w] < 0) { comp[w] = c; st.push(w); } }
      sizes.push(n);
    }
    this.main = sizes.indexOf(Math.max(...sizes)); this.comp = comp;
    // grid for nearest-node lookups
    this.cell = 50; this.grid = new Map();
    for (let i = 0; i < this.x.length; i++) {
      if (comp[i] !== this.main) continue;
      const k = Math.floor(this.x[i] / this.cell) + ',' + Math.floor(this.y[i] / this.cell);
      if (!this.grid.has(k)) this.grid.set(k, []); this.grid.get(k).push(i);
    }
  }
  nearest(x, y) {
    const cx = Math.floor(x / this.cell), cy = Math.floor(y / this.cell);
    for (let r = 0; r < 40; r++) {
      let best = -1, bd = Infinity;
      for (let gx = cx - r; gx <= cx + r; gx++) for (let gy = cy - r; gy <= cy + r; gy++) {
        if (r && Math.abs(gx - cx) < r && Math.abs(gy - cy) < r) continue;
        for (const i of this.grid.get(gx + ',' + gy) || []) { const d = Math.hypot(this.x[i] - x, this.y[i] - y); if (d < bd) { bd = d; best = i; } }
      }
      if (best >= 0) return { i: best, d: bd };
    }
    return null;
  }
  // Dijkstra from one node; returns { dist, prev, via }
  search(src, target = -1) {
    const n = this.x.length, dist = new Float64Array(n).fill(Infinity), prev = new Int32Array(n).fill(-1), via = new Array(n);
    const heap = [[0, src]]; dist[src] = 0;
    const push = (e) => { heap.push(e); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
    while (heap.length) {
      const [d, v] = pop();
      if (d > dist[v]) continue;
      if (v === target) break;
      for (const e of this.adj[v]) { const nd = d + e[1]; if (nd < dist[e[0]]) { dist[e[0]] = nd; prev[e[0]] = v; via[e[0]] = e; push([nd, e[0]]); } }
    }
    return { dist, prev, via };
  }
  pathTo(res, t) {
    const nodes = [], edges = [];
    for (let v = t; v >= 0; v = res.prev[v]) { nodes.push(v); if (res.via[v]) edges.push(res.via[v]); }
    nodes.reverse(); edges.reverse();
    return { pts: nodes.map((i) => [this.x[i], this.y[i]]), edges, len: edges.reduce((s, e) => s + e[2], 0) };
  }
}

// ----------------------------------------------------------------------------- turn-by-turn steps
const COMPASS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];
const bearing = (a, b) => Math.atan2(b[0] - a[0], b[1] - a[1]);
const fmtDist = (m) => (m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`);
const fmtTime = (s) => (s < 90 ? '1 min' : s < 3600 ? `${Math.round(s / 60)} min` : `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`);
const wayName = (r, mode) => r.n || (NO_DRIVE.has(r.k) ? (r.k === 'steps' ? 'the steps' : 'the footpath') : mode === 'drive' && r.k === 'service' ? 'the service road' : 'the road');
function steps(path, mode) {
  const out = [];
  let leg = null, at = 0;
  for (let i = 0; i < path.edges.length; i++) {
    const e = path.edges[i], a = path.pts[i], b = path.pts[i + 1], h = bearing(a, b), name = wayName(e[3], mode);
    if (leg && name === leg.name && Math.abs(((h - leg.endH + 3 * Math.PI) % (2 * Math.PI)) - Math.PI) < 1.0) { leg.len += e[2]; leg.endH = h; at += e[2]; continue; }
    if (leg) out.push(leg);
    leg = { name, len: e[2], startH: h, endH: h, at, turn: leg ? turnWord(leg.endH, h) : null };
    at += e[2];
  }
  if (leg) out.push(leg);
  // merge tiny legs into the next so the list reads like real directions
  const key = (n) => n.toLowerCase().replace(/lengkungan/g, 'lingkungan');
  const merged = [];
  for (const l of out) {
    const prev = merged.at(-1);
    if (prev && (l.len < 30 || key(l.name) === key(prev.name) || (l.turn === 'straight' && l.len < 60))) { prev.len += l.len; prev.endH = l.endH; continue; }
    merged.push(l);
  }
  if (merged.length > 1 && merged[0].len < 20) { merged[1].len += merged[0].len; merged[1].at = 0; merged[1].turn = null; merged.shift(); }
  return merged.map((l, i) => ({
    at: l.at, len: l.len,
    text: i === 0 || !l.turn ? `Head ${COMPASS[Math.round(((l.startH + 2 * Math.PI) % (2 * Math.PI)) / (Math.PI / 4)) % 8]} on ${l.name}`
      : l.turn === 'straight' ? `Continue onto ${l.name}` : `${l.turn[0].toUpperCase() + l.turn.slice(1)} onto ${l.name}`,
    icon: i === 0 ? 'start' : l.turn,
  }));
}
function turnWord(h0, h1) {
  const d = ((h1 - h0 + 3 * Math.PI) % (2 * Math.PI)) - Math.PI, a = Math.abs(d) * 180 / Math.PI, side = d > 0 ? 'right' : 'left';
  return a < 25 ? 'straight' : a < 60 ? `turn slightly ${side}` : a < 150 ? `turn ${side}` : 'make a U-turn';
}

// ----------------------------------------------------------------------------- planner
export function createPlanner(D, routes) {
  const walkWays = [...D.roads.filter((r) => !NO_WALK.has(r.k)), ...D.paths];
  const walk = new Graph(walkWays);
  // cycling: roads (keeping to one-way rules, no motorways) and footpaths, but not steps
  const bike = new Graph([...D.roads, ...D.paths].filter((r) => !NO_BIKE.has(r.k)),
    { directed: true, cost: (len, r) => len / (NO_DRIVE.has(r.k) ? BIKE_SPEED.path : BIKE_SPEED.road) });
  const drive = new Graph(D.roads.filter((r) => !NO_DRIVE.has(r.k)), { directed: true, cost: (len, r) => len / ((DRIVE_KMH[r.k] || 25) / 3.6) });
  for (const r of Object.values(routes)) {
    r.stops.forEach((s) => (s.node = walk.nearest(s.x, s.y)));
    const hw = r.headway_min && r.headway_min.length ? r.headway_min[Math.floor(r.headway_min.length / 2)] : null;
    const span = r.first && r.last ? (toSec(r.last) - toSec(r.first)) / 60 : 17 * 60;
    r.headway = hw || Math.max(8, Math.round(span / Math.max(r.trips, 1)));
  }
  function walkLeg(a, b) {
    const s = walk.nearest(a.x, a.y), t = walk.nearest(b.x, b.y);
    if (!s || !t) return null;
    const res = walk.search(s.i, t.i);
    if (!isFinite(res.dist[t.i])) return null;
    const p = walk.pathTo(res, t.i);
    // start and end on the path network (a building's centre is inside the building)
    if (s.d < 12) p.pts.unshift([a.x, a.y]);
    if (t.d < 12) p.pts.push([b.x, b.y]);
    p.len += s.d + t.d;
    return p;
  }
  function planWalk(A, B) {
    const p = walkLeg(A, B);
    if (!p) return null;
    const st = steps(p, 'walk');
    return { mode: 'walk', dist: p.len, time: p.len / WALK_SPEED, segs: [{ kind: 'walk', pts: p.pts, dist: p.len, steps: st }],
      steps: [...st.map((s) => ({ ...s, text: `${s.text} · ${fmtDist(s.len)}` })), { icon: 'end', text: `Arrive at ${B.label}` }] };
  }
  function planDrive(A, B) {
    const s = drive.nearest(A.x, A.y), t = drive.nearest(B.x, B.y);
    if (!s || !t) return null;
    const res = drive.search(s.i, t.i);
    if (!isFinite(res.dist[t.i])) return null;
    const p = drive.pathTo(res, t.i);
    const st = steps(p, 'drive');
    const walkIn = s.d, walkOut = t.d;
    return { mode: 'drive', dist: p.len, time: res.dist[t.i] + 60 + (walkIn + walkOut) / WALK_SPEED,
      segs: [{ kind: 'drive', pts: p.pts, dist: p.len, steps: st }],
      steps: [{ icon: 'start', text: `Start at the road nearest ${A.label}${walkIn > 40 ? ` (${fmtDist(walkIn)} away)` : ''}` },
        ...st.map((x) => ({ ...x, text: `${x.text} · ${fmtDist(x.len)}` })),
        { icon: 'end', text: `Park near ${B.label}${walkOut > 40 ? ` and walk ${fmtDist(walkOut)}` : ''}` }] };
  }
  function planBike(A, B) {
    const s = bike.nearest(A.x, A.y), t = bike.nearest(B.x, B.y);
    if (!s || !t) return null;
    const res = bike.search(s.i, t.i);
    if (!isFinite(res.dist[t.i])) return null;
    const p = bike.pathTo(res, t.i);
    if (s.d < 12) p.pts.unshift([A.x, A.y]);
    if (t.d < 12) p.pts.push([B.x, B.y]);
    const st = steps(p, 'bike');
    return { mode: 'bike', dist: p.len, time: res.dist[t.i] + 30 + (s.d + t.d) / WALK_SPEED,
      segs: [{ kind: 'bike', pts: p.pts, dist: p.len, steps: st }],
      steps: [...st.map((x) => ({ ...x, text: `${x.text} · ${fmtDist(x.len)}` })), { icon: 'end', text: `Arrive at ${B.label}` }] };
  }
  // bus: walk to a stop, ride T789 / T815 in its own direction of travel, walk from the stop you get off at
  function planBus(A, B, live = []) {
    const sa = walk.nearest(A.x, A.y), sb = walk.nearest(B.x, B.y);
    if (!sa || !sb) return null;
    const fromA = walk.search(sa.i), toB = walk.search(sb.i);
    let best = null;
    for (const r of Object.values(routes)) {
      const L = r.path.L;
      const boards = r.stops.map((s, k) => ({ s, k, w: fromA.dist[s.node.i] + sa.d + s.node.d })).filter((x) => x.w < MAX_WALK_TO_STOP);
      const alights = r.stops.map((s, k) => ({ s, k, w: toB.dist[s.node.i] + sb.d + s.node.d })).filter((x) => x.w < MAX_WALK_TO_STOP);
      for (const b of boards) for (const a of alights) {
        // a shuttle trip ends back at UM Central (the end of its path): no riding round a second time
        const aS = r.schedule && a.k === 0 ? L : a.s.s;
        if (r.schedule && aS <= b.s.s) continue;
        let ride = aS - b.s.s; if (r.path.loop && !r.schedule) ride = ((ride % L) + L) % L;
        if (ride < 80) continue;
        const nStops = r.stops.filter((x) => { let d = x.s - b.s.s; if (r.path.loop) d = ((d % L) + L) % L; return d > 1 && d < ride - 1; }).length;
        const wait = r.nextWait ? r.nextWait(b.s.s) : (r.headway * 60) / 2;   // shuttles: the real timetable
        if (wait == null) continue;                                               // no shuttle left today
        const time = b.w / WALK_SPEED + wait + ride / BUS_SPEED + nStops * BUS_DWELL + a.w / WALK_SPEED;
        if (!best || time < best.time) best = { r, b, a, ride, nStops, wait, time };
      }
    }
    if (!best) return null;
    const { r, b, a, ride, nStops, wait } = best;
    const w1 = walk.pathTo(fromA, b.s.node.i); w1.pts = [...(sa.d < 12 ? [[A.x, A.y]] : []), ...w1.pts, [b.s.x, b.s.y]]; w1.len = b.w;
    const w2 = walk.pathTo(toB, a.s.node.i); w2.pts = [...(sb.d < 12 ? [[B.x, B.y]] : []), ...w2.pts, [a.s.x, a.s.y]].reverse(); w2.len = a.w;
    // the next live bus that will reach the boarding stop
    let next = null;
    for (const v of live) {
      if (v.sched || v.route !== r.id || v.s == null) continue;
      let gap = b.s.s - v.s; if (r.path.loop) gap = ((gap % r.path.L) + r.path.L) % r.path.L;
      const eta = gap / Math.max(v.v || 0, 4) + r.stops.filter((x) => { let d = x.s - v.s; d = ((d % r.path.L) + r.path.L) % r.path.L; return d < gap; }).length * BUS_DWELL;
      if (!next || eta < next.eta) next = { eta, plate: v.plate };
    }
    const nm = (s) => s.name.replace(/^\(M\d?\)\s*/, '').replace(/^KL\d+\s+/, '');
    const dir = r.stops[(a.k + 1) % r.stops.length] ? nm(r.stops[r.stops.length - 1]) : '';
    const walkOnly = planWalk(A, B);
    return {
      mode: 'bus', dist: b.w + ride + a.w, time: best.time, route: r.id, color: r.color,
      segs: [
        { kind: 'walk', pts: w1.pts, dist: w1.len, steps: steps(w1, 'walk') },
        { kind: 'wait', route: r.id, stop: b.s, time: next ? next.eta : wait },
        { kind: 'bus', route: r.id, s0: b.s.s, s1: b.s.s + ride, board: b.s, alight: a.s, stops: nStops, dist: ride },
        { kind: 'walk', pts: w2.pts, dist: w2.len, steps: steps(w2, 'walk') },
      ],
      steps: [
        { icon: 'walk', text: `Walk ${fmtDist(b.w)} to bus stop ${nm(b.s)}` },
        { icon: 'bus', text: r.nextWait ? `Take ${r.label} — next one in about ${fmtTime(wait)} by the timetable (weekdays only)`
          : `Take ${r.id} (${r.name}) — ${next ? `next live bus ${next.plate} in about ${fmtTime(next.eta)}` : `about every ${r.headway} min`}`, color: r.color },
        { icon: 'ride', text: `Ride ${nStops + 1} stop${nStops ? 's' : ''} (${fmtDist(ride)}, about ${fmtTime(ride / BUS_SPEED + nStops * BUS_DWELL)})` },
        { icon: 'stop', text: `Get off at ${nm(a.s)}` },
        { icon: 'walk', text: `Walk ${fmtDist(a.w)} to ${B.label}` },
      ],
      note: walkOnly && walkOnly.time < best.time ? `Walking all the way is quicker (${fmtTime(walkOnly.time)}).` : null,
      waitEstimate: !next && !r.nextWait,
    };
  }
  return { planWalk, planBike, planDrive, planBus, walk, bike, drive, fmtDist, fmtTime };
}
function toSec(t) { const [h, m, s] = t.split(':').map(Number); return h * 3600 + m * 60 + (s || 0); }

// ----------------------------------------------------------------------------- UI + map
export function setupDirections({ map, D, explore, places, onOpen }) {
  const lat0 = D.origin.lat, lon0 = D.origin.lon, kx = 111320 * Math.cos(lat0 * Math.PI / 180);
  const toLL = (x, y) => [lon0 + x / kx, lat0 + y / 110574];
  const fromLL = (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * 110574];
  const planner = createPlanner(D, explore.routes);
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const state = { from: null, to: null, stops: [], mode: 'walk', plan: null, picking: null };   // stops: places to pass on the way, in order
  const MAX_STOPS = 5;

  // places to choose from: campus places from the app, plus every T789 / T815 stop
  const all = [...places];
  for (const r of Object.values(explore.routes)) for (const s of r.stops) {
    const name = s.name.replace(/^\(M\d?\)\s*/, '').replace(/^KL\d+\s+/, '');
    if (!all.some((p) => p.label === name)) all.push({ label: name, sub: `Bus stop · ${r.id}`, x: s.x, y: s.y });
  }
  all.forEach((p) => (p.hay = (p.label + ' ' + (p.sub || '')).toLowerCase()));

  // panel
  const panel = document.createElement('aside');
  panel.className = 'dir-panel'; panel.hidden = true;
  panel.innerHTML = `
    <div class="dir-head"><div class="micro rust">Directions</div><button class="tool" id="dirClose" aria-label="Close">✕</button></div>
    <div class="dir-field"><span class="dot a">A</span><input id="dirFrom" placeholder="Choose start, or click the map" autocomplete="off"><button class="tool small" data-pick="from" title="Pick on the map">⌖</button><ul class="dir-sug" id="sugFrom" hidden></ul></div>
    <div id="dirStops"></div>
    <div class="dir-field"><span class="dot b">B</span><input id="dirTo" placeholder="Choose destination" autocomplete="off"><button class="tool small" data-pick="to" title="Pick on the map">⌖</button><ul class="dir-sug" id="sugTo" hidden></ul></div>
    <div class="dir-tools"><button class="button" id="dirAddStop">＋ Add stop</button><button class="button" id="dirSwap">⇅ Swap</button><button class="button" id="dirHere">Use map centre as start</button></div>
    <div class="dir-modes">${['walk', 'bike', 'drive', 'bus'].map((m) => `<button data-mode="${m}">${{ walk: 'Walk', bike: 'Bike', drive: 'Drive', bus: 'Bus' }[m]}<small id="t_${m}"></small></button>`).join('')}</div>
    <div class="dir-result" id="dirResult"></div>
    <div class="dir-go"><button class="button primary" id="dirStart" disabled>▶ Start in 3D</button></div>`;
  document.getElementById('workspace').appendChild(panel);

  function suggest(input, list, which) {
    const q = input.value.toLowerCase().trim();
    if (!q) { list.hidden = true; return; }
    const words = q.split(/\s+/);
    const res = all.filter((p) => words.every((w) => p.hay.includes(w))).sort((a, b) => (a.label.toLowerCase().startsWith(q) ? -1 : 0) - (b.label.toLowerCase().startsWith(q) ? -1 : 0)).slice(0, 8);
    list.innerHTML = res.map((p, i) => `<li data-i="${i}">${esc(p.label)}<small>${esc(p.sub || '')}</small></li>`).join('') || '<li class="muted">No match</li>';
    list.hidden = false;
    list.onclick = (e) => { const li = e.target.closest('li[data-i]'); if (li) { setPoint(which, res[+li.dataset.i]); list.hidden = true; } };
  }
  $('#dirFrom').addEventListener('input', () => suggest($('#dirFrom'), $('#sugFrom'), 'from'));
  $('#dirTo').addEventListener('input', () => suggest($('#dirTo'), $('#sugTo'), 'to'));
  // pick buttons, stop inputs and remove buttons (stop rows come and go, so one delegated handler)
  panel.addEventListener('click', (e) => {
    const pk = e.target.closest('[data-pick]');
    if (pk) { panel.querySelectorAll('[data-pick]').forEach((b) => b.classList.remove('on')); state.picking = pk.dataset.pick; pk.classList.add('on'); map.getCanvas().style.cursor = 'crosshair'; return; }
    const rm = e.target.closest('[data-rm]');
    if (rm) { state.stops.splice(+rm.dataset.rm, 1); renderStops(); compute(); }
  });
  panel.addEventListener('input', (e) => {
    const row = e.target.closest('[data-stop]');
    if (row && e.target.tagName === 'INPUT') suggest(e.target, row.querySelector('.dir-sug'), 'stop:' + row.dataset.stop);
  });
  $('#dirAddStop').onclick = () => {
    if (state.stops.length >= MAX_STOPS) return;
    state.stops.push(null); renderStops();
    setTimeout(() => panel.querySelector(`[data-stop="${state.stops.length - 1}"] input`)?.focus(), 0);
  };
  panel.querySelectorAll('[data-mode]').forEach((b) => (b.onclick = () => { state.mode = b.dataset.mode; compute(); }));
  $('#dirSwap').onclick = () => { [state.from, state.to] = [state.to, state.from]; state.stops.reverse(); renderStops(); refreshInputs(); compute(); };
  $('#dirHere').onclick = () => { const c = map.getCenter(), [x, y] = fromLL(c.lng, c.lat); setPoint('from', { label: 'Map centre', x, y }); };
  $('#dirClose').onclick = () => close();
  $('#dirStart').onclick = () => { if (state.plan) { panel.classList.add('min'); explore.followPlan(state.plan); } };

  map.on('click', (e) => {
    if (!state.picking) return;
    const which = state.picking; state.picking = null;
    panel.querySelectorAll('[data-pick]').forEach((b) => b.classList.remove('on'));
    map.getCanvas().style.cursor = '';
    const [x, y] = fromLL(e.lngLat.lng, e.lngLat.lat);
    const hit = places.filter((p) => Math.hypot(p.x - x, p.y - y) < 25).sort((a, b) => Math.hypot(a.x - x, a.y - y) - Math.hypot(b.x - x, b.y - y))[0];
    setPoint(which, hit || { label: 'Dropped pin', x, y });
  });

  // map layers + A/B markers
  const empty = { type: 'FeatureCollection', features: [] };
  map.addSource('dir', { type: 'geojson', data: empty });
  map.addLayer({ id: 'dir-casing', type: 'line', source: 'dir', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fffcf3', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 5, 18, 16] } }, 'zone-label');
  map.addLayer({ id: 'dir-line', type: 'line', source: 'dir', filter: ['!=', ['get', 'kind'], 'walk'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3, 18, 10] } }, 'zone-label');
  map.addLayer({ id: 'dir-walk', type: 'line', source: 'dir', filter: ['==', ['get', 'kind'], 'walk'], layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#46616b', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.5, 18, 7], 'line-dasharray': [0.1, 1.8] } }, 'zone-label');
  const mk = (cls, t) => { const el = document.createElement('div'); el.className = 'dir-pin ' + cls; el.textContent = t; return new maplibregl.Marker({ element: el, anchor: 'bottom' }); };
  const pinA = mk('a', 'A'), pinB = mk('b', 'B');
  let stopPins = [];
  function renderStops() {
    $('#dirStops').innerHTML = state.stops.map((p, k) => `<div class="dir-field" data-stop="${k}"><span class="dot s">${k + 1}</span><input placeholder="Add a stop" value="${esc(p?.label || '')}" autocomplete="off"><button class="tool small" data-pick="stop:${k}" title="Pick on the map">⌖</button><button class="tool small rm" data-rm="${k}" title="Remove this stop" aria-label="Remove stop ${k + 1}">✕</button><ul class="dir-sug" hidden></ul></div>`).join('');
    $('#dirAddStop').disabled = state.stops.length >= MAX_STOPS;
    stopPins.forEach((m) => m.remove());
    stopPins = state.stops.map((p, k) => (p ? mk('s', String(k + 1)).setLngLat(toLL(p.x, p.y)).addTo(map) : null)).filter(Boolean);
  }

  function setPoint(which, p) {
    if (which.startsWith('stop:')) { state.stops[+which.slice(5)] = p; renderStops(); compute(); return; }
    state[which] = p;
    refreshInputs();
    const pin = which === 'from' ? pinA : pinB;
    if (p) pin.setLngLat(toLL(p.x, p.y)).addTo(map); else pin.remove();
    compute();
  }
  function refreshInputs() {
    $('#dirFrom').value = state.from?.label || ''; $('#dirTo').value = state.to?.label || '';
    for (const [w, pin] of [['from', pinA], ['to', pinB]]) if (state[w]) pin.setLngLat(toLL(state[w].x, state[w].y)).addTo(map);
  }
  function compute() {
    panel.querySelectorAll('[data-mode]').forEach((b) => b.classList.toggle('on', b.dataset.mode === state.mode));
    const { from: A, to: B } = state;
    if (!A || !B) { draw(null); $('#dirResult').innerHTML = ''; $('#dirStart').disabled = true; state.plan = null; return; }
    const live = [...explore.vehicles.values()].map((v) => ({ route: v.route, s: v.s, v: v.v, plate: v.plate }));
    const pts = [A, ...state.stops.filter(Boolean), B];
    const fn = { walk: (a, b) => planner.planWalk(a, b), bike: (a, b) => planner.planBike(a, b), drive: (a, b) => planner.planDrive(a, b), bus: (a, b) => planner.planBus(a, b, live) };
    const plans = {};
    for (const m of ['walk', 'bike', 'drive', 'bus']) plans[m] = chain(pts.slice(1).map((b, k) => fn[m](pts[k], b)), pts, m);
    for (const m of ['walk', 'bike', 'drive', 'bus']) $('#t_' + m).textContent = plans[m] ? planner.fmtTime(plans[m].time) : '—';
    const plan = plans[state.mode];
    state.plan = plan;
    $('#dirStart').disabled = !plan;
    if (!plan) {
      $('#dirResult').innerHTML = `<p class="dir-note">${state.mode === 'bus' ? (state.stops.some(Boolean) ? 'No bus covers every leg of this trip: each leg needs a T789, T815 or running UM shuttle stop within walking distance of both ends.' : 'No T789, T815 or running UM shuttle stop within walking distance of both places.') : (state.stops.some(Boolean) ? 'No route found for one of the legs of this trip.' : 'No route found between these two places on the map.')}</p>`;
      draw(null); return;
    }
    $('#dirResult').innerHTML = `
      <div class="dir-sum"><b>${planner.fmtTime(plan.time)}</b><span>${planner.fmtDist(plan.dist)}${plan.mode === 'bus' ? ` · <i style="background:${plan.color}"></i>${plan.route}` : ''}${plan.legs > 1 ? ` · ${plan.legs - 1} stop${plan.legs > 2 ? 's' : ''}` : ''}</span></div>
      ${plan.note ? `<p class="dir-note">${esc(plan.note)}</p>` : ''}
      ${plan.mode === 'bus' && plan.waitEstimate ? '<p class="dir-note">Waiting time estimated from the timetable; no live bus is on the way right now.</p>' : ''}
      <ol class="dir-steps">${plan.steps.map((s) => `<li class="ic-${s.icon?.split(' ').pop() || ''}">${s.color ? `<i style="background:${s.color}"></i>` : ''}${esc(s.text)}</li>`).join('')}</ol>`;
    draw(plan);
  }
  // one plan from several legs: A → stop 1 → … → B
  function chain(legs, pts, mode) {
    if (legs.some((l) => !l)) return null;
    if (legs.length === 1) return legs[0];
    const steps = [];
    legs.forEach((l, k) => {
      const st = l.steps.slice();
      if (k < legs.length - 1) st[st.length - 1] = { icon: 'stop', text: `Stop ${k + 1}: ${pts[k + 1].label}` };
      steps.push(...st);
    });
    const bus = legs.find((l) => l.route);
    return { mode, dist: legs.reduce((a, l) => a + l.dist, 0), time: legs.reduce((a, l) => a + l.time, 0), segs: legs.flatMap((l) => l.segs), steps,
      route: bus?.route, color: bus?.color, waitEstimate: legs.some((l) => l.waitEstimate), note: null, legs: legs.length };
  }
  function draw(plan) {
    if (!plan) { map.getSource('dir').setData(empty); return; }
    const feats = [];
    const all = [];
    for (const s of plan.segs) {
      let pts = null, color = '#46616b';
      if (s.kind === 'walk' || s.kind === 'drive' || s.kind === 'bike') pts = s.pts;
      if (s.kind === 'bus') {
        const r = explore.routes[s.route]; color = r.color; pts = [];
        for (let d = s.s0; d <= s.s1; d += 8) { const p = r.path.at(d); pts.push([p.x, p.y]); }
      }
      if (!pts || pts.length < 2) continue;
      all.push(...pts);
      feats.push({ type: 'Feature', properties: { kind: s.kind, color }, geometry: { type: 'LineString', coordinates: pts.map(([x, y]) => toLL(x, y)) } });
    }
    map.getSource('dir').setData({ type: 'FeatureCollection', features: feats });
    if (all.length && !panel.classList.contains('min')) {
      const lls = all.map(([x, y]) => toLL(x, y));
      const b = lls.reduce((bb, p) => bb.extend(p), new maplibregl.LngLatBounds(lls[0], lls[0]));
      map.fitBounds(b, { padding: { top: 240, bottom: 80, left: 380, right: 80 }, maxZoom: 17.5, duration: 900, pitch: 40 });
    }
  }
  function open(preset = {}) {
    panel.hidden = false; panel.classList.remove('min');
    const card = document.getElementById('card');
    if (innerWidth > 680 && card) panel.style.top = `${card.offsetTop + card.offsetHeight + 12}px`;
    onOpen?.();
    if (preset.to) setPoint('to', preset.to);
    if (preset.from) setPoint('from', preset.from);
    if (!state.from) { const c = map.getCenter(), [x, y] = fromLL(c.lng, c.lat); setPoint('from', { label: 'Map centre', x, y }); }
    setTimeout(() => (state.to ? null : $('#dirTo').focus()), 50);
  }
  function close() { panel.hidden = true; state.picking = null; pinA.remove(); pinB.remove(); state.stops = []; renderStops(); map.getSource('dir').setData(empty); state.from = state.to = state.plan = null; $('#dirResult').innerHTML = ''; }
  explore.onAutoEnd = () => panel.classList.remove('min');
  return { open, close, setPoint, state, planner };
}
