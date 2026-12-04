// The game world around UM: 3D streets (asphalt, kerbs, lane markings, zebra crossings), street furniture,
// covered walkways, fences, drains, parked cars, NPC traffic (driving on the left) and pedestrians,
// plus GTA-style "F" to get into and out of cars.
// Street positions come from OpenStreetMap (campus.json roads, streets.json details); models from Polyfork
// (CC BY 4.0, loaded from Polyfork's CDN). Local coordinates: campus metres; three.js = (east, up, -north).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { TERR_GLSL } from './terrain.js?v=7';
import { addSurfaces, surfaceMaterial, setSurfacesNight, setSurfacesWet } from './pbr.js?v=5';
import { detailStreets } from './ground.js?v=9';
import { promenade, PATH_WIDTH } from './lakeside.js?v=1';

const CDN = 'https://polyfork.dev/cdn/';
export const WORLD_MODELS = {
  hatch: { slug: 'compact-hatchback-386417', name: 'Compact Hatchback' },
  taxi: { slug: 'city-taxi-eefa91', name: 'City Taxi' },
  suv: { slug: 'family-crossover-suv-42027f', name: 'Family Crossover SUV' },
  mpv: { slug: 'family-minivan-924de0', name: 'Family Minivan' },
  pickup: { slug: 'pickup-truck-a34bf2', name: 'Pickup Truck' },
  van: { slug: 'boxy-delivery-van-a3ceae', name: 'Boxy Delivery Van' },
  moped: { slug: 'delivery-moped-1aa2ce', name: 'Delivery Moped' },
  bike: { slug: 'city-bicycle-5b67d1', name: 'City Bicycle' },
  ped1: { slug: 'commuter-381e7f', name: 'Commuter', person: true },
  ped2: { slug: 'city-commuter-52a53f', name: 'City Commuter', person: true },
  ped3: { slug: 'salaryman-commuter-4170c1', name: 'Salaryman Commuter', person: true },
  ped4: { slug: 'student-in-a-hoodie-7c8223', name: 'Student in a Hoodie', person: true },
  ped5: { slug: 'student-with-backpack-65d2b4', name: 'Student with Backpack', person: true },
  ped6: { slug: 'backpacker-f56207', name: 'Backpacker', person: true },
  guard: { slug: 'guard-bfa819', name: 'Guard', person: true },
  light: { slug: 'traffic-light-5e5ae6', name: 'Traffic Light' },
  cobra: { slug: 'cobra-head-street-light-3e25b8', name: 'Cobra-head Street Light' },
  shelter: { slug: 'bus-shelter-f786b4', name: 'Bus Shelter' },
  bin: { slug: 'metal-trash-can-f57043', name: 'Metal Trash Can' },
  bollard: { slug: 'sidewalk-bollard-c2567e', name: 'Sidewalk Bollard' },
  hydrant: { slug: 'fire-hydrant-b68b17', name: 'Fire Hydrant' },
  barrier: { slug: 'lifting-barrier-arm-64a343', name: 'Lifting Barrier Arm' },
  mirror: { slug: 'convex-traffic-mirror-a64d15', name: 'Convex Traffic Mirror' },
  stall: { slug: 'market-stall-9d0b29', name: 'Market Stall' },
  vending: { slug: 'vending-machine-471c29', name: 'Vending Machine' },
  pole: { slug: 'utility-pole-574130', name: 'Utility Pole' },
  rack: { slug: 'campus-bike-rack-386d4d', name: 'Campus Bike Rack' },
};
const CAR_MIX = [['hatch', 34], ['suv', 16], ['mpv', 14], ['taxi', 6], ['pickup', 8], ['van', 5]];
// Malaysian car colours: mostly white and silver
const CAR_COLOURS = [['#f4f4f2', 30], ['#c9ccd0', 24], ['#8c9196', 10], ['#2b2d31', 12], ['#b8322c', 8], ['#2f5f9a', 6], ['#e8dcc0', 5], ['#6f7d5a', 2], ['#7a2a3a', 3]];
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);
const SIDEWALK = new Set(['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'primary_link', 'secondary_link', 'tertiary_link', 'living_street']);
const FOOT = new Set(['footway', 'path', 'pedestrian', 'steps', 'corridor', 'track', 'cycleway']);
const COL = { asphalt: '#9a9da2', asphaltMinor: '#a3a6aa', walk: '#cdc4b4', kerbW: '#f2f0ea', kerbB: '#2b2b2b', kerb: '#b9b3a6', mark: '#f4f2ea', yellow: '#e8c23a',
  drain: '#6f7a7c', drainEdge: '#cfc9bd', fence: '#8f989c', wall: '#d8cfbf', rail: '#b8bdc0', roof: '#4f6b78', post: '#e6e1d6' };

let seed = 99173;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (arr) => { let t = rnd() * arr.reduce((s, a) => s + a[1], 0); for (const [k, w] of arr) { t -= w; if (t <= 0) return k; } return arr[0][0]; };
const yawTo = (dx, dy) => Math.atan2(dx, -dy);      // rotation.y that turns a model's +Z towards (dx east, dy north)
const yawAlong = (ux, uy) => Math.atan2(uy, ux);    // rotation.y that turns a model's +X along (ux, uy)
function pip(x, y, f) {
  let inside = false;
  for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) {
    const xi = f[i], yi = f[i + 1], xj = f[j], yj = f[j + 1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}

// ----------------------------------------------------------------------------- geometry buffer with vertex colours
class Buf {
  constructor() { this.p = []; this.c = []; this.col = new THREE.Color(); }
  quad(a, b, c, d, hex) { // a b c d: [x, y(up), z] corners in order
    this.col.set(hex).convertSRGBToLinear();
    for (const v of [a, b, c, a, c, d]) { this.p.push(v[0], v[1], v[2]); this.c.push(this.col.r, this.col.g, this.col.b); }
  }
  mesh(opts = {}) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeVertexNormals();
    const m = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, ...opts }));
    m.frustumCulled = false;
    return m;
  }
}
const T = (x, y, h = 0) => [x, h, -y];

// ----------------------------------------------------------------------------- models
async function loadStatic(loader, slug) {
  const g = await loader.loadAsync(CDN + slug + '.glb');
  g.scene.updateMatrixWorld(true);
  const geos = [];
  g.scene.traverse((o) => {
    if (!o.isMesh) return;
    let x = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (x.index) x = x.toNonIndexed();
    const n = x.attributes.position.count, c = new Float32Array(n * 3), src = x.attributes.color, mc = o.material?.color || new THREE.Color(1, 1, 1);
    for (let v = 0; v < n; v++) { c[v * 3] = (src ? src.getX(v) : 1) * mc.r; c[v * 3 + 1] = (src ? src.getY(v) : 1) * mc.g; c[v * 3 + 2] = (src ? src.getZ(v) : 1) * mc.b; }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', x.attributes.position);
    if (!x.attributes.normal) x.computeVertexNormals();
    out.setAttribute('normal', x.attributes.normal);
    out.setAttribute('color', new THREE.BufferAttribute(c, 3));
    geos.push(out);
  });
  const geo = mergeGeometries(geos);
  geo.computeBoundingBox();
  const bb = geo.boundingBox, cx = (bb.min.x + bb.max.x) / 2, cz = (bb.min.z + bb.max.z) / 2;
  geo.translate(-cx, -bb.min.y, -cz);
  geo.computeBoundingBox();
  return { geo, size: geo.boundingBox.getSize(new THREE.Vector3()) };
}
// cars are tinted per instance: the colour multiplies only the light (paintwork) parts of the model
function paintable(geo) {
  const c = geo.attributes.color, light = new Float32Array(c.count);
  for (let v = 0; v < c.count; v++) { const l = (c.getX(v) + c.getY(v) + c.getZ(v)) / 3, sat = Math.max(c.getX(v), c.getY(v), c.getZ(v)) - Math.min(c.getX(v), c.getY(v), c.getZ(v)); light[v] = l > 0.25 && sat < 0.5 ? 1 : 0; }
  return light;
}
function tintedGeo(src, light, hex) {
  const g = src.clone(), c = g.attributes.color.clone(), col = new THREE.Color(hex).convertSRGBToLinear();
  // the model's own body shading (its light parts average about 0.3) scaled up to 1, so a white car comes out
  // white rather than grey, while the panel-to-panel shading stays
  let sum = 0, n = 0; for (let v = 0; v < c.count; v++) if (light[v]) { sum += (c.getX(v) + c.getY(v) + c.getZ(v)) / 3; n++; }
  const k = n ? 0.92 / (sum / n) : 1.25;
  for (let v = 0; v < c.count; v++) if (light[v]) { const l = (c.getX(v) + c.getY(v) + c.getZ(v)) / 3, f = Math.min(1, l * k); c.setXYZ(v, col.r * f, col.g * f, col.b * f); }
  g.setAttribute('color', c);
  return g;
}

