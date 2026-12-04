// three.js layer drawn inside MapLibre: hand-built landmarks, window rows on campus buildings,
// and greenery + campus furniture from Polyfork's low-poly models (https://polyfork.dev, CC BY 4.0 / Polyfork licence),
// loaded from Polyfork's CDN (hotlinked, not re-hosted).
// Local coordinates: campus metres from D.origin; three.js position = (east, up, -north).
/* global maplibregl */
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { buildLandmarks, LANDMARK_SOURCES } from './landmarks.js?v=16';
import { styleFor, neighbourStyle } from './styles.js?v=13';
import { elev, flattenOnGround, flattenArray, setCamPos, terrainGrid } from './terrain.js?v=7';
import { heroTree, fillerTree, bushGeometry, farTree, treeMaterials } from './trees.js?v=7';
import { lakeRing, PATH_OFFSET } from './lakeside.js?v=1';
import { skyReflect } from './pbr.js?v=5';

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
const LOD = { trees: 13.5, windows: 15.3, facade: 14.5, shrubs: 15.8, ground: 16.6, furniture: 16.2, windowsOut: 15.3, facadeOut: 14.5 };
const CHUNK = 220; // metres per instancing chunk, so off-screen chunks are culled
const NEAR_TREES = 260, NEAR_BUSHES = 160;   // metres: leaf-card trees and bushes this close to the camera (see lodPairs)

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
  const add = (k, x, y, lod, hMul = 1, hAbs = 0) => { const [h0, h1] = ASSETS[k].h; P.push([k, x, y, hAbs || (h0 + rnd() * (h1 - h0)) * hMul, rnd() * Math.PI * 2, lod]); };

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
  const fillTrees = [];
  for (const [x, y, decor, hReal] of D.trees) {
    if (decor === 3) { if (free(x, y, 0.3)) fillTrees.push([x, y, hReal]); continue; }   // canopy fill: cheap trees, drawn below
    if (decor === 2) {                                  // a real crown from the canopy height map, at its measured height
      if (!free(x, y, 0.3)) continue;
      const k = hReal >= 15 ? pick([['shade', 4], ['lineside', 2], ['sculpt', 1]]) : hReal >= 9 ? pick([['lineside', 3], ['shade', 2], ['sculpt', 2], ['palm', 0.6]])
        : hReal >= 6 ? pick([['sculpt', 3], ['lineside', 1], ['palm', 1]]) : pick([['treefern', 2], ['sculpt', 1], ['banana', 1]]);
      add(k, x, y, 'trees', 1, hReal);
      continue;
    }
    if (!free(x, y, 0.5)) continue;
    const k = decor ? pick([['shade', 4], ['lineside', 3], ['sculpt', 1], ['treefern', 1.5], ['palm', 0.4]])
      : pick([['shade', 5], ['lineside', 2.5], ['palm', 1.5], ['sculpt', 1]]);
    add(k, x, y, 'trees');
    if (decor && rnd() < 0.35) { // rainforest understorey
      const ox = x + (rnd() - 0.5) * 9, oy = y + (rnd() - 0.5) * 9;
      if (free(ox, oy, 0.5)) add(pick([['fernbush', 3], ['banana', 1], ['treefern', 1]]), ox, oy, 'shrubs');
    }
  }
  // 1b. Tasik Varsiti: shade trees all round the lake, between the water and the promenade and just behind it,
  // with the odd palm and a few bushes; gaps where a building, road or the I Love UM sign is in the way
  const onPath = (x, y, pad) => rgrid.near(x, y).some(([ax, ay, bx, by, w]) => segDist(x, y, ax, ay, bx, by) < (w || 2) / 2 + pad);
  for (const [off, step, kinds] of [[PATH_OFFSET - 3.4, 9, [['shade', 5], ['sculpt', 2], ['palm', 1]]], [PATH_OFFSET + 4.5, 7.5, [['shade', 4], ['lineside', 3], ['sculpt', 2]]]]) {
    const ring = lakeRing(D, off); if (!ring) break;
    const R = ring.pts;
    for (let i = 0, carry = rnd() * step; i < R.length - 1; i++) {
      const [ax, ay] = R[i], [bx, by] = R[i + 1], L = Math.hypot(bx - ax, by - ay);
      for (let t = carry; t < L; t += step * (0.8 + rnd() * 0.45)) {
        const x = ax + (bx - ax) * t / L + (rnd() - 0.5) * 1.6, y = ay + (by - ay) * t / L + (rnd() - 0.5) * 1.6;
        carry = t + step - L;
        if (inBuilding(x, y) || inWater(x, y) || onPath(x, y, 1.6) || Math.hypot(x - 968, y + 590) < 14) continue;
        add(pick(kinds), x, y, 'trees');
        if (off > PATH_OFFSET && rnd() < 0.3) { const ox = x + (rnd() - 0.5) * 4, oy = y + (rnd() - 0.5) * 4; if (free(ox, oy, 0.6)) add(pick([['roundbush', 2], ['leafy', 2], ['fernbush', 1]]), ox, oy, 'shrubs'); }
      }
      if (carry < 0) carry = 0;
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
        if (inCampus(x, y) && free(x, y, 0.4)) P.push([key, x, y, ASSETS[key].h[0], Math.atan2(uy, ux) + (key === 'bench' ? 0 : Math.PI / 2), lod]);   // benches lie along the path
      }
      acc = ((acc - L) % every + every) % every;
    }
  };
  for (const r of D.roads) if (['primary', 'secondary', 'tertiary', 'unclassified', 'residential'].includes(r.k)) lampSide(r, 32, 'lamp', r.w / 2 + 1.6, 'furniture');
  for (const r of D.paths) if (r.k === 'footway' && rnd() < 0.5) lampSide(r, 70, 'bench', r.w / 2 + 0.9, 'furniture');
  P.fillTrees = fillTrees;                              // canopy fill trees travel with the placements
  return P;
}

