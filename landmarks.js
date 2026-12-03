// Hand-built landmark models, drawn from photographs (sources in LANDMARK_SOURCES) on top of the
// OpenStreetMap footprints. Coordinates: campus metres, x = east, y = north; three.js gets (x, height, -y).
// Each landmark replaces the plain extrusion(s) of the OSM buildings listed in `replaces`.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export const LANDMARK_SOURCES = {
  dtc: [
    { label: 'Front, porte-cochère and brise-soleil (CC BY-SA 4.0, *angys*)', url: 'https://commons.wikimedia.org/wiki/File:Dewan_Tunku_Canselor_UM_2021_01.jpg' },
    { label: 'North side, fins and rounded block (CC BY-SA 4.0, *angys*)', url: 'https://commons.wikimedia.org/wiki/File:Dewan_Tunku_Canselor_UM_2021_05.jpg' },
    { label: 'Side with stair tower (CC0, Wiki Farazi)', url: 'https://commons.wikimedia.org/wiki/File:Dewan_Tunku_Canselor_UM,_Kuala_Lumpur_20251219_142448.jpg' },
  ],
  library: [{ label: 'South and east faces (CC BY-SA 4.0)', url: 'https://commons.wikimedia.org/wiki/File:University_of_Malaya_Library_Building.jpg' }],
  masjid: [{ label: 'Front with the main dome (photo supplied by the project author)', url: '' }],
  museum: [{ label: 'Street front (photo supplied by the project author)', url: '' }],
  zaba: [{ label: 'Tower and entrance (photo supplied by the project author)', url: '' }],
  eng: [{ label: 'Corner entrance (CC BY-SA 4.0)', url: 'https://commons.wikimedia.org/wiki/File:Menara_Kejuruteraan_UM_2022.jpg' }],
};

const COL = {
  concrete: '#bdb7ab', concreteDark: '#a59f93', concreteLight: '#cdc8bd', glass: '#56707a', glassLight: '#7f9aa2',
  white: '#f2eee5', mosqueWhite: '#e9e9e3', gold: '#d6a23a', slate: '#3d4349', archGreen: '#2f7a64', beige: '#d8c3a2', beigeDark: '#c6ae8a',
  rust: '#9c5638', steelBlue: '#3c5f88', zabaWhite: '#eeeeea', maroon: '#8a3a3c', red: '#ad463f', ochre: '#e1ad4c', roof: '#d6d0c4',
};

