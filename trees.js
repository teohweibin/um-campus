// Trees drawn in code: a tapered trunk, a few limbs, and a crown of leaf cards (small quads that show a
// cluster of leaves through an alpha-tested texture painted on a canvas). Each card is lit as if it sat on
// the surface of the crown, so the tree reads round rather than flat. Everything is made once, at unit
// height, and instanced: a hero tree is about 160 triangles, a woodland filler about 70.
import * as THREE from 'three';

// deterministic random, so every visit grows the same trees
let s = 9137;
const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);

// ---- the leaf texture: a few hundred leaves round a centre, darker underneath, with thin twigs.
// The top-left corner is a solid patch: bark faces point their UVs there so they cast whole shadows.
let leafTex = null;
export function leafTexture() {
  if (leafTex) return leafTex;
  const N = 256, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d');
  x.fillStyle = '#ffffff'; x.fillRect(0, 0, 10, 10);
  x.strokeStyle = 'rgba(92, 70, 50, .9)'; x.lineCap = 'round';
  for (let i = 0; i < 7; i++) {                                   // twigs
    const a = r() * Math.PI * 2, L = 60 + r() * 50; x.lineWidth = 2.4 - i * 0.2;
    x.beginPath(); x.moveTo(128, 140); x.quadraticCurveTo(128 + Math.cos(a) * L * 0.5, 140 + Math.sin(a) * L * 0.4, 128 + Math.cos(a) * L, 128 + Math.sin(a) * L * 0.8); x.stroke();
  }
  const leaves = [];
  for (let i = 0; i < 420; i++) {
    const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 104;
    leaves.push([128 + Math.cos(a) * d, 128 + Math.sin(a) * d * 0.9, r() * Math.PI, 0.75 + r() * 0.5]);
  }
  leaves.sort((p, q) => q[1] - p[1]);                             // lower leaves first, so the top ones overlap them
  for (const [lx, ly, rot, k] of leaves) {
    const shade = 0.55 + 0.45 * (1 - (ly - 24) / 208) + (r() - 0.5) * 0.18;  // lit from above
    const g = Math.round(150 * shade + 40), rr = Math.round(g * (0.55 + r() * 0.15)), b = Math.round(g * (0.32 + r() * 0.1));
    x.fillStyle = `rgb(${rr},${g},${b})`;
    x.beginPath(); x.ellipse(lx, ly, 8.5 * k, 3.8 * k, rot, 0, Math.PI * 2); x.fill();
    x.strokeStyle = `rgba(255,255,255,.18)`; x.lineWidth = 0.8;            // a midrib catching the light
    x.beginPath(); x.moveTo(lx - Math.cos(rot) * 7 * k, ly - Math.sin(rot) * 7 * k); x.lineTo(lx + Math.cos(rot) * 7 * k, ly + Math.sin(rot) * 7 * k); x.stroke();
  }
  leafTex = new THREE.CanvasTexture(c); leafTex.colorSpace = THREE.SRGBColorSpace; leafTex.anisotropy = 4;
  return leafTex;
}