// ----------------------------------------------------------------------------- window rows on campus buildings (illustrative)
// facade detail on campus buildings: window rows (always) and, in the realistic view, each faculty's
// colours, patterns and roofs from FACULTY_STYLES (styles.js). Window rows are illustrative, one per storey.
function facades(D, replaced, styleFor, pick = (b) => b.u, framed = true) {
  const W = { p: [], c: [] }, A = { p: [], c: [] }, G = { p: [], uv: [] };
  const col = new THREE.Color();
  const push = (buf, hex, pts) => { col.set(hex).convertSRGBToLinear(); for (let i = 0; i < pts.length; i += 3) { buf.p.push(pts[i], pts[i + 1], pts[i + 2]); buf.c.push(col.r, col.g, col.b); } };
  // a vertical rectangle on a wall: from t0 to t1 along the edge, z0 to z1, pushed `out` metres off the wall
  const panel = (buf, hex, e, t0, t1, z0, z1, out) => {
    const x1 = e.ax + e.ux * t0 + e.nx * out, y1 = e.ay + e.uy * t0 + e.ny * out, x2 = e.ax + e.ux * t1 + e.nx * out, y2 = e.ay + e.uy * t1 + e.ny * out;
    push(buf, hex, [x1, z0, -y1, x2, z0, -y2, x2, z1, -y2, x1, z0, -y1, x2, z1, -y2, x1, z1, -y1]);
  };
  // each window also gets a glass pane (texture atlas: framed window on the left half, curtain-wall glass on
  // the right), a few cm in front of the flat one; the flat one stays for the lit windows at night
  const glassPanel = (e, t0, t1, z0, z1, curtain) => {
    const out = 0.34, x1 = e.ax + e.ux * t0 + e.nx * out, y1 = e.ay + e.uy * t0 + e.ny * out, x2 = e.ax + e.ux * t1 + e.nx * out, y2 = e.ay + e.uy * t1 + e.ny * out;
    G.p.push(x1, z0, -y1, x2, z0, -y2, x2, z1, -y2, x1, z0, -y1, x2, z1, -y2, x1, z1, -y1);
    const u0 = curtain ? 0.5 : 0, u1 = curtain ? 1 : 0.5;
    G.uv.push(u0, 0, u1, 0, u1, 1, u0, 0, u1, 1, u0, 1);
  };
  for (const [i, b] of D.buildings.entries()) {
    if (!pick(b) || replaced.has(i) || b.h < 3.2) continue;
    if (b.a == null) { let A2 = 0; for (let k = 0; k < b.f.length - 2; k += 2) A2 += b.f[k] * b.f[k + 3] - b.f[k + 2] * b.f[k + 1]; b.a = Math.round(Math.abs(A2) / 2); }   // (the neighbourhood's records have no area)
    if (b.a < 60) continue;
    const st = styleFor(b, D.zones), w0 = W.p.length, a0 = A.p.length, g0 = G.p.length;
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
        if (!st.noWindows) for (let w = 0; w < m; w++) { const t = s0 + w * pitch; panel(W, st.window || '#5d7178', e, t - wide / 2, t + wide / 2, z0, z1, 0.3); if (!framed) { /* plain windows only (outside the campus, where there are thousands) */ } else if (glass) glassPanel(e, t - wide / 2, t + wide / 2, z0, z1, true); else glassPanel(e, t - wide / 2 - 0.12, t + wide / 2 + 0.12, z0 - 0.12, z1 + 0.12, false); }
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
    flattenArray(W.p, w0, W.p.length, b.c[0], b.c[1]); flattenArray(A.p, a0, A.p.length, b.c[0], b.c[1]); flattenArray(G.p, g0, G.p.length, b.c[0], b.c[1]);   // level on the slope
  }
  const mesh = (buf) => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(buf.p, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(buf.c, 3));
    g.computeVertexNormals();
    return new THREE.Mesh(g, new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }));
  };
  const gg = new THREE.BufferGeometry();
  gg.setAttribute('position', new THREE.Float32BufferAttribute(G.p, 3)); gg.setAttribute('uv', new THREE.Float32BufferAttribute(G.uv, 2));
  gg.computeVertexNormals();
  const glass = new THREE.Mesh(gg, new THREE.MeshLambertMaterial({ map: windowTexture(), side: THREE.DoubleSide }));
  return { windows: mesh(W), facade: mesh(A), glass };
}
// campus building blocks drawn here (not as MapLibre extrusions) so windows, patterns and roofs share one depth
// buffer with them. Colours come from a function and can be changed at any time (realistic / by use / isolated).
// Photo textures (ambientCG, CC0): painted plaster on the walls, concrete on flat roofs and on the walls of
// utility blocks. The textures are grey detail; each building's own colour still tints them.
const WALL_TILE = 2.6, ROOF_TILE = 5;                              // metres covered by one copy of the texture
const CONCRETE_WALLS = new Set(['utility']);
// windows drawn on a canvas, two side by side. Left: pale frame, mullion and transom, sill, and glass that
// reflects the sky above and the ground below with a soft diagonal sheen. Right: curtain-wall glass, thin
// dark mullions and a stronger sky reflection.
function windowTexture() {
  const c = document.createElement('canvas'); c.width = 256; c.height = 128; const x = c.getContext('2d');
  const sky = (x0, y0, w, h, top, mid1, mid2, bot) => {
    const g = x.createLinearGradient(0, y0, 0, y0 + h);
    g.addColorStop(0, top); g.addColorStop(0.45, mid1); g.addColorStop(0.55, mid2); g.addColorStop(1, bot);
    x.fillStyle = g; x.fillRect(x0, y0, w, h);
  };
  const sheen = (x0, y0, w, h, a) => {
    x.save(); x.beginPath(); x.rect(x0, y0, w, h); x.clip();
    x.globalAlpha = a; x.fillStyle = '#ffffff'; x.beginPath(); x.moveTo(x0 + 19, y0); x.lineTo(x0 + 51, y0); x.lineTo(x0 + 9, y0 + h); x.lineTo(x0 - 23, y0 + h); x.fill(); x.restore();
  };
  // framed window
  x.fillStyle = '#e4e0d4'; x.fillRect(0, 0, 128, 128);
  sky(11, 11, 106, 106, '#9fb6c6', '#5d7686', '#3b4d5a', '#26333d'); sheen(11, 11, 106, 106, 0.16);
  x.fillStyle = '#d8d4c8'; x.fillRect(61, 11, 6, 106); x.fillRect(11, 48, 106, 5);
  x.fillStyle = 'rgba(0,0,0,.22)'; x.fillRect(11, 11, 106, 3); x.fillRect(11, 11, 3, 106);
  x.fillStyle = '#f3f0e6'; x.fillRect(6, 114, 116, 8);
  // curtain wall
  sky(128, 0, 128, 128, '#b4c8d6', '#6f8a9c', '#4a6070', '#2e3e4a'); sheen(128, 0, 128, 128, 0.22);
  x.fillStyle = '#2a3440'; x.fillRect(128, 0, 3, 128); x.fillRect(253, 0, 3, 128); x.fillRect(190, 0, 3, 128); x.fillRect(128, 0, 128, 3); x.fillRect(128, 125, 128, 3);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}
