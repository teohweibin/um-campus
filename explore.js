// Explore mode: walk the streets, drive a car or ride the T789 / T815 bus in third person,
// plus the two bus routes and their live positions (Prasarana GTFS Realtime via data.gov.my, CC BY 4.0).
// Models: Polyfork (CC BY 4.0), loaded from Polyfork's CDN.
/* global maplibregl */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { elev, setFocus } from './terrain.js?v=7';
import { shinyModel } from './pbr.js?v=5';
import { promenade, PATH_WIDTH } from './lakeside.js?v=1';

const CDN = 'https://polyfork.dev/cdn/';
export const EXPLORE_MODELS = {
  student: { slug: 'graduate-student-945ef0', name: 'Graduate Student' },
  car: { slug: 'compact-hatchback-386417', name: 'Compact Hatchback' },
  bus: { slug: 'city-bus-49fd97', name: 'City Bus' },
  bike: { slug: 'city-bicycle-5b67d1', name: 'City Bicycle' },
};
const ROUTE_STYLE = { T789: { color: '#008716', feed: 'rapid-bus-kl', rid: 'T7890' }, T815: { color: '#d9822b', feed: 'rapid-bus-mrtfeeder', rid: 'T815' } };
const RT = 'https://api.data.gov.my/gtfs-realtime/vehicle-position/prasarana/?category=';
const POLL_MS = 20000;
// dist: metres from the camera to the point it looks at (close over the shoulder for walking, further back in a bus)
const CAM = { walk: { pitch: 74, dist: 8, ahead: 0 }, bike: { pitch: 72, dist: 10, ahead: 0.5 }, drive: { pitch: 66, dist: 16, ahead: 4 }, bus: { pitch: 64, dist: 26, ahead: 6 } };
// C cycles these views; each scales the mode's own camera
const ZMAX = 22.4;   // MapLibre 4.7's terrain throws ("out of range source coordinates for DEM data") further in
const VIEWS = [{ id: 'chase', label: 'Chase', pitch: 0, zoom: 0 }, { id: 'high', label: 'High', pitch: -18, zoom: -1.0 }, { id: 'top', label: 'Top', pitch: -55, zoom: -2.2 }];

// ----------------------------------------------------------------------------- tiny protobuf reader for GTFS-RT VehiclePosition
function varint(b, i) { let r = 0, s = 1, c; do { c = b[i++]; r += (c & 0x7f) * s; s *= 128; } while (c & 0x80); return [r, i]; }
function fields(b) {
  const out = []; let i = 0;
  while (i < b.length) {
    let k; [k, i] = varint(b, i);
    const f = Math.floor(k / 8), w = k & 7;
    if (w === 0) { let v; [v, i] = varint(b, i); out.push([f, v]); }
    else if (w === 1) { out.push([f, null]); i += 8; }
    else if (w === 2) { let L; [L, i] = varint(b, i); out.push([f, b.subarray(i, i + L)]); i += L; }
    else if (w === 5) { out.push([f, new DataView(b.buffer, b.byteOffset + i, 4).getFloat32(0, true)]); i += 4; }
    else break;
  }
  return out;
}
const text = (b) => new TextDecoder().decode(b);
function decodeVehicles(buf) {
  const vs = [];
  for (const [f, ent] of fields(new Uint8Array(buf))) {
    if (f !== 2) continue;
    for (const [g, veh] of fields(ent)) {
      if (g !== 4) continue;
      const v = {};
      for (const [h, x] of fields(veh)) {
        if (h === 1) for (const [t, y] of fields(x)) { if (t === 1) v.trip = text(y); if (t === 5) v.route = text(y); }
        if (h === 2) for (const [t, y] of fields(x)) { if (t === 1) v.lat = y; if (t === 2) v.lon = y; if (t === 3) v.bearing = y; if (t === 5) v.speed = y; }
        if (h === 5) v.ts = x;
        if (h === 8) for (const [t, y] of fields(x)) { if (t === 1) v.id = text(y); if (t === 3) v.plate = text(y); }
      }
      if (v.lat && v.lon) vs.push(v);
    }
  }
  return vs;
}

// ----------------------------------------------------------------------------- geometry
function pip(x, y, f) {
  let inside = false;
  for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) {
    const xi = f[i], yi = f[i + 1], xj = f[j], yj = f[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}
class Path { // polyline with arc length, in campus metres
  constructor(pts, loop) {
    this.p = pts; this.loop = loop; this.s = [0];
    for (let i = 1; i < pts.length; i++) this.s.push(this.s[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    this.L = this.s.at(-1);
  }
  at(s) {
    s = this.loop ? ((s % this.L) + this.L) % this.L : Math.max(0, Math.min(this.L, s));
    let lo = 0, hi = this.s.length - 1;
    while (lo < hi - 1) { const m = (lo + hi) >> 1; if (this.s[m] <= s) lo = m; else hi = m; }
    const a = this.p[lo], b = this.p[hi], seg = this.s[hi] - this.s[lo] || 1, t = (s - this.s[lo]) / seg;
    return { x: a[0] + (b[0] - a[0]) * t, y: a[1] + (b[1] - a[1]) * t, h: Math.atan2(b[0] - a[0], b[1] - a[1]) };
  }
  // nearest arc length to (x, y); with a heading, prefer segments running the same way (loops pass some roads twice)
  // from: only the path from this arc length on (a route's stops come in order, even where it passes one twice)
  project(x, y, heading = null, near = null, from = null) {
    let best = null;
    for (let i = 0; i < this.p.length - 1; i++) {
      if (from != null && this.s[i + 1] < from) continue;
      const a = this.p[i], b = this.p[i + 1], dx = b[0] - a[0], dy = b[1] - a[1], L2 = dx * dx + dy * dy || 1;
      const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (y - a[1]) * dy) / L2));
      let d = Math.hypot(x - a[0] - t * dx, y - a[1] - t * dy);
      const s = this.s[i] + t * Math.sqrt(L2);
      if (heading != null) { const dh = Math.abs(((Math.atan2(dx, dy) - heading + 3 * Math.PI) % (2 * Math.PI)) - Math.PI); if (dh > 1.2) d += 40; }
      if (near != null) { const ds = Math.abs(s - near); d += Math.min(ds, this.L - ds) > 400 ? 30 : 0; }
      if (!best || d < best.d) best = { s, d };
    }
    return best;
  }
}

