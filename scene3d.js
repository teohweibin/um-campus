// three.js layer drawn inside MapLibre: hand-built landmarks, window rows on campus buildings,
// and greenery + campus furniture from Polyfork's low-poly models (https://polyfork.dev, CC BY 4.0 / Polyfork licence),
// loaded from Polyfork's CDN (hotlinked, not re-hosted).
// Local coordinates: campus metres from D.origin; three.js position = (east, up, -north).
/* global maplibregl */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildLandmarks, LANDMARK_SOURCES } from './landmarks.js?v=12';
import { styleFor } from './styles.js?v=12';

const CDN = 'https://polyfork.dev/cdn/';
// asset key -> Polyfork slug, real-world target height range (m)
export const ASSETS = {
  shade: { slug: 'broad-canopy-shade-tree-e7c4a2', name: 'Broad Canopy Shade Tree', h: [13, 20] },
  lineside: { slug: 'lineside-tree-97e02a', name: 'Lineside Tree', h: [10, 16] },
  sculpt: { slug: 'sculptural-canopy-tree-681c3d', name: 'Sculptural Canopy Tree', h: [7, 11] },
  palm: { slug: 'palm-tree-a307da', name: 'Palm Tree', h: [8, 13] },
  treefern: { slug: 'tree-fern-78320e', name: 'Tree Fern', h: [3.5, 6] },
  banana: { slug: 'banana-plant-978d7f', name: 'Banana Plant', h: [2.8, 4.5] },
  fernbush: { slug: 'tropical-fern-bush-c70147', name: 'Tropical Fern Bush', h: [0.9, 1.6] },
  roundbush: { slug: 'round-bush-cd2ac0', name: 'Round Bush', h: [0.7, 1.2] },
  leafy: { slug: 'leafy-bush-d37bba', name: 'Leafy Bush', h: [0.9, 1.5] },
  trimmed: { slug: 'trimmed-foundation-shrub-616ce0', name: 'Trimmed Foundation Shrub', h: [0.8, 1.2] },
  bougain: { slug: 'bougainvillea-cb4728', name: 'Bougainvillea', h: [1.8, 2.6] },
  flowers: { slug: 'flower-bed-708e73', name: 'Flower Bed', h: [0.45, 0.7] },
  grass: { slug: 'grass-tuft-5ccff0', name: 'Grass Tuft', h: [0.5, 0.9] },
  ograss: { slug: 'ornamental-grass-tuft-e4156b', name: 'Ornamental Grass Tuft', h: [0.6, 1.0] },
  lotus: { slug: 'lotus-flower-cluster-bc129a', name: 'Lotus Flower Cluster', h: [1.0, 1.4] },
  lily: { slug: 'lily-pad-cluster-457382', name: 'Lily Pad Cluster', h: [0.3, 0.4] },
  reed: { slug: 'reed-bed-bbbefb', name: 'Reed Bed', h: [0.9, 1.5] },
  lamp: { slug: 'campus-lamp-post-579291', name: 'Campus Lamp Post', h: [6, 6] },
  bench: { slug: 'campus-bench-0d6036', name: 'Campus Bench', h: [0.6, 0.6] },
};
// detail levels: a group is drawn only at or above its zoom
const LOD = { trees: 13.5, windows: 15.3, facade: 14.5, shrubs: 15.8, ground: 16.6, furniture: 16.2 };
const CHUNK = 220; // metres per instancing chunk, so off-screen chunks are culled

// ----------------------------------------------------------------------------- deterministic random
let seed = 1234567;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const pick = (arr) => { let t = rnd() * arr.reduce((s, a) => s + a[1], 0); for (const [k, w] of arr) { t -= w; if (t <= 0) return k; } return arr[0][0]; };