// ----------------------------------------------------------------------------- kit
class Kit {
  constructor() { this.parts = {}; }
  add(geo, color) { (this.parts[color] ||= []).push(geo); }
  // vertical prism on a polygon ring [[x,y],...] from z0 to z1
  prism(ring, z0, z1, color) {
    const pts = ring.map(([x, y]) => new THREE.Vector2(x, y));
    if (pts.length > 2 && pts[0].equals(pts[pts.length - 1])) pts.pop();
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: z1 - z0, bevelEnabled: false });
    g.rotateX(-Math.PI / 2); g.translate(0, z0, 0); g.deleteAttribute('uv');
    this.add(g, color);
  }
  // an oriented box: centre (x, y), along-direction (ux, uy), size along / out / up, base z
  box(x, y, ux, uy, along, out, z0, z1, color) {
    const g = new THREE.BoxGeometry(along, z1 - z0, out);
    g.rotateY(Math.atan2(uy, ux)); // box x-axis -> (ux, -uy) in three (z = -north)
    g.translate(x, (z0 + z1) / 2, -y);
    g.deleteAttribute('uv');
    this.add(g, color);
  }
  cylinder(x, y, r, z0, z1, color, seg = 24) {
    const g = new THREE.CylinderGeometry(r, r, z1 - z0, seg);
    g.translate(x, (z0 + z1) / 2, -y); g.deleteAttribute('uv');
    this.add(g, color);
  }
  pyramid(x, y, w, d, z0, h, angle, color) {
    const g = new THREE.ConeGeometry(Math.SQRT1_2 * Math.max(w, d), h, 4);
    g.rotateY(Math.PI / 4 + angle); g.scale(w / Math.max(w, d), 1, d / Math.max(w, d));
    g.translate(x, z0 + h / 2, -y); g.deleteAttribute('uv');
    this.add(g, color);
  }
  // flat semicircle on a facade (for arched window heads)
  arch(x, y, ux, uy, r, z, color) {
    const g = new THREE.CircleGeometry(r, 10, 0, Math.PI);
    g.rotateY(Math.atan2(uy, ux)); g.translate(x, z, -y); g.deleteAttribute('uv');
    this.add(g, color);
  }
  // onion dome on a drum: radius r, height h, base z0
  onion(x, y, r, h, z0, color) {
    const prof = [[0.92, 0], [1.08, 0.14], [1.14, 0.3], [1.06, 0.48], [0.78, 0.66], [0.4, 0.82], [0.12, 0.95], [0.02, 1]].map(([a, b]) => new THREE.Vector2(a * r, b * h));
    const g = new THREE.LatheGeometry(prof, 16);
    g.translate(x, z0, -y); g.deleteAttribute('uv');
    this.add(g, color);
  }
  // a flat 2D shape (u along the wall, v up) stuck on a facade at (x, y), facing outward normal n
  onFacade(shape, x, y, u, n, z0, out, color) {
    const g = new THREE.ShapeGeometry(shape, 6);
    const m = new THREE.Matrix4().makeBasis(new THREE.Vector3(u[0], 0, -u[1]), new THREE.Vector3(0, 1, 0), new THREE.Vector3(n[0], 0, -n[1]));
    m.setPosition(x + n[0] * out, z0, -(y + n[1] * out));
    g.applyMatrix4(m); g.deleteAttribute('uv');
    this.add(g, color);
  }
  build() {
    const group = new THREE.Group(), edges = [];
    for (const [color, geos] of Object.entries(this.parts)) {
      const g = mergeGeometries(geos.map((x) => (x.index ? x.toNonIndexed() : x)));
      group.add(new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color, side: THREE.DoubleSide })));
      edges.push(new THREE.EdgesGeometry(g, 28));
    }
    group.add(new THREE.LineSegments(mergeGeometries(edges), new THREE.LineBasicMaterial({ color: 0x5c5047, transparent: true, opacity: 0.55 })));
    return group;
  }
}