// ----------------------------------------------------------------------------- setup
export async function setupWorld({ map, D, three, explore, planner, onStatus }) {
  const scene = three.scene;
  const lat0 = D.origin.lat, lon0 = D.origin.lon, kx = 111320 * Math.cos(lat0 * Math.PI / 180);
  const fromLL = (lon, lat) => [(lon - lon0) * kx, (lat - lat0) * 110574];
  const streets = await (await fetch('data/streets.json', { cache: 'no-cache' })).json();
  const root = new THREE.Group(); scene.add(root);
  const lit = surfaceMaterial();                       // vehicles and street furniture: paint, glass, rubber and metal (pbr.js)

  // detail zone: the campus plus a ring around it
  let zx0 = Infinity, zy0 = Infinity, zx1 = -Infinity, zy1 = -Infinity;
  for (const f of D.campus) for (let i = 0; i < f.length; i += 2) { zx0 = Math.min(zx0, f[i]); zx1 = Math.max(zx1, f[i]); zy0 = Math.min(zy0, f[i + 1]); zy1 = Math.max(zy1, f[i + 1]); }
  const M = 300; zx0 -= M; zy0 -= M; zx1 += M; zy1 += M;
  // ...and the strips along the off-campus bus routes (build_corridor.py), so their streets are built too
  const czone = new Map(), CZ = 100, CR = (D.corridor?.radius || 0) + 40;
  for (const id of D.corridor?.routes || []) {
    const P = explore.routes?.[id]?.path?.p || [];
    for (let i = 0; i < P.length - 1; i++) {
      const [ax, ay] = P[i], [bx, by] = P[i + 1];
      for (let gx = Math.floor((Math.min(ax, bx) - CR) / CZ); gx <= Math.floor((Math.max(ax, bx) + CR) / CZ); gx++)
        for (let gy = Math.floor((Math.min(ay, by) - CR) / CZ); gy <= Math.floor((Math.max(ay, by) + CR) / CZ); gy++) {
          const k = gx + ',' + gy; if (!czone.has(k)) czone.set(k, []); czone.get(k).push([ax, ay, bx, by]);
        }
    }
  }
  const inCorridor = (x, y) => (czone.get(Math.floor(x / CZ) + ',' + Math.floor(y / CZ)) || []).some(([ax, ay, bx, by]) => {
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy) < CR;
  });
  const inZone = (x, y) => (x > zx0 && x < zx1 && y > zy0 && y < zy1) || inCorridor(x, y);
  const inCampus = (x, y) => D.campus.some((f) => pip(x, y, f));
  // a point every 6 m or so, so the road surfaces follow the ground between the mapped vertices
  const dense = (p) => { const o = []; for (let i = 0; i < p.length; i += 3) { o.push(p[i], p[i + 1], p[i + 2]); if (i + 5 < p.length) { const L = Math.hypot(p[i + 3] - p[i], p[i + 4] - p[i + 1]), n = Math.floor(L / 6); for (let k = 1; k < n; k++) { const t = k / n; o.push(p[i] + (p[i + 3] - p[i]) * t, p[i + 1] + (p[i + 4] - p[i + 1]) * t, p[i + 2] + (p[i + 5] - p[i + 2]) * t); } } } return o; };
  const roads = D.roads.filter((r) => { for (let i = 0; i < r.p.length; i += 3) if (inZone(r.p[i], r.p[i + 1])) return true; return false; }).map((r) => ({ ...r, p: dense(r.p) }));

  // junctions: road vertices shared by several roads (or ends meeting a road) — kerbs and markings stop short of them
  const key = (x, y) => Math.round(x * 10) + ',' + Math.round(y * 10);
  const deg = new Map(), jw = new Map();
  for (const r of roads) for (let i = 0; i < r.p.length; i += 3) {
    const k = key(r.p[i], r.p[i + 1]), d = (i === 0 || i === r.p.length - 3) ? 1 : 2;
    deg.set(k, (deg.get(k) || 0) + d); jw.set(k, Math.max(jw.get(k) || 0, r.w));
  }
  const junctions = [];
  for (const [k, d] of deg) if (d >= 3) { const [x, y] = k.split(',').map((v) => +v / 10); junctions.push([x, y, jw.get(k) / 2 + 2.5]); }
  const jgrid = new Map();
  for (const j of junctions) { const k = Math.floor(j[0] / 40) + ',' + Math.floor(j[1] / 40); if (!jgrid.has(k)) jgrid.set(k, []); jgrid.get(k).push(j); }
  const nearJunction = (x, y) => (jgrid.get(Math.floor(x / 40) + ',' + Math.floor(y / 40)) || []).some(([jx, jy, r]) => Math.hypot(x - jx, y - jy) < r)
    || [[-1, 0], [1, 0], [0, -1], [0, 1]].some(([dx, dy]) => (jgrid.get((Math.floor(x / 40) + dx) + ',' + (Math.floor(y / 40) + dy)) || []).some(([jx, jy, r]) => Math.hypot(x - jx, y - jy) < r));

  // road segments for nearest-road lookups (crossings, signals, shelters)
  const segGrid = new Map();
  for (const r of roads) for (let i = 0; i + 5 < r.p.length; i += 3) {
    const s = { ax: r.p[i], ay: r.p[i + 1], bx: r.p[i + 3], by: r.p[i + 4], r };
    for (const [x, y] of [[s.ax, s.ay], [s.bx, s.by], [(s.ax + s.bx) / 2, (s.ay + s.by) / 2]]) {
      const k = Math.floor(x / 30) + ',' + Math.floor(y / 30); if (!segGrid.has(k)) segGrid.set(k, new Set()); segGrid.get(k).add(s);
    }
  }
  function nearestRoad(x, y, maxD = 12, filter = null) {
    let best = null;
    for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) for (const s of segGrid.get((Math.floor(x / 30) + gx) + ',' + (Math.floor(y / 30) + gy)) || []) {
      if (filter && !filter(s.r)) continue;
      const dx = s.bx - s.ax, dy = s.by - s.ay, L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (y - s.ay) * dy) / L2));
      const px = s.ax + t * dx, py = s.ay + t * dy, d = Math.hypot(x - px, y - py);
      if (d < maxD && (!best || d < best.d)) { const L = Math.sqrt(L2); best = { d, px, py, ux: dx / L, uy: dy / L, r: s.r, side: Math.sign((x - px) * (-dy / L) + (y - py) * (dx / L)) || 1 }; }
    }
    return best;
  }

  // ---------------------------------------------------------------- 1. streets
  const S = new Buf();
  const normals = (pts) => pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    return [-dy / L, dx / L]; // left normal
  });
  // a band beside a polyline, from offset o0 to o1 (left positive), at height h; skip(i) leaves out segment i
  const band = (pts, nrm, o0, o1, h, hex, skip) => {
    for (let i = 0; i < pts.length - 1; i++) {
      if (skip && skip(i)) continue;
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], [nax, nay] = nrm[i], [nbx, nby] = nrm[i + 1];
      S.quad(T(ax + nax * o0, ay + nay * o0, h), T(bx + nbx * o0, by + nby * o0, h), T(bx + nbx * o1, by + nby * o1, h), T(ax + nax * o1, ay + nay * o1, h), typeof hex === 'function' ? hex(i) : hex);
    }
  };
  const wall = (pts, nrm, o, h0, h1, hexOf, skip, step = 0) => { // vertical strip along a polyline at offset o, optionally cut into `step` m pieces
    for (let i = 0; i < pts.length - 1; i++) {
      if (skip && skip(i)) continue;
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], [nax, nay] = nrm[i], [nbx, nby] = nrm[i + 1];
      const x0 = ax + nax * o, y0 = ay + nay * o, x1 = bx + nbx * o, y1 = by + nby * o, L = Math.hypot(x1 - x0, y1 - y0);
      const n = step ? Math.max(1, Math.round(L / step)) : 1;
      for (let k = 0; k < n; k++) {
        const t0 = k / n, t1 = (k + 1) / n;
        S.quad(T(x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0, h0), T(x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1, h0), T(x0 + (x1 - x0) * t1, y0 + (y1 - y0) * t1, h1), T(x0 + (x1 - x0) * t0, y0 + (y1 - y0) * t0, h1), hexOf(k, i));
      }
    }
  };
  let dashPhase = 0;
  for (const r of roads) {
    const pts = []; for (let i = 0; i < r.p.length; i += 3) pts.push([r.p[i], r.p[i + 1]]);
    if (pts.length < 2) continue;
    const nrm = normals(pts), w = r.w, hw = w / 2, major = MAJOR.has(r.k);
    const atJ = (i) => nearJunction(pts[i][0], pts[i][1]) || nearJunction(pts[i + 1][0], pts[i + 1][1]);
    band(pts, nrm, -hw, hw, major ? 0.07 : 0.06, major ? COL.asphalt : COL.asphaltMinor);
    // pavements with kerbs; campus kerbs painted black and white
    if (SIDEWALK.has(r.k) && w >= 5) {
      const campus = inCampus(pts[0][0], pts[0][1]);
      for (const s of [1, -1]) {
        band(pts, nrm, s * hw, s * (hw + 1.8), 0.16, COL.walk, atJ);
        wall(pts, nrm, s * hw, 0.06, 0.16, (k) => (campus ? (k % 2 ? COL.kerbB : COL.kerbW) : COL.kerb), atJ, campus ? 1.0 : 0);
      }
    }
    // lane markings: dashed centre line on two-way roads, solid edge lines on main roads
    if (w >= 5.5 && r.k !== 'service') {
      const centre = (i) => atJ(i);
      if (!r.o) {
        for (let i = 0; i < pts.length - 1; i++) {
          if (centre(i)) continue;
          const [ax, ay] = pts[i], [bx, by] = pts[i + 1], L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L, nx = -uy, ny = ux;
          for (let t = dashPhase; t < L; t += 9) {
            const t1 = Math.min(t + 3, L), x0 = ax + ux * t, y0 = ay + uy * t, x1 = ax + ux * t1, y1 = ay + uy * t1;
            S.quad(T(x0 + nx * 0.07, y0 + ny * 0.07, 0.085), T(x1 + nx * 0.07, y1 + ny * 0.07, 0.085), T(x1 - nx * 0.07, y1 - ny * 0.07, 0.085), T(x0 - nx * 0.07, y0 - ny * 0.07, 0.085), COL.mark);
          }
          dashPhase = (dashPhase + L) % 9;
        }
      }
      const campusRoad = inCampus(pts[0][0], pts[0][1]) || inCampus(pts.at(-1)[0], pts.at(-1)[1]);
      // edge lines: yellow (no parking) on campus and on expressways, white on other main roads
      if (major || campusRoad) for (const s of [1, -1]) band(pts, nrm, s * (hw - 0.45), s * (hw - 0.3), 0.085, r.k.startsWith('motorway') || r.k.startsWith('trunk') || campusRoad ? COL.yellow : COL.mark, centre);
    }
  }
  // zebra crossings
  let zebras = 0;
  for (const [x, y] of streets.crossings) {
    if (!inZone(x, y)) continue;
    const n = nearestRoad(x, y, 6, (r) => !FOOT.has(r.k));
    if (!n) continue;
    const { ux, uy, r } = n, nx = -uy, ny = ux, hw = r.w / 2;
    for (let o = -hw + 0.4; o < hw - 0.3; o += 1.0) {
      const cx = n.px + nx * (o + 0.25), cy = n.py + ny * (o + 0.25);
      S.quad(T(cx - ux * 1.5 - nx * 0.25, cy - uy * 1.5 - ny * 0.25, 0.09), T(cx + ux * 1.5 - nx * 0.25, cy + uy * 1.5 - ny * 0.25, 0.09), T(cx + ux * 1.5 + nx * 0.25, cy + uy * 1.5 + ny * 0.25, 0.09), T(cx - ux * 1.5 + nx * 0.25, cy - uy * 1.5 + ny * 0.25, 0.09), COL.mark);
    }
    zebras++;
  }
  // monsoon drains: dark channel with concrete edges
  for (const f of streets.drains) {
    const pts = []; for (let i = 0; i < f.length; i += 2) pts.push([f[i], f[i + 1]]);
    if (pts.length < 2 || !inZone(pts[0][0], pts[0][1])) continue;
    const nrm = normals(pts);
    band(pts, nrm, -0.55, 0.55, 0.03, COL.drain); band(pts, nrm, 0.55, 0.85, 0.05, COL.drainEdge); band(pts, nrm, -0.85, -0.55, 0.05, COL.drainEdge);
  }
  // fences and walls
  for (const fe of streets.fences) {
    const pts = []; for (let i = 0; i < fe.p.length; i += 2) pts.push([fe.p[i], fe.p[i + 1]]);
    if (pts.length < 2 || !inZone(pts[0][0], pts[0][1])) continue;
    const nrm = normals(pts), h = fe.k === 'wall' ? 2.2 : fe.k === 'retaining_wall' ? 1.2 : fe.k === 'guard_rail' ? 0.8 : 1.8;
    wall(pts, nrm, 0, 0, h, () => (fe.k === 'wall' || fe.k === 'retaining_wall' ? COL.wall : fe.k === 'guard_rail' ? COL.rail : COL.fence));
  }
  // UM's covered walkways: a roof on posts along the covered footways
  const posts = [];
  for (const f of streets.covered) {
    const pts = []; for (let i = 0; i < f.length; i += 2) pts.push([f[i], f[i + 1]]);
    if (pts.length < 2 || !inZone(pts[0][0], pts[0][1])) continue;
    const nrm = normals(pts);
    band(pts, nrm, -1.5, 1.5, 3.0, COL.roof);
    band(pts, nrm, -1.5, 1.5, 2.85, COL.post);
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], L = Math.hypot(bx - ax, by - ay);
      for (let t = 0; t < L; t += 4.5) for (const s of [1.35, -1.35]) posts.push([ax + (bx - ax) * t / L + nrm[i][0] * s, ay + (by - ay) * t / L + nrm[i][1] * s]);
    }
  }

  // ---------------------------------------------------------------- speed bumps (real OSM positions), road words and arrows
  const calming = [];
  for (const [x, y, k] of streets.calming || []) {
    if (!inZone(x, y)) continue;
    const n = nearestRoad(x, y, 8, (r) => !FOOT.has(r.k)); if (!n) continue;
    const { ux, uy, r } = n, nx = -uy, ny = ux, hw = r.w / 2 - 0.2;
    const depth = k === 'table' ? 3.2 : k === 'hump' ? 1.6 : k === 'rumble_strip' ? 0.3 : 0.55, hgt = k === 'rumble_strip' ? 0.02 : k === 'table' ? 0.09 : 0.08;
    const strips = k === 'rumble_strip' ? [-1.2, -0.6, 0, 0.6, 1.2] : [0];
    for (const off of strips) {
      const cx = n.px + ux * off, cy = n.py + uy * off, top = 0.07 + hgt;
      // painted in yellow and black blocks across the road (white stripes on a raised crossing)
      for (let o = -hw, i = 0; o < hw; o += 0.6, i++) {
        const o1 = Math.min(o + 0.6, hw), col = k === 'table' ? (i % 2 ? COL.asphalt : COL.mark) : (i % 2 ? '#262626' : COL.yellow);
        const P = (a, b, h) => T(cx + ux * a + nx * b, cy + uy * a + ny * b, h);
        const d2 = depth / 2, ramp = k === 'table' ? 0.9 : depth / 2;
        S.quad(P(-d2 + (k === 'table' ? ramp : 0), o, top), P(d2 - (k === 'table' ? ramp : 0), o, top), P(d2 - (k === 'table' ? ramp : 0), o1, top), P(-d2 + (k === 'table' ? ramp : 0), o1, top), col);
        if (k !== 'rumble_strip') {
          S.quad(P(-d2, o, 0.071), P(-d2 + ramp, o, top), P(-d2 + ramp, o1, top), P(-d2, o1, 0.071), col);
          S.quad(P(d2 - ramp, o, top), P(d2, o, 0.071), P(d2, o1, 0.071), P(d2 - ramp, o1, top), col);
        }
      }
    }
    calming.push({ x: n.px, y: n.py, ux, uy, w: r.w, k, oneway: !!r.o });
  }
  // words and arrows painted on the road: one textured mesh drawn from a small atlas
  const decalTex = (() => {
    const cv = document.createElement('canvas'); cv.width = 1024; cv.height = 256; const g = cv.getContext('2d');
    g.fillStyle = '#f4f2ea'; g.textAlign = 'center'; g.textBaseline = 'middle';
    g.font = '700 150px "Arial Narrow", Arial, sans-serif';
    g.save(); g.translate(128, 128); g.scale(0.62, 1.55); g.fillText('BAS', 0, 0); g.restore();
    g.save(); g.translate(384, 128); g.scale(0.5, 1.55); g.fillText('AWAS', 0, 0); g.restore();
    g.beginPath(); g.moveTo(640, 18); g.lineTo(700, 104); g.lineTo(662, 104); g.lineTo(662, 238); g.lineTo(618, 238); g.lineTo(618, 104); g.lineTo(580, 104); g.closePath(); g.fill();
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t;
  })();
  const dPos = [], dUv = [];
  const decal = (cell, x, y, ux, uy, len, wid) => {            // cell 0 BAS, 1 AWAS, 2 arrow; text reads along (ux, uy)
    const nx = -uy, ny = ux, u0 = cell / 4, u1 = (cell + 1) / 4;
    const c = (a, b) => T(x + ux * a + nx * b, y + uy * a + ny * b, 0.092);
    const A = c(-len / 2, wid / 2), B = c(-len / 2, -wid / 2), C = c(len / 2, -wid / 2), Dd = c(len / 2, wid / 2);
    for (const [v, uv] of [[A, [u0, 0]], [B, [u1, 0]], [C, [u1, 1]], [A, [u0, 0]], [C, [u1, 1]], [Dd, [u0, 1]]]) { dPos.push(...v); dUv.push(...uv); }
  };
  let words = 0;
  // AWAS (caution) painted before each bump, in the lane that approaches it (Malaysia keeps left)
  for (const c of calming) {
    if (c.k === 'rumble_strip' || c.w < 5) continue;
    for (const dir of c.oneway ? [1] : [1, -1]) {
      const ux = c.ux * dir, uy = c.uy * dir, lane = c.oneway ? 0 : c.w / 4;
      const x = c.x - ux * 11 + -uy * lane, y = c.y - uy * 11 + ux * lane;
      if (nearJunction(x, y)) continue;
      decal(1, x, y, ux, uy, 3.6, 1.7); words++;
    }
  }
  // arrows in each lane coming up to a junction on main roads
  for (const r of roads) {
    if (!MAJOR.has(r.k) || r.w < 6) continue;
    const pts = []; for (let i = 0; i < r.p.length; i += 3) pts.push([r.p[i], r.p[i + 1]]);
    if (pts.length < 2 || !inZone(pts[0][0], pts[0][1])) continue;
    for (const [end, prev, dir] of [[pts.at(-1), pts.at(-2), 1], [pts[0], pts[1], -1]]) {
      if (r.o && dir === -1) continue;
      if (!nearJunction(end[0], end[1])) continue;
      const L = Math.hypot(end[0] - prev[0], end[1] - prev[1]); if (L < 30) continue;
      const ux = (end[0] - prev[0]) / L, uy = (end[1] - prev[1]) / L, lane = r.o ? 0 : r.w / 4;
      const x = end[0] - ux * 22 - uy * lane, y = end[1] - uy * 22 + ux * lane;
      decal(2, x, y, ux, uy, 4.2, 1.3); words++;
    }
  }
  // BAS in the bay at every bus and shuttle stop
  const busStops = [];
  for (const r of Object.values(explore.routes || {})) for (const st of r.stops) {
    if (!inZone(st.x, st.y)) continue;
    const key = Math.round(st.x / 6) + ',' + Math.round(st.y / 6);
    let bs = busStops.find((b) => b.key === key);
    if (!bs) {
      const n = nearestRoad(st.x, st.y, 25, (rr) => !FOOT.has(rr.k)); if (!n) continue;
      const sx = -n.uy * n.side, sy = n.ux * n.side;                       // from the road towards the stop
      const tx = sy, ty = -sx;                                             // travel with the stop on the left
      decal(0, n.px + sx * (n.r.w / 2 - 1.5), n.py + sy * (n.r.w / 2 - 1.5), tx, ty, 2.8, 1.5); words++;
      bs = { key, x: n.px + sx * (n.r.w / 2 + 2.3), y: n.py + sy * (n.r.w / 2 + 2.3), sx, sy, tx, ty, serves: [] }; busStops.push(bs);
    }
    bs.serves.push({ r, st });
  }
  if (dPos.length) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(dPos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(dUv, 2));
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: decalTex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3, side: THREE.DoubleSide }));
    m.frustumCulled = false; m.renderOrder = 3; root.add(m);
  }

  // ---------------------------------------------------------------- street name signs at named junctions
  const signs = [];
  {
    const SIGN_BLUE = '#1f4f9c';
    const names = [];
    for (const [jx, jy, jr] of junctions) {
      if (!inCampus(jx, jy)) continue;
      const seen = new Map();
      for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) for (const sg of segGrid.get((Math.floor(jx / 30) + gx) + ',' + (Math.floor(jy / 30) + gy)) || []) {
        if (!sg.r.n || FOOT.has(sg.r.k)) continue;
        const dx = sg.bx - sg.ax, dy = sg.by - sg.ay, L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((jx - sg.ax) * dx + (jy - sg.ay) * dy) / L2));
        if (Math.hypot(jx - sg.ax - t * dx, jy - sg.ay - t * dy) > 3) continue;
        if (!seen.has(sg.r.n)) { const L = Math.sqrt(L2); seen.set(sg.r.n, { n: sg.r.n, ux: dx / L, uy: dy / L, w: sg.r.w }); }
      }
      if (!seen.size) continue;
      if (signs.some((s2) => Math.hypot(s2.x - jx, s2.y - jy) < 60)) continue;  // one sign per junction cluster
      const roadsHere = [...seen.values()].slice(0, 2), a = roadsHere[0];
      // stand the post on a corner, just off the widest carriageway
      const off = Math.max(...roadsHere.map((q) => q.w)) / 2 + 2.2;
      const px = jx + (-a.uy + a.ux) * off * 0.72, py = jy + (a.ux + a.uy) * off * 0.72;
      if (explore.blocked?.(px, py)) continue;
      signs.push({ x: px, y: py, roads: roadsHere });
      for (const q of roadsHere) if (!names.includes(q.n)) names.push(q.n);
      if (signs.length >= 80) break;
    }
    if (signs.length) {
      const cols = 4, rows = Math.ceil(names.length / cols), CW = 512, CH = 96;
      const cv = document.createElement('canvas'); cv.width = CW * cols; cv.height = CH * rows; const g = cv.getContext('2d');
      names.forEach((nm, i) => {
        const x0 = (i % cols) * CW, y0 = Math.floor(i / cols) * CH;
        g.fillStyle = SIGN_BLUE; g.fillRect(x0, y0, CW, CH); g.strokeStyle = '#f4f2ea'; g.lineWidth = 5; g.strokeRect(x0 + 6, y0 + 6, CW - 12, CH - 12);
        g.fillStyle = '#f4f2ea'; g.textAlign = 'center'; g.textBaseline = 'middle';
        let fs = 50; do { g.font = `700 ${fs}px Arial, sans-serif`; fs -= 2; } while (g.measureText(nm).width > CW - 40 && fs > 18);
        g.fillText(nm, x0 + CW / 2, y0 + CH / 2 + 2);
      });
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const pos = [], uv = [];
      const blade = (x, y, h, ux, uy, nm) => {                 // a two-sided blade 1.7 m long along the road it names
        const i = names.indexOf(nm), u0 = (i % cols) / cols, u1 = u0 + 1 / cols, v1 = 1 - Math.floor(i / cols) / rows, v0 = v1 - 1 / rows;
        for (const side of [1, -1]) {
          const ax = ux * side, ay = uy * side;
          const c = (a, hh) => T(x + ax * a, y + ay * a, hh);
          const A = c(-0.85, h - 0.17), B = c(0.85, h - 0.17), C = c(0.85, h + 0.17), Dd = c(-0.85, h + 0.17);
          for (const [v, t] of [[A, [u0, v0]], [B, [u1, v0]], [C, [u1, v1]], [A, [u0, v0]], [C, [u1, v1]], [Dd, [u0, v1]]]) { pos.push(...v); uv.push(...t); }
        }
      };
      for (const sg of signs) sg.roads.forEach((q, i) => blade(sg.x + q.ux * 0.85, sg.y + q.uy * 0.85, 2.75 - i * 0.4, q.ux, q.uy, q.n));
      const bg = new THREE.BufferGeometry();
      bg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); bg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      const bm = new THREE.Mesh(bg, new THREE.MeshBasicMaterial({ map: tex, side: THREE.FrontSide })); bm.frustumCulled = false; root.add(bm);
      const pg = new THREE.CylinderGeometry(0.045, 0.045, 3.0, 6); pg.translate(0, 1.5, 0);
      const pm = new THREE.InstancedMesh(pg, new THREE.MeshLambertMaterial({ color: 0x8b9096 }), signs.length);
      signs.forEach((sg, i) => pm.setMatrixAt(i, new THREE.Matrix4().makeTranslation(sg.x, 0.16, -sg.y)));
      pm.frustumCulled = false; root.add(pm);
    }
  }
  // the promenade round Tasik Varsiti (lakeside.js): paving all the way round, except where it would run over
  // a road or into a building
  {
    const R = promenade(D).pts;
    if (R.length > 2) {
      const nrm = normals(R), hw = PATH_WIDTH / 2;
      const skip = (i) => { const mx = (R[i][0] + R[i + 1][0]) / 2, my = (R[i][1] + R[i + 1][1]) / 2, n = nearestRoad(mx, my, 12, (r) => !FOOT.has(r.k));
        return !!explore.blocked?.(mx, my) || (n && n.d < n.r.w / 2 + hw); };
      band(R, nrm, -hw, hw, 0.1, COL.walk, skip);
      wall(R, nrm, hw, 0.02, 0.1, () => COL.kerb, skip); wall(R, nrm, -hw, 0.02, 0.1, () => COL.kerb, skip);
    }
  }
  const streetMesh = S.mesh({ polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });   // wins over the map's terrain where the two differ a little
  streetMesh.receiveShadow = true;                                  // building and tree shadows fall on the streets
  detailStreets(streetMesh.material);                               // asphalt grain and pavement blocks (ground.js)
  if (window.__um) window.__um.streetMesh = streetMesh;
  root.add(streetMesh);
  if (posts.length) {
    const pg = new THREE.BoxGeometry(0.14, 2.9, 0.14); pg.translate(0, 1.45, 0);
    const pm = new THREE.InstancedMesh(pg, new THREE.MeshLambertMaterial({ color: COL.post }), posts.length);
    const m4 = new THREE.Matrix4();
    posts.forEach(([x, y], i) => pm.setMatrixAt(i, m4.makeTranslation(x, 0, -y)));
    pm.computeBoundingSphere(); root.add(pm);
  }

  // ---------------------------------------------------------------- models
  const loader = new GLTFLoader();
  const statics = {}, people = {};
  const keys = Object.keys(WORLD_MODELS);
  let loaded = 0;
  await Promise.all(keys.map(async (k) => {
    try {
      if (WORLD_MODELS[k].person) {
        const g = await loader.loadAsync(CDN + WORLD_MODELS[k].slug + '.glb');
        g.scene.traverse((o) => { if (o.isMesh) { const m = o.material; o.material = new THREE.MeshLambertMaterial({ color: m.color, map: m.map, vertexColors: m.vertexColors }); o.material.userData.rigid = true; o.frustumCulled = false; } });
        people[k] = g;
      } else statics[k] = await loadStatic(loader, WORLD_MODELS[k].slug);
    } catch (err) { console.warn('world model', k, err); }
    onStatus?.(`3D street models ${++loaded}/${keys.length}`);
  }));
  const light = {}; for (const k of ['hatch', 'taxi', 'suv', 'mpv', 'pickup', 'van', 'moped']) if (statics[k]) light[k] = paintable(statics[k].geo);
  for (const k of Object.keys(statics)) addSurfaces(statics[k].geo, light[k] || null);   // before tinting: the clones carry it
  const carGeo = new Map(); // `${model}|${colour}` -> tinted geometry
  const geoFor = (k, hex) => { const id = k + '|' + hex; if (!carGeo.has(id)) carGeo.set(id, k === 'taxi' || k === 'moped' ? statics[k].geo : tintedGeo(statics[k].geo, light[k], hex)); return carGeo.get(id); };

  // ---------------------------------------------------------------- 2. furniture (instanced)
  const placements = {}; // model -> [[x, y, rot, scale]]
  const put = (k, x, y, rot, s = 1) => { if (statics[k]) (placements[k] ||= []).push([x, y, rot, s]); };
  for (const [x, y] of streets.signals) {
    if (!inZone(x, y)) continue;
    const n = nearestRoad(x, y, 10, (r) => !FOOT.has(r.k)); if (!n) continue;
    const nx = -n.uy, ny = n.ux, o = n.r.w / 2 + 0.7;
    put('light', n.px + nx * o, n.py + ny * o, yawTo(-n.ux, -n.uy)); put('light', n.px - nx * o, n.py - ny * o, yawTo(n.ux, n.uy));
  }
  // cobra-head lights along main roads, alternating sides, arm over the road
  for (const r of roads) {
    if (!MAJOR.has(r.k) || r.k.startsWith('motorway')) continue;
    let acc = 0, side = 1;
    for (let i = 0; i + 5 < r.p.length; i += 3) {
      const ax = r.p[i], ay = r.p[i + 1], bx = r.p[i + 3], by = r.p[i + 4], L = Math.hypot(bx - ax, by - ay), ux = (bx - ax) / L, uy = (by - ay) / L;
      for (let t = acc; t < L; t += 38) {
        const nx = -uy * side, ny = ux * side, o = r.w / 2 + (SIDEWALK.has(r.k) ? 1.2 : 0.8), x = ax + ux * t + nx * o, y = ay + uy * t + ny * o;
        if (inZone(x, y) && !nearJunction(x, y)) put('cobra', x, y, yawTo(-nx, -ny));
        side = -side;
      }
      acc = ((acc - L) % 38 + 38) % 38;
    }
  }
  // bus shelters (with a bin) at every T789 / T815 stop
  for (const r of Object.values(explore.routes || {})) for (const st of r.stops) {
    if (!inZone(st.x, st.y)) continue;
    const n = nearestRoad(st.x, st.y, 25, (rr) => !FOOT.has(rr.k)); if (!n) continue;
    const nx = -n.uy * n.side, ny = n.ux * n.side, o = n.r.w / 2 + 2.3, x = n.px + nx * o, y = n.py + ny * o;
    put('shelter', x, y, yawAlong(n.ux, n.uy) + (n.side > 0 ? Math.PI : 0));
    put('bin', x + n.ux * 2.8, y + n.uy * 2.8, rnd() * 6);
  }
  // gates: barrier arms (and a guard at the campus gates)
  const guards = [], gateArms = [];
  for (const [x, y, k] of streets.gates) {
    if (!inZone(x, y) || k !== 'lift_gate') continue;
    const n = nearestRoad(x, y, 6, (r) => !FOOT.has(r.k)); if (!n) continue;
    gateArms.push({ x: n.px + n.uy * (n.r.w / 2 + 0.4), y: n.py - n.ux * (n.r.w / 2 + 0.4), ux: -n.uy, uy: n.ux, len: n.r.w + 0.2 });
    if (inCampus(x, y) && guards.length < 14) guards.push([n.px - n.uy * (n.r.w / 2 + 1.5), n.py + n.ux * (n.r.w / 2 + 1.5), yawTo(n.uy, -n.ux)]);
  }
  for (const [x, y] of streets.bollards) if (inZone(x, y)) put('bollard', x, y, 0);
  // ---------------------------------------------------------------- roadside: racks, vending machines, stalls, poles
  const inside = (x, y) => !!explore.blocked?.(x, y);
  const racks = [];                                              // bike racks: walk up to one and press F for a bike
  for (const [x, y] of streets.bike_parking || []) if (inZone(x, y) && !inside(x, y)) {
    const n = nearestRoad(x, y, 30); put('rack', x, y, n ? yawAlong(n.ux, n.uy) : 0); racks.push([x, y]);
  }
  for (const [x, y] of streets.vending || []) if (inZone(x, y) && !inside(x, y)) put('vending', x, y, rnd() * 6.28);
  let stalls = 0;
  for (const [x, y] of streets.food || []) {               // a cafe point outside any building: a stall stands there
    if (!inZone(x, y) || inside(x, y)) continue;
    const n = nearestRoad(x, y, 40); put('stall', x, y, n ? yawAlong(n.ux, n.uy) : rnd() * 6.28); stalls++;
  }
  // utility poles and overhead wires along the residential streets round the campus (not on campus)
  const wirePos = [], poles = [];
  for (const r of roads) {
    if (!['residential', 'unclassified', 'service', 'tertiary'].includes(r.k) || inCampus(r.p[0], r.p[1])) continue;
    const pts = []; for (let i = 0; i < r.p.length; i += 3) pts.push([r.p[i], r.p[i + 1]]);
    let acc = 14, prev = null;
    for (let i = 0; i < pts.length - 1; i++) {
      const [ax, ay] = pts[i], [bx, by] = pts[i + 1], L = Math.hypot(bx - ax, by - ay); if (!L) continue;
      const ux = (bx - ax) / L, uy = (by - ay) / L, o = r.w / 2 + 1.2;
      for (; acc < L; acc += 34) {
        const x = ax + ux * acc - uy * o, y = ay + uy * acc + ux * o;
        if (inside(x, y) || inCampus(x, y) || nearJunction(x, y)) { prev = null; continue; }
        put('pole', x, y, yawAlong(-uy, ux)); poles.push([x, y]);
        if (prev && Math.hypot(prev[0] - x, prev[1] - y) < 45) {
          for (const h of [6.4, 6.8, 7.2]) for (let k = 0; k < 6; k++) {     // three wires, each sagging a little
            const t0 = k / 6, t1 = (k + 1) / 6, sag = (t) => h - 0.55 * 4 * t * (1 - t);
            wirePos.push(prev[0] + (x - prev[0]) * t0, sag(t0), -(prev[1] + (y - prev[1]) * t0), prev[0] + (x - prev[0]) * t1, sag(t1), -(prev[1] + (y - prev[1]) * t1));
          }
        }
        prev = [x, y];
      }
      acc -= L;
    }
  }
  if (wirePos.length) {
    const wg = new THREE.BufferGeometry(); wg.setAttribute('position', new THREE.Float32BufferAttribute(wirePos, 3));
    const wires = new THREE.LineSegments(wg, new THREE.LineBasicMaterial({ color: 0x2a2d31, transparent: true, opacity: 0.75 })); wires.frustumCulled = false; root.add(wires);
  }

  // hydrants and mirrors along campus roads
  for (const r of roads) {
    if (!SIDEWALK.has(r.k) || !inCampus(r.p[0], r.p[1])) continue;
    for (let i = 0; i + 5 < r.p.length; i += 3) {
      const ax = r.p[i], ay = r.p[i + 1], bx = r.p[i + 3], by = r.p[i + 4], L = Math.hypot(bx - ax, by - ay); if (L < 30) continue;
      const ux = (bx - ax) / L, uy = (by - ay) / L, s = rnd() < 0.5 ? 1 : -1, o = r.w / 2 + 1.4;
      if (rnd() < 0.35) put('hydrant', ax + ux * L / 2 - uy * o * s, ay + uy * L / 2 + ux * o * s, rnd() * 6);
    }
  }
  for (const j of junctions) if (inCampus(j[0], j[1]) && rnd() < 0.04) put('mirror', j[0] + j[2] + 0.5, j[1] + j[2] * 0.3, yawTo(-1, 0));

  // ---------------------------------------------------------------- 3. parked cars in the real car parks
  let lodList = null;
  // ---- contact shadows: a soft dark patch under every car, moped, bike and person so nothing floats
  const blobTex = (() => {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,1)'); gr.addColorStop(0.55, 'rgba(0,0,0,0.6)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(cv);
  })();
  const blobMat = new THREE.MeshBasicMaterial({ map: blobTex, color: 0x000000, transparent: true, opacity: 0.42, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  const blobGeo = new THREE.PlaneGeometry(1, 1); blobGeo.rotateX(-Math.PI / 2);
  const blobFor = (k) => { const z = statics[k]?.size; return z ? [z.x * 1.25, z.z * 1.12] : [1.2, 1.2]; };
  const addBlob = (obj, sx, sz, y = 0.1) => { const b = new THREE.Mesh(blobGeo, blobMat); b.scale.set(sx, 1, sz); b.position.y = y; b.renderOrder = 2; b.frustumCulled = false; obj.add(b); return b; };

  const parked = [];            // { x, y, h, k, hex, mesh, idx }
  // bus and shuttle routes, as segments in 20 m cells: parked cars keep 5 m clear of them
  const rgridBus = new Map();
  for (const r of Object.values(explore.routes || {})) {
    const P = r.path.p;
    for (let i = 0; i < P.length - 1; i++) {
      const [ax, ay] = P[i], [bx, by] = P[i + 1];
      for (let gx = Math.floor(Math.min(ax, bx) / 20) - 1; gx <= Math.floor(Math.max(ax, bx) / 20) + 1; gx++)
        for (let gy = Math.floor(Math.min(ay, by) / 20) - 1; gy <= Math.floor(Math.max(ay, by) / 20) + 1; gy++) {
          const k = gx + ',' + gy; if (!rgridBus.has(k)) rgridBus.set(k, []); rgridBus.get(k).push([ax, ay, bx, by]);
        }
    }
  }
  const onBusRoute = (x, y) => (rgridBus.get(Math.floor(x / 20) + ',' + Math.floor(y / 20)) || []).some(([ax, ay, bx, by]) => {
    const dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2));
    return Math.hypot(x - ax - t * dx, y - ay - t * dy) < 5;
  });
  const pgrid = new Map();
  const parkedChunks = [];
  for (const pk of streets.parking) {
    const f = pk.f; if (pk.k && /multi|underground|rooftop/.test(pk.k)) continue;
    const P = []; for (let i = 0; i < f.length - 2; i += 2) P.push([f[i], f[i + 1]]);
    if (!P.length || !inZone(P[0][0], P[0][1])) continue;
    let best = null; // minimum-area rectangle
    for (let i = 0; i < P.length; i++) {
      const p = P[i], q = P[(i + 1) % P.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L < 1) continue;
      const u = [(q[0] - p[0]) / L, (q[1] - p[1]) / L], v = [-u[1], u[0]];
      const pu = P.map((r) => r[0] * u[0] + r[1] * u[1]), pv = P.map((r) => r[0] * v[0] + r[1] * v[1]);
      const R = { u, v, u0: Math.min(...pu), u1: Math.max(...pu), v0: Math.min(...pv), v1: Math.max(...pv) }; R.A = (R.u1 - R.u0) * (R.v1 - R.v0);
      if (!best || R.A < best.A) best = R;
    }
    if (!best || best.A > 40000) continue;
    const { u, v } = best, moto = pk.moto;
    const sw = moto ? 1.0 : 2.6, sd = moto ? 2.1 : 5.0, aisle = moto ? 2.5 : 6.0;
    let rowSide = 0;
    for (let b = best.v0 + sd / 2 + 0.3; b < best.v1 - sd / 2; b += rowSide % 2 ? sd + aisle : sd) {
      const facing = rowSide % 2 ? 1 : -1; rowSide++;
      for (let a = best.u0 + sw / 2 + 0.3; a < best.u1 - sw / 2; a += sw) {
        const x = u[0] * a + v[0] * b, y = u[1] * a + v[1] * b;
        if (!pip(x, y, f) || explore.blocked?.(x, y) || onBusRoute(x, y) || rnd() > (moto ? 0.55 : 0.72)) continue;
        const k = moto ? 'moped' : pick(CAR_MIX), hex = k === 'taxi' ? '#ffffff' : pick(CAR_COLOURS);
        if (!statics[k]) continue;
        parked.push({ x, y, h: Math.atan2(v[0] * facing, v[1] * facing), k, hex });
      }
    }
  }
  function buildParked() {
    parkedChunks.forEach((m) => root.remove(m)); parkedChunks.length = 0; pgrid.clear();
    const groups = new Map();
    for (const c of parked) { if (c.gone) continue; const id = `${c.k}|${c.hex}|${Math.floor(c.x / 200)},${Math.floor(c.y / 200)}`; if (!groups.has(id)) groups.set(id, []); groups.get(id).push(c); }
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), one = new THREE.Vector3(1, 1, 1), pos = new THREE.Vector3();
    for (const [id, list] of groups) {
      const [k, hex] = id.split('|');
      const mesh = new THREE.InstancedMesh(geoFor(k, hex), lit, list.length);
      list.forEach((c, i) => { mesh.setMatrixAt(i, m4.compose(pos.set(c.x, 0, -c.y), q.setFromAxisAngle(up, Math.PI - c.h), one)); c.mesh = mesh; c.idx = i; });
      mesh.computeBoundingSphere(); mesh.userData.lod = 'parked'; mesh.userData.cx = mesh.boundingSphere.center.x; mesh.userData.cy = -mesh.boundingSphere.center.z; mesh.userData.r = mesh.boundingSphere.radius;
      root.add(mesh); parkedChunks.push(mesh);
      const [bx, bz] = blobFor(k), sh = new THREE.InstancedMesh(blobGeo, blobMat, list.length);
      list.forEach((c, i) => sh.setMatrixAt(i, m4.compose(pos.set(c.x, 0.1, -c.y), q.setFromAxisAngle(up, Math.PI - c.h), new THREE.Vector3(bx, 1, bz))));
      sh.computeBoundingSphere(); Object.assign(sh.userData, mesh.userData); sh.renderOrder = 2; root.add(sh); parkedChunks.push(sh); mesh.userData.shadow = sh;
    }
    lodList = null;
    for (const c of parked) if (!c.gone) { const g = Math.floor(c.x / 20) + ',' + Math.floor(c.y / 20); if (!pgrid.has(g)) pgrid.set(g, []); pgrid.get(g).push(c); }
  }
  for (const [x, y] of streets.moto_parking || []) {
    if (!inZone(x, y) || !statics.moped) continue;
    const n = nearestRoad(x, y, 20), ux = n ? n.ux : 1, uy = n ? n.uy : 0;
    const count = 5 + Math.floor(rnd() * 6);
    for (let i = 0; i < count; i++) {
      const a = (i - count / 2) * 1.0, px = x + ux * a, py = y + uy * a;
      if (explore.blocked?.(px, py) || rnd() > 0.85) continue;
      parked.push({ x: px, y: py, h: Math.atan2(-uy, ux) + (rnd() - 0.5) * 0.2, k: 'moped', hex: '#ffffff' });
    }
  }
  buildParked();
  if (window.__um) window.__um.parked = parked;               // for checking in the browser console
  // static furniture as instanced meshes
  const m4 = new THREE.Matrix4(), qq = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), vv = new THREE.Vector3(), ss = new THREE.Vector3();
  for (const [k, list] of Object.entries(placements)) {
    const mesh = new THREE.InstancedMesh(statics[k].geo, lit, list.length);
    list.forEach(([x, y, rot, s], i) => mesh.setMatrixAt(i, m4.compose(vv.set(x, 0, -y), qq.setFromAxisAngle(up, rot), ss.set(s, s, s))));
    mesh.computeBoundingSphere(); root.add(mesh);
  }
  // furniture: split far-flung instanced sets would be better; cull whole sets by their spread instead
  // guards at the gates (idle animation)
  const mixers = [];
  const spawnPerson = (k) => { const src = people[k]; if (!src) return null; const o = SkeletonUtils.clone(src.scene); const mix = new THREE.AnimationMixer(o); const acts = {}; for (const c of src.animations) acts[c.name] = mix.clipAction(c); return { o, mix, acts }; };
  // ---- gates: a post and a red-and-white arm that lifts when a car comes up to it, and drops again after
  const armTex = (() => { const cv = document.createElement('canvas'); cv.width = 128; cv.height = 8; const g = cv.getContext('2d');
    for (let i = 0; i < 8; i++) { g.fillStyle = i % 2 ? '#f2f0ea' : '#c8322c'; g.fillRect(i * 16, 0, 16, 8); } const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.wrapS = THREE.RepeatWrapping; return t; })();
  const postGeo = new THREE.BoxGeometry(0.32, 1.05, 0.32).translate(0, 0.525, 0), postMat = new THREE.MeshLambertMaterial({ color: 0xd9d4c8 });
  for (const gt of gateArms) {
    const g = new THREE.Group(); g.position.set(gt.x, 0, -gt.y); g.rotation.y = Math.atan2(gt.uy, gt.ux);   // local +x runs across the road
    g.add(new THREE.Mesh(postGeo, postMat));
    const pivot = new THREE.Group(); pivot.position.set(0, 0.95, 0); g.add(pivot);
    const tex = armTex.clone(); tex.repeat.set(gt.len / 4, 1); tex.needsUpdate = true;
    const arm = new THREE.Mesh(new THREE.BoxGeometry(gt.len, 0.09, 0.09).translate(gt.len / 2, 0, 0), new THREE.MeshLambertMaterial({ map: tex }));
    pivot.add(arm); arm.castShadow = true;
    g.traverse((o) => { o.frustumCulled = false; }); addBlob(g, 0.7, 0.7, 0.02); root.add(g);
    Object.assign(gt, { pivot, open: 0, hold: 0 });
  }
  function stepGates(dt) {
    const mine = explore.state.mode === 'drive' ? [explore.state.x, explore.state.y] : null;
    for (const gt of gateArms) {
      const cx = gt.x + gt.ux * gt.len / 2, cy = gt.y + gt.uy * gt.len / 2;
      let near = mine && Math.hypot(mine[0] - cx, mine[1] - cy) < 14;
      if (!near) for (let i = 0; i < cars.length; i++) if (Math.abs(cars[i].x - cx) < 12 && Math.abs(cars[i].y - cy) < 12) { near = true; break; }
      gt.hold = near ? 2.5 : Math.max(0, gt.hold - dt);
      const want = gt.hold > 0 ? 1 : 0;
      gt.open += Math.max(-dt * 0.9, Math.min(dt * 0.9, want - gt.open));
      gt.pivot.rotation.z = gt.open * 1.35;
    }
  }

  // ---- building fronts: a canopy and steps at every mapped entrance, and the building's name on its facade
  const B2 = new Buf(), ent = [];
  const bGrid = new Map(); D.buildings.forEach((b, i) => { const k = Math.floor(b.c[0] / 60) + ',' + Math.floor(b.c[1] / 60); if (!bGrid.has(k)) bGrid.set(k, []); bGrid.get(k).push(i); });
  function wallAt(x, y) {                                   // nearest building wall within 4 m: building, point on it, outward normal
    let best = null;
    for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) for (const i of bGrid.get((Math.floor(x / 60) + gx) + ',' + (Math.floor(y / 60) + gy)) || []) {
      const b = D.buildings[i], f = b.f;
      for (let k = 0; k + 3 < f.length; k += 2) {
        const ax = f[k], ay = f[k + 1], bx = f[k + 2], by = f[k + 3], dx = bx - ax, dy = by - ay, L2 = dx * dx + dy * dy || 1;
        const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / L2)), px = ax + t * dx, py = ay + t * dy, d = Math.hypot(x - px, y - py);
        if (d < 4 && (!best || d < best.d)) {
          const L = Math.sqrt(L2); let nx = dy / L, ny = -dx / L;
          if ((px + nx - b.c[0]) ** 2 + (py + ny - b.c[1]) ** 2 < (px - b.c[0]) ** 2 + (py - b.c[1]) ** 2) { nx = -nx; ny = -ny; }   // point outwards
          best = { b, i, d, px, py, nx, ny, ex: dx / L, ey: dy / L, len: L };
        }
      }
    }
    return best;
  }
  const box = (cx, cy, h0, h1, ax, ay, bx, by, w, dpt, col) => {   // a box centred on (cx, cy): width w along a, depth dpt along b
    const c = (sa, sb, h) => T(cx + ax * sa * w / 2 + bx * sb * dpt / 2, cy + ay * sa * w / 2 + by * sb * dpt / 2, h);
    B2.quad(c(-1, -1, h1), c(1, -1, h1), c(1, 1, h1), c(-1, 1, h1), col);
    B2.quad(c(-1, 1, h0), c(1, 1, h0), c(1, 1, h1), c(-1, 1, h1), col);
    B2.quad(c(1, -1, h0), c(-1, -1, h0), c(-1, -1, h1), c(1, -1, h1), col);
    B2.quad(c(-1, -1, h0), c(-1, 1, h0), c(-1, 1, h1), c(-1, -1, h1), col);
    B2.quad(c(1, 1, h0), c(1, -1, h0), c(1, -1, h1), c(1, 1, h1), col);
  };
  for (const [x, y, kind] of streets.entrances || []) {
    if (!inZone(x, y)) continue;
    const w = wallAt(x, y); if (!w || (w.b.h || 0) < 3) continue;
    const { px, py, nx, ny, ex, ey } = w, top = Math.min(3.3, (w.b.h || 6) - 0.4), main = kind === 'main';
    const cw = main ? 4.2 : 2.6, cd = main ? 2.2 : 1.4;
    box(px + nx * cd / 2, py + ny * cd / 2, top, top + 0.16, ex, ey, nx, ny, cw, cd, '#d8d2c6');            // canopy slab
    if (main) for (const s2 of [-1, 1]) box(px + nx * (cd - 0.2) + ex * s2 * (cw / 2 - 0.2), py + ny * (cd - 0.2) + ey * s2 * (cw / 2 - 0.2), 0, top, ex, ey, nx, ny, 0.22, 0.22, '#cfc8bb');
    for (let k = 0; k < 3; k++) box(px + nx * (0.3 + k * 0.32), py + ny * (0.3 + k * 0.32), 0, 0.45 - k * 0.15, ex, ey, nx, ny, cw - 0.6, 0.34, '#c4bdb0');   // steps
    ent.push({ i: w.i, px, py, nx, ny, ex, ey, top });
  }
  if (B2.p.length) { const m = B2.mesh(); m.castShadow = true; m.receiveShadow = true; root.add(m); }
  // name plates: the longest named campus buildings first, over an entrance if one is mapped, else on the wall facing the road
  {
    const named = D.buildings.map((b, i) => ({ b, i })).filter(({ b }) => b.u && b.n && (b.a || 0) > 180 && inZone(b.c[0], b.c[1]) && (b.h || 0) >= 4)
      .sort((p1, p2) => (ent.some((e) => e.i === p2.i) - ent.some((e) => e.i === p1.i)) || (p2.b.a - p1.b.a)).slice(0, 150);
    const plates = [];
    for (const { b, i } of named) {
      let at = ent.find((e) => e.i === i);
      if (!at) {                                               // the wall nearest a road
        const n = nearestRoad(b.c[0], b.c[1], 80); if (!n) continue;
        const w = wallAt(b.c[0] + (n.px - b.c[0]) * 0.999, b.c[1] + (n.py - b.c[1]) * 0.999) || null;
        let bestW = null;
        const f = b.f;
        for (let k = 0; k + 3 < f.length; k += 2) {
          const mx = (f[k] + f[k + 2]) / 2, my = (f[k + 1] + f[k + 3]) / 2, L = Math.hypot(f[k + 2] - f[k], f[k + 3] - f[k + 1]); if (L < 6) continue;
          const dd = Math.hypot(mx - n.px, my - n.py); if (!bestW || dd < bestW.dd) bestW = { dd, mx, my };
        }
        if (!bestW) continue;
        const ww = wallAt(bestW.mx, bestW.my); if (!ww || ww.i !== i) continue;
        at = { px: ww.px, py: ww.py, nx: ww.nx, ny: ww.ny, ex: ww.ex, ey: ww.ey, top: Math.min(3.3, b.h - 0.4) };
        void w;
      }
      plates.push({ name: b.n.replace(/^[A-Z]\d{2}\s*[·-]\s*/, ''), ...at, h: Math.min(at.top + 0.75, b.h - 0.3) });
    }
    if (plates.length) {
      const cols = 4, rows = Math.ceil(plates.length / cols), CW = 512, CH = 72;
      const cv = document.createElement('canvas'); cv.width = CW * cols; cv.height = CH * rows; const g = cv.getContext('2d');
      plates.forEach((pl, k) => {
        const x0 = (k % cols) * CW, y0 = Math.floor(k / cols) * CH;
        g.fillStyle = '#26333b'; g.fillRect(x0, y0, CW, CH);
        g.fillStyle = '#f1ece0'; g.textAlign = 'center'; g.textBaseline = 'middle';
        let fs = 40; do { g.font = `600 ${fs}px Georgia, serif`; fs -= 2; } while (g.measureText(pl.name).width > CW - 36 && fs > 14);
        g.fillText(pl.name, x0 + CW / 2, y0 + CH / 2 + 1);
        pl.wid = Math.min(6.5, Math.max(2.2, g.measureText(pl.name).width / CW * 6.5 + 0.8));
        pl.u0 = (k % cols) / cols; pl.v1 = 1 - Math.floor(k / cols) / rows;
      });
      const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const pos = [], uv = [];
      for (const pl of plates) {
        const du = 1 / cols, dv = 1 / rows, hw = pl.wid / 2, hh = 0.32, ox = pl.px + pl.nx * 0.06, oy = pl.py + pl.ny * 0.06;
        // reading left to right for someone facing the wall: from -e to +e when the wall faces n
        const ex = -pl.ny, ey = pl.nx;                           // the right hand of someone facing the wall
        const c = (a, hgt) => T(ox + ex * a, oy + ey * a, hgt);
        const umid = pl.u0 + du / 2, uhw = Math.min(du / 2, (pl.wid / 6.5) * du / 2 + 0.02 * du);
        const A = c(-hw, pl.h - hh), Bq = c(hw, pl.h - hh), C = c(hw, pl.h + hh), Dq = c(-hw, pl.h + hh);
        for (const [v, t] of [[A, [umid - uhw, pl.v1 - dv]], [Bq, [umid + uhw, pl.v1 - dv]], [C, [umid + uhw, pl.v1]], [A, [umid - uhw, pl.v1 - dv]], [C, [umid + uhw, pl.v1]], [Dq, [umid - uhw, pl.v1]]]) { pos.push(...v); uv.push(...t); }
      }
      const pg = new THREE.BufferGeometry(); pg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); pg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      const pm = new THREE.Mesh(pg, new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      pm.frustumCulled = false; root.add(pm);
    }
    var plateCount = plates.length;
  }

  for (const [x, y, rot] of guards) { const p = spawnPerson('guard'); if (!p) continue; p.o.position.set(x, 0, -y); p.o.rotation.y = rot; p.acts.Idle?.play(); addBlob(p.o, 1.0, 1.0, 0.02); root.add(p.o); mixers.push(p.mix); }

  // ---------------------------------------------------------------- 4. NPC traffic and pedestrians around the player
  const drive = planner.drive, walkG = planner.walk;
  const signalNodes = new Set();
  for (const [x, y] of streets.signals) { const n = drive.nearest(x, y); if (n && n.d < 15) signalNodes.add(n.i); }
  const cars = [], peds = [];
  const MAX = { cars: 34, peds: 34 };
  let simOn = false, clock = 0;
  const player = () => (explore.state.mode ? [explore.state.x, explore.state.y] : fromLL(map.getCenter().lng, map.getCenter().lat));
  function randomNodeNear(g, x, y, r0, r1, accept) {
    for (let tries = 0; tries < 40; tries++) {
      const a = rnd() * Math.PI * 2, d = r0 + rnd() * (r1 - r0), n = g.nearest(x + Math.cos(a) * d, y + Math.sin(a) * d);
      if (n && n.d < 30 && g.adj[n.i].length && (!accept || accept(n.i))) return n.i;
    }
    return null;
  }
  const edgeOk = (e, footOnly) => (footOnly ? FOOT.has(e[3].k) || e[3].k === 'residential' || e[3].k === 'service' : !FOOT.has(e[3].k) && !e[3].k.startsWith('motorway'));
  // no walking or driving through walls: an edge whose quarter, middle or three-quarter point is inside a
  // building (footpaths mapped through a building, a road under one) is left out for NPCs
  const wallCache = new Map();
  const throughWall = (g, at, e) => {
    const k = g === drive ? 'd' + at + ':' + e[0] : 'w' + at + ':' + e[0];
    if (wallCache.has(k)) return wallCache.get(k);
    const ax = g.x[at], ay = g.y[at], bx = g.x[e[0]], by = g.y[e[0]];
    const hit = [0.25, 0.5, 0.75].some((t) => !!explore.blocked?.(ax + (bx - ax) * t, ay + (by - ay) * t));
    wallCache.set(k, hit); return hit;
  };
  function nextEdge(g, at, from, footOnly) {
    const ok = (e) => edgeOk(e, footOnly) && !throughWall(g, at, e);
    const opts = g.adj[at].filter((e) => e[0] !== from && ok(e));
    const list = opts.length ? opts : g.adj[at].filter(ok);
    return list.length ? list[Math.floor(rnd() * list.length)] : null;
  }
  // ---- riders: an NPC sits on every moped and bicycle, posed from the bind (T) pose; cyclists pedal
  const RIDE = {
    moped: { hip: -1.4, knee: 1.15, spine: 0.1, seat: 0.78, back: -0.2, amp: 0 },
    bike: { hip: -1.25, knee: 1.35, spine: 0.25, seat: 0.95, back: -0.18, amp: 0.45 },
    sit: { hip: -1.5, knee: 1.45, spine: -0.05, seat: 0.5, back: 0, amp: 0, arms: [-1.25, 1.25], armAx: 'z' },   // arms down by the sides
  };
  const _rq = new THREE.Quaternion(), _rx = new THREE.Vector3(1, 0, 0), _ry = new THREE.Vector3(0, 1, 0), _rz = new THREE.Vector3(0, 0, 1), _rv = new THREE.Vector3();
  function poseRider(r, phase = 0) {
    const P = RIDE[r.kind], B = r.bones, c = Math.sin(phase), d = Math.cos(phase);
    const set = (n, ax, a) => { const b = B[n]; if (b) b.quaternion.copy(b.userData.q0).multiply(_rq.setFromAxisAngle(ax, a)); };
    set('LeftUpLeg', _rx, P.hip + P.amp * 0.65 * c); set('RightUpLeg', _rx, P.hip - P.amp * 0.65 * c);
    set('LeftLeg', _rx, P.knee + P.amp * d); set('RightLeg', _rx, P.knee - P.amp * d);
    set('Spine', _rx, P.spine);
    const A = P.arms || [-1.2, 1.6], ax = P.armAx === 'z' ? _rz : _ry; set('LeftArm', ax, A[0]); set('RightArm', ax, A[1]);   // hands to the handlebars, or in the lap
  }
  function makeRider(kind) {
    const p = spawnPerson(['ped1', 'ped2', 'ped3', 'ped4', 'ped5', 'ped6'][Math.floor(rnd() * 6)]); if (!p) return null;
    const r = { kind, o: p.o, bones: {} };
    p.o.traverse((o) => { if (o.isBone) { r.bones[o.name] = o; o.userData.q0 = o.quaternion.clone(); } if (o.isMesh) o.frustumCulled = false; });
    poseRider(r);
    p.o.updateMatrixWorld(true);
    const hips = r.bones.Hips ? r.bones.Hips.getWorldPosition(_rv).y - p.o.getWorldPosition(new THREE.Vector3()).y : 0.95;
    p.o.position.set(0, RIDE[kind].seat - hips, RIDE[kind].back);
    return r;
  }

  function spawnCar() {
    const [px, py] = player();
    const a = randomNodeNear(drive, px, py, 90, 420, (i) => drive.adj[i].some((e) => edgeOk(e)));
    if (a == null) return;
    const e = nextEdge(drive, a, -1); if (!e) return;
    const moto = rnd() < 0.22, k = moto ? 'moped' : pick(CAR_MIX), hex = k === 'taxi' ? '#ffffff' : pick(CAR_COLOURS);
    if (!statics[k]) return;
    const obj = new THREE.Mesh(geoFor(k, hex), lit); obj.frustumCulled = false; root.add(obj);
    if (isNight) addHeadlights(obj, k);
    if (moto) { const r = makeRider('moped'); if (r) obj.add(r.o); }           // nobody rides a moped without a rider
    addBlob(obj, ...blobFor(k));
    cars.push({ a, e, t: 0, v: 4 + rnd() * 4, obj, k, hex, moto, h: 0, x: drive.x[a], y: drive.y[a], stuck: 0 });
  }
  function spawnPed() {
    const [px, py] = player();
    const a = randomNodeNear(walkG, px, py, 30, 260, (i) => walkG.adj[i].some((e) => edgeOk(e, true)));
    if (a == null) return;
    const e = nextEdge(walkG, a, -1, true); if (!e) return;
    if (statics.bike && rnd() < 0.14 && peds.filter((q) => q.cyc).length < 6) {   // a few people cycle the paths
      const r = makeRider('bike'); if (!r) return;
      const g = new THREE.Group(), bike = new THREE.Mesh(statics.bike.geo, lit); bike.frustumCulled = false;
      g.add(bike, r.o); addBlob(g, 0.9, 2.0, 0.02); root.add(g);
      peds.push({ a, e, t: 0, v: 3.5 + rnd() * 1.5, off: (rnd() - 0.5) * 1.2, o: g, rider: r, cyc: true, ph: rnd() * 6, h: 0, x: walkG.x[a], y: walkG.y[a] });
      return;
    }
    const p = spawnPerson(['ped1', 'ped2', 'ped3', 'ped4', 'ped5', 'ped6'][Math.floor(rnd() * 6)]); if (!p) return;
    root.add(p.o); addBlob(p.o, 1.0, 1.0, 0.02); p.acts.Walk?.play(); p.acts.Walk && (p.acts.Walk.time = rnd() * 2);
    peds.push({ a, e, t: 0, v: 1.1 + rnd() * 0.5, off: (rnd() - 0.5) * 1.6, ...p, h: 0, x: walkG.x[a], y: walkG.y[a] });
    if (raining) giveUmbrella(peds.at(-1));
  }
  const lerpA = (a, b, t) => a + ((((b - a) % (2 * Math.PI)) + 3 * Math.PI) % (2 * Math.PI) - Math.PI) * Math.min(1, t);
  const greenFor = (node, h) => { const phase = Math.floor((clock + (node % 7) * 3) / 20) % 2, ns = Math.abs(Math.cos(h)) > Math.abs(Math.sin(h)); return ns ? phase === 0 : phase === 1; };
  function stepCars(dt) {
    const st = explore.state;
    for (const c of cars) {
      const g = drive, b = c.e[0], L = c.e[2] || 1;
      const ax = g.x[c.a], ay = g.y[c.a], bx = g.x[b], by = g.y[b], ux = (bx - ax) / L, uy = (by - ay) / L, h = Math.atan2(ux, uy);
      const twoWay = g.adj[b].some((e) => e[0] === c.a);
      const lane = twoWay ? Math.min(1.8, c.e[3].w / 4) : 0;            // keep left (Malaysia): offset to the left of travel
      let target = Math.min(((MAJOR.has(c.e[3].k) ? 50 : 30) / 3.6), 14) * (c.moto ? 1.1 : 1);
      const left = L - c.t;
      if (signalNodes.has(b) && left < 16 && left > 3 && !greenFor(b, h)) target = Math.min(target, Math.max(0, (left - 5) * 0.8));
      // keep distance to whatever is ahead (other cars, the player)
      for (const o of cars) {
        if (o === c) continue;
        const dx = o.x - c.x, dy = o.y - c.y, along = dx * Math.sin(c.h) + dy * Math.cos(c.h), side = Math.abs(dx * Math.cos(c.h) - dy * Math.sin(c.h));
        if (along > 0 && along < 14 && side < 2.2) target = Math.min(target, Math.max(0, (along - 6) * 0.9));
      }
      if (st.mode) {
        const dx = st.x - c.x, dy = st.y - c.y, along = dx * Math.sin(c.h) + dy * Math.cos(c.h), side = Math.abs(dx * Math.cos(c.h) - dy * Math.sin(c.h));
        if (along > 0 && along < 14 && side < 2.4) target = Math.min(target, Math.max(0, (along - 6) * 0.9));
      }
      c.v += (target - c.v) * Math.min(1, dt * (target < c.v ? 3 : 1.2));
      c.t += c.v * dt;
      c.stuck = c.v < 0.3 ? c.stuck + dt : 0;
      if (c.t >= L) {
        const n = nextEdge(g, b, c.a); if (!n) { c.dead = true; continue; }
        c.t -= L; c.a = b; c.e = n; continue;
      }
      c.x = ax + ux * c.t - uy * lane; c.y = ay + uy * c.t + ux * lane;
      c.h = lerpA(c.h, h, dt * 6);
      c.obj.position.set(c.x, 0, -c.y); c.obj.rotation.y = Math.PI - c.h;
    }
  }
  function stepPeds(dt) {
    for (const p of peds) {
      const g = walkG, b = p.e[0], L = p.e[2] || 1;
      const ax = g.x[p.a], ay = g.y[p.a], bx = g.x[b], by = g.y[b], ux = (bx - ax) / L, uy = (by - ay) / L;
      p.t += p.v * dt;
      if (p.t >= L) { const n = nextEdge(g, b, p.a, true); if (!n) { p.dead = true; continue; } p.t -= L; p.a = b; p.e = n; continue; }
      p.x = ax + ux * p.t - uy * p.off; p.y = ay + uy * p.t + ux * p.off;
      p.h = lerpA(p.h, Math.atan2(ux, uy), dt * 5);
      p.o.position.set(p.x, 0.15 * (p.e[3].k !== 'footway' && !FOOT.has(p.e[3].k) ? 1 : 0), -p.y); p.o.rotation.y = Math.PI - p.h;
      if (p.cyc) { p.ph += (p.v / 0.33) * dt * 0.55; poseRider(p.rider, p.ph); } else p.mix.update(dt);
    }
  }
  function cull() {
    const [px, py] = player();
    for (const list of [cars, peds]) for (let i = list.length - 1; i >= 0; i--) {
      const o = list[i], far = Math.hypot(o.x - px, o.y - py) > (list === cars ? 520 : 320);
      if (o.dead || far || o.stuck > 25) { root.remove(o.obj || o.o); list.splice(i, 1); }
    }
  }

  // ---------------------------------------------------------------- 5. F: get into / out of a car
  function nearestCar(x, y, maxD) {
    let best = null;
    for (const c of cars) { const d = Math.hypot(c.x - x, c.y - y); if (d < maxD && (!best || d < best.d)) best = { d, c, npc: true }; }
    for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++) for (const c of pgrid.get((Math.floor(x / 20) + gx) + ',' + (Math.floor(y / 20) + gy)) || []) {
      if (c.gone) continue; const d = Math.hypot(c.x - x, c.y - y); if (d < maxD && (!best || d < best.d)) best = { d, c, npc: false };
    }
    return best;
  }
  let myCar = null; // the car the player took: { k, hex }
  // bikes the player got off: a bicycle stands where they left it, and F takes it again
  const parkedBikes = [];
  function leaveBike(x, y, h) {
    if (!statics.bike) return;
    const m = new THREE.Mesh(statics.bike.geo, lit); m.position.set(x, 0, -y); m.rotation.y = Math.PI - h; m.frustumCulled = false; root.add(m);
    parkedBikes.push({ x, y, h, m });
  }
  // what F would do from here: { kind: 'car' | 'bike' | 'out', label, run }
  function fAction() {
    const st = explore.state;
    if (st.mode === 'walk') {
      const hit = nearestCar(st.x, st.y, 3.6);
      const car = hit && !hit.c.moto && hit.c.k !== 'moped' ? hit : null;
      let bike = null;
      for (const b of parkedBikes) { const d = Math.hypot(b.x - st.x, b.y - st.y); if (d < 2.5 && (!bike || d < bike.d)) bike = { d, b }; }
      for (const [x, y] of racks) { const d = Math.hypot(x - st.x, y - st.y); if (d < 3 && (!bike || d < bike.d)) bike = { d, rack: [x, y] }; }
      if (car && (!bike || car.d <= bike.d)) return { kind: 'car', label: 'Get in the car', run: async () => {
        const c = car.c;
        if (car.npc) { root.remove(c.obj); cars.splice(cars.indexOf(c), 1); } else { c.gone = true; buildParked(); }
        myCar = { k: c.k, hex: c.hex };
        await explore.enter('drive', null, { at: { x: c.x, y: c.y, h: c.h, v: 0 }, colour: c.hex });
        showPrompt({ label: 'Get out', note: 'Slow down, then press', hold: 4 });
      } };
      if (bike) return { kind: 'bike', label: bike.rack ? 'Take a bike' : 'Get on the bike', run: async () => {
        let at = { x: st.x, y: st.y, h: st.h };
        if (bike.b) { root.remove(bike.b.m); parkedBikes.splice(parkedBikes.indexOf(bike.b), 1); at = { x: bike.b.x, y: bike.b.y, h: bike.b.h }; }
        await explore.enter('bike', null, { at: { ...at, v: 0 } });
        showPrompt({ label: 'Get off', note: 'Slow down, then press', hold: 4 });
      } };
      return null;
    }
    if (st.mode === 'drive') return Math.abs(st.v) < 3 ? { kind: 'out', label: 'Get out', run: async () => {
      const c = { x: st.x, y: st.y, h: st.h, k: myCar?.k || 'hatch', hex: myCar?.hex || '#c9ccd0' };
      parked.push(c); buildParked();
      const side = 2.4, x = st.x + Math.cos(st.h) * side, y = st.y - Math.sin(st.h) * side; // driver's door is on the right
      await explore.enter('walk', null, { at: { x, y, h: st.h } });
    } } : null;
    if (st.mode === 'bike') return Math.abs(st.v) < 2 ? { kind: 'out', label: 'Get off', run: async () => {
      const bx = st.x, by = st.y, bh = st.h;
      const x = st.x + Math.cos(st.h) * 0.9, y = st.y - Math.sin(st.h) * 0.9;
      await explore.enter('walk', null, { at: { x, y, h: st.h } });
      leaveBike(bx, by, bh);
    } } : null;
    return null;
  }
  let fBusy = false;
  async function pressF() {
    if (fBusy || !explore.state.mode) return;
    const a = fAction();
    if (!a) {
      const m = explore.state.mode;
      if (m === 'walk') explore.setHud('Nothing to get into here — walk up to a car or a bike rack.');
      else if (m === 'drive' || m === 'bike') explore.setHud('Slow down first, then press <b>F</b>.');
      return;
    }
    fBusy = true; try { await a.run(); } finally { fBusy = false; }
  }
  addEventListener('keydown', (e) => {
    if (e.key.toLowerCase() !== 'f' || e.target.closest?.('input') || !explore.state.mode) return;
    pressF();
  });

  // ---- the prompt card: "F  Get in the car" while standing by a car or a bike; a short "F  Get out" after
  // getting in. Tapping it does the same as F (phones have no F key).
  const prompt = document.createElement('button');
  prompt.className = 'ex-prompt'; prompt.type = 'button'; prompt.hidden = true;
  prompt.innerHTML = '<span class="ex-prompt-note"></span><kbd>F</kbd><span class="ex-prompt-lbl"></span>';
  prompt.addEventListener('click', () => pressF());
  document.body.append(prompt);
  let promptHold = 0, promptKey = '';
  function showPrompt({ label, note = '', hold = 0 }) {
    const key = note + '|' + label;
    if (key !== promptKey) { prompt.querySelector('.ex-prompt-lbl').textContent = label; prompt.querySelector('.ex-prompt-note').textContent = note; promptKey = key; }
    prompt.hidden = false; requestAnimationFrame(() => prompt.classList.add('on'));
    if (hold) promptHold = hold;
  }
  function hidePrompt() { if (prompt.hidden) return; prompt.classList.remove('on'); prompt.hidden = true; promptKey = ''; }
  function stepPrompt(dt) {
    const m = explore.state.mode;
    if (!m || m === 'bus' || explore.state.auto) { promptHold = 0; hidePrompt(); return; }
    if (promptHold > 0) { promptHold -= dt; return; }                      // the "how to get out" card, for a few seconds
    const a = m === 'walk' ? fAction() : null;
    if (a) showPrompt({ label: a.label }); else hidePrompt();
  }

  // (the old test was a 1 m circle round each car's centre, so the player could walk into its bonnet or boot)
  const footprint = (k) => { const z = statics[k]?.size; return z ? [z.x / 2, z.z / 2] : [0.9, 2.1]; };
  const hits = (c, x, y, pad) => {
    const [hw, hl] = footprint(c.k), dx = x - c.x, dy = y - c.y, sh = Math.sin(c.h), ch = Math.cos(c.h);
    return Math.abs(dx * sh + dy * ch) < hl + pad && Math.abs(dx * ch - dy * sh) < hw + pad;
  };
  // fx, fy: where the player is now; a car they already overlap (stepped out between two) doesn't block them
  explore.obstacle = (x, y, isCar, fx = null, fy = null) => {
    const pad = isCar ? 0.9 : explore.state.mode === 'bike' ? 0.45 : 0.35;
    const blocks = (c) => hits(c, x, y, pad) && !(fx != null && hits(c, fx, fy, pad));
    for (const c of cars) if (Math.abs(c.x - x) < 6 && Math.abs(c.y - y) < 6 && blocks(c)) return true;
    for (let gx = -1; gx <= 1; gx++) for (let gy = -1; gy <= 1; gy++)
      for (const c of pgrid.get((Math.floor(x / 20) + gx) + ',' + (Math.floor(y / 20) + gy)) || []) if (!c.gone && blocks(c)) return true;
    for (const b of parkedBikes) if (Math.hypot(b.x - x, b.y - y) < 0.6 + pad) return true;
    return false;
  };

  // ---------------------------------------------------------------- frame loop (driven by explore.js)
  // ---------------------------------------------------------------- "UNIVERSITI MALAYA 2026" sign at the crest garden
  // Built from a photograph: a blue beam with white lettering on a blue post, "20" and "26" panels either side
  // of a shield, on a planted bed above a flight of steps, facing the road to the south. Sizes are estimated
  // against the people in the photo. The shield is a plain stand-in, not a copy of the university crest.
  {
    const SX = 777, SY = -257;                                 // campus metres (OSM "University of Malaya Crest")
    const g = new THREE.Group(); g.position.set(SX, 0, -SY); root.add(g);
    const blue = new THREE.MeshLambertMaterial({ color: 0x1f4fb4, emissive: 0x0a1a40 });
    const step = new THREE.MeshLambertMaterial({ color: 0xd9a99a }), bed = new THREE.MeshLambertMaterial({ color: 0x5f8a45 });
    const kerb = new THREE.MeshLambertMaterial({ color: 0xc9c3b5 });
    const box = (w, h, d, m, x, y, z) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y, z); g.add(o); return o; };
    const label = (text, w, h, px) => {                       // white capitals on the sign blue
      const cv = document.createElement('canvas'); cv.width = 1024; cv.height = Math.round(1024 * h / w);
      const c = cv.getContext('2d'); c.fillStyle = '#1f4fb4'; c.fillRect(0, 0, cv.width, cv.height);
      c.fillStyle = '#eef1f6'; c.font = `600 ${Math.round(cv.height * px)}px "Helvetica Neue", Arial, sans-serif`;
      c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText(text, cv.width / 2, cv.height * 0.54);
      const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
      return new THREE.MeshBasicMaterial({ map: t });
    };
    const face = (mat, w, h, x, y, z) => { const o = new THREE.Mesh(new THREE.PlaneGeometry(w, h), mat); o.position.set(x, y, z); g.add(o); };
    // steps up from the walkway (south) to the planted bed
    for (let i = 0; i < 5; i++) box(13, 0.24 * (i + 1), 0.45, step, 0, 0.12 * (i + 1), 4.6 - i * 0.45);
    box(13, 1.2, 4.6, bed, 0, 0.6, 0.15); box(13.2, 0.25, 0.2, kerb, 0, 1.3, 2.4);
    const base = 1.2;
    box(0.16, 3.7, 0.16, blue, 0, base + 1.85, 0);                                   // post
    box(9.6, 0.9, 0.16, blue, 0, base + 3.25, 0);                                    // top beam
    face(label('UNIVERSITI  MALAYA', 9.6, 0.9, 0.62), 9.6, 0.9, 0, base + 3.25, 0.085);
    for (const [txt, x] of [['20', -1.75], ['26', 1.75]]) {                          // year panels
      box(2.0, 0.85, 0.14, blue, x, base + 1.95, 0);
      face(label(txt, 2.0, 0.85, 0.78), 2.0, 0.85, x, base + 1.95, 0.075);
    }
    // shield: navy with a gold rim and a gold band across the top
    const sh = new THREE.Shape();
    sh.moveTo(-0.75, 0.95); sh.lineTo(0.75, 0.95); sh.lineTo(0.75, -0.15); sh.quadraticCurveTo(0.7, -0.75, 0, -1.05); sh.quadraticCurveTo(-0.7, -0.75, -0.75, -0.15); sh.closePath();
    const rim = new THREE.Mesh(new THREE.ExtrudeGeometry(sh, { depth: 0.08, bevelEnabled: false }), new THREE.MeshLambertMaterial({ color: 0xc9a23a }));
    rim.position.set(0, base + 1.95, 0.08); rim.scale.set(1.06, 1.06, 1); g.add(rim);
    const navy = new THREE.Mesh(new THREE.ShapeGeometry(sh), new THREE.MeshLambertMaterial({ color: 0x1d2f7a, emissive: 0x050a20 }));
    navy.position.set(0, base + 1.95, 0.165); g.add(navy);
    box(1.4, 0.38, 0.02, new THREE.MeshLambertMaterial({ color: 0xd8b24a }), 0, base + 2.6, 0.18);
    g.traverse((o) => { if (o.isMesh) o.frustumCulled = false; });
  }

  // ---------------------------------------------------------------- night: street lamps and headlights
  // soft light falloff (inverse-square-like, fading smoothly to nothing at the edge) so pools blend into the dark ground
  const falloffTex = (core) => {
    const N = 256, cv = document.createElement('canvas'); cv.width = cv.height = N;
    const g = cv.getContext('2d'), img = g.createImageData(N, N);
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const r = Math.hypot(i - N / 2 + 0.5, j - N / 2 + 0.5) / (N / 2);
      const edge = r >= 1 ? 0 : (1 - r * r) ** 2;
      const v = edge / (1 + (r / core) ** 2) + (Math.random() - 0.5) / 255;   // tiny dither hides banding
      const k = (j * N + i) * 4; img.data[k] = img.data[k + 1] = img.data[k + 2] = 255; img.data[k + 3] = Math.max(0, Math.min(255, v * 255));
    }
    g.putImageData(img, 0, 0);
    const t = new THREE.CanvasTexture(cv); t.colorSpace = THREE.SRGBColorSpace; return t;
  };
  const poolTex = falloffTex(0.34), haloTex = falloffTex(0.12);
  const add = { transparent: true, blending: THREE.AdditiveBlending, depthWrite: false };
  const poolMat = new THREE.MeshBasicMaterial({ map: poolTex, color: 0xffc98f, opacity: 0.82, ...add });   // ~3000 K warm white
  const beamMat = new THREE.MeshBasicMaterial({ map: poolTex, color: 0xfff0dc, opacity: 0.42, ...add });
  const headMat = new THREE.MeshBasicMaterial({ color: 0xfff6e6 });
  const haloBillboard = new THREE.ShaderMaterial({
    uniforms: { map: { value: haloTex }, color: { value: new THREE.Color(0xffd9a8) }, opacity: { value: 0.55 }, uBoost: { value: 1 },
      uRight: { value: new THREE.Vector3(1, 0, 0) }, uUp: { value: new THREE.Vector3(0, 1, 0) } },
    vertexShader: TERR_GLSL + `uniform vec3 uRight; uniform vec3 uUp; uniform float uBoost; varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 c = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float s = length(instanceMatrix[0].xyz) * uBoost;
        vec3 p = c + (uRight * position.x + uUp * position.y) * s;
        vec4 w = modelMatrix * vec4(c, 1.0); float g = terrH(w.xz);
        vec4 wp = modelMatrix * vec4(p, 1.0); wp.y += g;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }`,
    fragmentShader: `uniform sampler2D map; uniform vec3 color; uniform float opacity; varying vec2 vUv;
      void main() { vec4 t = texture2D(map, vUv); gl_FragColor = vec4(color * t.rgb, t.a * opacity); }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const night = new THREE.Group(); night.visible = false; root.add(night);
  // lamp heads: cobra-head lights reach over the road, campus lamp posts light from the top
  const heads = [];
  for (const [x, y, rot] of placements.cobra || []) heads.push([x + Math.sin(rot) * 2.6, y - Math.cos(rot) * 2.6, 7.7, 26]);
  for (const [x, y] of three.lamps || []) heads.push([x, y, 5.8, 18]);
  if (heads.length) {
    const bulb = new THREE.InstancedMesh(new THREE.SphereGeometry(0.3, 10, 8), headMat, heads.length);
    const pg = new THREE.PlaneGeometry(1, 1); pg.rotateX(-Math.PI / 2);
    const pool = new THREE.InstancedMesh(pg, poolMat, heads.length);
    // glow round every bulb in ONE draw call: an instanced quad turned to face the camera in the shader
    const halos = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), haloBillboard, heads.length);
    halos.frustumCulled = false; halos.renderOrder = 6;
    halos.onBeforeRender = () => {
      const b = (map.getBearing() * Math.PI) / 180, p = (map.getPitch() * Math.PI) / 180;
      const fx = Math.sin(b), fz = -Math.cos(b);                                // camera heading on the ground (scene axes)
      haloBillboard.uniforms.uRight.value.set(Math.cos(b), 0, Math.sin(b));
      haloBillboard.uniforms.uUp.value.set(fx * Math.cos(p), Math.sin(p), fz * Math.cos(p));
      haloBillboard.uniforms.uBoost.value = Math.min(6, Math.max(1, 2 ** (16.6 - map.getZoom())));   // from afar the glows stay big enough to see
    };
    night.add(halos);
    heads.forEach(([x, y, h, r], i) => {
      bulb.setMatrixAt(i, m4.makeTranslation(x, h, -y));
      pool.setMatrixAt(i, m4.compose(vv.set(x, 0.22, -y), qq.identity(), ss.set(r, 1, r)));
      halos.setMatrixAt(i, m4.compose(vv.set(x, h - 0.1, -y), qq.identity(), ss.set(r * 0.16, r * 0.16, r * 0.16)));
    });
    bulb.computeBoundingSphere(); pool.computeBoundingSphere(); halos.instanceMatrix.needsUpdate = true;
    pool.renderOrder = 5;
    night.add(bulb, pool);
  }
  // headlights: two lamps on the front and a beam on the road ahead
  const beamGeo = new THREE.PlaneGeometry(4.5, 11); beamGeo.rotateX(-Math.PI / 2);
  const lampGeo = new THREE.SphereGeometry(0.13, 6, 4);
  let isNight = false;
  function addHeadlights(obj, k) {
    if (obj.userData.lights) return;
    const size = statics[k]?.size || new THREE.Vector3(1.8, 1.5, 4.2), front = size.z / 2;
    const g = new THREE.Group();
    for (const sx of k === 'moped' ? [0] : [-size.x * 0.32, size.x * 0.32]) { const l = new THREE.Mesh(lampGeo, headMat); l.position.set(sx, size.y * 0.38, front + 0.02); g.add(l); }
    const beam = new THREE.Mesh(beamGeo, beamMat); beam.position.set(0, 0.25, front + 5.5); beam.renderOrder = 5; g.add(beam);
    g.visible = isNight; obj.add(g); obj.userData.lights = g;
  }
  function setNight(on) {
    isNight = on; night.visible = on; setSurfacesNight(on); if (raining) setRain(true);
    for (const c of cars) { addHeadlights(c.obj, c.k); c.obj.userData.lights.visible = on; }
    const mine = explore.getCar?.();
    if (mine) { addHeadlights(mine, 'hatch'); mine.userData.lights.visible = on; }
    map.triggerRepaint();
  }

  // kerosene lantern carried by the walking character at night: hangs upright from the right hand,
  // with a flickering flame, a glow around it and a warm pool of light on the ground
  const lantern = (() => {
    const g = new THREE.Group();
    const metal = new THREE.MeshLambertMaterial({ color: 0x3a3430 }), brass = new THREE.MeshLambertMaterial({ color: 0x8a6a3a });
    const glass = new THREE.MeshBasicMaterial({ color: 0xffd896, transparent: true, opacity: 0.92 });
    const flameMat = new THREE.MeshBasicMaterial({ color: 0xfff1c0 });
    const part = (geo, mat, y) => { const m = new THREE.Mesh(geo, mat); m.position.y = y; g.add(m); return m; };
    const handle = new THREE.Mesh(new THREE.TorusGeometry(0.06, 0.008, 6, 16, Math.PI), metal); handle.position.y = -0.04; g.add(handle);
    part(new THREE.ConeGeometry(0.075, 0.06, 12), metal, -0.08);                 // vented cap
    part(new THREE.CylinderGeometry(0.08, 0.08, 0.015, 12), brass, -0.115);       // top ring
    part(new THREE.CylinderGeometry(0.055, 0.07, 0.15, 12), glass, -0.195);       // glass globe
    for (let k = 0; k < 4; k++) {                                                 // wire guard
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.004, 0.15, 4), metal), a = (k * Math.PI) / 2;
      w.position.set(Math.cos(a) * 0.072, -0.195, Math.sin(a) * 0.072); g.add(w);
    }
    part(new THREE.CylinderGeometry(0.085, 0.09, 0.06, 14), brass, -0.3);         // fuel tank
    const flame = part(new THREE.SphereGeometry(0.022, 8, 6), flameMat, -0.2); flame.scale.y = 1.7;
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: haloTex, color: 0xffb866, opacity: 0.85, ...add }));
    halo.position.y = -0.2; halo.scale.setScalar(1.6); halo.renderOrder = 6; g.add(halo);
    g.traverse((o) => { o.frustumCulled = false; });
    return { g, flame, halo };
  })();
  const lampPool = new THREE.Mesh((() => { const pg = new THREE.PlaneGeometry(1, 1); pg.rotateX(-Math.PI / 2); return pg; })(),
    new THREE.MeshBasicMaterial({ map: poolTex, color: 0xffb468, opacity: 0.75, ...add }));
  lampPool.renderOrder = 5; lampPool.visible = false; lampPool.frustumCulled = false; root.add(lampPool);
  const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _s = new THREE.Vector3(), _s2 = new THREE.Vector3(), _p = new THREE.Vector3();
  let hand = null, flick = 0;
  function stepLantern(dt) {
    const st = explore.state, av = explore.getAvatar?.();
    const on = isNight && av && av.visible && (st.mode === 'walk' || st.mode === 'wait');
    lampPool.visible = !!on;
    if (!av) return;
    if (!hand || !hand.parent) { hand = null; av.traverse((o) => { if (!hand && o.isBone && o.name === 'RightHand') hand = o; }); if (hand) hand.add(lantern.g); }
    lantern.g.visible = !!on;
    if (!on || !hand) return;
    // keep it hanging straight down and at true size whatever the hand is doing
    av.parent.updateMatrixWorld(); hand.updateWorldMatrix(true, false);
    hand.matrixWorld.decompose(_p, _q, _s); av.parent.matrixWorld.decompose(_p, _q2, _s2);
    lantern.g.quaternion.copy(_q.invert().multiply(_q2));
    lantern.g.scale.setScalar(1.7 * _s2.x / _s.x);          // a little larger than life so it reads from the chase camera
    flick += dt;
    const f = 1 + 0.08 * Math.sin(flick * 17) + 0.05 * Math.sin(flick * 31 + 1.3) + 0.04 * (Math.random() - 0.5);
    lantern.flame.scale.set(f, 1.7 * f, f); lantern.halo.scale.setScalar(1.6 * f); lantern.halo.material.opacity = 0.8 * f;
    lampPool.position.set(st.x + Math.sin(st.h) * 0.3, 0.26, -(st.y + Math.cos(st.h) * 0.3));
    lampPool.scale.set(7.5 * f, 1, 7.5 * f); lampPool.material.opacity = 0.7 * f;
  }

  // ---------------------------------------------------------------- rain: streaks falling round the view, wet streets
  const RAIN = { n: 3400, w: 90, h: 46, fall: 22 };
  const rainPos = new Float32Array(RAIN.n * 6), rainSeed = new Float32Array(RAIN.n * 3);
  for (let i = 0; i < RAIN.n; i++) {
    rainSeed[i * 3] = (Math.random() - 0.5) * RAIN.w; rainSeed[i * 3 + 1] = Math.random() * RAIN.h; rainSeed[i * 3 + 2] = (Math.random() - 0.5) * RAIN.w;
  }
  const rainGeo = new THREE.BufferGeometry(); rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPos, 3));
  const rainMat = new THREE.LineBasicMaterial({ color: 0xc6d3df, transparent: true, opacity: 0.62, depthWrite: false });
  const rain = new THREE.LineSegments(rainGeo, rainMat); rain.frustumCulled = false; rain.visible = false; root.add(rain);
  const wetTint = new THREE.Color(0.74, 0.77, 0.82), dryTint = new THREE.Color(1, 1, 1);
  let raining = false;
  // ---- umbrellas: every pedestrian carries one, opened when it rains; the player gets one too
  const UMB_COLOURS = [0x2f4f8f, 0xc0392b, 0x1d7a5c, 0xe0b12f, 0x6b3fa0, 0x26292e, 0xd35f8d, 0x3a8fb7];
  const umbCanopy = new THREE.ConeGeometry(0.62, 0.3, 8, 1, true); umbCanopy.translate(0, 0.15, 0);
  const umbPole = new THREE.CylinderGeometry(0.012, 0.012, 1.0, 5); umbPole.translate(0, -0.5, 0);
  const umbTip = new THREE.SphereGeometry(0.025, 5, 4); umbTip.translate(0, 0.31, 0);
  const umbMats = new Map(), poleMat = new THREE.MeshLambertMaterial({ color: 0x2b2b2b });
  function makeUmbrella(colour) {
    if (!umbMats.has(colour)) umbMats.set(colour, new THREE.MeshLambertMaterial({ color: colour, side: THREE.DoubleSide }));
    const g = new THREE.Group();
    g.add(new THREE.Mesh(umbCanopy, umbMats.get(colour)), new THREE.Mesh(umbPole, poleMat), new THREE.Mesh(umbTip, poleMat));
    g.position.set(0.14, 2.02, 0.06); g.rotation.z = -0.08;                 // held in the right hand, tipped back a little
    g.traverse((o) => { o.frustumCulled = false; }); g.visible = false;
    return g;
  }
  const giveUmbrella = (p) => { if (p.cyc) return; if (!p.umb) { p.umb = makeUmbrella(UMB_COLOURS[Math.floor(rnd() * UMB_COLOURS.length)]); p.o.add(p.umb); } p.umb.visible = raining; };
  let playerUmb = null;

  // ---- puddles on the roads: a soft blob that shows the sky, with rain rings on it
  const puddleMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uSky: { value: new THREE.Color(0xaab6c2) }, uDeep: { value: new THREE.Color(0x4a5560) } },
    vertexShader: TERR_GLSL + `attribute float aSeed; varying vec2 vUv; varying float vSeed;
      void main() { vUv = uv; vSeed = aSeed; gl_Position = projectionMatrix * viewMatrix * terrLift(modelMatrix * instanceMatrix * vec4(position, 1.0)); }`,
    fragmentShader: `uniform float uTime; uniform vec3 uSky; uniform vec3 uDeep; varying vec2 vUv; varying float vSeed;
      void main() {
        vec2 p = (vUv - 0.5) * 2.0; float a = atan(p.y, p.x), r = length(p);
        float edge = 0.78 + 0.12 * sin(a * 3.0 + vSeed * 6.0) + 0.07 * sin(a * 5.0 - vSeed * 11.0);
        float mask = 1.0 - smoothstep(edge - 0.14, edge, r); if (mask < 0.01) discard;
        float rip = 0.0;
        for (int i = 0; i < 3; i++) {
          float fi = float(i), t = fract(uTime * 0.7 + vSeed * 3.1 + fi * 0.37);
          vec2 c = vec2(fract(sin((vSeed + fi) * 91.7) * 437.0) - 0.5, fract(sin((vSeed + fi) * 47.3) * 911.0) - 0.5) * 0.9;
          rip += (1.0 - smoothstep(0.0, 0.05, abs(length(p - c) - t * 0.55))) * (1.0 - t);
        }
        vec3 col = mix(uDeep, uSky, 0.45 + 0.35 * vUv.y) + rip * 0.22;
        gl_FragColor = vec4(col, mask * 0.8);
      }`,
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
  });
  const puddles = (() => {
    const pick = [];
    let total = 0; for (const r of roads) { if ((r.w || 6) < 4) continue; for (let i = 0; i + 5 < r.p.length; i += 3) { const L = Math.hypot(r.p[i + 3] - r.p[i], r.p[i + 4] - r.p[i + 1]); total += L; pick.push([total, r, i, L]); } }
    const N = Math.min(520, Math.round(total / 22)), pg = new THREE.PlaneGeometry(1, 1); pg.rotateX(-Math.PI / 2);
    const seeds = new Float32Array(N), mesh = new THREE.InstancedMesh(pg, puddleMat, N);
    for (let k = 0; k < N; k++) {
      const want = rnd() * total; let lo = 0, hi = pick.length - 1;
      while (lo < hi) { const mid = (lo + hi) >> 1; if (pick[mid][0] < want) lo = mid + 1; else hi = mid; }
      const [, r, i] = pick[lo], t = rnd(), ax = r.p[i], ay = r.p[i + 1], bx = r.p[i + 3], by = r.p[i + 4];
      const ux = bx - ax, uy = by - ay, L = Math.hypot(ux, uy) || 1, side = (rnd() - 0.5) * Math.max(0, (r.w || 6) - 1.6);
      const x = ax + ux * t - (uy / L) * side, y = ay + uy * t + (ux / L) * side;
      mesh.setMatrixAt(k, m4.compose(vv.set(x, 0.09, -y), qq.setFromAxisAngle(up, rnd() * Math.PI), ss.set(1.2 + rnd() * 2.6, 1, 0.8 + rnd() * 1.6)));
      seeds[k] = rnd();
    }
    pg.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 1));
    mesh.frustumCulled = false; mesh.renderOrder = 4; mesh.visible = false; root.add(mesh);
    return mesh;
  })();

  // ---- night rain: each street lamp's light smeared across the wet road towards the viewer
  const reflMat = new THREE.ShaderMaterial({
    uniforms: { uToCam: { value: new THREE.Vector2(0, 1) }, uTime: { value: 0 } },
    vertexShader: TERR_GLSL + `uniform vec2 uToCam; varying vec2 vUv;
      void main() {
        vUv = uv; vec3 c = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz; float len = length(instanceMatrix[0].xyz);
        vec2 side = vec2(-uToCam.y, uToCam.x), q = c.xz + side * position.x * 1.6 + uToCam * (position.y + 0.5) * len;
        gl_Position = projectionMatrix * viewMatrix * terrLift(modelMatrix * vec4(q.x, 0.11, q.y, 1.0));
      }`,
    fragmentShader: `uniform float uTime; varying vec2 vUv;
      void main() {
        float across = abs(vUv.x - 0.5) * 2.0, along = vUv.y;
        float a = (1.0 - across * across) * pow(1.0 - along, 1.6) * (0.85 + 0.15 * sin(uTime * 6.0 + along * 24.0));
        gl_FragColor = vec4(vec3(1.0, 0.82, 0.58) * a, a * 0.5);
      }`,
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
  });
  const lampRefl = new THREE.InstancedMesh(new THREE.PlaneGeometry(1, 1), reflMat, Math.max(1, heads.length));
  heads.forEach(([x, y, h], i) => lampRefl.setMatrixAt(i, m4.compose(vv.set(x, 0, -y), qq.identity(), ss.set(h * 1.4, 1, 1))));
  lampRefl.count = heads.length; lampRefl.frustumCulled = false; lampRefl.renderOrder = 5; lampRefl.visible = false; root.add(lampRefl);
  lampRefl.onBeforeRender = () => { const b = (map.getBearing() * Math.PI) / 180; reflMat.uniforms.uToCam.value.set(-Math.sin(b), Math.cos(b)); };

  // ---- splashes: little rings spreading on the ground round the player, each at a new spot every cycle
  const SPL = 260, splSeeds = new Float32Array(SPL); for (let i = 0; i < SPL; i++) splSeeds[i] = Math.random();
  const splGeo = new THREE.PlaneGeometry(1, 1); splGeo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(splSeeds, 1));
  const splMat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uCenter: { value: new THREE.Vector2() }, uCol: { value: new THREE.Color(0xdfe8f0) } },
    vertexShader: TERR_GLSL + `uniform float uTime; uniform vec2 uCenter; attribute float aSeed; varying vec2 vUv; varying float vPh;
      float h(float x) { return fract(sin(x * 12.9898) * 43758.5453); }
      void main() {
        float k = uTime * 1.7 + aSeed * 7.0, cyc = floor(k); vPh = fract(k); vUv = uv;
        vec2 off = (vec2(h(aSeed * 3.1 + cyc * 1.37), h(aSeed * 7.9 + cyc * 2.11)) - 0.5) * 36.0;
        float s = 0.06 + vPh * 0.34;
        vec3 p = vec3(uCenter.x + off.x + position.x * s * 2.0, 0.18, uCenter.y + off.y - position.y * s * 2.0);
        gl_Position = projectionMatrix * viewMatrix * terrLift(modelMatrix * vec4(p, 1.0));
      }`,
    fragmentShader: `uniform vec3 uCol; varying vec2 vUv; varying float vPh;
      void main() { float r = length(vUv - 0.5) * 2.0; float a = (1.0 - smoothstep(0.0, 0.2, abs(r - 0.8))) * (1.0 - vPh) * 0.75; if (a < 0.01) discard; gl_FragColor = vec4(uCol, a); }`,
    transparent: true, depthWrite: false,
  });
  const splashes = new THREE.InstancedMesh(splGeo, splMat, SPL); splashes.frustumCulled = false; splashes.renderOrder = 6; splashes.visible = false; root.add(splashes);

  function setRain(on) {
    raining = on; rain.visible = on; setSurfacesWet(on);
    streetMesh.material.color.copy(on ? wetTint : dryTint);                 // darker, wet-looking roads and pavements
    rainMat.color.set(isNight ? 0x8d9bb0 : 0xc6d3df);
    puddles.visible = on; splashes.visible = on; lampRefl.visible = on && isNight;
    puddleMat.uniforms.uSky.value.set(isNight ? 0x27313d : 0xaab6c2); puddleMat.uniforms.uDeep.value.set(isNight ? 0x0d1116 : 0x4a5560);
    splMat.uniforms.uCol.value.set(isNight ? 0x9fb0c4 : 0xdfe8f0);
    for (const p of peds) giveUmbrella(p);
    for (const list of waiting.values()) for (const p of list) giveUmbrella(p);
    if (playerUmb) playerUmb.visible = false;
    map.triggerRepaint();
  }
  function stepRain(dt) {
    if (!raining) return;
    const t = (puddleMat.uniforms.uTime.value += dt); reflMat.uniforms.uTime.value = t; splMat.uniforms.uTime.value = t;
    { const [cx, cy] = player(); splMat.uniforms.uCenter.value.set(cx, -cy); }
    splashes.visible = map.getZoom() > 16.2;
    // the player opens an umbrella when walking in the rain
    const av = explore.getAvatar?.();
    if (av && !playerUmb) { playerUmb = makeUmbrella(0x2f6f6a); av.add(playerUmb); }
    if (playerUmb) playerUmb.visible = explore.state.mode === 'walk' || explore.state.mode === 'wait';
    rain.visible = map.getZoom() > 15.3;
    if (!rain.visible) return;
    // the rain box grows with the view: close round the player on foot, wide enough to fill the screen from a
    // bus or the map camera (same number of streaks, so the density on screen stays about the same)
    const [px, py] = player(), k = Math.min(14, Math.max(1, Math.pow(2, 21.6 - map.getZoom())));
    rain.position.set(px, 0, -py); rain.scale.set(k, k, k);
    const sx = 0.18, sz = 0.1, len = 1.2;                                    // a little slant in the wind
    for (let i = 0; i < RAIN.n; i++) {
      let y = rainSeed[i * 3 + 1] - RAIN.fall * dt; if (y < 0) y += RAIN.h; rainSeed[i * 3 + 1] = y;
      const x = rainSeed[i * 3], z = rainSeed[i * 3 + 2], o = i * 6;
      rainPos[o] = x; rainPos[o + 1] = y; rainPos[o + 2] = z;
      rainPos[o + 3] = x - sx * len; rainPos[o + 4] = y - len; rainPos[o + 5] = z - sz * len;
    }
    rainGeo.attributes.position.needsUpdate = true;
    map.triggerRepaint();
  }

  // distance culling: instanced chunks far from the camera focus (or the player) are not drawn
  const LOD_R = { trees: 700, shrubs: 220, ground: 150, furniture: 260, parked: 260 };
  let lodTick = 0;
  function lodPass() {
    if (!lodList || lodTick % 600 === 0) { lodList = []; scene.traverse((o) => { if (o.isInstancedMesh && o.userData.lod && LOD_R[o.userData.lod]) lodList.push(o); }); }
    const [px, py] = player(), z = map.getZoom();
    const wide = Math.max(1, Math.pow(2, 16.5 - z));       // zoomed out: the view spans more ground
    for (const o of lodList) {
      const R = LOD_R[o.userData.lod] * (o.userData.lod === 'trees' ? wide : 1) + (o.userData.r || 0);
      o.visible = Math.hypot(o.userData.cx - px, o.userData.cy - py) < R;
    }
  }
  // adaptive quality: if frames stay slow for a few seconds, draw less (shorter distances, fewer people and cars)
  let slow = 0, quality = 1;
  function adapt(dt) {
    if (document.hidden) return;
    slow = dt > 0.045 ? slow + dt : Math.max(0, slow - dt * 0.5);
    if (slow > 3 && quality > 0.4) {
      quality *= 0.7; slow = 0;
      for (const k of Object.keys(LOD_R)) LOD_R[k] = Math.max(80, LOD_R[k] * 0.7);
      MAX.cars = Math.max(12, Math.round(MAX.cars * 0.7)); MAX.peds = Math.max(10, Math.round(MAX.peds * 0.7));
      lodList = null; console.info('world quality', quality.toFixed(2));
    }
  }
  // how busy campus is at this hour (KL time): rush hours at 8 and 17, quiet at night, quieter at weekends
  const BUSY = [0.12, 0.1, 0.08, 0.08, 0.1, 0.15, 0.35, 0.75, 1, 0.85, 0.7, 0.72, 0.85, 0.8, 0.7, 0.72, 0.85, 1, 0.9, 0.65, 0.5, 0.4, 0.3, 0.18];
  const klTime = () => { const d = new Date(Date.now() + 8 * 3600e3); return { h: d.getUTCHours() + d.getUTCMinutes() / 60, day: d.getUTCDay() }; };
  const busy = () => { const { h, day } = klTime(), i = Math.floor(h), f = h - i; const v = BUSY[i] * (1 - f) + BUSY[(i + 1) % 24] * f; return v * (day === 0 || day === 6 ? 0.6 : 1); };
  // people waiting at stops: more when a bus or shuttle is due, nobody just after one has left
  const waiting = new Map();                     // stop key -> [{ o, mix }]
  let stopTick = 0;
  function dueIn(bs) {                           // seconds until the next bus or shuttle at this stop (null: none)
    let best = null;
    for (const { r, st } of bs.serves) {
      let w = r.nextWait ? r.nextWait(st.s) : null;
      if (w == null && !r.schedule) {
        for (const v of explore.vehicles?.values?.() || []) {
          if (v.route !== r.id || v.sched) continue;
          let gap = st.s - v.s; if (r.path.loop) gap = ((gap % r.path.L) + r.path.L) % r.path.L;
          if (gap >= 0) { const e = gap / Math.max(v.v || 0, 5); if (w == null || e < w) w = e; }
        }
        if (w == null && r.headway) w = (r.headway * 60) / 2;
      }
      if (w != null && (best == null || w < best)) best = w;
    }
    return best;
  }
  function stepStops() {
    const [px, py] = player(), b = busy();
    for (const bs of busStops) {
      const near = Math.hypot(bs.x - px, bs.y - py) < 230;
      let list = waiting.get(bs.key) || [];
      let want = 0;
      if (near) {
        const w = dueIn(bs);
        const bus = [...(explore.vehicles?.values?.() || [])].some((v) => v.x != null && Math.hypot(v.x - bs.x, v.y - bs.y) < 14 && (v.v || 0) < 3);
        bs.left = bus ? 40 : Math.max(0, (bs.left || 0) - 2);               // just boarded: the stop stays empty a while
        const urgency = w == null ? 0.1 : Math.max(0, 1 - w / 900);
        want = bs.left > 0 ? 0 : Math.round(b * (0.5 + 4 * urgency));
      }
      while (list.length > want) { const q = list.pop(); root.remove(q.o); const i = mixers.indexOf(q.mix); if (i >= 0) mixers.splice(i, 1); }
      while (list.length < want && list.length < 6) {
        const p = spawnPerson(['ped1', 'ped2', 'ped3', 'ped4', 'ped5', 'ped6'][Math.floor(rnd() * 6)]); if (!p) break;
        const a = (rnd() - 0.5) * 4.5, c = 0.6 + rnd() * 1.3;               // along the shelter, a step back from the kerb
        p.o.position.set(bs.x + bs.tx * a - bs.sx * (c - 1.2), 0.16, -(bs.y + bs.ty * a - bs.sy * (c - 1.2)));
        p.o.rotation.y = Math.atan2(-bs.sx, bs.sy) + Math.PI + (rnd() - 0.5) * 0.8;   // facing the road, a little turned
        p.acts.Idle?.play(); p.acts.Idle && (p.acts.Idle.time = rnd() * 3);
        addBlob(p.o, 1.0, 1.0, 0.02); if (raining) giveUmbrella(p);
        root.add(p.o); mixers.push(p.mix); list.push(p);
      }
      waiting.set(bs.key, list);
    }
  }
  // people sitting on benches and small groups standing about on the footpaths, near the player only
  const benches = (three.benches || []).filter(([x, y]) => inZone(x, y));
  const hash = (x, y) => { const v = Math.sin(x * 12.9898 + y * 78.233) * 43758.5453; return v - Math.floor(v); };
  const sitting = new Map(), groups = new Map();
  const dropAll = (list) => { for (const q of list) { root.remove(q.o); const i = mixers.indexOf(q.mix); if (i >= 0) mixers.splice(i, 1); } };
  const PEDS = ['ped1', 'ped2', 'ped3', 'ped4', 'ped5', 'ped6'];
  function stepIdlers() {
    const [px, py] = player(), b = busy();
    for (const [x, y, rot] of benches) {
      const key = x.toFixed(1) + ',' + y.toFixed(1), near = Math.hypot(x - px, y - py) < 140;
      const h = hash(x, y), want = near && !raining ? (h < 0.3 * b ? 1 : 0) + (h < 0.09 * b ? 1 : 0) : 0;
      const list = sitting.get(key) || [];
      if (list.length > want) { dropAll(list.splice(want)); }
      while (list.length < want) {
        const r = makeRider('sit'); if (!r) break;
        const g = new THREE.Group(), side = list.length ? 0.55 : -0.25 + (h * 7 % 1) * 0.2, fx = Math.cos(rot), fy = Math.sin(rot);   // along the bench
        g.add(r.o); g.position.set(x + fx * side, 0, -(y + fy * side));
        g.rotation.y = rot + Math.PI;                                // facing the path
        r.o.position.z = 0.05;
        root.add(g); list.push({ o: g, mix: null });
      }
      if (list.length) sitting.set(key, list); else sitting.delete(key);
    }
    // groups: a few fixed spots by the footpaths, seeded from the walk graph so they stay put between visits
    const want = Math.round(5 * b);
    for (const [key, gp] of groups) if (Math.hypot(gp.x - px, gp.y - py) > 150 || groups.size > want) { dropAll(gp.list); groups.delete(key); }
    for (let tries = 0; tries < 12 && groups.size < want; tries++) {
      const a = randomNodeNear(walkG, px, py, 30, 130, () => true); if (a == null) break;
      const ax = walkG.x[a], ay = walkG.y[a], k = 'g' + a; if (groups.has(k) || hash(ax, ay) > 0.45) continue;
      const cx = ax + 2.2 * Math.cos(hash(ay, ax) * 6.28), cy = ay + 2.2 * Math.sin(hash(ay, ax) * 6.28);
      if (explore.blocked?.(cx, cy) || nearestRoad(cx, cy, 3)) continue;
      const n = 2 + (hash(ax + 1, ay) < 0.4 ? 1 : 0), list = [];
      for (let j = 0; j < n; j++) {
        const pp = spawnPerson(PEDS[Math.floor(hash(ax + j, ay - j) * 6)]); if (!pp) break;
        const ang = (j / n) * Math.PI * 2 + hash(ax, ay + j), r0 = 0.55;
        const x = cx + Math.cos(ang) * r0, y = cy + Math.sin(ang) * r0;
        pp.o.position.set(x, 0, -y); pp.o.rotation.y = Math.atan2(cx - x, -(cy - y)) + (hash(j, ax) - 0.5) * 0.5;   // turned to the middle
        const act = pp.acts.Idle; act?.play(); if (act) { act.time = hash(ax * j, ay) * 3; act.timeScale = 0.8 + hash(j, ay) * 0.4; }
        addBlob(pp.o, 1.0, 1.0, 0.02); if (raining) giveUmbrella(pp);
        root.add(pp.o); mixers.push(pp.mix); list.push(pp);
      }
      groups.set(k, { x: cx, y: cy, list });
    }
  }
  let idleTick = 0;
  let poolTick = 0;
  explore.onFrame = (dt) => {
    adapt(dt);
    if (isNight) { const mine = explore.getCar?.(); if (mine && !mine.userData.lights) { addHeadlights(mine, 'hatch'); mine.userData.lights.visible = true; } }
    stepLantern(dt); stepRain(dt);
    for (const o of [explore.getAvatar?.(), explore.getCar?.()]) if (o && !o.userData.blob) o.userData.blob = addBlob(o, ...(o === explore.getCar?.() ? blobFor('hatch') : [1.0, 1.0]), 0.03);
    if (lodTick++ % 10 === 0) lodPass();
    const z = map.getZoom();
    const visible = z >= 14.3;
    root.visible = visible;
    simOn = visible && (explore.state.mode || z >= 16);
    for (let i = 0; i < cars.length; i++) cars[i].obj.visible = simOn;   // no temporary arrays every frame
    for (let i = 0; i < peds.length; i++) peds[i].o.visible = simOn;
    if (!simOn) return;
    clock += dt;
    for (const m of mixers) m.update(dt);
    stepCars(dt); stepPeds(dt); stepGates(dt); stepPrompt(dt);
    if (poolTick++ % 30 === 0) {
      cull();
      const b = busy(), wantCars = Math.max(4, Math.round(MAX.cars * b)), wantPeds = Math.max(3, Math.round(MAX.peds * b));
      while (cars.length < wantCars) { const n = cars.length; spawnCar(); if (cars.length === n) break; }
      while (peds.length < wantPeds) { const n = peds.length; spawnPed(); if (peds.length === n) break; }
      // quieter hour: let the extra traffic go when it is out of sight
      const [px, py] = player();
      for (const [list, want, far] of [[cars, wantCars, 160], [peds, wantPeds, 90]]) if (list.length > want + 1) {
        const i = list.findIndex((o) => Math.hypot(o.x - px, o.y - py) > far); if (i >= 0) list[i].dead = true;
      }
    }
    if (stopTick++ % 120 === 0) stepStops();
    if (idleTick++ % 120 === 60) stepIdlers();
    map.triggerRepaint();
  };
  return { setNight, setRain, cars, peds, parked, busy, waiting, signs, counts: { calming: calming.length, words, signs: signs.length, entrances: ent.length, benches: benches.length, plates: plateCount, gates: gateArms.length, stalls, poles: poles.length, zebras, junctions: junctions.length, parked: parked.length, furniture: Object.fromEntries(Object.entries(placements).map(([k, v]) => [k, v.length])) } };
}