// ----------------------------------------------------------------------------- geometry helpers
function pip(pt, f) { // point in flat ring [x0,y0,x1,y1,...]
  let inside = false;
  for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) {
    const xi = f[i], yi = f[i + 1], xj = f[j], yj = f[j + 1];
    if ((yi > pt[1]) !== (yj > pt[1]) && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi + 1e-12) + xi) inside = !inside;
  }
  return inside;
}
class Grid { // spatial hash for "is this spot free?" tests
  constructor(cell) { this.cell = cell; this.m = new Map(); }
  key(x, y) { return `${Math.floor(x / this.cell)},${Math.floor(y / this.cell)}`; }
  addBox(x0, y0, x1, y1, item) {
    for (let x = Math.floor(x0 / this.cell); x <= Math.floor(x1 / this.cell); x++)
      for (let y = Math.floor(y0 / this.cell); y <= Math.floor(y1 / this.cell); y++) {
        const k = `${x},${y}`; if (!this.m.has(k)) this.m.set(k, []); this.m.get(k).push(item);
      }
  }
  near(x, y) { return this.m.get(this.key(x, y)) || []; }
}
function segDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay, L = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / L));
  return Math.hypot(px - ax - t * dx, py - ay - t * dy);
}

// ----------------------------------------------------------------------------- Polyfork assets -> one geometry each
async function loadAsset(loader, key) {
  const a = ASSETS[key];
  const gltf = await loader.loadAsync(CDN + a.slug + '.glb');
  gltf.scene.updateMatrixWorld(true);
  const geos = [];
  gltf.scene.traverse((o) => {
    if (!o.isMesh) return;
    let g = o.geometry.clone().applyMatrix4(o.matrixWorld);
    if (g.index) g = g.toNonIndexed();
    const n = g.attributes.position.count, c = new Float32Array(n * 3);
    const src = g.attributes.color, mc = o.material?.color || new THREE.Color(1, 1, 1);
    for (let v = 0; v < n; v++) {
      if (src) { c[v * 3] = src.getX(v) * mc.r; c[v * 3 + 1] = src.getY(v) * mc.g; c[v * 3 + 2] = src.getZ(v) * mc.b; }
      else { c[v * 3] = mc.r; c[v * 3 + 1] = mc.g; c[v * 3 + 2] = mc.b; }
    }
    const out = new THREE.BufferGeometry();
    out.setAttribute('position', g.attributes.position);
    if (!g.attributes.normal) g.computeVertexNormals();
    out.setAttribute('normal', g.attributes.normal);
    out.setAttribute('color', new THREE.BufferAttribute(c, 3));
    geos.push(out);
  });
  const geo = mergeGeometries(geos);
  geo.computeBoundingBox();
  const bb = geo.boundingBox;
  geo.translate(0, -bb.min.y, 0);
  return { geo, height: bb.max.y - bb.min.y || 1 };
}