// ring helpers
const ringOf = (f) => { const r = []; for (let i = 0; i < f.length; i += 2) r.push([f[i], f[i + 1]]); if (r.length > 1 && r[0][0] === r.at(-1)[0] && r[0][1] === r.at(-1)[1]) r.pop(); return r; };
const area = (r) => r.reduce((s, p, i) => { const q = r[(i + 1) % r.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
// edges with unit direction u and outward normal n
function edgesOf(r, minLen = 2) {
  const ccw = area(r) > 0, out = [];
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy);
    if (L < minLen) continue;
    const u = [dx / L, dy / L], n = ccw ? [u[1], -u[0]] : [-u[1], u[0]];
    out.push({ a, b, u, n, L });
  }
  return out;
}
// offset a ring outward by d (negative = inward), mitred, clamped at sharp corners
function offset(r, d) {
  const ccw = area(r) > 0, N = r.length, res = [];
  for (let i = 0; i < N; i++) {
    const p = r[(i - 1 + N) % N], c = r[i], q = r[(i + 1) % N];
    const n1 = norm(ccw ? [c[1] - p[1], -(c[0] - p[0])] : [-(c[1] - p[1]), c[0] - p[0]]);
    const n2 = norm(ccw ? [q[1] - c[1], -(q[0] - c[0])] : [-(q[1] - c[1]), q[0] - c[0]]);
    let m = norm([n1[0] + n2[0], n1[1] + n2[1]]);
    const cos = Math.max(m[0] * n1[0] + m[1] * n1[1], 0.35);
    res.push([c[0] + m[0] * d / cos, c[1] + m[1] * d / cos]);
  }
  return res;
}
function norm(v) { const L = Math.hypot(v[0], v[1]) || 1; return [v[0] / L, v[1] / L]; }
// points every `pitch` metres along an edge, skipping `margin` at both ends
function along(e, pitch, margin = 0) {
  const n = Math.floor((e.L - 2 * margin) / pitch), pts = [];
  if (n < 1) return pts;
  const start = (e.L - n * pitch) / 2 + pitch / 2;
  for (let k = 0; k < n; k++) { const t = start + k * pitch; pts.push([e.a[0] + e.u[0] * t, e.a[1] + e.u[1] * t]); }
  return pts;
}
// which way a facade faces, relative to a building axis angle (radians from east)
function facing(e, axis) {
  const a = Math.atan2(e.n[1], e.n[0]) - axis;
  const c = Math.cos(a), s = Math.sin(a);
  return Math.abs(c) > Math.abs(s) ? (c > 0 ? 'E' : 'W') : (s > 0 ? 'N' : 'S');
}

// ----------------------------------------------------------------------------- Dewan Tunku Canselor
// Fair-faced concrete hall (Kington Loo). From the photographs: glazed ground floor set back under a cantilevered
// first-floor ledge; upper hall walls with deep vertical fins and slit windows on the long sides and an
// egg-crate brise-soleil on the entrance front; a thick overhanging fascia; round stair drums on the long sides;
// a taller rounded block behind; a low porte-cochère with a pyramid skylight at the entrance.
// Heights are read off the photographs against doors, lamp posts and storeys (illustrative, ±2 m).
function dewanTunkuCanselor(D, byId) {
  const k = new Kit();
  const main = byId('way/278144675');
  const R = ringOf(main.f), axis = 0;
  const LEDGE = 5.2, BODY = 11.2, TOP = 15.6;
  k.prism(offset(R, -3.2), 0, LEDGE, COL.glass);                 // recessed glazed ground floor
  k.prism(offset(R, 0.6), LEDGE, LEDGE + 0.9, COL.concrete);     // cantilevered first-floor ledge
  k.prism(offset(R, -0.8), LEDGE + 0.9, BODY, COL.concreteDark);  // hall walls
  k.prism(offset(R, 1.0), BODY, BODY + 0.6, COL.concreteDark);   // underside step of the fascia
  k.prism(offset(R, 1.8), BODY + 0.6, TOP, COL.concrete);        // fascia
  k.prism(offset(R, 1.2), TOP, TOP + 0.25, COL.roof);            // roof
  for (const e of edgesOf(offset(R, -0.8), 4)) {
    const f = facing(e, axis), o = (d) => [e.n[0] * d, e.n[1] * d];
    if (f === 'N' || f === 'S') {
      for (const [x, y] of along(e, 3.4, 1)) {                   // deep fins with slit windows between
        const [ox, oy] = o(0.6);
        k.box(x + ox, y + oy, e.u[0], e.u[1], 0.7, 1.2, LEDGE + 0.9, BODY, COL.concrete);
      }
      for (const [x, y] of along(e, 3.4, 2.7)) {
        const [ox, oy] = o(0.05), dx = e.u[0] * 1.7, dy = e.u[1] * 1.7;
        k.box(x + dx + ox, y + dy + oy, e.u[0], e.u[1], 0.6, 0.1, LEDGE + 2.2, BODY - 0.6, COL.glass);
      }
    } else {
      for (const [x, y] of along(e, 1.9, 0.5)) {                 // egg-crate brise-soleil
        const [ox, oy] = o(0.45);
        k.box(x + ox, y + oy, e.u[0], e.u[1], 0.22, 0.9, LEDGE + 0.9, BODY, COL.concreteLight);
      }
      const [ox, oy] = o(0.45), mx = (e.a[0] + e.b[0]) / 2, my = (e.a[1] + e.b[1]) / 2;
      for (let z = LEDGE + 0.9 + 1.05; z < BODY - 0.2; z += 1.05) k.box(mx + ox, my + oy, e.u[0], e.u[1], e.L - 1, 0.9, z, z + 0.18, COL.concreteLight);
    }
  }
  // round stair drums (OSM ways 1126653833/-834) and the taller rounded block behind (1009961414)
  for (const id of ['way/1126653833', 'way/1126653834']) {
    const b = byId(id); if (!b) continue;
    const r = ringOf(b.f), xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    const rad = Math.min(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) / 2;
    k.cylinder(b.c[0], b.c[1], rad, 0, 13.2, COL.concreteDark);
    for (let z = 3; z < 13; z += 3.2) k.cylinder(b.c[0], b.c[1], rad + 0.08, z, z + 0.15, COL.concrete);
  }
  const back = byId('way/1009961414');
  if (back) { const r = ringOf(back.f); k.prism(r, 0, 20.5, COL.concreteDark); k.prism(offset(r, 0.4), 19.5, 20.8, COL.concrete); }
  // porte-cochère (1009961418): columns, slab, pyramid skylight
  const porch = byId('way/1009961418');
  if (porch) {
    const r = ringOf(porch.f), xs = r.map((p) => p[0]), ys = r.map((p) => p[1]);
    const cx = porch.c[0], cy = porch.c[1], w = Math.max(...xs) - Math.min(...xs), d = Math.max(...ys) - Math.min(...ys);
    k.prism(offset(r, 0.6), 4.6, 5.5, COL.concrete);
    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) k.box(cx + sx * (w / 2 - 1), cy + sy * (d / 2 - 1), 1, 0, 0.7, 0.7, 0, 4.6, COL.concreteLight);
    k.pyramid(cx, cy, w * 0.55, d * 0.55, 5.5, 2.2, 0, COL.glassLight);
  }
  // side canopies along the long faces (1126653835/-836)
  for (const id of ['way/1126653835', 'way/1126653836']) { const b = byId(id); if (b) k.prism(ringOf(b.f), 4.2, 5.0, COL.concrete); }
  return { group: k.build(), replaces: ['way/278144675', 'way/1009961414', 'way/1009961418', 'way/1126653833', 'way/1126653834', 'way/1126653835', 'way/1126653836'] };
}