function wallUVs(g) {                                             // world-space UVs: along each wall and up, or flat on roofs
  const p = g.attributes.position, uv = new Float32Array(p.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), n = new THREE.Vector3();
  for (let v = 0; v < p.count; v += 3) {
    a.fromBufferAttribute(p, v); b.fromBufferAttribute(p, v + 1); c.fromBufferAttribute(p, v + 2);
    n.subVectors(c, b).cross(a.clone().sub(b)).normalize();
    for (let k = 0; k < 3; k++) {
      const x = p.getX(v + k), y = p.getY(v + k), z = p.getZ(v + k);
      if (Math.abs(n.y) > 0.5) { uv[(v + k) * 2] = x / ROOF_TILE; uv[(v + k) * 2 + 1] = z / ROOF_TILE; }
      else { const L = Math.hypot(n.x, n.z) || 1; uv[(v + k) * 2] = (x * -n.z + z * n.x) / L / WALL_TILE; uv[(v + k) * 2 + 1] = y / WALL_TILE; }
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
}
function blockMaterials(repaint) {
  const load = (f, srgb) => {
    const t = new THREE.TextureLoader().load('textures/' + f, repaint);
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  // one material per surface would need two draw calls per building: walls and roofs share the plaster here,
  // the roof gets the concrete through a second material on its own triangles (geometry groups)
  const mk = (stem) => {
    const m = new THREE.MeshLambertMaterial({ vertexColors: true, map: load(stem + '.jpg', true), normalMap: load(stem + '_n.jpg', false),
      polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    m.color.setScalar(1 / 0.608);                                  // the textures average 0.604 (linear): keep the building's colour
    m.normalScale.set(1.4, 1.4);
    return m;
  };
  return [mk('plaster'), mk('concrete')];
}
function campusBlocks(D, replaced, repaint, pick = (b) => b.u) {
  const sets = { tex: { geos: [], ranges: [], v0: 0, conc: [] } };
  for (const [i, b] of D.buildings.entries()) {
    if (!pick(b) || replaced.has(i)) continue;
    const S = sets.tex;
    const pts = []; for (let k = 0; k < b.f.length; k += 2) pts.push(new THREE.Vector2(b.f[k], b.f[k + 1]));
    if (pts.length > 2 && pts[0].equals(pts[pts.length - 1])) pts.pop();
    const shape = new THREE.Shape(pts);
    (b.ho || []).forEach((h) => { const hp = []; for (let k = 0; k < h.length; k += 2) hp.push(new THREE.Vector2(h[k], h[k + 1])); shape.holes.push(new THREE.Path(hp)); });
    let g = new THREE.ExtrudeGeometry(shape, { depth: Math.max(b.h - (b.mh || 0), 1), bevelEnabled: false });
    g.rotateX(-Math.PI / 2); g.translate(0, b.mh || 0, 0); g.deleteAttribute('uv');
    if (g.index) g = g.toNonIndexed();
    g.clearGroups();
    const n = g.attributes.position.count;
    wallUVs(g);                                                     // before levelling, so the texture rows stay level
    flattenOnGround(g.attributes.position, 0, n, b.c[0], b.c[1]);   // flat roof, walls down to the slope
    g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    S.geos.push(g); S.ranges.push([i, S.v0, S.v0 + n]); S.conc.push([S.v0, S.v0 + n, CONCRETE_WALLS.has(b.cat) || (!b.u && !!neighbourStyle(b).concrete)]); S.v0 += n;
  }
  const group = new THREE.Group(), col = new THREE.Color(), parts = [];
  for (const [key, S] of Object.entries(sets)) {
    if (!S.geos.length) continue;
    const geo = mergeGeometries(S.geos);
    S.geos.forEach((g) => g.dispose());
    const nrm = geo.attributes.normal, shade = new Float32Array(geo.attributes.position.count);
    for (let v = 0; v < shade.length; v++) shade[v] = nrm.getY(v) > 0.5 ? 1.05 : 1; // roofs a touch lighter
    let material;
    if (key === 'tex') {
      const uvA = geo.attributes.uv;
      for (let v = 0; v < shade.length; v++) {
        if (nrm.getY(v) > 0.5) continue;
        const y = uvA.getY(v) * WALL_TILE, k = Math.min(Math.max(y / 5, 0), 1);
        shade[v] = 0.8 + 0.2 * k * k * (3 - 2 * k);
      }
      // roofs (upward triangles) and utility walls to the concrete material: sort the triangles into two groups
      const pos = geo.attributes.position, cnt = pos.count, roofTri = [], wallTri = [];
      const concWall = new Uint8Array(cnt); for (const [a, z, on] of S.conc) if (on) concWall.fill(1, a, z);
      for (let v = 0; v < cnt; v += 3) (nrm.getY(v) > 0.5 || concWall[v] ? roofTri : wallTri).push(v);
      const order = [...wallTri, ...roofTri], attrs = ['position', 'normal', 'uv'];
      for (const a of attrs) {
        const src = geo.attributes[a], it = src.itemSize, out = new Float32Array(src.array.length);
        order.forEach((v, j) => out.set(src.array.subarray(v * it, (v + 3) * it), j * 3 * it));
        geo.setAttribute(a, new THREE.BufferAttribute(out, it));
      }
      // keep the colour ranges pointing at the right vertices after the shuffle
      const where = new Int32Array(cnt); order.forEach((v, j) => { for (let k = 0; k < 3; k++) where[v + k] = j * 3 + k; });
      const sh = new Float32Array(cnt); for (let v = 0; v < cnt; v++) sh[where[v]] = shade[v]; shade.set(sh);
      S.where = where;
      geo.addGroup(0, wallTri.length * 3, 0); geo.addGroup(wallTri.length * 3, roofTri.length * 3, 1);
      material = blockMaterials(repaint);
    } else {
      material = new THREE.MeshLambertMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
    }
    const mesh = new THREE.Mesh(geo, material);
    group.add(mesh); parts.push({ S, geo, shade });
  }
  group.userData.recolour = (colourOf) => {
    for (const { S, geo, shade } of parts) {
      const c = geo.attributes.color;
      for (const [i, a, z] of S.ranges) {
        col.set(colourOf(D.buildings[i], i)).convertSRGBToLinear();
        for (let v = a; v < z; v++) { const w = S.where ? S.where[v] : v; c.setXYZ(w, Math.min(1, col.r * shade[w]), Math.min(1, col.g * shade[w]), Math.min(1, col.b * shade[w])); }
      }
      c.needsUpdate = true;
    }
  };
  return group;
}

// landmarks are hand-built flat: move each one's vertices so it stands level on its own ground (centre of its
// footprint), with ground-level parts reaching down the slope. Geometries shared by several meshes are left to
// follow the slope as they are.
function levelLandmarks(group) {
  group.updateMatrixWorld(true);
  const uses = new Map(); group.traverse((o) => { if (o.isMesh) uses.set(o.geometry, (uses.get(o.geometry) || 0) + 1); });
  const box = new THREE.Box3(), c = new THREE.Vector3(), v = new THREE.Vector3(), inv = new THREE.Matrix4(), d = new THREE.Vector3();
  for (const lmk of group.children) {
    box.setFromObject(lmk); if (box.isEmpty()) continue; box.getCenter(c);
    const ha = elev(c.x, -c.z), y0 = box.min.y;
    lmk.traverse((o) => {
      if (!o.isMesh || uses.get(o.geometry) > 1 || o.isInstancedMesh) return;
      const pos = o.geometry.attributes.position; inv.copy(o.matrixWorld).invert();
      for (let i = 0; i < pos.count; i++) {
        v.fromBufferAttribute(pos, i).applyMatrix4(o.matrixWorld);
        const e = elev(v.x, -v.z), y = v.y - y0, want = (y < 0.3 ? Math.min(e, ha) - 0.6 + y : ha + y) - e;
        d.set(0, want - v.y, 0); v.y = want; v.applyMatrix4(inv); pos.setXYZ(i, v.x, v.y, v.z);
      }
      pos.needsUpdate = true; o.geometry.computeBoundingSphere(); o.geometry.computeBoundingBox();
    });
  }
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
  const s = origin.meterInMercatorCoordinateUnits();             // heights: MapLibre's own metre
  // ground: the data's local metres are x = Δlon · 111 320 cos(lat0), y = Δlat · 110 574 (as in explore.js and the
  // build scripts); in Mercator units that is 1 / (360 · kx) per metre east and 1 / (360 · cos · 110 574) per metre
  // north. (MapLibre's metre, from a 6 371 008.8 m sphere, is 0.1 % off east and 0.6 % off north.)
  const cos0 = Math.cos(D.origin.lat * Math.PI / 180), SX = 1 / (360 * 111320 * cos0), SY = 1 / (360 * 110574 * cos0);
  const modelMatrix = new THREE.Matrix4().makeTranslation(origin.x, origin.y, origin.z)
    .scale(new THREE.Vector3(SX, -SY, s)).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2));

  const _mm = new THREE.Matrix4(), _inv = new THREE.Matrix4(), _cp = new THREE.Vector3();
  const scene = new THREE.Scene();
  const hemi = new THREE.HemisphereLight(0xffffff, 0xb9ad96, 2.1);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(0xfff4e0, 1.3);
  sun.position.set(-0.6, 1, 0.45);
  scene.add(sun);
  // ---- sun shadows: the sun stands where it really is over KL at this moment; buildings and trees cast shadows
  // within a box that follows the view, onto the streets and onto a clear "shadow catcher" over the map
  const SH = 170;                                                  // half-size of the shadowed square, metres
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -SH, right: SH, top: SH, bottom: -SH, near: 1, far: 900 });
  sun.shadow.bias = -0.0006; sun.shadow.normalBias = 0.35;
  scene.add(sun.target);
  const catcherMat = new THREE.ShadowMaterial({ opacity: 0.26, depthWrite: false });
  const catcher = new THREE.Mesh(new THREE.PlaneGeometry(SH * 2, SH * 2, 85, 85).rotateX(-Math.PI / 2), catcherMat);   // fine grid: it lies on the slopes
  catcher.receiveShadow = true; catcher.renderOrder = 1; catcher.frustumCulled = false; scene.add(catcher);
  const lat0r = (D.origin.lat * Math.PI) / 180, kx0 = 111320 * Math.cos(lat0r);
  function sunNow() {                                              // elevation and azimuth (radians) for UM right now
    const t = layer.sunAt ? new Date(layer.sunAt) : new Date(), start = Date.UTC(t.getUTCFullYear(), 0, 0), day = (t - start) / 864e5;
    const decl = (23.44 * Math.PI / 180) * Math.sin((2 * Math.PI * (284 + day)) / 365);
    const solar = t.getUTCHours() + t.getUTCMinutes() / 60 + D.origin.lon / 15;   // local solar time, hours
    const H = ((solar - 12) * 15 * Math.PI) / 180;
    const el = Math.asin(Math.sin(lat0r) * Math.sin(decl) + Math.cos(lat0r) * Math.cos(decl) * Math.cos(H));
    const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(lat0r) - Math.tan(decl) * Math.cos(lat0r)) + Math.PI;
    return { el, az };
  }
  let shadowKey = '', shadowTick = 0;
  const shadowsWanted = () => !layer.night && !layer.rain;
  function placeSun() {
    const { el, az } = sunNow(), up = Math.max(el, 0.25);           // keep a usable angle near dawn and dusk
    const dx = Math.cos(up) * Math.sin(az), dy = Math.cos(up) * Math.cos(az), dz = Math.sin(up);   // east, north, up
    const c = map.getCenter(), step = (SH * 2) / 2048 * 4;          // snap to whole shadow texels: no shimmering
    const fx = Math.round(((c.lng - D.origin.lon) * kx0) / step) * step, fy = Math.round(((c.lat - D.origin.lat) * 110574) / step) * step;
    const gz = elev(fx, fy);
    sun.target.position.set(fx, gz, -fy);
    sun.position.set(fx + dx * 400, gz + dz * 400, -(fy + dy * 400));
    catcher.position.set(fx, 0.03, -fy);
    const on = shadowsWanted() && el > 0.05 && map.getZoom() >= 15.5;
    catcher.visible = on;
    const key = `${fx},${fy},${Math.round(az * 50)},${Math.round(el * 50)},${on}`;
    if (key !== shadowKey || ++shadowTick % 90 === 0) { shadowKey = key; renderer.shadowMap.needsUpdate = on; }
    return on;
  }
  const lodPairs = [];              // tree and bush chunks: [near mesh, far mesh or null] (filled once the trees load)
  const groups = { trees: new THREE.Group(), shrubs: new THREE.Group(), ground: new THREE.Group(), furniture: new THREE.Group(), windows: new THREE.Group() };
  Object.values(groups).forEach((g) => scene.add(g));

  // landmarks
  const lm = buildLandmarks(D);
  scene.add(lm.group);
  levelLandmarks(lm.group);
  const replaced = new Set(lm.replaces);
  // buildings in two sets: the campus, and everything outside it (the neighbourhood and the strips the
  // off-campus buses run through, build_corridor.py). Both get the same walls, windows and night lights; the
  // outside set follows the Surroundings switch.
  function buildingSet(pick, framed = true) {
    const blocks = campusBlocks(D, replaced, () => map.triggerRepaint(), pick);
    blocks.userData.recolour((b) => styleFor(b, D.zones).wall);
    const fac = facades(D, replaced, styleFor, pick, framed);
    // night: the same windows, about 60% of them lit warm yellow (unlit material, so they glow)
    const litWin = (() => {
      const g = fac.windows.geometry.clone(), c = g.attributes.color.clone(), col = new THREE.Color();
      const warm = ['#ffe199', '#ffedbd', '#ffd57a', '#fff4d6'];
      for (let v = 0; v < c.count; v += 6) {
        const on = Math.random() < 0.68;
        col.set(on ? warm[Math.floor(Math.random() * warm.length)] : '#18212a').convertSRGBToLinear();
        for (let k = 0; k < 6 && v + k < c.count; k++) c.setXYZ(v + k, col.r, col.g, col.b);
      }
      g.setAttribute('color', c);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide }));
      m.visible = false; m.frustumCulled = false;
      return m;
    })();
    // ...and a soft glow round every lit window: a larger pane in the same plane, a radial fade, added on top,
    // so the light spills a little onto the wall around the frame
    const winGlow = (() => {
      const src = litWin.geometry, P = src.attributes.position, C = src.attributes.color;
      const pos = [], col = [], uv = [], a = new THREE.Vector3(), b = new THREE.Vector3(), d = new THREE.Vector3(), cen = new THREE.Vector3(), u = new THREE.Vector3(), w = new THREE.Vector3();
      for (let v = 0; v + 5 < P.count; v += 6) {
        if (C.getX(v) + C.getY(v) < 0.4) continue;                     // a dark (unlit) window
        // the quad's corners are v, v+1, v+2 and v+5 (two triangles: 0 1 2, 0 2 5)
        a.fromBufferAttribute(P, v); b.fromBufferAttribute(P, v + 1); d.fromBufferAttribute(P, v + 5);
        u.subVectors(b, a).multiplyScalar(0.5); w.subVectors(d, a).multiplyScalar(0.5);   // half width, half height
        cen.copy(a).add(u).add(w);
        u.multiplyScalar(2.1); w.multiplyScalar(2.6);
        const q = [[-1, -1], [1, -1], [1, 1], [-1, -1], [1, 1], [-1, 1]];
        for (const [i, j] of q) {
          pos.push(cen.x + u.x * i + w.x * j, cen.y + u.y * i + w.y * j, cen.z + u.z * i + w.z * j);
          col.push(C.getX(v), C.getY(v), C.getZ(v)); uv.push((i + 1) / 2, (j + 1) / 2);
        }
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      const cv = document.createElement('canvas'); cv.width = cv.height = 64; const x = cv.getContext('2d');
      const gr = x.createRadialGradient(32, 32, 4, 32, 32, 32);
      gr.addColorStop(0, 'rgba(255,255,255,1)'); gr.addColorStop(0.35, 'rgba(255,255,255,.55)'); gr.addColorStop(1, 'rgba(255,255,255,0)');
      x.fillStyle = gr; x.fillRect(0, 0, 64, 64);
      const m = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), vertexColors: true, transparent: true, opacity: 0.5,
        blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
      m.visible = false; m.frustumCulled = false; m.renderOrder = 3;
      return m;
    })();
    blocks.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
    fac.facade.receiveShadow = true;
    return { blocks, fac, litWin, winGlow };
  }
  const inside = buildingSet((b) => b.u), outside = buildingSet((b) => !b.u, false);
  const sets = [inside, outside];
  scene.add(inside.blocks, outside.blocks);
  groups.windowsOut = new THREE.Group(); groups.facadeOut = new THREE.Group(); scene.add(groups.windowsOut, groups.facadeOut);
  groups.facade = new THREE.Group(); scene.add(groups.facade);
  for (const [set, win, fa] of [[inside, groups.windows, groups.facade], [outside, groups.windowsOut, groups.facadeOut]]) {
    win.add(set.fac.windows, set.fac.glass, set.litWin, set.winGlow); fa.add(set.fac.facade);
  }
  const blocks = inside.blocks, fac = inside.fac;                  // (selection and floors work on the campus set)
  let selMesh = null, floorMesh = null;
  lm.group.traverse((o) => { if (o.isMesh) o.castShadow = o.receiveShadow = true; });
  // (each set marks its own facade as a shadow receiver)

  // Depth: the map's own terrain is a coarser mesh than ours (and changes with distance and tilt), so on slopes
  // it poked up through the roads in patches. The layer clears the map's depth and lays down this instead: our
  // terrain (the same DEM the shaders lift everything onto), invisible, on a 2 km grid that follows the camera,
  // a node exactly on each of the DEM's nodes. Hills still hide what is behind them; roads never fight it.
  const { half: DEPTH_HALF, step: DEPTH_STEP } = terrainGrid(), DEPTH_N = 2 * Math.round(1000 / DEPTH_STEP);
  const depthGround = new THREE.Mesh(new THREE.PlaneGeometry(DEPTH_STEP * DEPTH_N, DEPTH_STEP * DEPTH_N, DEPTH_N, DEPTH_N).rotateX(-Math.PI / 2),
    new THREE.MeshBasicMaterial({ colorWrite: false, polygonOffset: true, polygonOffsetFactor: 2, polygonOffsetUnits: 2 }));
  depthGround.position.y = -0.03; depthGround.renderOrder = -100; depthGround.frustumCulled = false; depthGround.matrixAutoUpdate = true;
  scene.add(depthGround);

  const dtcGlow = [];
  const setDtcNight = (on) => { for (const m of dtcGlow) { m.emissive.set(on ? 0xffc979 : 0x000000); m.emissiveIntensity = on ? (m.name === 'glass' ? 0.9 : 0.55) : 1; } };

  const camera = new THREE.Camera();
  let renderer;
  const layer = {
    id: 'um-three', type: 'custom', renderingMode: '3d',
    onAdd(m, gl) {
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl, antialias: true });
      renderer.autoClear = false;
      renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap;
      renderer.shadowMap.autoUpdate = false;                       // redrawn only when the view or the sun moves
      this.renderer = renderer;                                    // exposed for profiling (renderer.info)
    },
    render(gl, matrix) {
      const z = map.getZoom();
      for (const [k, g] of Object.entries(groups)) g.visible = z >= (layer.night && k.startsWith('windows') ? 13.8 : LOD[k]) && (k.endsWith('Out') ? layer.neighbours !== false : true) && (k === 'windows' || k === 'windowsOut' || k === 'furniture' || (k === 'facade' || k === 'facadeOut' ? layer.realistic !== false : layer.greenery !== false));
      outside.blocks.visible = layer.neighbours !== false;
      // with terrain on, MapLibre lifts its own camera by the ground height at the centre but leaves that out of
      // the matrix it hands custom layers: take it off here so heights above sea level land on the map's ground
      _mm.copy(modelMatrix); _mm.elements[14] -= (map.transform.elevation || 0) * s;
      camera.projectionMatrix = new THREE.Matrix4().fromArray(matrix).multiply(_mm);
      _cp.set(0, 0, -1).applyMatrix4(_inv.copy(camera.projectionMatrix).invert()); setCamPos(_cp);   // the eye, for crowns that fade near it
      placeSun();
      const snap = (v) => -DEPTH_HALF + Math.round((v + DEPTH_HALF) / DEPTH_STEP) * DEPTH_STEP;   // its nodes on the DEM's nodes
      depthGround.position.x = snap(_cp.x); depthGround.position.z = snap(_cp.z);
      // tree level of detail, by each chunk's distance from the camera along the ground
      for (const [near, far] of lodPairs) {
        const d = Math.hypot(near.userData.cx - _cp.x, near.userData.cy + _cp.z) - near.userData.r;
        const close = d < (far ? NEAR_TREES : NEAR_BUSHES);
        near.visible = close; if (far) far.visible = !close;
      }
      renderer.resetState();
      renderer.clearDepth();                                        // drop the map's terrain depth (see depthGround)
      renderer.render(scene, camera);
    },
    greenery: true,
  };
  map.addLayer(layer, beforeId);

  // landmarks modelled in Blender (build_landmark.py, build_library.py -> models/*.glb): each takes the place of
  // its coded version once it has loaded, levelled onto the ground the same way. Their glass reflects the sky
  // by day and glows warm at night, like the windows of the other buildings.
  for (const [key, url, origin] of [['dtc', 'models/dtc.glb?v=1', 'way/278144675'], ['library', 'models/library.glb?v=1', 'way/263611204']]) {
    const coded = lm.models[key]?.group, at = D.buildings.find((x) => x.id === origin);
    if (!coded || !at) continue;
    new GLTFLoader().loadAsync(url).then((gltf) => {
      const wrap = new THREE.Group(), model = gltf.scene;
      model.position.set(at.c[0], 0, -at.c[1]); wrap.add(model);
      model.traverse((o) => {
        if (!o.isMesh) return;
        o.castShadow = o.receiveShadow = true;
        const m = o.material;
        if (!m.map) skyReflect(m);
        if (/glass|slit|skylight/.test(m.name)) dtcGlow.push(m);
      });
      levelLandmarks(wrap);
      coded.visible = false; scene.add(wrap);
      setDtcNight(!!layer.night);
      map.triggerRepaint();
    }).catch((err) => console.warn(url, err));
  }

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
  const P = placeAll(D, replaced), fillTrees = P.fillTrees || [];
  // the broadleaf trees and the round, trimmed and leafy bushes are grown in code (trees.js) instead of
  // Polyfork's low-poly models; palms, tree ferns, bananas, ferns, bougainvillea and flowers stay Polyfork's
  const GROWN = { shade: 'grownRain', lineside: 'grownTall', sculpt: 'grownRound', roundbush: 'grownBushRound', trimmed: 'grownBushTrim', leafy: 'grownBushLeafy' };
  for (const p of P) if (GROWN[p[0]]) p[0] = GROWN[p[0]];
  const need = [...new Set(P.map((p) => p[0]))].filter((k) => ASSETS[k]);
  const loader = new GLTFLoader();
  const assets = {};
  let done = 0;
  await Promise.all(need.map(async (k) => {
    try { assets[k] = await loadAsset(loader, k); } catch (err) { console.warn('Polyfork asset failed', k, err); }
    onProgress?.(++done, need.length);
  }));
  assets.grownRain = heroTree('rain'); assets.grownRound = heroTree('round'); assets.grownTall = heroTree('tall');
  assets.grownBushRound = bushGeometry('round'); assets.grownBushTrim = bushGeometry('trimmed'); assets.grownBushLeafy = bushGeometry('leafy');
  const tm = treeMaterials();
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
  const treeMat = material.clone(); treeMat.userData.camFade = true;   // crowns dissolve round the camera
  // level of detail: a chunk of grown trees within NEAR_TREES m of the camera shows its leaf cards; beyond, a
  // plain crown per tree (same instances, same colours). Grown bushes simply go beyond NEAR_BUSHES m.
  const farMat = new THREE.MeshLambertMaterial({ vertexColors: true });
  const FAR_KIND = { grownRain: 'rain', grownRound: 'round', grownTall: 'tall' }, farGeos = {};
  const withFar = (mesh, kind) => {
    const far = new THREE.InstancedMesh(farGeos[kind] ||= farTree(kind), farMat, mesh.count);
    far.instanceMatrix = mesh.instanceMatrix; far.instanceColor = mesh.instanceColor;
    far.boundingSphere = mesh.boundingSphere; far.castShadow = true; far.visible = false;
    mesh.parent.add(far); lodPairs.push([mesh, far]);
  };
  for (const [key, list] of buckets) {
    const [k, lod] = key.split('|');
    const a = assets[k];
    const grown = k.startsWith('grown');
    const mesh = new THREE.InstancedMesh(a.geo, grown ? tm.list : lod === 'trees' ? treeMat : material, list.length);
    const tint = new THREE.Color();
    list.forEach(([, x, y, h, rot], i) => {
      const f = h / a.height;
      mesh.setMatrixAt(i, m4.compose(v.set(x, 0, -y), q.setFromAxisAngle(up, rot), sc.set(f, f, f)));
      if (grown) mesh.setColorAt(i, tint.setHSL(0.24 + rnd() * 0.08, 0.3, 0.8 + rnd() * 0.18));   // each tree its own green
    });
    if (grown) { mesh.instanceColor.needsUpdate = true; mesh.customDepthMaterial = tm.depth; }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.userData.lod = lod; mesh.userData.cx = mesh.boundingSphere.center.x; mesh.userData.cy = -mesh.boundingSphere.center.z; mesh.userData.r = mesh.boundingSphere.radius;
    if (lod === 'trees') mesh.castShadow = true;
    groups[lod].add(mesh);
    if (FAR_KIND[k]) withFar(mesh, FAR_KIND[k]); else if (k.startsWith('grownBush')) lodPairs.push([mesh, null]);
    counts[k] = (counts[k] || 0) + list.length;
  }
  // canopy fill: a trunk and sixteen small leaf cards (~70 triangles) per tree, at its measured height, in chunks
  if (fillTrees.length) {
    const merged = fillerTree().geo;
    const fb = new Map();
    for (const t of fillTrees) { const k = Math.floor(t[0] / CHUNK) + ',' + Math.floor(t[1] / CHUNK); if (!fb.has(k)) fb.set(k, []); fb.get(k).push(t); }
    const col = new THREE.Color();
    for (const list of fb.values()) {
      const mesh = new THREE.InstancedMesh(merged, tm.list, list.length);
      mesh.customDepthMaterial = tm.depth;
      list.forEach(([x, y, h], i) => {
        const w = h * (0.85 + rnd() * 0.35);
        mesh.setMatrixAt(i, m4.compose(v.set(x, 0, -y), q.setFromAxisAngle(up, rnd() * Math.PI * 2), sc.set(w, h, w)));
        mesh.setColorAt(i, col.setHSL(0.24 + rnd() * 0.09, 0.35, 0.66 + rnd() * 0.2));   // woodland: a little deeper than the street trees
      });
      mesh.instanceMatrix.needsUpdate = true; mesh.instanceColor.needsUpdate = true;
      mesh.computeBoundingSphere();
      mesh.userData.lod = 'trees'; mesh.userData.cx = mesh.boundingSphere.center.x; mesh.userData.cy = -mesh.boundingSphere.center.z; mesh.userData.r = mesh.boundingSphere.radius;
      mesh.castShadow = true;
      groups.trees.add(mesh);
      withFar(mesh, 'filler');
    }
    counts.canopyFill = fillTrees.length;
  }
  // contact shadows under every tree: a soft dark disc about the size of its crown, in the same chunks as the trees
  {
    const cv = document.createElement('canvas'); cv.width = cv.height = 64; const g = cv.getContext('2d');
    const gr = g.createRadialGradient(32, 32, 2, 32, 32, 32); gr.addColorStop(0, 'rgba(0,0,0,0.85)'); gr.addColorStop(0.6, 'rgba(0,0,0,0.45)'); gr.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
    const smat = new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), color: 0x000000, transparent: true, opacity: 0.32, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const sg = new THREE.PlaneGeometry(1, 1); sg.rotateX(-Math.PI / 2);
    const all = [...P.filter((p) => p[5] === 'trees').map((p) => [p[1], p[2], p[3]]), ...fillTrees];
    const sb = new Map();
    for (const t of all) { const k = Math.floor(t[0] / CHUNK) + ',' + Math.floor(t[1] / CHUNK); if (!sb.has(k)) sb.set(k, []); sb.get(k).push(t); }
    for (const list of sb.values()) {
      const mesh = new THREE.InstancedMesh(sg, smat, list.length);
      list.forEach(([x, y, h], i) => { const r = Math.max(1.5, h * 0.62); mesh.setMatrixAt(i, m4.compose(v.set(x, 0.19, -y), q.identity(), sc.set(r, 1, r))); });
      mesh.computeBoundingSphere(); mesh.renderOrder = 2;
      mesh.userData.lod = 'trees'; mesh.userData.cx = mesh.boundingSphere.center.x; mesh.userData.cy = -mesh.boundingSphere.center.z; mesh.userData.r = mesh.boundingSphere.radius;
      groups.trees.add(mesh);
    }
  }
  map.triggerRepaint();
  return {
    replaced: [...replaced], counts, sources: LANDMARK_SOURCES, scene,
    setGreenery(on) { layer.greenery = on; map.triggerRepaint(); },
    // hide small clutter near the camera in street view so it does not block the view
    // for checking a time of day: setSunAt('2026-12-02T03:00:00Z'), or null for now
    setSunAt(t) { layer.sunAt = t; map.triggerRepaint(); },
    setStreetView(on) { layer.street = on; map.triggerRepaint(); },
    setRealistic(on) { layer.realistic = on; map.triggerRepaint(); },
    // night: moonlight instead of sunshine, windows lit
    setNight(on) { layer.night = on; this.applyLight(); setDtcNight(on); for (const t of sets) { t.fac.windows.visible = !on; t.fac.glass.visible = !on; t.litWin.visible = on; t.winGlow.visible = on; } },
    setNeighbours(on) { layer.neighbours = on; map.triggerRepaint(); },
    // rain: an overcast sky, flat grey light and hardly any sun
    setRain(on) { layer.rain = on; this.applyLight(); },
    applyLight() {
      const n = !!layer.night, r = !!layer.rain;
      const L = n ? (r ? [0x8296c4, 0x1c2433, 0.6, 0x9aaccc, 0.15] : [0x7f9ae6, 0x1e2c48, 0.62, 0xa9bce6, 0.26])
        : (r ? [0xc9d1d9, 0x7f857f, 1.55, 0xd6dce3, 0.3] : [0xffffff, 0xb9ad96, 2.1, 0xfff4e0, 1.3]);
      hemi.color.set(L[0]); hemi.groundColor.set(L[1]); hemi.intensity = L[2]; sun.color.set(L[3]); sun.intensity = L[4];
      map.triggerRepaint();
    },
    lamps: P.filter((p) => p[0] === 'lamp').map((p) => [p[1], p[2]]),
    benches: P.filter((p) => p[0] === 'bench').map((p) => [p[1], p[2], p[4]]),
    // colour the campus blocks: colourOf(building, index) -> '#rrggbb'
    setColours(colourOf) { for (const t of sets) t.blocks.userData.recolour(colourOf); map.triggerRepaint(); },
    highlight(b) {
      if (selMesh) { scene.remove(selMesh); selMesh.geometry.dispose(); selMesh = null; }
      if (b) {
        const pts = []; for (let k = 0; k < b.f.length; k += 2) pts.push(new THREE.Vector2(b.f[k], b.f[k + 1]));
        const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: Math.max(b.h - (b.mh || 0), 1) + 0.6, bevelEnabled: false });
        g.rotateX(-Math.PI / 2); g.translate(0, (b.mh || 0) - 0.2, 0);
        selMesh = new THREE.Mesh(g, new THREE.MeshLambertMaterial({ color: 0x1d2b45, transparent: true, opacity: 0.55, depthWrite: false }));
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