// ----------------------------------------------------------------------------- placement
function placeAll(D, replaced) {
  const P = []; // [assetKey, x, y, height, rotation, lodGroup]
  const add = (k, x, y, lod, hMul = 1) => { const [h0, h1] = ASSETS[k].h; P.push([k, x, y, (h0 + rnd() * (h1 - h0)) * hMul, rnd() * Math.PI * 2, lod]); };

  // what is where: buildings and roads, for keeping plants out of walls and carriageways
  const bgrid = new Grid(25), rgrid = new Grid(25);
  D.buildings.forEach((b) => {
    const xs = b.f.filter((_, i) => i % 2 === 0), ys = b.f.filter((_, i) => i % 2 === 1);
    bgrid.addBox(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), b);
  });
  for (const r of [...D.roads, ...D.paths]) for (let i = 0; i + 5 < r.p.length; i += 3) {
    const ax = r.p[i], ay = r.p[i + 1], bx = r.p[i + 3], by = r.p[i + 4];
    rgrid.addBox(Math.min(ax, bx) - 8, Math.min(ay, by) - 8, Math.max(ax, bx) + 8, Math.max(ay, by) + 8, [ax, ay, bx, by, r.w, r.k]);
  }
  const inBuilding = (x, y) => bgrid.near(x, y).some((b) => pip([x, y], b.f));
  const wgrid = new Grid(40);
  D.water.forEach((w) => { if (!w.f) return; const xs = w.f.filter((_, i) => i % 2 === 0), ys = w.f.filter((_, i) => i % 2 === 1); wgrid.addBox(Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys), w); });
  const inWater = (x, y) => wgrid.near(x, y).some((w) => pip([x, y], w.f) && !(w.ho || []).some((h) => pip([x, y], h)));
  const onRoad = (x, y, pad = 0.8) => rgrid.near(x, y).some(([ax, ay, bx, by, w]) => segDist(x, y, ax, ay, bx, by) < w / 2 + pad);
  const free = (x, y, pad) => !inBuilding(x, y) && !onRoad(x, y, pad) && !inWater(x, y);
  const inCampus = (x, y) => D.campus.some((f) => pip([x, y], f));

  // 1. trees (mapped + woodland fill from build_site_data): rainforest mix in woods, shade trees and palms elsewhere
  for (const [x, y, decor] of D.trees) {
    if (!free(x, y, 0.5)) continue;
    const k = decor ? pick([['shade', 4], ['lineside', 3], ['sculpt', 1], ['treefern', 1.5], ['palm', 0.4]])
      : pick([['shade', 5], ['lineside', 2.5], ['palm', 1.5], ['sculpt', 1]]);
    add(k, x, y, 'trees');
    if (decor && rnd() < 0.35) { // rainforest understorey
      const ox = x + (rnd() - 0.5) * 9, oy = y + (rnd() - 0.5) * 9;
      if (free(ox, oy, 0.5)) add(pick([['fernbush', 3], ['banana', 1], ['treefern', 1]]), ox, oy, 'shrubs');
    }
  }
  // 2. planting along campus buildings: shrubs, bougainvillea and flower beds a step out from the walls
  for (const [i, b] of D.buildings.entries()) {
    if (!b.u || replaced.has(i) || (b.a || 0) < 120 || b.cat === 'utility') continue;
    const f = b.f, n = f.length / 2;
    let A = 0; for (let k = 0; k < n - 1; k++) A += f[k * 2] * f[k * 2 + 3] - f[k * 2 + 2] * f[k * 2 + 1];
    const s = A > 0 ? 1 : -1;
    for (let k = 0; k < n - 1; k++) {
      const ax = f[k * 2], ay = f[k * 2 + 1], bx = f[k * 2 + 2], by = f[k * 2 + 3], L = Math.hypot(bx - ax, by - ay);
      if (L < 6) continue;
      const ux = (bx - ax) / L, uy = (by - ay) / L, nx = uy * s, ny = -ux * s;
      for (let t = 2.5; t < L - 2; t += 4.5 + rnd() * 3) {
        const x = ax + ux * t + nx * 1.4, y = ay + uy * t + ny * 1.4;
        if (!free(x, y, 1.2)) continue;
        add(pick([['roundbush', 3], ['trimmed', 3], ['leafy', 2], ['fernbush', 2], ['bougain', 1], ['flowers', 1.2]]), x, y, 'shrubs');
      }
    }
  }
  // 3. lawns and gardens inside campus: grass tufts, a few flower beds and palms
  const lawnKinds = new Set(['grass', 'park', 'garden', 'recreation_ground', 'village_green', 'meadow', 'grassland']);
  let tufts = 0;
  for (const a of D.green) {
    if (!a.f || !lawnKinds.has(a.k)) continue;
    const xs = a.f.filter((_, i) => i % 2 === 0), ys = a.f.filter((_, i) => i % 2 === 1);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    if (!inCampus((x0 + x1) / 2, (y0 + y1) / 2)) continue;
    const step = 7;
    for (let x = x0; x < x1; x += step) for (let y = y0; y < y1; y += step) {
      const px = x + rnd() * step, py = y + rnd() * step;
      if (!pip([px, py], a.f) || !free(px, py, 0.6) || tufts > 26000) continue;
      tufts++;
      const r = rnd();
      if (r < 0.025) add('palm', px, py, 'trees');
      else if (r < 0.06) add('flowers', px, py, 'shrubs');
      else if (r < 0.1) add('ograss', px, py, 'ground');
      else add('grass', px, py, 'ground');
    }
  }
  // 4. water: lotus and lily pads near the banks, reeds on the edge (lakes and ponds inside campus)
  for (const w of D.water) {
    if (!w.f) continue;
    const f = w.f, n = f.length / 2;
    if (!inCampus(f[0], f[1])) continue;
    let cx = 0, cy = 0; for (let k = 0; k < n; k++) { cx += f[k * 2]; cy += f[k * 2 + 1]; } cx /= n; cy /= n;
    for (let k = 0; k < n - 1; k++) {
      const ax = f[k * 2], ay = f[k * 2 + 1], bx = f[k * 2 + 2], by = f[k * 2 + 3], L = Math.hypot(bx - ax, by - ay);
      for (let t = 0; t < L; t += 3 + rnd() * 4) {
        const ex = ax + (bx - ax) * t / L, ey = ay + (by - ay) * t / L, dx = cx - ex, dy = cy - ey, dl = Math.hypot(dx, dy) || 1;
        if (rnd() < 0.5) add('reed', ex + dx / dl * 0.8, ey + dy / dl * 0.8, 'ground');
        const into = 2.5 + rnd() * 6, px = ex + dx / dl * into, py = ey + dy / dl * into;
        if (rnd() < 0.55 && pip([px, py], f)) add(rnd() < 0.45 ? 'lotus' : 'lily', px, py, 'ground');
      }
    }
  }
  // 5. campus furniture: lamp posts along campus roads, benches along footpaths
  const lampSide = (r, every, key, off, lod) => {
    let acc = rnd() * every;
    for (let i = 0; i + 5 < r.p.length; i += 3) {
      const ax = r.p[i], ay = r.p[i + 1], bx = r.p[i + 3], by = r.p[i + 4], L = Math.hypot(bx - ax, by - ay);
      if (!L) continue;
      const ux = (bx - ax) / L, uy = (by - ay) / L;
      for (let t = acc; t < L; t += every) {
        const x = ax + ux * t + uy * off, y = ay + uy * t - ux * off;
        if (inCampus(x, y) && free(x, y, 0.4)) P.push([key, x, y, ASSETS[key].h[0], Math.atan2(uy, ux) + Math.PI / 2, lod]);
      }
      acc = ((acc - L) % every + every) % every;
    }
  };
  for (const r of D.roads) if (['primary', 'secondary', 'tertiary', 'unclassified', 'residential'].includes(r.k)) lampSide(r, 32, 'lamp', r.w / 2 + 1.6, 'furniture');
  for (const r of D.paths) if (r.k === 'footway' && rnd() < 0.5) lampSide(r, 70, 'bench', r.w / 2 + 0.9, 'furniture');
  return P;
}