// ----------------------------------------------------------------------------- Perpustakaan Utama
// White rendered walls, a maroon fascia band at the roofline, red pilasters, rows of windows with arched
// heads on the top floor (from the street photograph). Height from satellite (21 m).
function mainLibrary(D, byId) {
  const k = new Kit();
  const b = byId('way/263611204'), R = ringOf(b.f), H = Math.max(b.h, 18), FL = 3.9;
  k.prism(R, 0, 1.0, COL.concreteDark);
  k.prism(R, 1.0, H - 1.6, COL.white);
  k.prism(offset(R, 0.35), H - 1.6, H, COL.maroon);
  k.prism(offset(R, 0.1), H, H + 0.2, COL.roof);
  const floors = Math.floor((H - 2.6) / FL);
  for (const e of edgesOf(R, 5)) {
    const o = (d) => [e.n[0] * d, e.n[1] * d];
    for (const [x, y] of along(e, 9, 0.5)) { const [ox, oy] = o(0.25); k.box(x + ox, y + oy, e.u[0], e.u[1], 1.3, 0.5, 1.0, H - 1.6, COL.red); }
    for (const [x, y] of along(e, 3, 1.2)) {
      const [ox, oy] = o(0.06);
      for (let f = 0; f < floors; f++) {
        const z0 = 1.6 + f * FL, top = f === floors - 1;
        k.box(x + ox, y + oy, e.u[0], e.u[1], 1.3, 0.08, z0 + 0.7, z0 + (top ? 2.4 : 2.6), COL.glass);
        if (top) k.arch(x + e.n[0] * 0.1, y + e.n[1] * 0.1, e.u[0], e.u[1], 0.65, z0 + 2.4, COL.glass);
      }
    }
  }
  // with the parts OpenStreetMap maps inside it (wings, stair tower, porch, the covered way's columns), which the Blender model draws too
  const parts = ['way/1234992167', 'way/1234992168', 'way/999459358', 'way/999459359', 'way/1007653251', 'way/1105146274', 'way/1234996346', 'way/1234996347'];
  for (let n = 44; n <= 55; n++) parts.push(`way/12349889${n}`);
  return { group: k.build(), replaces: ['way/263611204', ...parts] };
}