// ---- geometry builders (non-indexed: position, normal, color, uv)
function Buf() { return { p: [], n: [], c: [], uv: [] }; }
const BARK_UV = [0.02, 0.98];
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3();
// a tapered limb from a to b, radius r0 at a and r1 at b, with `seg` sides
function limb(B, a, b, r0, r1, seg, col) {
  _d.subVectors(b, a).normalize();
  _u.set(0, 1, 0); if (Math.abs(_d.y) > 0.9) _u.set(1, 0, 0);
  const e1 = new THREE.Vector3().crossVectors(_d, _u).normalize(), e2 = new THREE.Vector3().crossVectors(_d, e1);
  const ring = (o, rad, k) => _w.copy(e1).multiplyScalar(Math.cos(k / seg * Math.PI * 2) * rad).addScaledVector(e2, Math.sin(k / seg * Math.PI * 2) * rad).add(o).clone();
  const nrm = (k) => e1.clone().multiplyScalar(Math.cos(k / seg * Math.PI * 2)).addScaledVector(e2, Math.sin(k / seg * Math.PI * 2));
  for (let k = 0; k < seg; k++) {
    const p00 = ring(a, r0, k), p01 = ring(a, r0, k + 1), p10 = ring(b, r1, k), p11 = ring(b, r1, k + 1), n0 = nrm(k), n1 = nrm(k + 1);
    for (const [p, n] of [[p00, n0], [p10, n0], [p11, n1], [p00, n0], [p11, n1], [p01, n1]]) {
      B.p.push(p.x, p.y, p.z); B.n.push(n.x, n.y, n.z); B.c.push(...col); B.uv.push(...BARK_UV);
    }
  }
}
// a leaf card centred at p, size w, random orientation; its normal is the crown's surface normal there.
// Drawn twice (both windings, same normal) instead of double-sided, so both faces light the same.
function card(B, p, w, normal, tint) {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * Math.PI, r() * Math.PI * 2, r() * Math.PI));
  const ex = new THREE.Vector3(w / 2, 0, 0).applyQuaternion(q), ey = new THREE.Vector3(0, w / 2, 0).applyQuaternion(q);
  const c = [p.clone().sub(ex).sub(ey), p.clone().add(ex).sub(ey), p.clone().add(ex).add(ey), p.clone().sub(ex).add(ey)];
  const uv = [[0.06, 0.06], [0.94, 0.06], [0.94, 0.94], [0.06, 0.94]];
  for (const order of [[0, 1, 2, 0, 2, 3], [0, 2, 1, 0, 3, 2]]) for (const i of order) {
    B.p.push(c[i].x, c[i].y, c[i].z); B.n.push(normal.x, normal.y, normal.z); B.c.push(...tint); B.uv.push(...uv[i]);
  }
}
function toGeometry(bark, leaf) {
  const g = new THREE.BufferGeometry(), all = (k) => [...bark[k], ...leaf[k]];
  g.setAttribute('position', new THREE.Float32BufferAttribute(all('p'), 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(all('n'), 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(all('c'), 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(all('uv'), 2));
  const nb = bark.p.length / 3; g.addGroup(0, nb, 0); g.addGroup(nb, leaf.p.length / 3, 1);
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}
const linear = (hex) => { const c = new THREE.Color(hex).convertSRGBToLinear(); return [c.r, c.g, c.b]; };

// ---- the three hero shapes, at unit height
// rain: a wide umbrella like the rain trees and angsana on campus; round: a full rounded crown; tall: narrow, upright
const KINDS = {
  rain: { trunk: 0.42, cy: 0.7, rx: 0.56, ry: 0.2, limbs: 6, cards: 40, size: 0.2 },
  round: { trunk: 0.36, cy: 0.62, rx: 0.36, ry: 0.3, limbs: 5, cards: 34, size: 0.19 },
  tall: { trunk: 0.3, cy: 0.64, rx: 0.24, ry: 0.36, limbs: 4, cards: 30, size: 0.16 },
};
export function heroTree(kind) {
  const K = KINDS[kind], bark = Buf(), leaf = Buf(), barkCol = linear('#8a7058');
  const top = new THREE.Vector3(0, K.trunk, 0), C = new THREE.Vector3(0, K.cy, 0);
  limb(bark, new THREE.Vector3(0, 0, 0), top, 0.03, 0.02, 6, barkCol);
  for (let i = 0; i < K.limbs; i++) {
    const a = (i / K.limbs + r() * 0.1) * Math.PI * 2, out = K.rx * (0.55 + r() * 0.2);
    const end = new THREE.Vector3(Math.cos(a) * out, K.cy - K.ry * 0.1 + r() * K.ry * 0.4, Math.sin(a) * out);
    const mid = top.clone().lerp(end, 0.5); mid.y += 0.04;
    limb(bark, top, mid, 0.017, 0.011, 4, barkCol); limb(bark, mid, end, 0.011, 0.005, 4, barkCol);
  }
  for (let i = 0; i < K.cards; i++) {
    const a = r() * Math.PI * 2, el = Math.acos(1 - 2 * r()) - Math.PI / 2, d = 0.55 + 0.45 * Math.sqrt(r());
    const nx = Math.cos(el) * Math.cos(a), ny = Math.sin(el), nz = Math.cos(el) * Math.sin(a);
    const p = new THREE.Vector3(nx * K.rx * d, Math.max(ny, -0.6) * K.ry * d, nz * K.rx * d).add(C);
    const n = new THREE.Vector3(nx / K.rx, ny / K.ry * 0.8 + 0.35, nz / K.rx).normalize();
    const v = 0.85 + r() * 0.25; card(leaf, p, K.size * (0.85 + r() * 0.35), n, [v * (0.92 + r() * 0.1), v, v * (0.9 + r() * 0.1)]);
  }
  return { geo: toGeometry(bark, leaf), height: 1 };
}
// woodland filler: a trunk and sixteen small leaf cards round the crown. Woodland trees are tall (often
// 20-30 m), so the cards stay small (about a quarter of the height) to keep each painted leaf leaf-sized.
export function fillerTree() {
  const bark = Buf(), leaf = Buf(), barkCol = linear('#8a7058'), C = new THREE.Vector3(0, 0.66, 0), rx = 0.36, ry = 0.26;
  limb(bark, new THREE.Vector3(0, 0, 0), new THREE.Vector3(0, 0.56, 0), 0.025, 0.016, 4, barkCol);
  for (let i = 0; i < 16; i++) {
    const a = r() * Math.PI * 2, el = Math.acos(1 - 2 * r()) - Math.PI / 2, d = 0.5 + 0.5 * Math.sqrt(r());
    const nx = Math.cos(el) * Math.cos(a), ny = Math.sin(el), nz = Math.cos(el) * Math.sin(a);
    const p = new THREE.Vector3(nx * rx * d, Math.max(ny, -0.5) * ry * d, nz * rx * d).add(C);
    const n = new THREE.Vector3(nx / rx, ny / ry * 0.8 + 0.35, nz / rx).normalize();
    const v = 0.85 + r() * 0.25; card(leaf, p, 0.26 + r() * 0.07, n, [v * (0.92 + r() * 0.1), v, v * (0.9 + r() * 0.1)]);
  }
  return { geo: toGeometry(bark, leaf), height: 1 };
}

// ---- bushes, at unit height: leaf cards packed round a low dome, no trunk. round: a loose ball; trimmed: a
// clipped hedge block, denser and flatter on top; leafy: a broad, open mound
const BUSHES = {
  round: { rx: 0.5, ry: 0.46, cy: 0.5, cards: 48, size: 0.5, flat: 0 },
  trimmed: { rx: 0.58, ry: 0.4, cy: 0.52, cards: 56, size: 0.44, flat: 1 },
  leafy: { rx: 0.64, ry: 0.42, cy: 0.48, cards: 44, size: 0.56, flat: 0 },
};
export function bushGeometry(kind) {
  const K = BUSHES[kind], bark = Buf(), leaf = Buf(), C = new THREE.Vector3(0, K.cy, 0);
  for (let i = 0; i < K.cards; i++) {
    const a = r() * Math.PI * 2, el = Math.acos(1 - 2 * r()) - Math.PI / 2, d = 0.35 + 0.65 * Math.sqrt(r());   // some deep inside, to fill the middle
    let nx = Math.cos(el) * Math.cos(a), ny = Math.sin(el), nz = Math.cos(el) * Math.sin(a);
    if (K.flat) ny = Math.min(ny, 0.75);                               // clipped top
    const p = new THREE.Vector3(nx * K.rx * d, Math.max(ny, -0.85) * K.ry * d, nz * K.rx * d).add(C);
    const n = new THREE.Vector3(nx / K.rx, ny / K.ry * 0.8 + 0.3, nz / K.rx).normalize();
    const v = 0.82 + r() * 0.28; card(leaf, p, K.size * (0.85 + r() * 0.3), n, [v * (0.92 + r() * 0.1), v, v * (0.88 + r() * 0.1)]);
  }
  return { geo: toGeometry(bark, leaf), height: 1 };
}

// ---- far away: the same shape as one plain faceted crown on a trunk (about 30 triangles, opaque, no texture).
// Chunks of trees switch to this beyond a few hundred metres, where the leaf cards are a few pixels anyway.
const FAR = { rain: [0.42, 0.7, 0.56, 0.22], round: [0.36, 0.62, 0.38, 0.32], tall: [0.3, 0.64, 0.26, 0.38], filler: [0.56, 0.66, 0.36, 0.28] };
export function farTree(kind) {
  const [trunkTop, cy, rx, ry] = FAR[kind];
  const paint = (g, col) => { g = g.toNonIndexed(); const n = g.attributes.position.count, c = new Float32Array(n * 3); for (let i = 0; i < n; i++) c.set(col, i * 3); g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.deleteAttribute('uv'); return g; };
  const trunk = paint(new THREE.CylinderGeometry(0.02, 0.03, trunkTop, 5).translate(0, trunkTop / 2, 0), linear('#6e5844'));
  const crown = paint(new THREE.IcosahedronGeometry(1, 0).scale(rx, ry, rx).translate(0, cy, 0), linear('#5f8f45'));
  const g = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'color']) {
    const a = trunk.attributes[k].array, b = crown.attributes[k].array, out = new Float32Array(a.length + b.length);
    out.set(a); out.set(b, a.length); g.setAttribute(k, new THREE.BufferAttribute(out, 3));
  }
  return g;
}

// ---- materials: bark (vertex colour) and leaves (alpha-tested texture); both dissolve near the camera
export function treeMaterials() {
  const map = leafTexture();
  const bark = new THREE.MeshLambertMaterial({ vertexColors: true });
  const leaves = new THREE.MeshLambertMaterial({ vertexColors: true, map, alphaTest: 0.42 });
  bark.userData.camFade = leaves.userData.camFade = true;
  // shadows cut out the same leaves (bark UVs point at the solid corner of the texture)
  const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, map, alphaTest: 0.42 });
  return { list: [bark, leaves], depth };
}