// ----------------------------------------------------------------------------- window rows on campus buildings (illustrative)
// facade detail on campus buildings: window rows (always) and, in the realistic view, each faculty's
// colours, patterns and roofs from FACULTY_STYLES (styles.js). Window rows are illustrative, one per storey.
function facades(D, replaced, styleFor) {
  const W = { p: [], c: [] }, A = { p: [], c: [] };
  const col = new THREE.Color();
  const push = (buf, hex, pts) => { col.set(hex).convertSRGBToLinear(); for (let i = 0; i < pts.length; i += 3) { buf.p.push(pts[i], pts[i + 1], pts[i + 2]); buf.c.push(col.r, col.g, col.b); } };
  // a vertical rectangle on a wall: from t0 to t1 along the edge, z0 to z1, pushed `out` metres off the wall
  const panel = (buf, hex, e, t0, t1, z0, z1, out) => {
    const x1 = e.ax + e.ux * t0 + e.nx * out, y1 = e.ay + e.uy * t0 + e.ny * out, x2 = e.ax + e.ux * t1 + e.nx * out, y2 = e.ay + e.uy * t1 + e.ny * out;
    push(buf, hex, [x1, z0, -y1, x2, z0, -y2, x2, z1, -y2, x1, z0, -y1, x2, z1, -y2, x1, z1, -y1]);
  };
  for (const [i, b] of D.buildings.entries()) {
    if (!b.u || replaced.has(i) || (b.a || 0) < 60 || b.h < 3.2) continue;
    const st = styleFor(b, D.zones);
    const lv = +b.lv || 0, FL = lv ? Math.min(Math.max(b.h / lv, 3), 4.5) : 3.6, base = b.mh || 0, floors = Math.min(Math.floor((b.h - base) / FL), 30);
    const f = b.f, n = f.length / 2;
    let Ar = 0; for (let k = 0; k < n - 1; k++) Ar += f[k * 2] * f[k * 2 + 3] - f[k * 2 + 2] * f[k * 2 + 1];
    const sg = Ar > 0 ? 1 : -1;
    const glass = st.pattern === 'glass', wide = glass ? 2.4 : b.cat === 'residential' ? 1.3 : 1.8, pitch = glass ? 3 : b.cat === 'residential' ? 3.2 : 2.9;
    for (let k = 0; k < n - 1; k++) {
      const ax = f[k * 2], ay = f[k * 2 + 1], bx = f[k * 2 + 2], by = f[k * 2 + 3], L = Math.hypot(bx - ax, by - ay);
      if (L < 3.5) continue;
      const e = { ax, ay, ux: (bx - ax) / L, uy: (by - ay) / L }; e.nx = e.uy * sg; e.ny = -e.ux * sg;
      const m = Math.floor((L - 1.2) / pitch), s0 = (L - m * pitch) / 2 + pitch / 2;
      for (let fl = 0; fl < floors; fl++) {
        const z0 = base + fl * FL + FL * (glass ? 0.12 : 0.32), z1 = z0 + FL * (glass ? 0.8 : 0.42);
        if (z1 > b.h - 0.4) break;
        for (let w = 0; w < m; w++) { const t = s0 + w * pitch; panel(W, st.window || '#5d7178', e, t - wide / 2, t + wide / 2, z0, z1, 0.3); }
      }
      if (!st.accent) continue;
      const ac = st.accent, top = b.h;
      if (st.pattern === 'frames') {
        panel(A, ac, e, 0, Math.min(0.9, L / 4), base, top, 0.43); panel(A, ac, e, L - Math.min(0.9, L / 4), L, base, top, 0.43);
        panel(A, ac, e, 0, L, top - 0.8, top, 0.43);
        for (let fl = 1; fl < floors; fl++) panel(A, ac, e, 0, L, base + fl * FL - 0.12, base + fl * FL + 0.18, 0.42);
      } else if (st.pattern === 'lattice') {
        for (let t = 0.5; t < L - 0.3; t += 1.1) panel(A, ac, e, t, t + 0.28, base + FL, top - 0.4, 0.45);
        for (let z = base + FL; z < top - 0.4; z += 1.1) panel(A, ac, e, 0.3, L - 0.3, z, z + 0.28, 0.45);
      } else if (st.pattern === 'columns') {
        for (let t = 0.4; t < L; t += 6) panel(A, ac, e, t, Math.min(t + 0.75, L), base, top, 0.45);
        panel(A, ac, e, 0, L, top - 0.45, top, 0.44);
      } else if (st.pattern === 'topband') {
        panel(A, ac, e, 0, L, top - 1.4, top, 0.43);
      } else if (st.pattern === 'panels') {
        for (let w = 0; w < m; w += 2) { const t = s0 + w * pitch; panel(A, ac, e, t - pitch * 0.45, t + pitch * 0.45, base + 0.5, base + FL - 0.5, 0.43); }
        panel(A, '#dcdcd6', e, 0, L, top - 0.6, top, 0.43);
      } else if (st.pattern === 'bands') {
        for (let fl = 1; fl <= floors; fl++) panel(A, ac, e, 0, L, base + fl * FL - 0.35, base + fl * FL, 0.42);
      }
    }
    // pitched roofs where the photographs show them (only on simple, low footprints)
    if (st.roof === 'hip' && b.h <= 16 && n >= 4) hipRoof(A, push, b, st.roofColour || '#a8583c');
  }
  const mesh = (buf) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(buf.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(buf.c, 3));
    g.computeVertexNormals();
    return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  };
  return { windows: mesh(W), facade: mesh(A) };
}
// campus building blocks drawn here (not as MapLibre extrusions) so windows, patterns and roofs share one depth
// buffer with them. Colours come from a function and can be changed at any time (realistic / by use / isolated).
function campusBlocks(D, replaced) {
  const geos = [], ranges = [];
  let v0 = 0;
  for (const [i, b] of D.buildings.entries()) {
    if (!b.u || replaced.has(i)) continue;
    const pts = []; for (let k = 0; k < b.f.length; k += 2) pts.push(new THREE.Vector2(b.f[k], b.f[k + 1]));
    if (pts.length > 2 && pts[0].equals(pts[pts.length - 1])) pts.pop();
    const shape = new THREE.Shape(pts);
    (b.ho || []).forEach((h) => { const hp = []; for (let k = 0; k < h.length; k += 2) hp.push(new THREE.Vector2(h[k], h[k + 1])); shape.holes.push(new THREE.Path(hp)); });
    let g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(b.h - (b.mh || 0), 1), bevelEnabled: false });
    g.rotateX(-Math.PI / 2); g.translate(0, b.mh || 0, 0); g.deleteAttribute('uv');
    if (g.index) g = g.toNonIndexed();
    const n = g.attributes.position.count;
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    geos.push(g); ranges.push([i, v0, v0 + n]); v0 += n;
  }
  const geo = mergeGeometries(geos);
  geos.forEach((g) => g.dispose());
  const mesh = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 }));
  const nrm = geo.attributes.normal, shade = new Float32Array(geo.attributes.position.count);
  for (let v = 0; v < shade.length; v++) shade[v] = nrm.getY(v) > 0.5 ? 1.05 : 1; // roofs a touch lighter
  const col = new THREE.Color();
  mesh.userData.recolour = (colourOf) => {
    const c = geo.attributes.color;
    for (const [i, a, z] of ranges) {
      col.set(colourOf(D.buildings[i], i)).convertSRGBToLinear();
      for (let v = a; v < z; v++) c.setXYZ(v, Math.min(1, col.r * shade[v]), Math.min(1, col.g * shade[v]), Math.min(1, col.b * shade[v]));
    }
    c.needsUpdate = true;
  };
  return mesh;
}