// ----------------------------------------------------------------------------- Menara Kejuruteraan
// Tower of white walls framed by ochre-yellow piers at the corners, rows of windows on every floor,
// ochre columns under a canopy at the ground floor (from the corner-entrance photograph). 9 floors (OSM levels).
function engineeringTower(D, byId) {
  const k = new Kit();
  const b = byId('way/358004268'), R = ringOf(b.f), H = b.h, FL = H / (+b.lv || 9);
  k.prism(offset(R, -2.5), 0, FL, COL.glass);
  k.prism(R, FL, H, COL.white);
  k.prism(offset(R, 0.3), H, H + 0.8, COL.white);
  for (const e of edgesOf(R, 4)) {
    const o = (d) => [e.n[0] * d, e.n[1] * d];
    const pier = Math.min(4, e.L / 4);
    for (const t of e.L >= 8 ? [pier / 2, e.L - pier / 2] : []) {                 // ochre corner piers
      const [ox, oy] = o(0.2), x = e.a[0] + e.u[0] * t + ox, y = e.a[1] + e.u[1] * t + oy;
      k.box(x, y, e.u[0], e.u[1], pier, 0.45, 0, H + 0.8, COL.ochre);
    }
    for (const [x, y] of along(e, 6, pier)) { const [ox, oy] = o(-1.5); k.box(x + ox, y + oy, e.u[0], e.u[1], 0.9, 0.9, 0, FL, COL.ochre); }
    k.box((e.a[0] + e.b[0]) / 2 + e.n[0] * 0.8, (e.a[1] + e.b[1]) / 2 + e.n[1] * 0.8, e.u[0], e.u[1], Math.max(e.L - 2 * pier, 1), 2.6, FL - 0.3, FL, COL.concreteDark);
    for (const [x, y] of along(e, 2.6, pier + 0.3)) {
      const [ox, oy] = o(0.06);
      for (let z = FL + 0.9; z < H - 1; z += FL) k.box(x + ox, y + oy, e.u[0], e.u[1], 1.7, 0.08, z, z + 1.5, COL.glass);
    }
  }
  return { group: k.build(), replaces: ['way/358004268'] };
}

const pointedArch = (w, hRect) => {
  const s = new THREE.Shape();
  s.moveTo(-w / 2, 0); s.lineTo(-w / 2, hRect);
  s.quadraticCurveTo(-w / 2, hRect + w * 0.55, 0, hRect + w * 0.85);
  s.quadraticCurveTo(w / 2, hRect + w * 0.55, w / 2, hRect);
  s.lineTo(w / 2, 0); s.closePath();
  return s;
};
const rect = (w, h) => { const s = new THREE.Shape(); s.moveTo(-w / 2, 0); s.lineTo(w / 2, 0); s.lineTo(w / 2, h); s.lineTo(-w / 2, h); s.closePath(); return s; };
// the footprint edge that faces the nearest main road
function frontEdge(D, R) {
  const es = edgesOf(R, 6);
  const cx = R.reduce((a, p) => a + p[0], 0) / R.length, cy = R.reduce((a, p) => a + p[1], 0) / R.length;
  let best = null;
  for (const r of D.roads) {
    if (!['primary', 'secondary', 'tertiary', 'unclassified'].includes(r.k)) continue;
    for (let i = 0; i < r.p.length; i += 3) { const d = Math.hypot(r.p[i] - cx, r.p[i + 1] - cy); if (!best || d < best.d) best = { d, x: r.p[i], y: r.p[i + 1] }; }
  }
  if (!best) return es.sort((a, b) => b.L - a.L)[0];
  const dir = norm([best.x - cx, best.y - cy]);
  return es.map((e) => ({ e, s: (e.n[0] * dir[0] + e.n[1] * dir[1]) * Math.sqrt(e.L) })).sort((a, b) => b.s - a.s)[0].e;
}

