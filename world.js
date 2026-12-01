// The game world around UM: 3D streets (asphalt, kerbs, lane markings, zebra crossings), street furniture,
// covered walkways, fences, drains, parked cars, NPC traffic (driving on the left) and pedestrians,
// plus GTA-style "F" to get into and out of cars.
// Street positions come from OpenStreetMap (campus.json roads, streets.json details); models from Polyfork
// (CC BY 4.0, loaded from Polyfork's CDN). Local coordinates: campus metres; three.js = (east, up, -north).
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const CDN = 'https://polyfork.dev/cdn/';
export const WORLD_MODELS = {
  hatch: { slug: 'compact-hatchback-386417', name: 'Compact Hatchback' },
  taxi: { slug: 'city-taxi-eefa91', name: 'City Taxi' },
  suv: { slug: 'family-crossover-suv-42027f', name: 'Family Crossover SUV' },
  mpv: { slug: 'family-minivan-924de0', name: 'Family Minivan' },
  pickup: { slug: 'pickup-truck-a34bf2', name: 'Pickup Truck' },
  van: { slug: 'boxy-delivery-van-a3ceae', name: 'Boxy Delivery Van' },
  moped: { slug: 'delivery-moped-1aa2ce', name: 'Delivery Moped' },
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
};
const CAR_MIX = [['hatch', 34], ['suv', 16], ['mpv', 14], ['taxi', 6], ['pickup', 8], ['van', 5]];
// Malaysian car colours: mostly white and silver
const CAR_COLOURS = [['#f4f4f2', 30], ['#c9ccd0', 24], ['#8c9196', 10], ['#2b2d31', 12], ['#b8322c', 8], ['#2f5f9a', 6], ['#e8dcc0', 5], ['#6f7d5a', 2], ['#7a2a3a', 3]];
const MAJOR = new Set(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'motorway_link', 'trunk_link', 'primary_link', 'secondary_link', 'tertiary_link']);
const SIDEWALK = new Set(['primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'primary_link', 'secondary_link', 'tertiary_link', 'living_street']);
const FOOT = new Set(['footway', 'path', 'pedestrian', 'steps', 'corridor', 'track', 'cycleway']);
const COL = { asphalt: '#73767c', asphaltMinor: '#7e8186', walk: '#cdc4b4', kerbW: '#f2f0ea', kerbB: '#2b2b2b', kerb: '#b9b3a6', mark: '#f4f2ea', yellow: '#e8c23a',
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
  for (let v = 0; v < c.count; v++) if (light[v]) { const l = (c.getX(v) + c.getY(v) + c.getZ(v)) / 3; c.setXYZ(v, col.r * Math.min(1, l * 1.25), col.g * Math.min(1, l * 1.25), col.b * Math.min(1, l * 1.25)); }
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
  const lit = new THREE.MeshLambertMaterial({ vertexColors: true });

  // detail zone: the campus plus a ring around it
  let zx0 = Infinity, zy0 = Infinity, zx1 = -Infinity, zy1 = -Infinity;
  for (const f of D.campus) for (let i = 0; i < f.length; i += 2) { zx0 = Math.min(zx0, f[i]); zx1 = Math.max(zx1, f[i]); zy0 = Math.min(zy0, f[i + 1]); zy1 = Math.max(zy1, f[i + 1]); }
  const M = 300; zx0 -= M; zy0 -= M; zx1 += M; zy1 += M;
  const inZone = (x, y) => x > zx0 && x < zx1 && y > zy0 && y < zy1;
  const inCampus = (x, y) => D.campus.some((f) => pip(x, y, f));
  const roads = D.roads.filter((r) => { for (let i = 0; i < r.p.length; i += 3) if (inZone(r.p[i], r.p[i + 1])) return true; return false; });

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
      if (major) for (const s of [1, -1]) band(pts, nrm, s * (hw - 0.45), s * (hw - 0.3), 0.085, r.k.startsWith('motorway') || r.k.startsWith('trunk') ? COL.yellow : COL.mark, centre);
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
  const streetMesh = S.mesh({ polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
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
        g.scene.traverse((o) => { if (o.isMesh) { const m = o.material; o.material = new THREE.MeshLambertMaterial({ color: m.color, map: m.map, vertexColors: m.vertexColors }); o.frustumCulled = false; } });
        people[k] = g;
      } else statics[k] = await loadStatic(loader, WORLD_MODELS[k].slug);
    } catch (err) { console.warn('world model', k, err); }
    onStatus?.(`3D street models ${++loaded}/${keys.length}`);
  }));
  const light = {}; for (const k of ['hatch', 'taxi', 'suv', 'mpv', 'pickup', 'van', 'moped']) if (statics[k]) light[k] = paintable(statics[k].geo);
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
  const guards = [];
  for (const [x, y, k] of streets.gates) {
    if (!inZone(x, y) || k !== 'lift_gate') continue;
    const n = nearestRoad(x, y, 6, (r) => !FOOT.has(r.k)); if (!n) continue;
    put('barrier', n.px, n.py, yawAlong(-n.uy, n.ux));
    if (inCampus(x, y) && guards.length < 14) guards.push([n.px - n.uy * (n.r.w / 2 + 1.5), n.py + n.ux * (n.r.w / 2 + 1.5), yawTo(n.uy, -n.ux)]);
  }
  for (const [x, y] of streets.bollards) if (inZone(x, y)) put('bollard', x, y, 0);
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
  const parked = [];            // { x, y, h, k, hex, mesh, idx }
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
        if (!pip(x, y, f) || explore.blocked?.(x, y) || rnd() > (moto ? 0.55 : 0.72)) continue;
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
    }
    lodList = null;
    for (const c of parked) if (!c.gone) { const g = Math.floor(c.x / 20) + ',' + Math.floor(c.y / 20); if (!pgrid.has(g)) pgrid.set(g, []); pgrid.get(g).push(c); }
  }
  buildParked();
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
  for (const [x, y, rot] of guards) { const p = spawnPerson('guard'); if (!p) continue; p.o.position.set(x, 0, -y); p.o.rotation.y = rot; p.acts.Idle?.play(); root.add(p.o); mixers.push(p.mix); }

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
  function nextEdge(g, at, from, footOnly) {
    const opts = g.adj[at].filter((e) => e[0] !== from && edgeOk(e, footOnly));
    const list = opts.length ? opts : g.adj[at].filter((e) => edgeOk(e, footOnly));
    return list.length ? list[Math.floor(rnd() * list.length)] : null;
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
    cars.push({ a, e, t: 0, v: 4 + rnd() * 4, obj, k, hex, moto, h: 0, x: drive.x[a], y: drive.y[a], stuck: 0 });
  }
  function spawnPed() {
    const [px, py] = player();
    const a = randomNodeNear(walkG, px, py, 30, 260, (i) => walkG.adj[i].some((e) => edgeOk(e, true)));
    if (a == null) return;
    const e = nextEdge(walkG, a, -1, true); if (!e) return;
    const p = spawnPerson(['ped1', 'ped2', 'ped3', 'ped4', 'ped5', 'ped6'][Math.floor(rnd() * 6)]); if (!p) return;
    root.add(p.o); p.acts.Walk?.play(); p.acts.Walk && (p.acts.Walk.time = rnd() * 2);
    peds.push({ a, e, t: 0, v: 1.1 + rnd() * 0.5, off: (rnd() - 0.5) * 1.6, ...p, h: 0, x: walkG.x[a], y: walkG.y[a] });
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
      p.mix.update(dt);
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
  addEventListener('keydown', async (e) => {
    if (e.key.toLowerCase() !== 'f' || e.target.closest?.('input') || !explore.state.mode) return;
    const st = explore.state;
    if (st.mode === 'walk') {
      const hit = nearestCar(st.x, st.y, 4.5);
      if (!hit || hit.c.moto || hit.c.k === 'moped') { explore.setHud('No car close enough — walk up to a car and press F.'); return; }
      const c = hit.c;
      if (hit.npc) { root.remove(c.obj); cars.splice(cars.indexOf(c), 1); } else { c.gone = true; buildParked(); }
      myCar = { k: c.k, hex: c.hex };
      await explore.enter('drive', null, { at: { x: c.x, y: c.y, h: c.h, v: 0 }, colour: c.hex });
      explore.setHud('You took the car. W / S drive · A D steer · Space brake · <b>F</b> to get out.');
    } else if (st.mode === 'drive' && Math.abs(st.v) < 3) {
      const c = { x: st.x, y: st.y, h: st.h, k: myCar?.k || 'hatch', hex: myCar?.hex || '#c9ccd0' };
      parked.push(c); buildParked();
      const side = 2.4, x = st.x + Math.cos(st.h) * side, y = st.y - Math.sin(st.h) * side; // driver's door is on the right
      await explore.enter('walk', null, { at: { x, y, h: st.h } });
      explore.setHud('You parked the car. Walk up to any car and press <b>F</b> to drive it.');
    }
  });
  // the player can't drive or walk through cars
  explore.obstacle = (x, y, isCar) => {
    const r = isCar ? 2.0 : 1.0;
    for (const c of cars) if (Math.hypot(c.x - x, c.y - y) < r) return true;
    for (const c of pgrid.get(Math.floor(x / 20) + ',' + Math.floor(y / 20)) || []) if (!c.gone && Math.hypot(c.x - x, c.y - y) < r) return true;
    return false;
  };

  // ---------------------------------------------------------------- frame loop (driven by explore.js)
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
    uniforms: { map: { value: haloTex }, color: { value: new THREE.Color(0xffd9a8) }, opacity: { value: 0.55 },
      uRight: { value: new THREE.Vector3(1, 0, 0) }, uUp: { value: new THREE.Vector3(0, 1, 0) } },
    vertexShader: `uniform vec3 uRight; uniform vec3 uUp; varying vec2 vUv;
      void main() {
        vUv = uv;
        vec3 c = (instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
        float s = length(instanceMatrix[0].xyz);
        vec3 p = c + (uRight * position.x + uUp * position.y) * s;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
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
    isNight = on; night.visible = on;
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
  let poolTick = 0;
  explore.onFrame = (dt) => {
    adapt(dt);
    if (isNight) { const mine = explore.getCar?.(); if (mine && !mine.userData.lights) { addHeadlights(mine, 'hatch'); mine.userData.lights.visible = true; } }
    stepLantern(dt);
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
    stepCars(dt); stepPeds(dt);
    if (poolTick++ % 30 === 0) { cull(); while (cars.length < MAX.cars) { const n = cars.length; spawnCar(); if (cars.length === n) break; } while (peds.length < MAX.peds) { const n = peds.length; spawnPed(); if (peds.length === n) break; } }
    map.triggerRepaint();
  };
  return { setNight, cars, peds, parked, counts: { zebras, junctions: junctions.length, parked: parked.length, furniture: Object.fromEntries(Object.entries(placements).map(([k, v]) => [k, v.length])) } };
}