// hipped roof on the footprint's minimum-area rectangle, if the footprint is close to that rectangle
function hipRoof(buf, push, b, hex) {
  const f = b.f, P = []; for (let i = 0; i < f.length - 2; i += 2) P.push([f[i], f[i + 1]]);
  let area = 0; for (let i = 0; i < P.length; i++) { const p = P[i], q = P[(i + 1) % P.length]; area += p[0] * q[1] - q[0] * p[1]; } area = Math.abs(area) / 2;
  let best = null;
  for (let i = 0; i < P.length; i++) {
    const p = P[i], q = P[(i + 1) % P.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L < 1) continue;
    const u = [(q[0] - p[0]) / L, (q[1] - p[1]) / L], v = [-u[1], u[0]];
    const pu = P.map((r) => r[0] * u[0] + r[1] * u[1]), pv = P.map((r) => r[0] * v[0] + r[1] * v[1]);
    const r = { u, v, u0: Math.min(...pu), u1: Math.max(...pu), v0: Math.min(...pv), v1: Math.max(...pv) };
    r.A = (r.u1 - r.u0) * (r.v1 - r.v0);
    if (!best || r.A < best.A) best = r;
  }
  if (!best || area / best.A < 0.82) return;
  let { u, v, u0, u1, v0, v1 } = best;
  if (u1 - u0 < v1 - v0) { [u, v] = [v, [-u[0], -u[1]]]; [u0, u1, v0, v1] = [v0, v1, -u1, -u0]; }
  const e = 0.6; u0 -= e; u1 += e; v0 -= e; v1 += e;
  const Wd = v1 - v0, H = Math.min(Wd * 0.28, 5), z = b.h, vm = (v0 + v1) / 2, inset = Math.min(Wd / 2, (u1 - u0) / 2 - 0.5);
  const P3 = (a, c, h) => [u[0] * a + v[0] * c, h, -(u[1] * a + v[1] * c)];
  const c00 = P3(u0, v0, z), c10 = P3(u1, v0, z), c11 = P3(u1, v1, z), c01 = P3(u0, v1, z), r0 = P3(u0 + inset, vm, z + H), r1 = P3(u1 - inset, vm, z + H);
  push(buf, hex, [...c00, ...c10, ...r1, ...c00, ...r1, ...r0, ...c11, ...c01, ...r0, ...c11, ...r0, ...r1, ...c10, ...c11, ...r1, ...c01, ...c00, ...r0]);
}