// ----------------------------------------------------------------------------- Masjid Ar-Rahman
// From the photograph: white walls with tall green pointed-arch windows, a dark roof band, a taller white
// entrance block with three big pointed arches on the street front, a large ribbed gold onion dome on a grey
// drum over the prayer hall, and smaller gold onion domes at the corners.
function masjidArRahman(D, byId) {
  const k = new Kit();
  const b = byId('way/358005989'), R = ringOf(b.f);
  const cx = b.c[0], cy = b.c[1], WALL = 8.5;
  k.prism(R, 0, WALL, COL.mosqueWhite);
  k.prism(offset(R, 0.4), WALL, WALL + 1.3, COL.slate);           // dark roof band
  k.prism(offset(R, -1.5), WALL + 1.3, WALL + 1.6, COL.roof);
  for (const e of edgesOf(R, 5)) for (const [x, y] of along(e, 4.2, 1.5)) {
    k.onFacade(pointedArch(1.7, 2.9), x, y, e.u, e.n, 1.6, 0.06, COL.archGreen);
    k.onFacade(rect(2.5, 0.35), x, y, e.u, e.n, 0.9, 0.08, COL.white);
  }
  // entrance block on the street front
  const f = frontEdge(D, R), mx = (f.a[0] + f.b[0]) / 2, my = (f.a[1] + f.b[1]) / 2, EW = Math.min(f.L * 0.45, 26), ED = 7;
  const ex = mx + f.n[0] * 1.5, ey = my + f.n[1] * 1.5;
  k.box(ex, ey, f.u[0], f.u[1], EW, ED, 0, 13, COL.mosqueWhite);
  k.box(ex + f.n[0] * 0.1, ey + f.n[1] * 0.1, f.u[0], f.u[1], EW + 0.6, ED + 0.4, 12.6, 13.4, COL.white);
  for (const t of [-1, 0, 1]) {
    const ax = ex + f.u[0] * t * EW * 0.3 + f.n[0] * ED / 2, ay = ey + f.u[1] * t * EW * 0.3 + f.n[1] * ED / 2;
    k.onFacade(pointedArch(EW * 0.2, 3.6), ax, ay, f.u, f.n, 3.6, 0.05, COL.archGreen);
  }
  k.box(ex + f.n[0] * (ED / 2 + 1.6), ey + f.n[1] * (ED / 2 + 1.6), f.u[0], f.u[1], EW, 3.2, 3.2, 3.5, COL.concreteLight); // porch canopy
  k.onFacade(rect(EW * 0.32, 1.4), ex + f.n[0] * ED / 2, ey + f.n[1] * ED / 2, f.u, f.n, 10.2, 0.06, COL.gold);            // name plaque
  // main dome on its drum, and corner domes
  k.cylinder(cx, cy, 6.2, WALL + 1.3, WALL + 3.4, COL.slate, 16);
  k.cylinder(cx, cy, 5.6, WALL + 3.4, WALL + 4.0, COL.white, 16);
  k.onion(cx, cy, 6.2, 11, WALL + 4.0, COL.gold);
  k.cylinder(cx, cy, 0.12, WALL + 15, WALL + 17.2, COL.gold, 6);
  const corners = R.length > 8 ? offset(R, -2).filter((_, i) => i % Math.ceil(R.length / 4) === 0) : offset(R, -2);
  for (const [x, y] of corners.slice(0, 4)) {
    k.cylinder(x, y, 1.9, WALL + 1.3, WALL + 3, COL.white, 12);
    k.onion(x, y, 1.9, 4.2, WALL + 3, COL.gold);
  }
  return { group: k.build(), replaces: ['way/358005989'] };
}

