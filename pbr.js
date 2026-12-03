// Shinier materials for Polyfork's flat-coloured models (vehicles, street furniture): each vertex is sorted
// by its colour and height into paint, glass, rubber, bare metal or matte, and gets that surface's roughness
// and metalness; a sky drawn in code is reflected in them. The models and their colours stay as they are.
import * as THREE from 'three';

// ---- the sky they reflect: a cube map painted on canvases (blue overhead, pale haze at the horizon, a warm
// grey ground). No download; three.js prefilters it for rough and smooth surfaces itself.
function face(top, mid, bot, kind) {
  const c = document.createElement('canvas'); c.width = c.height = 64; const x = c.getContext('2d');
  if (kind === 'up') { x.fillStyle = top; x.fillRect(0, 0, 64, 64); }
  else if (kind === 'down') { x.fillStyle = bot; x.fillRect(0, 0, 64, 64); }
  else {
    const g = x.createLinearGradient(0, 0, 0, 64);
    g.addColorStop(0, top); g.addColorStop(0.46, mid); g.addColorStop(0.5, mid); g.addColorStop(0.54, bot); g.addColorStop(1, bot);
    x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  }
  return c;
}
function skyCube(top, mid, bot) {
  const s = face(top, mid, bot, 'side');
  const t = new THREE.CubeTexture([s, s, face(top, mid, bot, 'up'), face(top, mid, bot, 'down'), s, s]);
  t.colorSpace = THREE.SRGBColorSpace; t.needsUpdate = true;
  return t;
}
const DAY = skyCube('#7fa9d6', '#e8eef0', '#8a8676'), NIGHT = skyCube('#0b1220', '#2a2f3a', '#16161a');

// ---- sort the vertices of one model into surfaces: attribute 'pbr' = (roughness, metalness)
// paint: the light parts that take the car's colour; glass: dark parts in the upper half; rubber and trim:
// dark parts low down; bare metal: neutral greys; everything else matte.
// `heights` (optional): each vertex's height and the model's [bottom, top], when the geometry is one part of it
export function addSurfaces(geo, paint = null, heights = null) {
  geo.computeBoundingBox();
  const bb = geo.boundingBox, y0 = heights ? heights.range[0] : bb.min.y, H = Math.max(0.01, (heights ? heights.range[1] : bb.max.y) - y0);
  const c = geo.attributes.color, p = geo.attributes.position, out = new Float32Array(c.count * 2);
  for (let v = 0; v < c.count; v++) {
    const r = c.getX(v), g = c.getY(v), b = c.getZ(v), l = (r + g + b) / 3, sat = Math.max(r, g, b) - Math.min(r, g, b), yRel = ((heights ? heights.y[v] : p.getY(v)) - y0) / H;
    let rough = 0.72, metal = 0;
    if (paint && paint[v]) { rough = 0.32; metal = 0.05; }           // glossy paint (metalness dulls white and silver)
    else if (l < 0.05 && yRel > 0.42) { rough = 0.06; metal = 0.85; }      // windows
    else if (l < 0.05) { rough = 0.88; metal = 0; }                        // tyres, rubber trim
    else if (sat < 0.06 && l < 0.4) { rough = 0.42; metal = 0.6; }         // bumpers, rims, poles, bins
    out[v * 2] = rough; out[v * 2 + 1] = metal;
  }
  geo.setAttribute('pbr', new THREE.BufferAttribute(out, 2));
  return geo;
}