// ----------------------------------------------------------------------------- setup
export async function setupExplore({ map, D, three, onStatus }) {
  // ---- on the street the flat map labels would float through buildings and trees: hide them, and name the
  // place you are at in a banner instead (as a game does when you walk into a new area)
  const LABEL_LAYERS = ['um-label', 'zone-label', 'place', 'road-name', 'bus-stop-label'];
  let labelVis = null;
  const streetLabels = (on) => {
    if (!on) { labelVis = {}; for (const id of LABEL_LAYERS) if (map.getLayer(id)) { labelVis[id] = map.getLayoutProperty(id, 'visibility') || 'visible'; map.setLayoutProperty(id, 'visibility', 'none'); } }
    else if (labelVis) { for (const [id, v] of Object.entries(labelVis)) if (map.getLayer(id)) map.setLayoutProperty(id, 'visibility', v); labelVis = null; }
  };
  const placeEl = document.createElement('div'); placeEl.id = 'exPlace'; placeEl.setAttribute('aria-live', 'polite'); document.body.appendChild(placeEl);
  const PLACE_GRID = new Map(), PG = 80, LM_OF = new Map();   // a landmark's own building goes by the landmark's name
  for (const l of D.landmarks || []) if (l.b != null && D.buildings[l.b]) LM_OF.set(D.buildings[l.b], l.en);
  D.buildings.forEach((b) => { if (!b.n || !b.u) return; const k = Math.floor(b.c[0] / PG) + ',' + Math.floor(b.c[1] / PG); if (!PLACE_GRID.has(k)) PLACE_GRID.set(k, []); PLACE_GRID.get(k).push(b); });
  const inPoly = (x, y, f) => { let c = false; for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) { const xi = f[i], yi = f[i + 1], xj = f[j], yj = f[j + 1]; if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) c = !c; } return c; };
  const distPoly = (x, y, f) => { let d = Infinity; for (let i = 0; i + 3 < f.length; i += 2) { const ax = f[i], ay = f[i + 1], dx = f[i + 2] - ax, dy = f[i + 3] - ay, L = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L)); d = Math.min(d, Math.hypot(x - ax - t * dx, y - ay - t * dy)); } return d; };
  let placeName = '', placeT = 0, placeHide = 0;
  function placeAt(x, y) {
    let best = null, bd = Infinity;
    for (const l of D.landmarks || []) { const d = Math.hypot(l.c[0] - x, l.c[1] - y), r = Math.min(70, (l.span || 120) * 0.45); if (d < r && d < bd) { bd = d; best = l.en; } }
    if (best) return best;
    for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) for (const b of PLACE_GRID.get((Math.floor(x / PG) + gx) + ',' + (Math.floor(y / PG) + gy)) || []) {
      const d = inPoly(x, y, b.f) ? 0 : distPoly(x, y, b.f);
      if (d < 12 && d < bd) { bd = d; best = LM_OF.get(b) || b.n; }
    }
    return best || '';
  }
  function stepPlace(dt, x, y) {
    if ((placeT -= dt) > 0) return; placeT = 0.5;
    const n = placeAt(x, y);
    if (n && n !== placeName) { placeName = n; placeEl.textContent = n; placeEl.classList.add('on'); placeHide = 4; }
    else if (!n) placeName = '';
    if (placeHide > 0 && (placeHide -= 0.5) <= 0) placeEl.classList.remove('on');
  }

  const lat0 = D.origin.lat, lon0 = D.origin.lon, kx = 111320 * Math.cos(lat0 * Math.PI / 180);
  const toLL = (x, y) => [lon0 + x / kx, lat0 + y / 110574];
  const fromLL = (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * 110574];
  const scene = three.scene;
  const loader = new GLTFLoader();
  const models = {};
  // flat-shaded like the rest of the map; never culled (these objects move every frame)
  const flatten = (g) => { g.scene.traverse((o) => { if (!o.isMesh) return; const m = o.material; o.material = new THREE.MeshLambertMaterial({ color: m.color, map: m.map, vertexColors: m.vertexColors }); o.material.userData.rigid = true; o.frustumCulled = false; }); return g; };
  // the player's car, bus and bike get paint, glass, rubber and metal (pbr.js); the student keeps plain colours
  const getModel = async (k) => (models[k] ||= loader.loadAsync(CDN + EXPLORE_MODELS[k].slug + '.glb').then((g) => (k === 'student' ? flatten(g) : (shinyModel(g.scene), g))));

  // buildings to bump into
  const grid = new Map(), CELL = 30;
  D.buildings.forEach((b) => {
    const xs = b.f.filter((_, i) => i % 2 === 0), ys = b.f.filter((_, i) => i % 2 === 1);
    for (let gx = Math.floor(Math.min(...xs) / CELL); gx <= Math.floor(Math.max(...xs) / CELL); gx++)
      for (let gy = Math.floor(Math.min(...ys) / CELL); gy <= Math.floor(Math.max(...ys) / CELL); gy++) {
        const k = gx + ',' + gy; if (!grid.has(k)) grid.set(k, []); grid.get(k).push(b);
      }
  });
  const blocked = (x, y) => (grid.get(Math.floor(x / CELL) + ',' + Math.floor(y / CELL)) || []).some((b) => pip(x, y, b.f));
  // lakes, and woods and forest: no one walks on water (bridges and paths over it are fine); cars and bikes stay
  // out of the woods unless there is a road (or, for a bike, a path) through them
  const agrid = new Map();
  const addArea = (f, kind) => {
    const xs = f.filter((_, i) => i % 2 === 0), ys = f.filter((_, i) => i % 2 === 1);
    for (let gx = Math.floor(Math.min(...xs) / CELL); gx <= Math.floor(Math.max(...xs) / CELL); gx++)
      for (let gy = Math.floor(Math.min(...ys) / CELL); gy <= Math.floor(Math.max(...ys) / CELL); gy++) {
        const k = gx + ',' + gy; if (!agrid.has(k)) agrid.set(k, []); agrid.get(k).push({ f, kind });
      }
  };
  for (const w of D.water) if (w.f && w.k === 'water') addArea(w.f, 'water');
  for (const g of D.green) if (g.f && (g.k === 'wood' || g.k === 'forest' || g.k === 'nature_reserve')) addArea(g.f, 'wood');
  // streets as segments in cells: [ax, ay, bx, by, half width, foot?]
  const sgrid = new Map();
  const addLine = (pts, hw, foot) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1];
      for (let gx = Math.floor(Math.min(ax, bx) / CELL); gx <= Math.floor(Math.max(ax, bx) / CELL); gx++)
        for (let gy = Math.floor(Math.min(ay, by) / CELL); gy <= Math.floor(Math.max(ay, by) / CELL); gy++) {
          const k = gx + ',' + gy; if (!sgrid.has(k)) sgrid.set(k, []); sgrid.get(k).push([ax, ay, bx, by, hw, foot]);
        }
    }
  };
  const FOOTK = new Set(['footway', 'path', 'pedestrian', 'steps', 'corridor', 'track', 'cycleway']);
  for (const r of [...D.roads, ...D.paths]) { const pts = []; for (let i = 0; i < r.p.length; i += 3) pts.push([r.p[i], r.p[i + 1]]); addLine(pts, (r.w || 2) / 2 + 1.2, FOOTK.has(r.k)); }
  addLine(promenade(D).pts, PATH_WIDTH / 2 + 0.8, true);
  const onStreet = (x, y, footOk) => (sgrid.get(Math.floor(x / CELL) + ',' + Math.floor(y / CELL)) || []).some(([ax, ay, bx, by, hw, foot]) => {
    if (foot && !footOk) return false;
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy) < hw;
  });
  // the kind of place (x, y) is off limits for this mode: 'water', 'wood' or null
  const offLimits = (x, y, mode) => {
    const here = agrid.get(Math.floor(x / CELL) + ',' + Math.floor(y / CELL)); if (!here) return null;
    let kind = null;
    for (const a of here) {
      if (a.kind === 'wood' && mode === 'walk') continue;
      if (kind === 'water' || !pip(x, y, a.f)) continue;
      kind = a.kind;
    }
    if (kind && onStreet(x, y, mode !== 'drive')) return null;     // a road through the woods, a bridge over the water
    return kind;
  };
  const heightAt = (x, y) => { let h = 0; for (const b of grid.get(Math.floor(x / CELL) + ',' + Math.floor(y / CELL)) || []) if (b.h > h && pip(x, y, b.f)) h = b.h; return h; };
  const allRoads = [...D.roads, ...D.paths];
  function nearestStreet(x, y, kinds) {
    let best = null;
    for (const r of allRoads) {
      if (kinds && !kinds.includes(r.k)) continue;
      for (let i = 0; i < r.p.length; i += 3) { const d = Math.hypot(r.p[i] - x, r.p[i + 1] - y); if ((!best || d < best.d) && !blocked(r.p[i], r.p[i + 1])) best = { d, x: r.p[i], y: r.p[i + 1], h: i + 3 < r.p.length ? Math.atan2(r.p[i + 3] - r.p[i], r.p[i + 4] - r.p[i + 1]) : 0 }; }
    }
    return best;
  }

  // never leave the player inside a building (footpaths and car parks sometimes run under one in the map data)
  function freeSpot(x, y) {
    if (!blocked(x, y)) return null;
    for (let r = 1; r <= 60; r += 1) for (let k = 0; k < 24; k++) {
      const a = (k / 24) * 2 * Math.PI, nx = x + Math.sin(a) * r, ny = y + Math.cos(a) * r;
      if (!blocked(nx, ny)) return [nx, ny];
    }
    return null;
  }
  const unstick = () => { const f = freeSpot(st.x, st.y); if (f) { [st.x, st.y] = f; st.camX = st.camY = undefined; st.camH = null; } };

  // ---------------------------------------------------------------- bus routes on the map
  const bus = await (await fetch('data/bus.json', { cache: 'no-cache' })).json();
  // UM shuttle buses (timetable only, no live positions): data/shuttle.json from build_shuttle_data.py
  let shuttle = { routes: [] };
  try { shuttle = await (await fetch('data/shuttle.json?v=2', { cache: 'no-cache' })).json(); } catch (err) { console.warn('shuttle.json', err); }
  const allRoutes = [...bus.routes, ...shuttle.routes];
  const routes = {};
  for (const r of allRoutes) {
    const v = r.variants[0], st = ROUTE_STYLE[r.id] || { color: r.color };
    const pts = v.path.map(([lon, lat]) => fromLL(lon, lat));
    const path = new Path(pts, Math.hypot(pts[0][0] - pts.at(-1)[0], pts[0][1] - pts.at(-1)[1]) < 150);
    let last = 0;
    const stops = v.stops.map((s, i) => {
      const [x, y] = fromLL(s.lon, s.lat), pr = path.project(x, y, null, last, i ? last : null);
      const at = i === 0 && path.loop && pr.s > path.L - 60 ? 0 : pr.s;      // a loop's first stop is at its start, not its end
      last = at; return { ...s, x, y, s: at };
    });
    routes[r.id] = { ...r, color: st.color, path, stops, live: new Map(), label: r.kind === 'shuttle' ? `UM Shuttle ${r.short || r.id}` : r.id };
    if (r.kind === 'shuttle') setupTimetable(routes[r.id]);
  }
  const fc = (features) => ({ type: 'FeatureCollection', features });
  map.addSource('bus-routes', { type: 'geojson', data: fc(allRoutes.map((r) => ({ type: 'Feature', properties: { id: r.id, color: routes[r.id].color, kind: r.kind || 'bus' }, geometry: { type: 'LineString', coordinates: r.variants[0].path } }))) });
  map.addSource('bus-stops', { type: 'geojson', data: fc(Object.values(routes).flatMap((r) => r.stops.map((s) => ({ type: 'Feature', properties: { name: s.name.replace(/^\(M\d?\)\s*/, '').replace(/^KL\d+\s+/, ''), route: r.id, color: r.color }, geometry: { type: 'Point', coordinates: [s.lon, s.lat] } })))) });
  const isBus = ['!=', ['get', 'kind'], 'shuttle'];
  const shOffset = ['interpolate', ['linear'], ['zoom'], 14, 0, 17, ['match', ['get', 'id'], 'AB', -4, 'BA', 4, 'C', -7, 'D', 7, 'E', -10, 'R13', 10, 0]];
  map.addLayer({ id: 'shuttle-route-casing', type: 'line', source: 'bus-routes', maxzoom: 17.3, filter: ['==', ['get', 'kind'], 'shuttle'], layout: { 'line-cap': 'round', 'line-join': 'round' },
    paint: { 'line-color': '#fffcf3', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 2.6, 17, 6.5], 'line-opacity': 0.9, 'line-offset': shOffset } }, 'zone-label');
  map.addLayer({ id: 'shuttle-route', type: 'line', source: 'bus-routes', maxzoom: 17.3, filter: ['==', ['get', 'kind'], 'shuttle'], layout: { 'line-cap': 'butt', 'line-join': 'round' },
    paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.8, 17, 4.2], 'line-opacity': 0.95, 'line-dasharray': [1.6, 1],
      'line-offset': ['interpolate', ['linear'], ['zoom'], 14, 0, 17, ['match', ['get', 'id'], 'AB', -4, 'BA', 4, 'C', -7, 'D', 7, 'E', -10, 'R13', 10, 0]] } }, 'zone-label');
  map.addLayer({ id: 'bus-route-casing', type: 'line', source: 'bus-routes', maxzoom: 17.3, filter: isBus, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#fffcf3', 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 3, 17, 9] } }, 'zone-label');
  map.addLayer({ id: 'bus-route', type: 'line', source: 'bus-routes', maxzoom: 17.3, filter: isBus, layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': ['get', 'color'], 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.6, 17, 5], 'line-opacity': 0.85, 'line-offset': ['interpolate', ['linear'], ['zoom'], 14, 0, 17, ['match', ['get', 'id'], 'T815', 5, 0]] } }, 'zone-label');
  map.addLayer({ id: 'bus-stop', type: 'circle', source: 'bus-stops', minzoom: 13.5, paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 14, 3, 18, 7], 'circle-color': '#fffcf3', 'circle-stroke-color': ['get', 'color'], 'circle-stroke-width': 2.5 } });
  map.addLayer({ id: 'bus-stop-label', type: 'symbol', source: 'bus-stops', minzoom: 16, layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 10, 'text-offset': [0, 1.2], 'text-anchor': 'top', 'text-transform': 'uppercase', 'text-max-width': 10 }, paint: { 'text-color': '#1c2738', 'text-halo-color': '#fffcf3', 'text-halo-width': 2 } });

  // ---------------------------------------------------------------- UM shuttle timetable (Kuala Lumpur time, UTC+8)
  function setupTimetable(r) {
    const SPEED = 6.5, DWELL = 20;                                          // m/s on campus roads, s per stop
    const hm = (t) => { const [h, m] = t.split(':').map(Number); return h * 3600 + m * 60; };
    const plans = {};
    // a trip from stop k: [s, t] points along the route until it is back at UM Central (the end of the path)
    const planFrom = (k) => plans[k] ||= (() => {
      const pts = []; let s = r.stops[k].s, t = 0; pts.push([s, t]);
      for (let j = k + 1; j < r.stops.length; j++) { t += (r.stops[j].s - s) / SPEED; s = r.stops[j].s; pts.push([s, t]); t += DWELL; pts.push([s, t]); }
      t += (r.path.L - s) / SPEED; pts.push([r.path.L, t]); return pts;
    })();
    const sAt = (pl, e) => { for (let i = 1; i < pl.length; i++) if (e <= pl[i][1]) { const [s0, t0] = pl[i - 1], [s1, t1] = pl[i]; return t1 > t0 ? s0 + ((s1 - s0) * (e - t0)) / (t1 - t0) : s0; } return null; };
    const tAt = (pl, s) => { for (let i = 1; i < pl.length; i++) if (s <= pl[i][0] + 0.5) { const [s0, t0] = pl[i - 1], [s1, t1] = pl[i]; return s1 > s0 ? t0 + ((t1 - t0) * (s - s0)) / (s1 - s0) : t0; } return null; };
    const klNow = () => { const d = new Date(Date.now() + 8 * 3600e3); return { day: d.getUTCDay(), sec: d.getUTCHours() * 3600 + d.getUTCMinutes() * 60 + d.getUTCSeconds() }; };
    const sched = r.schedule;
    const deps = (day) => (sched.days.includes(day) ? sched.departures.filter((d) => !sched.breaks.some((b) => b.day === day && hm(d.t) >= hm(b.from) && hm(d.t) < hm(b.to))) : []);
    // trips on the road right now: [{ key, s, v }]
    r.activeTrips = () => {
      const now = klNow(), out = [];
      for (const d of deps(now.day)) {
        const pl = planFrom(d.from), e = now.sec - hm(d.t);
        if (e < 0 || e > pl.at(-1)[1]) continue;
        const s = sAt(pl, e), s2 = sAt(pl, e + 1);
        out.push({ key: `${r.id} ${d.t}`, t: d.t, s, v: s2 == null ? 0 : s2 - s });
      }
      return out;
    };
    // seconds until the next shuttle reaches the stop at distance s along the route today (null: none today)
    r.nextWait = (s) => {
      const now = klNow(); let best = null;
      for (const d of deps(now.day)) {
        const pl = planFrom(d.from); if (s < pl[0][0] - 1) continue;
        const at = hm(d.t) + tAt(pl, s) - now.sec;
        if (at >= -30 && (best == null || at < best)) best = Math.max(0, at);
      }
      return best;
    };
    r.runningNote = () => {
      const now = klNow();
      if (!sched.days.includes(now.day)) return 'No service at weekends';
      const ds = deps(now.day); if (!ds.length) return 'No service today';
      const left = ds.filter((d) => hm(d.t) > now.sec);
      return left.length ? `Next departure ${left[0].t}` : 'Finished for today';
    };
  }
  // keep a bus on the map for every shuttle trip the timetable says is running now
  const pendingShuttle = new Set();
  let shuttleTick = 0;
  function stepShuttles() {
    if (performance.now() - shuttleTick < 500) return; shuttleTick = performance.now();
    const want = new Set(), nowMs = Date.now();
    for (const r of Object.values(routes)) {
      if (!r.activeTrips) continue;
      for (const tr of r.activeTrips()) {
        const id = 'shuttle:' + tr.key; want.add(id);
        const b = vehicles.get(id);
        if (b) { Object.assign(b, { sReport: tr.s, tReport: nowMs, v: tr.v }); continue; }
        if (pendingShuttle.has(id)) continue;
        pendingShuttle.add(id);
        busTemplate.then((tpl) => {
          pendingShuttle.delete(id);
          const obj = tpl.clone(true);
          obj.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.frustumCulled = false; } });
          tint(obj, r.color); scene.add(obj);
          vehicles.set(id, { id, route: r.id, obj, marker: null, s: tr.s, sReport: tr.s, tReport: Date.now(), v: tr.v, plate: `${tr.t} trip`, sched: true });
        });
      }
    }
    for (const [id, b] of vehicles) if (b.sched && !want.has(id)) { scene.remove(b.obj); vehicles.delete(id); }
  }

  // ---------------------------------------------------------------- live buses
  const recentre = (obj) => { const box = new THREE.Box3().setFromObject(obj), c = box.getCenter(new THREE.Vector3()); obj.position.set(-c.x, -box.min.y, -c.z); };
  const busTemplate = getModel('bus').then((g) => {
    recentre(g.scene);
    const holder = new THREE.Group(); holder.add(g.scene); return holder;
  });
  const api = {};
  const vehicles = new Map(); // id -> live bus
  let lastPoll = 0, pollError = null;
  async function poll() {
    lastPoll = Date.now();
    const feeds = [...new Set(Object.keys(routes).filter((k) => ROUTE_STYLE[k]).map((k) => ROUTE_STYLE[k].feed))];
    try {
      const lists = await Promise.all(feeds.map(async (f) => decodeVehicles(await (await fetch(RT + f, { cache: 'no-store' })).arrayBuffer())));
      const seen = new Set();
      for (const v of lists.flat()) {
        const rk = Object.keys(routes).find((k) => ROUTE_STYLE[k] && ROUTE_STYLE[k].rid === v.route);
        if (!rk) continue;
        const r = routes[rk], [x, y] = fromLL(v.lon, v.lat), id = v.id || v.plate;
        let b = vehicles.get(id);
        const heading = v.speed > 3 && v.bearing ? (v.bearing * Math.PI) / 180 : null;
        const pr = r.path.project(x, y, heading, b ? b.s : null);
        if (pr.d > 90) continue; // in the depot or off the route
        seen.add(id);
        if (!b) {
          const obj = (await busTemplate).clone(true);
          obj.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.frustumCulled = false; } });
          tint(obj, r.color);
          scene.add(obj);
          b = { id, route: rk, obj, marker: null, s: pr.s }; // no floating tag: the bus itself shows where it is
          vehicles.set(id, b);
        }
        Object.assign(b, { plate: v.plate || id, sReport: pr.s, tReport: (v.ts || Date.now() / 1000) * 1000, v: Math.max(0, (v.speed || 0) / 3.6), trip: v.trip, raw: v });
      }
      for (const [id, b] of vehicles) if (!seen.has(id) && !b.sched) { scene.remove(b.obj); b.marker?.remove(); vehicles.delete(id); }
      pollError = null;
    } catch (err) { pollError = err; console.warn('GTFS-RT', err); }
    onStatus?.(liveSummary());
    renderBusList();
  }
  function tint(obj, color) {
    const c = new THREE.Color(color);
    obj.traverse((o) => { if (!o.isMesh) return; const m = o.material; const hsl = {}; m.color.getHSL(hsl); if (hsl.s > 0.25 && hsl.l > 0.2 && hsl.l < 0.85) m.color.lerp(c, 0.65); });
  }
  const liveSummary = () => Object.keys(routes).filter((k) => ROUTE_STYLE[k]).map((k) => `${k}: ${[...vehicles.values()].filter((b) => b.route === k).length} live`).join(' · ');
  function stepVehicles(dt) {
    const now = Date.now();
    for (const b of vehicles.values()) {
      const r = routes[b.route];
      const age = Math.min((now - b.tReport) / 1000, 60);
      let target = b.sReport + b.v * age;
      let ds = target - b.s;
      if (r.path.loop) ds = ((ds + r.path.L / 2) % r.path.L + r.path.L) % r.path.L - r.path.L / 2;
      b.s += Math.abs(ds) > 150 ? ds : ds * Math.min(1, dt * 0.8) + b.v * dt * 0.2;
      const p = r.path.at(b.s);
      b.x = p.x; b.y = p.y; b.h = p.h;
      b.obj.position.set(p.x, 0, -p.y);
      b.obj.rotation.y = Math.PI - p.h;
      b.marker?.setLngLat(toLL(p.x, p.y));
    }
  }

  // ---------------------------------------------------------------- avatar
  let student = null, car = null, mixer = null, actions = {}, currentAction = null;
  async function ensureAvatars() {
    if (!student) {
      const g = await getModel('student');
      student = g.scene; student.visible = false; scene.add(student);
      mixer = new THREE.AnimationMixer(student);
      for (const clip of g.animations) actions[clip.name] = mixer.clipAction(clip);
      play('Idle');
    }
    if (!car) {
      const g = await getModel('car');
      car = new THREE.Group(); recentre(g.scene); car.add(g.scene); car.visible = false; scene.add(car);
    }
  }
  // ---------------------------------------------------------------- bicycle: the student sits on it and pedals
  let bike = null, bones = null, pedal = 0;
  // angles in radians from the bind (T) pose, measured so the feet reach the pedals and the hands the bars
  const BIKE_POSE = { hip: -1.25, knee: 1.35, kneeAmp: 0.45, hipAmp: 0.3, arm: 0, fore: 0, spine: 0.25, seatH: 0.05, seatBack: -0.18,
    extra: [['LeftArm', 0, 1, 0, -1.2], ['RightArm', 0, 1, 0, 1.6]] };
  async function ensureBike() {
    if (bike) return;
    const g = await getModel('bike');
    bike = new THREE.Group(); recentre(g.scene);
    const size = new THREE.Box3().setFromObject(g.scene).getSize(new THREE.Vector3());
    const k = 1.75 / Math.max(size.x, size.z);                                 // a real bike is about 1.75 m long
    g.scene.scale.multiplyScalar(k); recentre(g.scene);
    if (size.x > size.z) g.scene.rotation.y = Math.PI / 2;                     // point it along +z like the car
    bike.add(g.scene); bike.visible = false; scene.add(bike);
  }
  const _qa = new THREE.Quaternion(), _ax = new THREE.Vector3(1, 0, 0);
  // set a bone to its rest pose turned by an angle: rebuilt every frame, so turns never add up
  const turn = (b, a, axis = _ax) => { if (b) b.quaternion.copy(b.userData.q0).multiply(_qa.setFromAxisAngle(axis, a)); };
  function poseRider(dt, v) {
    if (!bones) {
      bones = {}; student.traverse((o) => { if (o.isSkinnedMesh && !bones.posed) { o.skeleton.pose(); bones.posed = true; } });   // start from the bind pose
      student.traverse((o) => { if (o.isBone) { bones[o.name] = o; o.userData.q0 = o.quaternion.clone(); } });
    }
    play('Idle'); mixer?.update(dt);
    pedal += (v / 0.33) * dt * 0.55;                                           // crank turns with road speed
    const P = BIKE_POSE, c = Math.sin(pedal), d = Math.cos(pedal);
    turn(bones.LeftUpLeg, P.hip + P.hipAmp * c); turn(bones.RightUpLeg, P.hip - P.hipAmp * c);
    turn(bones.LeftLeg, P.knee + P.kneeAmp * d); turn(bones.RightLeg, P.knee - P.kneeAmp * d);
    turn(bones.Spine, P.spine);
    turn(bones.LeftArm, P.arm); turn(bones.RightArm, P.arm);
    turn(bones.LeftForeArm, P.fore); turn(bones.RightForeArm, P.fore);
    // further turns about any axis: [bone, x, y, z, angle], applied on top (used to bring the arms to the bars)
    for (const [n, x, y, z, ang] of P.extra || []) { const b = bones[n]; if (b) b.quaternion.multiply(_qa.setFromAxisAngle(_v3.set(x, y, z).normalize(), ang)); }
  }
  const _v3 = new THREE.Vector3();
  function placeBike() {
    bike.position.set(st.x, 0, -st.y); bike.rotation.y = Math.PI - st.h;
    const P = BIKE_POSE;
    student.position.set(st.x + Math.sin(st.h) * P.seatBack, P.seatH, -(st.y + Math.cos(st.h) * P.seatBack));
    student.rotation.y = Math.PI - st.h;
  }
  function tintCar(hex) {
    if (!car) return;
    const c = new THREE.Color(hex);
    car.traverse((o) => { if (!o.isMesh) return; o.userData.base ||= o.material.color.clone(); o.material.color.copy(o.userData.base); const hsl = {}; o.userData.base.getHSL(hsl); if (hsl.l > 0.35) o.material.color.multiply(c); });
  }
  function play(name) {
    const a = actions[name];
    if (!a || a === currentAction) return;
    a.reset().fadeIn(0.2).play();
    currentAction?.fadeOut(0.2);
    currentAction = a;
  }

  // ---------------------------------------------------------------- explore state + loop
  const st = { mode: null, x: 0, y: 0, h: 0, v: 0, camYaw: 0, zoomAdj: 0, ride: null, saved: null };
  const keys = new Set();
  addEventListener('keydown', (e) => { if (!st.mode || e.target.closest?.('input')) return; keys.add(e.key.toLowerCase()); if (['arrowup', 'arrowdown', 'arrowleft', 'arrowright', ' '].includes(e.key.toLowerCase())) e.preventDefault(); });
  addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  addEventListener('keydown', (e) => {
    if (!st.mode || e.key.toLowerCase() !== 'c' || e.target.closest?.('input')) return;
    st.view = ((st.view || 0) + 1) % VIEWS.length;
    $('#exView') && ($('#exView').textContent = `View: ${VIEWS[st.view].label} (C)`);
  });
  const pressed = (...ks) => ks.some((k) => keys.has(k));
  let last = 0, raf = 0, idleRepaint = 0;

  function frame(now) {
    raf = requestAnimationFrame(frame);
    const dt = Math.min((now - last) / 1000 || 0, 0.05); last = now;
    stepShuttles();
    stepVehicles(dt);
    api.onFrame?.(dt, st);
    if (sim) stepSim(dt * (st.mode === 'bus' && st.ride && !st.ride.live ? st.busSpeed || 1 : 1));
    if (Date.now() - lastPoll > POLL_MS) poll();
    if (!st.mode) { if ((vehicles.size || sim) && now - idleRepaint > 200) { idleRepaint = now; map.triggerRepaint(); } return; }
    stepPlace(dt, st.x, st.y);
    const fwd = pressed('w', 'arrowup'), back = pressed('s', 'arrowdown'), left = pressed('a', 'arrowleft'), right = pressed('d', 'arrowright'), run = pressed('shift');
    if (st.auto && (fwd || back || left || right)) { st.auto = null; removeRideBus(); setHud('You took over — use the keys to move. Open Directions again to resume.'); api.onAutoEnd?.(); }
    if (st.auto) {
      stepAuto(dt);
    } else if (st.mode === 'walk') {
      if (blocked(st.x, st.y)) unstick();                                           // got inside a building somehow: step out
      const target = fwd ? (run ? 7.5 : 3.2) : back ? -1.8 : 0;
      st.v += (target - st.v) * Math.min(1, dt * 6);
      st.h += ((right ? 1 : 0) - (left ? 1 : 0)) * 1.9 * dt;
      move(st.v * dt);
      play(Math.abs(st.v) < 0.2 ? 'Idle' : st.v > 4.5 ? 'Run' : 'Walk');
      if (currentAction) currentAction.timeScale = Math.max(0.6, Math.min(2.2, Math.abs(st.v) / (st.v > 4.5 ? 4.5 : 1.6)));
      mixer?.update(dt);
      student.position.set(st.x, 0, -st.y); student.rotation.y = Math.PI - st.h;
    } else if (st.mode === 'bike') {
      if (blocked(st.x, st.y)) unstick();
      const top = run ? 8 : 5.5;                                                   // ~20 km/h, sprint ~29 km/h
      const acc = fwd ? 2.2 : back ? (st.v > 0.3 ? -6 : -1) : -Math.sign(st.v) * Math.min(Math.abs(st.v) / dt, 0.6);
      st.v = Math.max(-1.5, Math.min(top, st.v + acc * dt));
      st.h += ((right ? 1 : 0) - (left ? 1 : 0)) * Math.min(0.5 + Math.abs(st.v) / 4, 1) * 1.7 * dt * Math.sign(st.v || 1);
      move(st.v * dt);
      poseRider(dt, st.v); placeBike();
    } else if (st.mode === 'drive') {
      const acc = fwd ? 4 : back ? (st.v > 0.5 ? -9 : -2.5) : -Math.sign(st.v) * Math.min(Math.abs(st.v) / dt, 1.8);
      st.v = Math.max(-5, Math.min(16.7, st.v + acc * dt)); // up to 60 km/h on campus
      if (pressed(' ')) st.v *= Math.max(0, 1 - dt * 4);
      st.h += ((right ? 1 : 0) - (left ? 1 : 0)) * Math.min(Math.abs(st.v) / 6, 1) * 1.1 * dt * Math.sign(st.v || 1);
      move(st.v * dt, true);
      car.position.set(st.x, 0, -st.y); car.rotation.y = Math.PI - st.h;
    } else if (st.mode === 'bus') {
      const b = st.ride.live ? vehicles.get(st.ride.id) : sim;
      if (!b) { setHud(`The ${st.ride.route} bus left the live feed. Switch to another bus or get off.`); }
      else { st.x = b.x; st.y = b.y; st.h = b.h; updateBusHud(b); }
    }
    // follow camera: eases round behind the player instead of turning with every keypress (less motion sickness)
    const c = CAM[st.mode];
    if (st.camH == null) { st.camH = st.h; st.camX = st.x; st.camY = st.y; }
    const moving = Math.abs(st.v) > 0.5 || !!st.auto || st.mode === 'bus';
    const follow = st.mode === 'drive' ? 2.2 : st.mode === 'bus' ? 1.6 : moving ? 1.6 : 0.25;   // how quickly the view catches up
    let dh = ((st.h - st.camH + 3 * Math.PI) % (2 * Math.PI)) - Math.PI;
    const maxTurn = (75 * Math.PI / 180) * dt;                                          // never faster than 75°/s
    st.camH += Math.max(-maxTurn, Math.min(maxTurn, dh * Math.min(1, dt * follow)));
    if (moving && drag == null) st.camYaw *= 1 - Math.min(1, dt * 0.8);                // a dragged look-around eases back when moving
    const look = st.camH + st.camYaw;
    const tx = st.x + Math.sin(st.camH) * c.ahead, ty = st.y + Math.cos(st.camH) * c.ahead;
    const k = Math.min(1, dt * 5);                                                      // a softer follow: less bobbing with every step
    st.camX += (tx - st.camX) * k; st.camY += (ty - st.camY) * k;
    if (Math.hypot(tx - st.camX, ty - st.camY) > 40) { st.camX = tx; st.camY = ty; }       // jumped (new mode, got in a car)
    const V = VIEWS[st.view || 0];
    // a wider lens on foot and on a bike: the camera comes close without zooming past what the terrain allows
    // (about 80° across on a wide screen, up to 58° tall on a narrow one, so wide windows don't stretch the ground)
    const aspect = map.getContainer().clientWidth / Math.max(1, map.getContainer().clientHeight);
    const fovWant = (st.mode === 'walk' || st.mode === 'bike') && V.id !== 'top' ? Math.min(58, Math.max(40, 2 * Math.atan(Math.tan(40 * Math.PI / 180) / aspect) * 180 / Math.PI)) : 36.87;
    if (map.transform.lngRange) { st.bounds = st.bounds || map.getMaxBounds(); map.setMaxBounds(null); }   // no edge while exploring (an animation's copy of the camera can bring it back)
    if (Math.abs((map.transform.fov || 36.87) - fovWant) > 0.05) map.transform.fov = (map.transform.fov || 36.87) + (fovWant - (map.transform.fov || 36.87)) * Math.min(1, dt * 4);
    const H0 = map.getContainer().clientHeight, fov0 = (map.transform.fov || 36.87) * Math.PI / 360;
    const zoomFor = (d) => Math.log2((0.5 * H0 / Math.tan(fov0)) * 40075016.686 * Math.cos(lat0 * Math.PI / 180) / (512 * d));   // the same distance on any screen
    let pitch = Math.min(map.getMaxPitch(), Math.max(5, c.pitch + V.pitch)), zoom = Math.min(map.getMaxZoom(), zoomFor(c.dist) + V.zoom + st.zoomAdj);
    // line of sight: if a building stands between the camera and the player, tilt the camera up over it.
    // The tilt needed is worked out from the building heights (not by trial and error), so the view settles
    // instead of bouncing between "blocked" and "clear"; it rises quickly and eases back down only after a pause.
    if (st.mode !== 'walk' || V.id !== 'top') {
      const H = map.getContainer().clientHeight;
      const distAt = (z) => (0.5 * H / Math.tan((map.transform.fov || 36.87) * Math.PI / 360)) * (40075016.686 * Math.cos(lat0 * Math.PI / 180)) / (512 * Math.pow(2, z));
      const eye = st.mode === 'walk' ? 1.5 : 1.8;
      const samples = [];                                                              // obstacles behind the player: [distance, height]
      const reach = distAt(zoom) * Math.sin(pitch * Math.PI / 180), g0 = elev(st.x, st.y);
      for (let d = 1.5; d < reach; d += 1.5) {
        const sx = st.x - Math.sin(look) * d, sy = st.y - Math.cos(look) * d;
        const h = heightAt(sx, sy) + elev(sx, sy) - g0;                                // buildings and the hillside, from the player's feet
        if (h > eye) samples.push([d, h]);
      }
      // the steepest obstacle sets the tilt; a lower camera sits closer, so repeat a few times
      let p2 = pitch, zIn = 0;
      for (let it = 0; it < 4; it++) {
        const horiz = distAt(zoom) * Math.sin(p2 * Math.PI / 180);
        let need = 0;
        for (const [d, h] of samples) if (d < horiz) need = Math.max(need, Math.atan2(h + 1 - eye, d) * 180 / Math.PI);
        p2 = Math.min(pitch, 90 - need - 2);
      }
      const MINP = 10;
      if (p2 < MINP) {                                                                 // a wall right behind: also move in closer
        p2 = MINP;
        const first = samples.find(([d, h]) => Math.atan2(h + 1 - eye, d) * 180 / Math.PI > 90 - MINP - 2);
        if (first) zIn = Math.max(0, Math.min(3, Math.log2(distAt(zoom) * Math.sin(MINP * Math.PI / 180) / Math.max(0.8, first[0] * 0.8))));
      }
      const target = pitch - p2;
      st.lift = st.lift || 0; st.zIn = st.zIn || 0; st.liftHold = st.liftHold || 0;
      if (target > st.lift - 0.5) { st.liftHold = 0.8; st.lift += Math.min(target - st.lift, 90 * dt); }
      else if ((st.liftHold -= dt) <= 0) st.lift -= Math.min(st.lift - target, 18 * dt);
      st.zIn += (zIn - st.zIn) * Math.min(1, dt * (zIn > st.zIn ? 6 : 1.5));
      pitch -= st.lift; zoom = Math.min(map.getMaxZoom(), zoom + st.zIn);
    } else { st.lift = 0; st.zIn = 0; }
    // keep the eye above the slope behind: lower the pitch (camera rises) until it clears the ground by 1.6 m
    if (V.id !== 'top') {
      const dEye = 0.5 * H0 / Math.tan(fov0) * 40075016.686 * Math.cos(lat0 * Math.PI / 180) / (512 * Math.pow(2, zoom));
      const g = elev(st.camX, st.camY);
      let need = pitch;
      for (let p = pitch; p >= 20; p -= 2) {
        need = p; const r = p * Math.PI / 180, back = dEye * Math.sin(r);
        let ok = true;
        for (let f = 0.35; f <= 1.001; f += 0.65 / 3) {                                     // along the last stretch to the eye
          const hx = st.camX - Math.sin(look) * back * f, hy = st.camY - Math.cos(look) * back * f;
          if (g + dEye * Math.cos(r) * f < elev(hx, hy) + 1.6 * f) { ok = false; break; }
        }
        if (ok) break;
      }
      st.slopeP = st.slopeP == null ? pitch - need : st.slopeP + ((pitch - need) - st.slopeP) * Math.min(1, dt * ((pitch - need) > st.slopeP ? 8 : 2));
      pitch -= Math.max(0, st.slopeP);
    }
    // camera arm: the whole line from the player to the camera (and a little either side of it, where the near
    // edge of the view sweeps) must be clear of buildings. If any of it is inside one, the camera comes in towards
    // the player at once, so turning the view never puts it inside a wall; it eases back out once the way is clear.
    if (V.id !== 'top') {
      const distAt2 = (z) => 0.5 * H0 / Math.tan(fov0) * 40075016.686 * Math.cos(lat0 * Math.PI / 180) / (512 * Math.pow(2, z));
      const d0 = distAt2(zoom), gc = elev(st.camX, st.camY) + 1.2;
      const sx = Math.sin(look), sy = Math.cos(look), px = sy, py = -sx;   // back along the view, and across it
      const clear = (dd, pDeg = pitch) => {
        const r = pDeg * Math.PI / 180;
        for (let f = 0.12; f <= 1.001; f += 0.08) {
          const bx = st.camX - sx * dd * Math.sin(r) * f, by = st.camY - sy * dd * Math.sin(r) * f, z = gc + dd * Math.cos(r) * f;
          for (const o of [0, 1.1, -1.1]) {
            const x = bx + px * o, y = by + py * o, hb = heightAt(x, y);
            if (hb > 0 && elev(x, y) + hb + 0.6 > z) return false;
          }
        }
        return true;
      };
      let k = 1;
      if (!clear(d0)) { let lo = 0.08, hi = 1; for (let it = 0; it < 7; it++) { const mid = (lo + hi) / 2; if (clear(d0 * mid)) lo = mid; else hi = mid; } k = lo; }
      const want = Math.log2(1 / k);                                  // zoom levels to come in by
      st.arm = st.arm || 0;
      st.arm = want > st.arm ? want : st.arm + (want - st.arm) * Math.min(1, dt * 2);
      zoom += st.arm;
      // in so close that the zoom limit (ZMAX) stops it: tilt up over the wall instead
      if (zoom > ZMAX && !clear(distAt2(ZMAX))) {
        const dz = distAt2(ZMAX);
        // the eye itself, and a step round it, outside every building (even if lower than the roof next to it)
        const eyeOut = (pDeg) => { const b = dz * Math.sin(pDeg * Math.PI / 180), ex = st.camX - sx * b, ey = st.camY - sy * b;
          return [[0, 0], [0.4, 0], [-0.4, 0], [0, 0.4], [0, -0.4]].every(([u, w]) => !heightAt(ex + px * u + sx * w, ey + py * u + sy * w)); };
        let p2 = null;
        for (let p = pitch - 4; p >= 12; p -= 4) if (clear(dz, p)) { p2 = p; break; }
        if (p2 == null) for (let p = pitch - 4; p >= 4; p -= 4) if (eyeOut(p)) { p2 = p; break; }
        pitch = p2 ?? 3;                                               // last resort: straight above the player
      }
    }
    // the character sits low in the frame (as in a chase camera) so the street ahead fills the view
    // the camera aims at the player's own feet, placed about 60 % down the screen, clear of the controls below
    const padTop = V.id === 'top' ? 0 : Math.round(H0 * (st.mode === 'walk' ? 0.2 : st.mode === 'bike' ? 0.18 : 0.12));
    zoom = Math.min(ZMAX, zoom);
    // MapLibre stops following the ground under the centre while a camera animation runs (freezeElevation); one
    // cut short by entering explore mode leaves it frozen, and the close camera then frames the player metres off
    if (map._elevationFreeze) map._elevationFreeze = false;
    map.jumpTo({ center: toLL(st.camX, st.camY), bearing: (look * 180) / Math.PI, pitch, zoom, padding: { top: padTop, bottom: 0, left: 0, right: 0 } });
    setFocus(st.x, st.y);
    $('#exSpeed').textContent = st.mode === 'bus' ? '' : `${Math.round(Math.abs(st.v) * 3.6)} km/h`;
  }
  function move(d, isCar) {
    const nx = st.x + Math.sin(st.h) * d, ny = st.y + Math.cos(st.h) * d;
    const stuckIn = offLimits(st.x, st.y, st.mode);                 // already in the woods (started there): let them drive out of it, not into the lake
    const r = isCar ? 1.6 : 0.4, ahead = (x, y) => { const px = x + Math.sin(st.h) * r * Math.sign(d || 1), py = y + Math.cos(st.h) * r * Math.sign(d || 1); return blocked(px, py) || ((k) => !!k && k !== stuckIn)(offLimits(px, py, st.mode)) || !!api.obstacle?.(px, py, isCar, st.x, st.y); };   // (a car you are already overlapping doesn't hold you)
    if (!ahead(nx, ny)) { st.x = nx; st.y = ny; }
    else if (!ahead(nx, st.y)) st.x = nx;
    else if (!ahead(st.x, ny)) st.y = ny;
    else st.v *= isCar ? -0.2 : 0;
  }

  // ---------------------------------------------------------------- simulated bus (when none is live)
  let sim = null;
  async function startSim(rk) {
    const r = routes[rk];
    if (sim) scene.remove(sim.obj);
    const obj = (await busTemplate).clone(true);
    obj.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.frustumCulled = false; } });
    tint(obj, r.color); scene.add(obj);
    // one trip, start to finish: from the first stop round to the end of the route, then it stays there
    sim = { route: rk, obj, s: r.stops[0].s, end: r.stops[0].s + r.path.L - 1, v: 0, dwell: 6, plate: 'simulated', done: false };
  }
  function stepSim(dt) {
    const r = routes[sim.route];
    const next = nextStop(r, sim.s);
    let gap = next.s - sim.s; if (gap < 0) gap += r.path.L;
    const toEnd = sim.end - sim.s;
    if (sim.done) sim.v = 0;
    else if (sim.dwell > 0) { sim.dwell -= dt; sim.v = 0; }
    else {
      const left = Math.min(gap, toEnd);                              // the last stop is the end of the trip
      const target = left < 30 ? Math.max(2, left / 3) : 9.5;
      sim.v += (target - sim.v) * Math.min(1, dt * 1.5);
      sim.s = Math.min(sim.end, sim.s + sim.v * dt);
      if (toEnd < 3) { sim.done = true; sim.v = 0; sim.s = sim.end; }              // back at the first stop: the trip is over
      else if (gap < 3) { sim.dwell = 8; sim.s = next.s + 1.6; }      // (nextStop moves on 2 m before a stop, so test inside that)
    }
    const p = r.path.at(sim.s);
    Object.assign(sim, { x: p.x, y: p.y, h: p.h });
    sim.obj.position.set(p.x, 0, -p.y); sim.obj.rotation.y = Math.PI - p.h;
  }
  function nextStop(r, s) {
    const L = r.path.L, ss = ((s % L) + L) % L;
    return r.stops.find((x) => x.s > ss + 2) || r.stops[0];
  }
  function updateBusHud(b) {
    const r = routes[b.route || st.ride.route], n = nextStop(r, b.s);
    if (cardRoute !== r.id) showRouteCard(r.id);
    updateRouteCard(r, b.s);
    let gap = n.s - (((b.s % r.path.L) + r.path.L) % r.path.L); if (gap < 0) gap += r.path.L;
    const name = n.name.replace(/^\(M\d?\)\s*/, '').replace(/^KL\d+\s+/, '');
    const live = st.ride.fast ? `Simulated on the real route · ${st.busSpeed || 1}× speed`
      : r.schedule ? (b.sched ? `Running to the timetable · ${b.plate}` : `Simulated: no shuttle is running right now (${r.runningNote()})`)
      : st.ride.live ? `Live · ${b.plate} · updated ${Math.round((Date.now() - b.tReport) / 1000)} s ago` : 'Simulated on the real route (no live bus right now)';
    // the route card on the right shows the route and the next stop, so the panel only says how the bus is running
    if (b.done) { setHud(`<span class="muted">End of the trip · back at ${esc(r.stops[0].name)}.</span> Pick a route to ride again, or Walk to get off.`); return; }
    setHud(`<span class="muted">${live}</span>`);
  }

  // ---------------------------------------------------------------- follow a planned route (directions.js)
  let rideBus = null;
  const lerpAngle = (a, b, t) => a + ((((b - a) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) * Math.min(1, t);
  function removeRideBus() { if (rideBus) { scene.remove(rideBus); rideBus = null; } }
  async function followPlan(plan) {
    await enter(plan.mode === 'drive' ? 'drive' : plan.mode === 'bike' ? 'bike' : 'walk');
    st.auto = { plan, i: -1, speed: 1 };
    if (plan.segs.some((x) => x.kind === 'bus')) {
      removeRideBus();
      rideBus = (await busTemplate).clone(true);
      rideBus.traverse((o) => { if (o.isMesh) { o.material = o.material.clone(); o.frustumCulled = false; } });
      tint(rideBus, routes[plan.route].color); rideBus.visible = false; scene.add(rideBus);
    }
    const first = plan.segs[0];
    if (first.pts) { st.x = first.pts[0][0]; st.y = first.pts[0][1]; st.h = Math.atan2(first.pts[1][0] - first.pts[0][0], first.pts[1][1] - first.pts[0][1]); }
    $('#exAuto').hidden = false;
    nextSeg();
  }
  function setVis(kind) {
    student.visible = kind === 'walk' || kind === 'wait' || kind === 'bike';
    car.visible = kind === 'drive'; if (bike) bike.visible = kind === 'bike';
    if (rideBus) rideBus.visible = kind === 'bus';
    st.mode = kind === 'drive' ? 'drive' : kind === 'bus' ? 'bus' : kind === 'bike' ? 'bike' : 'walk';
    $('#exMode').textContent = { walk: 'Walking the route', wait: 'At the bus stop', drive: 'Driving the route', bike: 'Cycling the route', bus: 'On the bus' }[kind];
  }
  function nextSeg() {
    const a = st.auto; a.i++;
    const seg = a.plan.segs[a.i];
    if (!seg) return finishAuto();
    Object.assign(a, { seg, s: 0, t: 0, dwell: 0 });
    if (seg.pts) a.path = new Path(seg.pts, false);
    if (seg.kind === 'wait') { st.x = seg.stop.x; st.y = seg.stop.y; a.wait = Math.min(seg.time, 6); }
    if (seg.kind === 'bus') { a.s = seg.s0; a.passed = new Set(); }
    setVis(seg.kind);
    autoHud();
  }
  function finishAuto() {
    const to = st.auto.plan.steps.at(-1);
    st.auto = null; removeRideBus();
    st.mode = car.visible ? 'drive' : bike?.visible ? 'bike' : 'walk'; student.visible = st.mode !== 'drive';
    $('#exMode').textContent = 'Arrived';
    $('#exAuto').hidden = true;
    setHud(`<b>${esc(to.text.replace(/^(Arrive at|Walk .* to|Park near) /, 'You have arrived at '))}</b><br>Use the keys to look around, or open Directions for another trip.`);
    api.onAutoEnd?.();
  }
  function stepAuto(dt) {
    const a = st.auto, seg = a.seg, k = a.speed;
    if (seg.kind === 'walk' || seg.kind === 'drive' || seg.kind === 'bike') {
      const vmax = seg.kind === 'walk' ? 3.2 : seg.kind === 'bike' ? 5 : 10;
      st.v += (vmax - st.v) * Math.min(1, dt * 2);
      a.s += st.v * k * dt;
      const p = a.path.at(a.s);
      st.x = p.x; st.y = p.y; st.h = lerpAngle(st.h, p.h, dt * 5 * k);
      if (seg.kind === 'walk') {
        play('Walk'); if (currentAction) currentAction.timeScale = Math.min(3, k);
        mixer?.update(dt); student.position.set(st.x, 0, -st.y); student.rotation.y = Math.PI - st.h;
      } else if (seg.kind === 'bike') { poseRider(dt, st.v * k); placeBike(); }
      else { car.position.set(st.x, 0, -st.y); car.rotation.y = Math.PI - st.h; }
      if (a.s >= a.path.L) { st.v = 0; nextSeg(); } else autoHud();
    } else if (seg.kind === 'wait') {
      play('Idle'); mixer?.update(dt);
      student.position.set(st.x, 0, -st.y);
      a.t += dt * k;
      if (a.t >= a.wait) nextSeg();
    } else if (seg.kind === 'bus') {
      const r = routes[seg.route];
      if (a.dwell > 0) a.dwell -= dt * k;
      else {
        const left = seg.s1 - a.s, nextStopS = r.stops.map((x) => { let d = x.s - a.s; d = ((d % r.path.L) + r.path.L) % r.path.L; return a.s + d; }).filter((x) => x > a.s + 0.5 && x < seg.s1 - 0.5).sort((x, y) => x - y)[0];
        const gap = Math.min(left, nextStopS != null ? nextStopS - a.s : Infinity);
        const v = gap < 25 ? Math.max(2, gap / 2.5) : 9;
        a.s += Math.min(v * k * dt, gap + 0.01);
        if (nextStopS != null && a.s >= nextStopS - 0.5 && !a.passed.has(nextStopS)) { a.passed.add(nextStopS); a.dwell = 4; }
      }
      const p = r.path.at(a.s);
      st.x = p.x; st.y = p.y; st.h = lerpAngle(st.h, p.h, dt * 4 * k);
      rideBus.position.set(p.x, 0, -p.y); rideBus.rotation.y = Math.PI - p.h;
      if (a.s >= seg.s1 - 0.3) { removeRideBus(); nextSeg(); } else autoHud();
    }
  }
  const nmStop = (s) => s.name.replace(/^\(M\d?\)\s*/, '').replace(/^KL\d+\s+/, '');
  const fmtD = (m) => (m < 950 ? `${Math.max(10, Math.round(m / 10) * 10)} m` : `${(m / 1000).toFixed(1)} km`);
  function autoHud() {
    const a = st.auto, seg = a.seg;
    let html = '';
    if (seg.pts) {
      const stp = (seg.steps || []).filter((x) => x.at > a.s + 3)[0], cur = (seg.steps || []).filter((x) => x.at <= a.s + 3).at(-1);
      html = stp ? `In <b>${fmtD(stp.at - a.s)}</b>: ${esc(stp.text)}` : `${esc(cur ? cur.text : 'Follow the route')} · <b>${fmtD(a.path.L - a.s)}</b> to go`;
      if (seg.kind === 'walk' && a.i < a.plan.segs.length - 1) html += `<br><span class="muted">then the bus at ${esc(nmStop(a.plan.segs[a.i + 1].stop))}</span>`;
    } else if (seg.kind === 'wait') {
      html = `Waiting for <b style="color:${routes[seg.route].color}">${seg.route}</b> at ${esc(nmStop(seg.stop))} — real wait about ${Math.max(1, Math.round(seg.time / 60))} min (skipped)`;
    } else if (seg.kind === 'bus') {
      const r = routes[seg.route], n = nextStop(r, a.s), left = seg.s1 - a.s;
      html = `<b style="color:${r.color}">${r.id}</b> · next stop <b>${esc(nmStop(n))}</b><br>Get off at <b>${esc(nmStop(seg.alight))}</b> · ${fmtD(left)}`;
    }
    setHud(html);
  }

  // ---------------------------------------------------------------- HUD
  const $ = (s) => document.querySelector(s);
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const hud = document.createElement('div');
  hud.className = 'explore-hud'; hud.hidden = true;
  hud.innerHTML = `
    <div class="ex-top"><div class="micro rust" id="exMode">Explore</div><span class="metric" id="exSpeed"></span><button class="button" id="exView" title="Change view (C)">View: Chase (C)</button>
      <button class="button icon-only" id="exHelp" title="Controls (H)" aria-label="Show controls">?</button><button class="button" id="exExit">Exit</button></div>
    <div class="ex-tabs">
      <button data-ex="walk">Walk</button><button data-ex="bike">Bike</button><button data-ex="drive">Drive</button>
      <button id="exBusBtn" aria-expanded="false"><i id="exBusDot" hidden></i><span id="exBusLbl">Bus</span><svg viewBox="0 0 20 20" class="symbol caret"><path d="m6 8 4 4 4-4" fill="none" stroke="currentColor" stroke-width="1.4"/></svg></button>
    </div>
    <div class="ex-buspick" id="exBusPick" hidden>
      <div class="micro muted">Rapid KL · live</div>
      <div class="ex-routes">${Object.keys(routes).filter((k) => !routes[k].schedule).map((k) => `<button data-ex="bus:${k}"><i style="background:${routes[k].color}"></i>${k}</button>`).join('')}</div>
      <div class="micro muted">UM Shuttle · weekdays, timetable</div>
      <div class="ex-routes">${Object.keys(routes).filter((k) => routes[k].schedule).map((k) => `<button data-ex="bus:${k}" title="${esc(routes[k].name)}"><i style="background:${routes[k].color}"></i>${routes[k].short || k}</button>`).join('')}</div>
    </div>
    <div class="ex-auto" id="exBusSpeed" hidden><span class="micro muted">Speed</span>
      <button data-bspeed="1" class="on">1×</button><button data-bspeed="4">4×</button><button data-bspeed="12">12×</button></div>
    <div class="ex-help" id="exHelpCard" hidden></div>
    <p class="ex-info" id="exInfo"></p>
    <div class="ex-auto" id="exAuto" hidden><span class="micro muted">Speed</span>
      <button data-speed="1" class="on">1×</button><button data-speed="4">4×</button><button data-speed="12">12×</button>
      <button id="exStopRoute">Stop route</button></div>
    <div class="ex-pad" id="exPad">
      <button data-k="arrowleft">◀</button><button data-k="arrowup">▲</button><button data-k="arrowright">▶</button>
      <button data-k="arrowdown">▼</button><button data-k="shift" id="exRun">Run</button>
    </div>`;
  document.getElementById('workspace').appendChild(hud);
  // a small route card on the right while riding: every stop in order, passed ones dimmed, the next one marked
  const routeCard = document.createElement('aside');
  routeCard.className = 'ex-route'; routeCard.hidden = true;
  document.getElementById('workspace').appendChild(routeCard);
  const KEEP = new Set(['UM', 'LRT', 'MRT', 'KTM', 'KL', 'PJ', 'PPUM', 'UMMC', 'API', 'APM', 'FSKTM', 'RC', 'SK', 'SRK', 'UIA', 'TNB', 'TM', 'PKNS']);
  const niceStop = (n) => { n = n.replace(/^\(M\d?\)\s*/, '').replace(/^KL\d+\s+/, ''); return n !== n.toUpperCase() ? n
    : n.toLowerCase().replace(/[a-z0-9'’]+/g, (w) => (KEEP.has(w.toUpperCase()) || /^kk\d/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1))); };
  let cardRoute = null, cardNext = -1;
  function showRouteCard(rk) {
    const r = routes[rk]; if (!r) { routeCard.hidden = true; cardRoute = null; return; }
    cardRoute = rk; cardNext = -1;
    const same = niceStop(r.stops.at(-1).name) === niceStop(r.stops[0].name);
    routeCard.style.setProperty('--c', r.color);
    routeCard.innerHTML = `<div class="ex-route-head"><span class="route-badge" style="--c:${r.color}">${esc(r.short || r.id)}</span><b>${esc(r.schedule ? 'UM Shuttle' : 'Bus')} ${esc(r.short || r.id)}</b></div>
      <ol>${r.stops.map((x, i) => `<li data-i="${i}">${esc(niceStop(x.name))}</li>`).join('')}${r.path.loop && !same ? `<li class="end" data-i="${r.stops.length}">${esc(niceStop(r.stops[0].name))}</li>` : ''}</ol>`;
    routeCard.hidden = false;
  }
  function updateRouteCard(r, s) {
    if (routeCard.hidden || cardRoute !== r.id) return;
    const L = r.path.L, ss = ((s % L) + L) % L;
    let next = r.stops.findIndex((x) => x.s > ss + 2); if (next < 0) next = r.path.loop ? r.stops.length : r.stops.length - 1;
    if (next === cardNext) return;
    cardNext = next;
    routeCard.querySelectorAll('li').forEach((li) => { const i = +li.dataset.i; li.classList.toggle('done', i < next); li.classList.toggle('next', i === next); });
    const ol = routeCard.querySelector('ol'), li = routeCard.querySelector('li.next');     // scroll the list only, never the page
    if (ol && li) ol.scrollTo({ top: li.offsetTop - ol.offsetTop - ol.clientHeight / 2 + li.offsetHeight / 2, behavior: 'smooth' });
  }
  const setHud = (html) => { $('#exInfo').innerHTML = html; };
  // controls for each mode: shown once as an onboarding card, and again from the ? button (or H)
  const K = (k) => k.split(' ').map((x) => `<kbd>${x}</kbd>`).join('');
  const CONTROLS = {
    walk: { title: 'Walking', rows: [['W ↑', 'Walk forward'], ['S ↓', 'Step back'], ['A D', 'Turn'], ['Shift', 'Hold to run'], ['F', 'Next to a parked car: drive it']] },
    bike: { title: 'Cycling', rows: [['W ↑', 'Pedal'], ['S ↓', 'Brake'], ['A D', 'Steer'], ['Shift', 'Hold to sprint']], note: 'Roads and footpaths are both fine. Keep left on the road.' },
    drive: { title: 'Driving', rows: [['W ↑', 'Accelerate'], ['S ↓', 'Brake, then reverse'], ['A D', 'Steer'], ['Space', 'Handbrake'], ['F', 'Get out (when slow)']], note: 'Malaysia drives on the left.' },
    bus: { title: 'On the bus', rows: [], note: 'Sit back: the bus follows its real route. Pick another route from Bus, or Walk to get off.' },
  };
  const COMMON = [['C', 'Change view'], ['Drag', 'Look around'], ['Scroll', 'Zoom in and out'], ['H', 'Show these controls']];
  const seenKey = (m) => 'um3d-help-' + m;
  function showHelp(mode, auto) {
    const c = CONTROLS[mode]; if (!c) return;
    if (auto) { try { if (localStorage.getItem(seenKey(mode))) return; } catch (e) { /* storage blocked: show it */ } }
    const card = $('#exHelpCard');
    card.innerHTML = `<div class="micro rust">Controls</div><h3>${c.title}</h3>
      <dl>${[...c.rows, ...COMMON].map(([k, t]) => `<dt>${K(k)}</dt><dd>${t}</dd>`).join('')}</dl>
      ${c.note ? `<p>${c.note}</p>` : ''}<button class="button" id="exHelpOk">Got it</button>`;
    card.hidden = false;
    $('#exHelpOk').onclick = () => { card.hidden = true; try { localStorage.setItem(seenKey(mode), '1'); } catch (e) { /* ignore */ } };
  }
  const closeBusPick = () => { $('#exBusPick').hidden = true; $('#exBusBtn').setAttribute('aria-expanded', 'false'); };
  hud.querySelectorAll('[data-k]').forEach((b) => {
    const k = b.dataset.k;
    b.addEventListener('pointerdown', (e) => { e.preventDefault(); keys.add(k); b.setPointerCapture(e.pointerId); });
    const up = () => keys.delete(k);
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up);
  });
  hud.querySelectorAll('[data-ex]').forEach((b) => (b.onclick = () => { st.auto = null; removeRideBus(); $('#exAuto').hidden = true; closeBusPick(); const [m, r] = b.dataset.ex.split(':'); enter(m, r); }));
  hud.querySelectorAll('[data-bspeed]').forEach((b) => (b.onclick = async () => {
    const k = +b.dataset.bspeed;
    hud.querySelectorAll('[data-bspeed]').forEach((x) => x.classList.toggle('on', x === b));
    st.busSpeed = k;
    if (st.mode === 'bus' && st.ride?.live && k > 1) {                     // real buses keep real time: ride a copy instead
      const live = vehicles.get(st.ride.id), rk = st.ride.route;
      await startSim(rk); if (live) { sim.s = live.s; sim.v = live.v || 0; if (sim.end < sim.s) sim.end += routes[rk].path.L; }
      st.ride = { live: false, route: rk, fast: true };
    }
  }));
  $('#exBusBtn').onclick = (e) => { e.stopPropagation(); const p = $('#exBusPick'); p.hidden = !p.hidden; $('#exBusBtn').setAttribute('aria-expanded', String(!p.hidden)); };
  $('#exHelp').onclick = () => { const c = $('#exHelpCard'); if (!c.hidden) c.hidden = true; else showHelp(st.mode); };
  addEventListener('keydown', (e) => { if (st.mode && e.key.toLowerCase() === 'h' && !e.target.closest?.('input')) $('#exHelp').click(); });
  hud.querySelectorAll('[data-speed]').forEach((b) => (b.onclick = () => { if (st.auto) st.auto.speed = +b.dataset.speed; hud.querySelectorAll('[data-speed]').forEach((x) => x.classList.toggle('on', x === b)); }));
  $('#exStopRoute').onclick = () => { st.auto = null; removeRideBus(); $('#exAuto').hidden = true; setHud('Route stopped. Use the keys to move.'); api.onAutoEnd?.(); };
  $('#exExit').onclick = () => exit();
  $('#exView').onclick = () => { st.view = ((st.view || 0) + 1) % VIEWS.length; $('#exView').textContent = `View: ${VIEWS[st.view].label} (C)`; };

  // drag to look around, wheel to move the camera in and out
  const cv = map.getCanvas();
  let drag = null;
  cv.addEventListener('pointerdown', (e) => { if (st.mode) drag = e.clientX; });
  addEventListener('pointerup', () => (drag = null));
  addEventListener('pointermove', (e) => { if (st.mode && drag != null) { st.camYaw += (e.clientX - drag) * 0.006; drag = e.clientX; } });
  cv.addEventListener('wheel', (e) => { if (!st.mode) return; e.preventDefault(); st.zoomAdj = Math.max(-2.5, Math.min(1.2, st.zoomAdj - e.deltaY * 0.002)); }, { passive: false });

  const handlers = ['dragPan', 'dragRotate', 'scrollZoom', 'touchZoomRotate', 'doubleClickZoom', 'keyboard', 'touchPitch'];
  async function enter(mode, rk, opts = {}) {
    if (!st.mode) {
      map.stop();                                                    // end any fly-to still running (see the frame loop)
      const c = map.getCenter();
      st.saved = { center: c, zoom: map.getZoom(), pitch: map.getPitch(), bearing: map.getBearing() };
      [st.x, st.y] = fromLL(c.lng, c.lat);
      handlers.forEach((h) => map[h].disable());
      map.setMaxPitch(80);
      st.bounds = st.bounds || map.getMaxBounds(); map.setMaxBounds(null);   // the chase camera may look past the edge (kept if enter runs twice)
      document.body.classList.add('exploring'); streetLabels(false); placeName = '';
      three.setStreetView?.(true);
    }
    hud.hidden = false;
    hud.querySelectorAll('[data-ex]').forEach((b) => b.classList.toggle('on', b.dataset.ex === (rk ? `${mode}:${rk}` : mode)));
    $('#exBusBtn').classList.toggle('on', mode === 'bus');
    $('#exBusLbl').textContent = mode === 'bus' && routes[rk] ? `Bus · ${routes[rk].short || rk}` : 'Bus';
    $('#exBusDot').hidden = !(mode === 'bus' && routes[rk]); if (routes[rk]) $('#exBusDot').style.background = routes[rk].color;
    $('#exHelpCard').hidden = true;
    $('#exBusSpeed').hidden = mode !== 'bus';
    if (mode !== 'bus') { routeCard.hidden = true; cardRoute = null; }
    if (mode === 'bus') { st.busSpeed = 1; hud.querySelectorAll('[data-bspeed]').forEach((x) => x.classList.toggle('on', x.dataset.bspeed === '1')); }
    $('#exMode').textContent = 'Loading…';
    await ensureAvatars();
    if (mode === 'bike') await ensureBike();
    // leaving the bus: step off where it is
    const prevMode = st.mode;
    if (st.mode === 'bus' && mode !== 'bus') { st.x += Math.cos(st.h) * 3; st.y -= Math.sin(st.h) * 3; }
    st.mode = mode; st.v = 0; st.camYaw = 0; st.zoomAdj = 0; st.camH = null;
    student.visible = mode === 'walk' || mode === 'bike'; car.visible = mode === 'drive'; if (bike) bike.visible = mode === 'bike';
    $('#exPad').hidden = mode === 'bus'; $('#exRun').hidden = mode !== 'walk' && mode !== 'bike';
    if (mode === 'walk') {
      if (opts.at) Object.assign(st, opts.at);
      if (blocked(st.x, st.y)) { const n = nearestStreet(st.x, st.y); if (n) Object.assign(st, { x: n.x, y: n.y, h: n.h }); }
      unstick();
      $('#exMode').textContent = 'On foot';
      setHud(''); showHelp('walk', true);
    } else if (mode === 'bike') {
      if (opts.at) Object.assign(st, opts.at);
      else if (prevMode !== 'walk') { const n = nearestStreet(st.x, st.y); if (n) Object.assign(st, { x: n.x, y: n.y, h: n.h }); }   // start on a road or path
      unstick();
      $('#exMode').textContent = 'Cycling';
      setHud(''); showHelp('bike', true);
    } else if (mode === 'drive') {
      if (opts.at) Object.assign(st, opts.at);
      else { const n = nearestStreet(st.x, st.y, ['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'service', 'living_street']); if (n) Object.assign(st, { x: n.x, y: n.y, h: n.h }); }
      unstick();
      if (opts.colour) tintCar(opts.colour);
      $('#exMode').textContent = 'Driving';
      setHud(''); showHelp('drive', true);
    } else {
      const r = routes[rk];
      const live = [...vehicles.values()].filter((b) => b.route === rk);
      if (live.length) {
        live.sort((a, b) => Math.hypot(a.x - st.x, a.y - st.y) - Math.hypot(b.x - st.x, b.y - st.y));
        st.ride = { live: true, id: live[0].id, route: rk };
      } else { await startSim(rk); st.ride = { live: false, route: rk }; }
      $('#exMode').textContent = `Riding ${r.id}`;
    }
    if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  }
  function exit() {
    setFocus(null);
    if (st.auto) { st.auto = null; removeRideBus(); $('#exAuto').hidden = true; api.onAutoEnd?.(); }
    st.mode = null; hud.hidden = true; keys.clear(); closeBusPick(); routeCard.hidden = true; cardRoute = null; $('#exHelpCard').hidden = true;
    if (student) student.visible = false;
    if (car) car.visible = false;
    if (bike) bike.visible = false;
    if (sim && !st.keepSim) { scene.remove(sim.obj); sim = null; }
    handlers.forEach((h) => map[h].enable());
    map.setMaxPitch(70);
    document.body.classList.remove('exploring'); streetLabels(true); placeEl.classList.remove('on');
    three.setStreetView?.(false);
    map.transform.fov = 36.87;
    // the bounds come back once the camera is home and still. Not during the fly: MapLibre animates on a copy
    // of the camera state, and its next frame would put the old (unbounded) copy back. Listen first, as a fly
    // with no animation ends at once.
    if (st.bounds) {
      const bd = st.bounds; st.bounds = null;
      const put = () => { if (map.isMoving() || st.mode) return; map.off('moveend', put); map.setMaxBounds(bd); };
      map.on('moveend', put);
    }
    if (st.saved) map.flyTo({ ...st.saved, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 1200 });
  }

  // bus card for a clicked live bus
  function showBusCard(id) {
    const b = vehicles.get(id); if (!b) return;
    const r = routes[b.route], n = nextStop(r, b.s);
    const html = `<div class="micro rust">Live bus · ${esc(r.id)}</div><h3>${esc(r.name)}</h3>
      <div class="tags"><span class="tag"><i style="background:${r.color}"></i>${esc(b.plate)}</span></div>
      <dl><dt>Speed</dt><dd>${Math.round(b.v * 3.6)} km/h</dd><dt>Next stop</dt><dd>${esc(n.name.replace(/^\(M\d?\)\s*/, '').replace(/^KL\d+\s+/, ''))}</dd>
      <dt>Updated</dt><dd>${Math.round((Date.now() - b.tReport) / 1000)} s ago</dd></dl>
      <div class="actions"><button class="button" id="rideThis">Ride this bus</button></div>
      <p class="hint">Live positions: Prasarana GTFS Realtime via data.gov.my</p>`;
    $('#infoBody').innerHTML = html; $('#info').hidden = false;
    $('#rideThis').onclick = async () => { $('#info').hidden = true; await enter('bus', b.route); st.ride = { live: true, id, route: b.route }; };
  }
  function renderBusList() {
    const el = $('#busList'); if (!el) return;
    el.innerHTML = Object.values(routes).map((r) => {
      const live = [...vehicles.values()].filter((b) => b.route === r.id);
      if (r.schedule) return `<li><i style="background:${r.color}"></i><b>${esc(r.label)}</b><small>${live.length ? live.length + ' running (timetable)' : r.runningNote()}</small></li>`;
      return `<li><i style="background:${r.color}"></i><b>${r.id}</b><small>${live.length ? live.length + ' live' : 'none live'}</small></li>`;
    }).join('') + (pollError ? '<li class="muted">Live feed unavailable right now</li>' : '');
  }

  poll();
  if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); }
  Object.assign(api, { offLimits, bikePose: BIKE_POSE, enter, exit, followPlan, routes, vehicles, models: EXPLORE_MODELS, state: st, setHud, blocked, getCar: () => car, getAvatar: () => student });
  return api;
}