// ----------------------------------------------------------------------------- Muzium Seni Asia
// From the photograph: rendered beige box of large blank projecting panels in two tiers, separated by a thin dark
// window band; slim rust-brown piers with blue caps between the panels; a deep overhanging flat roof fascia.
function museumAsianArt(D, byId) {
  const k = new Kit();
  const b = byId('way/358004197'), R = ringOf(b.f), H = Math.max(b.h, 10.5), MID = 5.2;
  k.prism(offset(R, -0.6), 0, H - 1.6, COL.beigeDark);
  k.prism(offset(R, -0.4), MID - 0.35, MID + 0.35, COL.steelBlue);            // window band
  k.prism(offset(R, 1.6), H - 1.6, H, COL.beige);                             // overhanging fascia
  k.prism(offset(R, 1.2), H, H + 0.2, COL.roof);
  for (const e of edgesOf(R, 5)) {
    const n = Math.max(1, Math.round(e.L / 7)), w = e.L / n;
    for (let i = 0; i < n; i++) {
      const t = (i + 0.5) * w, x = e.a[0] + e.u[0] * t, y = e.a[1] + e.u[1] * t;
      for (const [z0, z1, sh] of [[0.6, MID - 0.4, 0.2], [MID + 0.4, H - 1.7, -0.3]]) {
        k.box(x + e.n[0] * 0.1 + e.u[0] * sh, y + e.n[1] * 0.1 + e.u[1] * sh, e.u[0], e.u[1], w - 1.1, 1.0, z0, z1, COL.beige);
      }
      const px = e.a[0] + e.u[0] * i * w + e.n[0] * 0.1, py = e.a[1] + e.u[1] * i * w + e.n[1] * 0.1;
      if (i > 0) {
        k.box(px, py, e.u[0], e.u[1], 0.55, 0.9, 0, H - 1.6, COL.rust);
        k.box(px, py, e.u[0], e.u[1], 0.6, 0.95, MID - 0.35, MID + 0.35, COL.steelBlue);
      }
    }
  }
  return { group: k.build(), replaces: ['way/358004197'] };
}

// ----------------------------------------------------------------------------- Perpustakaan Peringatan Za'ba
// From the photograph: a white block wrapped in deep horizontal spandrel bands, each floor a band over a strip of
// small windows set back behind short white fins; a thin blue line at the roof edge; ground floor glazed.
function zabaLibrary(D, byId) {
  const k = new Kit();
  const b = byId('way/995983168'), R = ringOf(b.f), H = b.h, lv = +b.lv || 5, FL = H / lv;
  k.prism(offset(R, -2), 0, FL, COL.glass);
  k.prism(offset(R, -1.2), FL, H, COL.glass);
  for (let f = 1; f < lv; f++) {
    const z = f * FL;
    k.prism(offset(R, 0.3), z, z + FL * 0.55, COL.zabaWhite);                // solid band
    k.prism(offset(R, -0.4), z + FL * 0.55, z + FL * 0.62, COL.white);       // sill
  }
  for (const e of edgesOf(R, 4)) for (const [x, y] of along(e, 2.6, 0.6)) {
    for (let f = 1; f < lv; f++) k.box(x - e.n[0] * 0.3, y - e.n[1] * 0.3, e.u[0], e.u[1], 0.35, 1.0, f * FL + FL * 0.62, (f + 1) * FL, COL.zabaWhite);
  }
  k.prism(offset(R, 0.5), H, H + 1.4, COL.zabaWhite);
  k.prism(offset(R, 0.55), H + 1.4, H + 1.6, COL.steelBlue);
  k.prism(offset(R, 0.35), H + 1.6, H + 1.7, COL.roof);
  return { group: k.build(), replaces: ['way/995983168'] };
}