// ----------------------------------------------------------------------------- the MapLibre custom layer
export async function add3D(map, D, { onProgress, beforeId } = {}) {
  const origin = maplibregl.MercatorCoordinate.fromLngLat([D.origin.lon, D.origin.lat], 0);
  const s = origin.meterInMercatorCoordinateUnits();
  const modelMatrix = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z)
    .scale(new THREE.Vector3(s, -s, s)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));

  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xffffff, 0xb9ad96, 2.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff4e0, 1.3);
  sun.position.set(-0.6, 1, 0.45);
  scene.add(sun);
  const groups = { trees: new THREE.Group(), shrubs: new THREE.Group(), ground: new THREE.Group(), furniture: new THREE.Group(), windows: new THREE.Group() };
  Object.values(groups).forEach((g) => scene.add(g));

  // landmarks
  const lm = buildLandmarks(D);
  scene.add(lm.group);
  const replaced = new Set(lm.replaces);
  const blocks = campusBlocks(D, replaced);
  blocks.userData.recolour((b) => styleFor(b, D.zones).wall);
  scene.add(blocks);
  let selMesh = null, floorMesh = null;
  const fac = facades(D, replaced, styleFor);
  groups.windows.add(fac.windows);
  // night: the same windows, about 60% of them lit warm yellow (unlit material, so they glow)
  const litWin = (() => {
    const g = fac.windows.geometry.clone(), c = g.attributes.color.clone(), col = new THREE.Color();
    const warm = ['#ffd98a', '#ffe7b0', '#ffcf6e', '#fff1cf'];
    for (let v = 0; v < c.count; v += 6) {
      const on = Math.random() < 0.6;
      col.set(on ? warm[Math.floor(Math.random() * warm.length)] : '#18212a').convertSRGBToLinear();
      for (let k = 0; k < 6 && v + k < c.count; k++) c.setXYZ(v + k, col.r, col.g, col.b);
    }
    g.setAttribute('color', c);
    const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
    m.visible = false; m.frustumCulled = false;
    return m;
  })();
  groups.windows.add(litWin);
  groups.facade = new THREE.Group(); groups.facade.add(fac.facade); scene.add(groups.facade);

  const camera = new THREE.Camera();
  let renderer;
  const layer = {
    id: 'um-three', type: 'custom', renderingMode: '3d',
    onAdd(m, gl) {
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      this.renderer = renderer;                                    // exposed for profiling (renderer.info)
    },
    render(gl, matrix) {
      const z = map.getZoom();
      for (const [k, g] of Object.entries(groups)) g.visible = z >= LOD[k] && (k === 'windows' || k === 'furniture' || (k === 'facade' ? layer.realistic !== false : layer.greenery !== false));
      camera.projectionMatrix = new THREE.Matrix4().fromArray(matrix).multiply(modelMatrix);
      renderer.resetState();
      renderer.render(scene, camera);
    },
    greenery: true,
  };
  map.addLayer(layer, beforeId);

  // your own models (Blender, photo scans): models/models.json lists them; each replaces an OSM building
  try {
    const res = await fetch('models/models.json', { cache: 'no-store' });
    if (res.ok) {
      const list = await res.json(), loader0 = new GLTFLoader(), index = new Map(D.buildings.map((b, i) => [b.id, i]));
      for (const m of list) {
        const i = index.get(m.building);
        if (i == null || !m.url) continue;
        const gltf = await loader0.loadAsync(m.url);
        const b = D.buildings[i], [dx, dy] = m.offset || [0, 0];
        gltf.scene.position.set(b.c[0] + dx, m.elevation || 0, -(b.c[1] + dy));
        gltf.scene.rotation.y = ((m.rotation || 0) * Math.PI) / 180;
        gltf.scene.scale.setScalar(m.scale || 1);
        scene.add(gltf.scene);
        replaced.add(i);
        if (m.credit) LANDMARK_SOURCES[m.building] = [{ label: m.credit, url: m.creditUrl || m.url }];
      }
      map.triggerRepaint();
    }
  } catch (err) { console.warn('models/models.json', err); }

  // greenery and furniture: load the models, then instance them in spatial chunks
  const P = placeAll(D, replaced);
  const need = [...new Set(P.map((p) => p[0]))];
  const loader = new GLTFLoader();
  const assets = {};
  let done = 0;
  await Promise.all(need.map(async (k) => {
    try { assets[k] = await loadAsset(loader, k); } catch (err) { console.warn('Polyfork asset failed', k, err); }
    onProgress?.(++done, need.length);
  }));
  const material = new THREE.MeshLambertMaterial({ vertexColors: true });
  const buckets = new Map();
  for (const p of P) {
    if (!assets[p[0]]) continue;
    const key = `${p[0]}|${p[5]}|${Math.floor(p[1] / CHUNK)},${Math.floor(p[2] / CHUNK)}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key).push(p);
  }
  const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  const counts = {};
  for (const [key, list] of buckets) {
    const [k, lod] = key.split('|');
    const a = assets[k];
    const mesh = new THREE.InstancedMesh(a.geo, material, list.length);
    list.forEach(([, x, y, h, rot], i) => {
      const f = h / a.height;
      mesh.setMatrixAt(i, m4.compose(v.set(x, 0, -y), q.setFromAxisAngle(up, rot), sc.set(f, f, f)));
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.userData.lod = lod; mesh.userData.cx = mesh.boundingSphere.center.x; mesh.userData.cy = -mesh.boundingSphere.center.z; mesh.userData.r = mesh.boundingSphere.radius;
    groups[lod].add(mesh);
    counts[k] = (counts[k] || 0) + list.length;
  }
  map.triggerRepaint();
  return {
    replaced: [...replaced], counts, sources: LANDMARK_SOURCES, scene,
    setGreenery(on) { layer.greenery = on; map.triggerRepaint(); },
    // hide small clutter near the camera in street view so it does not block the view
    setStreetView(on) { layer.street = on; map.triggerRepaint(); },
    setRealistic(on) { layer.realistic = on; map.triggerRepaint(); },
    // night: moonlight instead of sunshine, windows lit
    setNight(on) {
      hemi.color.set(on ? 0x8fa6d6 : 0xffffff); hemi.groundColor.set(on ? 0x1a2028 : 0xb9ad96); hemi.intensity = on ? 0.55 : 2.1;
      sun.color.set(on ? 0xa9bce6 : 0xfff4e0); sun.intensity = on ? 0.25 : 1.3;
      fac.windows.visible = !on; litWin.visible = on;
      map.triggerRepaint();
    },
    lamps: P.filter((p) => p[0] === 'lamp').map((p) => [p[1], p[2]]),
    // colour the campus blocks: colourOf(building, index) -> '#rrggbb'
    setColours(colourOf) { blocks.userData.recolour(colourOf); map.triggerRepaint(); },
    highlight(b) {
      if (selMesh) { scene.remove(selMesh); selMesh.geometry.dispose(); selMesh = null; }
      if (b) {
        const pts = []; for (let k = 0; k < b.f.length; k += 2) pts.push(new THREE.Vector2(b.f[k], b.f[k + 1]));
        const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: Math.max(b.h - (b.mh || 0), 1) + 0.6, bevelEnabled: false });
        g.rotateX(-Math.PI / 2); g.translate(0, (b.mh || 0) - 0.2, 0);
        selMesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x46616b, transparent: true, opacity: 0.55, depthWrite: false }));
        scene.add(selMesh);
      }
      map.triggerRepaint();
    },
    // a translucent slab marking one floor of a building (z0..z1 metres above ground)
    highlightFloor(b, z0, z1) {
      if (floorMesh) { scene.remove(floorMesh); floorMesh.geometry.dispose(); floorMesh = null; }
      if (b) {
        const pts = []; for (let k = 0; k < b.f.length; k += 2) pts.push(new THREE.Vector2(b.f[k], b.f[k + 1]));
        const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: Math.max(z1 - z0, 0.5), bevelEnabled: false });
        g.rotateX(-Math.PI / 2);
        // a band just proud of the walls at that floor (the slab's top stays hidden inside the floors above)
        const k = 1 + 1.2 / Math.max(Math.sqrt(b.a || 100), 4);
        g.translate(-b.c[0], 0, b.c[1]); g.scale(k, 1, k); g.translate(b.c[0], z0, -b.c[1]);
        floorMesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0xf2b84b, emissive: 0x5a3c00 }));
        scene.add(floorMesh);
      }
      map.triggerRepaint();
    },
    blocksReady: true,
  };
}