// ---- the material: MeshStandardMaterial reading roughness and metalness from 'pbr'
const mats = [];
export function surfaceMaterial(opts = {}) {
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, envMap: DAY, envMapIntensity: 0.9, roughness: 1, metalness: 1, ...opts });
  m.userData.surfaces = true; m.userData.rigid = true;          // lifted onto the slope as one piece (terrain.js)
  m.onBeforeCompile = function (shader) {
    THREE.Material.prototype.onBeforeCompile.call(this, shader);          // terrain uniforms (terrain.js)
    shader.vertexShader = 'attribute vec2 pbr;\nvarying vec2 vPbr;\n' + shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvPbr = pbr;');
    shader.fragmentShader = 'varying vec2 vPbr;\n' + shader.fragmentShader
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\n\troughnessFactor *= vPbr.x;')
      .replace('#include <metalnessmap_fragment>', '#include <metalnessmap_fragment>\n\tmetalnessFactor *= vPbr.y;');
  };
  m.customProgramCacheKey = () => 'surfaces';
  // clones (the explore code clones materials to recolour a bus or car) keep the surfaces too
  m.clone = function () { const k = THREE.MeshStandardMaterial.prototype.clone.call(this); k.onBeforeCompile = this.onBeforeCompile; k.customProgramCacheKey = this.customProgramCacheKey; k.clone = this.clone; mats.push(k); return k; };
  mats.push(m);
  return m;
}
// night: the sky goes dark, so reflections almost vanish (headlights and street lamps do the work)
export function setSurfacesNight(on) {
  for (const m of [...mats, ...refl]) { m.envMap = on ? NIGHT : DAY; m.envMapIntensity = on ? 0.25 : 0.9; m.needsUpdate = true; }
}
// a loaded model's own glass and metal (the Blender landmarks): the same sky in them, darker at night
const refl = [];
export function skyReflect(m) { m.envMap = DAY; m.envMapIntensity = 0.9; refl.push(m); return m; }
// rain: wet things shine a little more
export function setSurfacesWet(on) {
  for (const m of mats) { m.roughness = on ? 0.7 : 1; m.envMapIntensity = (m.envMap === NIGHT ? 0.25 : 0.9) * (on ? 1.25 : 1); }
}

// the same for a whole loaded model (the player's car, bus and bike): every mesh gets a colour attribute from
// its material, surfaces sorted against the height of the whole model, and the shiny material
export function shinyModel(root) {
  root.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(root), v = new THREE.Vector3();
  root.traverse((o) => {
    if (!o.isMesh || o.isSkinnedMesh) return;
    let g = o.geometry.clone(); if (g.index) g = g.toNonIndexed();
    // the part's colour stays on the material (explore.js recolours buses and cars through it); the vertex
    // colours stay as they were; the sorting looks at both together
    const n = g.attributes.position.count, src = g.attributes.color, mc = o.material?.color?.clone() || new THREE.Color(1, 1, 1), c = new Float32Array(n * 3);
    const vc = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      vc[i * 3] = src ? src.getX(i) : 1; vc[i * 3 + 1] = src ? src.getY(i) : 1; vc[i * 3 + 2] = src ? src.getZ(i) : 1;   // getX: undoes normalised ints
      c[i * 3] = vc[i * 3] * mc.r; c[i * 3 + 1] = vc[i * 3 + 1] * mc.g; c[i * 3 + 2] = vc[i * 3 + 2] * mc.b;
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3));
    // height of each vertex within the whole model, for the sorting
    const ys = new Float32Array(n); for (let i = 0; i < n; i++) ys[i] = v.fromBufferAttribute(g.attributes.position, i).applyMatrix4(o.matrixWorld).y;
    const paint = new Uint8Array(n);
    for (let i = 0; i < n; i++) { const r = c[i * 3], gg = c[i * 3 + 1], b = c[i * 3 + 2], l = (r + gg + b) / 3, sat = Math.max(r, gg, b) - Math.min(r, gg, b); paint[i] = l > 0.25 && sat < 0.5 ? 1 : 0; }
    addSurfaces(g, paint, { y: ys, range: [box.min.y, box.max.y] });
    g.setAttribute('color', new THREE.BufferAttribute(vc, 3));
    o.geometry = g; o.material = surfaceMaterial({ color: mc }); o.frustumCulled = false;
  });
  return root;
}