// the "I ❤ UM" sign on the east shore of Tasik Varsiti (not in OpenStreetMap; placed by hand):
// a dark plinth, navy U and M on short posts, a red heart and a grey I above, and the lake-rules board beside it
function loveSignLake(D) {
  const L = (D.landmarks || []).find((l) => l.id === 'iloveum_lake'); if (!L) throw new Error('no iloveum_lake');
  const g = new THREE.Group(), DEP = 0.1;
  const mat = (hex) => new THREE.MeshLambertMaterial({ color: hex });
  const navy = mat(0x22307e), red = mat(0xd3262c), grey = mat(0xb9bcc0), dark = mat(0x3a3f44), post = mat(0x1c1f22), blue = mat(0x2a4f96), white = mat(0xf2f2ee);
  const ext = (shape, m, x, y) => { const geo = new THREE.ExtrudeGeometry(shape, { depth: DEP, bevelEnabled: false }); geo.translate(0, 0, -DEP / 2); const o = new THREE.Mesh(geo, m); o.position.set(x, y, 0); g.add(o); return o; };
  const box = (w, h, d, m, x, y, z = 0) => { const o = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m); o.position.set(x, y + h / 2, z); g.add(o); return o; };
  const poly = (pts) => { const sh = new THREE.Shape(); pts.forEach(([x, y], i) => (i ? sh.lineTo(x, y) : sh.moveTo(x, y))); sh.closePath(); return sh; };
  // plinth
  box(2.3, 0.45, 0.6, dark, 0, 0);
  // U: two uprights joined by a round bottom
  const W = 0.62, H = 0.72, T = 0.17, r = W / 2, B0 = 0.62;
  const U = new THREE.Shape(); U.moveTo(0, H); U.lineTo(0, r); U.absarc(r, r, r, Math.PI, 2 * Math.PI, false); U.lineTo(W, H); U.lineTo(W - T, H); U.lineTo(W - T, r);
  U.absarc(r, r, r - T, 2 * Math.PI, Math.PI, true); U.lineTo(T, H); U.closePath();
  ext(U, navy, -0.92, B0);
  // M
  const MW = 0.86;
  ext(poly([[0, 0], [0, H], [T, H], [MW / 2, H * 0.4], [MW - T, H], [MW, H], [MW, 0], [MW - T, 0], [MW - T, H * 0.62], [MW / 2, H * 0.12], [T, H * 0.62], [T, 0]]), navy, -0.1, B0);
  // heart above, between the U and the M
  const hs = new THREE.Shape(), k = 0.42;
  hs.moveTo(0, -k * 0.95); hs.bezierCurveTo(-k * 0.5, -k * 0.45, -k * 1.05, -k * 0.05, -k * 1.0, k * 0.42);
  hs.bezierCurveTo(-k * 0.95, k * 0.95, -k * 0.25, k * 1.05, 0, k * 0.55);
  hs.bezierCurveTo(k * 0.25, k * 1.05, k * 0.95, k * 0.95, k * 1.0, k * 0.42);
  hs.bezierCurveTo(k * 1.05, -k * 0.05, k * 0.5, -k * 0.45, 0, -k * 0.95);
  ext(hs, red, -0.38, 1.82);
  // grey I with serifs, beside the heart
  ext(poly([[-0.17, 0], [0.17, 0], [0.17, 0.1], [0.07, 0.1], [0.07, 0.62], [0.17, 0.62], [0.17, 0.72], [-0.17, 0.72], [-0.17, 0.62], [-0.07, 0.62], [-0.07, 0.1], [-0.17, 0.1]]), grey, -0.98, 1.38);
  // posts
  for (const x of [-0.84, -0.4, 0.0, 0.66]) box(0.04, B0 - 0.45 + 0.05, 0.04, post, x, 0.4);
  box(0.04, 0.45, 0.04, post, -0.38, 1.3); box(0.04, 0.2, 0.04, post, -0.98, 1.3);
  // lake-rules board to the right
  box(0.06, 1.95, 0.06, post, 1.75, 0, -0.3);
  box(0.62, 0.6, 0.03, blue, 1.75, 1.45, -0.26);
  for (const [dx, dy] of [[-0.15, 0.17], [0.15, 0.17], [0, 0.0]]) { const c = new THREE.Mesh(new THREE.CircleGeometry(0.09, 16), white); c.position.set(1.75 + dx, 1.75 + dy, -0.24); g.add(c); }
  // the front faces the lakeside path (east-south-east), with the lake behind it
  g.position.set(L.c[0], 0, -L.c[1]); g.rotation.y = 1.13;
  g.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  return { group: g, replaces: [] };
}

export function buildLandmarks(D) {
  const index = new Map(D.buildings.map((b, i) => [b.id, i]));
  const byId = (id) => (index.has(id) ? D.buildings[index.get(id)] : null);
  const out = { group: new THREE.Group(), replaces: [], models: {} };
  for (const [key, fn] of [['dtc', dewanTunkuCanselor], ['library', mainLibrary], ['eng', engineeringTower], ['masjid', masjidArRahman], ['museum', museumAsianArt], ['zaba', zabaLibrary], ['iloveum_lake', loveSignLake]]) {
    try {
      const m = fn(D, byId);
      out.group.add(m.group);
      out.models[key] = m;
      out.replaces.push(...m.replaces.filter((id) => index.has(id)).map((id) => index.get(id)));
    } catch (err) { console.warn('landmark failed', key, err); }
  }
  return out;
}
