// Real ground: everything in the three.js layer stands on the same terrain MapLibre drapes the map on.
// data/terrain.bin holds heights sampled from the AWS Terrain Tiles the map uses (build_terrain.py).
// The scene is still built flat (y = height above the ground); the vertex shaders add the ground height under
// each vertex, so streets, trees, people and cars follow the slopes without every placement knowing about it.
// Buildings pre-subtract it (flattenOnGround) so their roofs stay level.
import * as THREE from 'three';

const U = { tTerr: { value: null }, uTerr: { value: new THREE.Vector4(1, 1, 2, 0) }, uCamPos: { value: new THREE.Vector3(0, -1e5, 0) }, uFocus: { value: new THREE.Vector3(0, 0, 0) } };   // uFocus: player x, scene z, on   // half, step, n, on
let H = null, N = 2, HALF = 1, STEP = 1;

// height (metres above sea level) at local x east / y north, bilinear like the shader
export function elev(x, y) {
  if (!H) return 0;
  let u = (x + HALF) / STEP, v = (HALF - y) / STEP;
  u = Math.min(Math.max(u, 0), N - 1.001); v = Math.min(Math.max(v, 0), N - 1.001);
  const i = Math.floor(u), j = Math.floor(v), fu = u - i, fv = v - j, k = j * N + i;
  return (H[k] * (1 - fu) + H[k + 1] * fu) * (1 - fv) + (H[k + N] * (1 - fu) + H[k + N + 1] * fu) * fv;
}
export const terrainOn = () => U.uTerr.value.w > 0;
export const terrainGrid = () => ({ half: HALF, step: STEP });   // the DEM's node spacing (terrain.json)

export async function loadTerrain() {
  try {
    const [meta, buf] = await Promise.all([fetch('data/terrain.json?v=2').then((r) => r.json()), fetch('data/terrain.bin?v=2').then((r) => r.arrayBuffer())]);
    const q = new Uint16Array(buf); N = meta.n; HALF = meta.half; STEP = meta.step;
    H = new Float32Array(q.length); for (let i = 0; i < q.length; i++) H[i] = q[i] / 100 - 50;
    const tex = new THREE.DataTexture(H, N, N, THREE.RedFormat, THREE.FloatType);
    tex.minFilter = tex.magFilter = THREE.NearestFilter; tex.needsUpdate = true;
    U.tTerr.value = tex; U.uTerr.value.set(HALF, STEP, N, 1);
    return meta;
  } catch (e) { console.warn('terrain', e); return null; }
}

// ---- GLSL: terrH(scene xz) and terrLift(world position)
export const TERR_GLSL = `
uniform highp sampler2D tTerr; uniform vec4 uTerr;
float terrH(vec2 sxz) {
  if (uTerr.w < 0.5) return 0.0;
  vec2 uv = clamp(vec2(sxz.x + uTerr.x, uTerr.x + sxz.y) / uTerr.y, vec2(0.0), vec2(uTerr.z - 1.001));
  vec2 i = floor(uv), f = uv - i; ivec2 c = ivec2(i);
  float a = texelFetch(tTerr, c, 0).r, b = texelFetch(tTerr, c + ivec2(1, 0), 0).r;
  float d = texelFetch(tTerr, c + ivec2(0, 1), 0).r, e = texelFetch(tTerr, c + ivec2(1, 1), 0).r;
  return mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
}
vec4 terrLift(vec4 wp) { wp.y += terrH(wp.xz); return wp; }
`;
// vertex stage only: '#define attribute in' is set for vertex shaders alone in WebGL2
THREE.ShaderChunk.common += `\n#ifdef attribute\n${TERR_GLSL}\n#endif\n`;
THREE.ShaderChunk.project_vertex = THREE.ShaderChunk.project_vertex.replace(
  'mvPosition = modelViewMatrix * mvPosition;', 'mvPosition = viewMatrix * terrLift( modelMatrix * mvPosition );');
THREE.ShaderChunk.worldpos_vertex = THREE.ShaderChunk.worldpos_vertex.replace(
  'worldPosition = modelMatrix * worldPosition;', 'worldPosition = terrLift( modelMatrix * worldPosition );');
THREE.ShaderLib.sprite.vertexShader = THREE.ShaderLib.sprite.vertexShader.replace(
  'vec4 mvPosition = modelViewMatrix * vec4( 0.0, 0.0, 0.0, 1.0 );', 'vec4 mvPosition = viewMatrix * terrLift( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) );');
// every material gets the terrain uniforms (no material in this project sets its own onBeforeCompile).
// Materials marked userData.camFade (tree crowns) dissolve within a few metres of the camera, so the chase
// camera never sits inside a crown on the slopes.
// Materials marked userData.rigid (vehicles, people, street furniture) are not bent vertex by vertex over the
// ground: each object is lifted by the ground under its own origin and tilted to the slope there (a plane
// fitted over 8 m), so a 12 m bus crossing the top of a rise stays straight instead of folding with the hill.
const RIGID_GLSL = `
vec3 rigidOrigin() {
#ifdef USE_INSTANCING
  return ( modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
#else
  return ( modelMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ) ).xyz;
#endif
}
vec4 terrLiftRigid( vec4 wp ) {
  vec3 o = rigidOrigin();
  float h0 = terrH( o.xz );
  float gx = ( terrH( o.xz + vec2( 4.0, 0.0 ) ) - terrH( o.xz - vec2( 4.0, 0.0 ) ) ) / 8.0;
  float gz = ( terrH( o.xz + vec2( 0.0, 4.0 ) ) - terrH( o.xz - vec2( 0.0, 4.0 ) ) ) / 8.0;
  wp.y += h0 + gx * ( wp.x - o.x ) + gz * ( wp.z - o.z );
  return wp;
}`;
THREE.Material.prototype.onBeforeCompile = function (shader) {
  shader.uniforms.tTerr = U.tTerr; shader.uniforms.uTerr = U.uTerr;
  if (this.userData.rigid && shader.vertexShader.includes('#include <project_vertex>')) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' + RIGID_GLSL)
      .replace('#include <project_vertex>', THREE.ShaderChunk.project_vertex.replace('terrLift(', 'terrLiftRigid('))
      .replace('#include <worldpos_vertex>', THREE.ShaderChunk.worldpos_vertex.replace('terrLift(', 'terrLiftRigid('));
  }
  if (!this.userData.camFade || !shader.vertexShader.includes('#include <project_vertex>')) return;
  shader.uniforms.uCamPos = U.uCamPos; shader.uniforms.uFocus = U.uFocus;
  shader.vertexShader = 'uniform vec3 uCamPos; uniform vec3 uFocus;\nvarying float vCamD;\n' + shader.vertexShader.replace('#include <project_vertex>', [
    '#include <project_vertex>',
    '#ifdef USE_INSTANCING',
    '  vec4 io = modelMatrix * instanceMatrix * vec4( 0.0, 0.0, 0.0, 1.0 ); vCamD = uCamPos.y - terrH( uCamPos.xz ) > 25.0 ? 1e4 : distance( io.xz, uCamPos.xz );',   // a low camera: the whole tree goes, by its trunk
    '  if ( uFocus.z > 0.5 && vCamD < 1e3 ) { vec2 a = uCamPos.xz, ab = vec2( uFocus.x, uFocus.y ) - a; float t = clamp( dot( io.xz - a, ab ) / max( dot( ab, ab ), 1.0 ), 0.0, 0.92 );',
    '    vCamD = min( vCamD, distance( io.xz, a + ab * t ) + 2.0 ); }',   // and the trees standing between the camera and the player
    '#else',
    '  vCamD = 1e4;',
    '#endif'].join('\n'));
  shader.fragmentShader = 'varying float vCamD;\n' + shader.fragmentShader.replace('void main() {', 'void main() {\n\tif ( vCamD < 9.0 && ( vCamD < 6.5 || mod( floor( gl_FragCoord.x ) + floor( gl_FragCoord.y ), 2.0 ) < 1.0 ) ) discard;');
};
Object.defineProperty(THREE.Material.prototype, 'customProgramCacheKey', { value: function () { return (this.userData.camFade ? 'camFade' : '') + (this.userData.rigid ? 'rigid' : ''); }, writable: true });
// the camera's position in scene space, set by the layer every frame
export const setCamPos = (v) => U.uCamPos.value.copy(v);
export const camPosUniform = U.uCamPos;                  // for shaders that need the camera (ground.js)
// the player in explore mode (local x east, y north), or null: trees between the camera and the player fade too
export const setFocus = (x, y) => { if (x == null) U.uFocus.value.z = 0; else U.uFocus.value.set(x, -y, 1); };

// frustum culling works on the flat positions: lift the test sphere onto the ground too
const _s = new THREE.Sphere();
THREE.Frustum.prototype.intersectsObject = function (object) {
  if (object.boundingSphere !== undefined) { if (object.boundingSphere === null) object.computeBoundingSphere(); _s.copy(object.boundingSphere).applyMatrix4(object.matrixWorld); }
  else { const g = object.geometry; if (g.boundingSphere === null) g.computeBoundingSphere(); _s.copy(g.boundingSphere).applyMatrix4(object.matrixWorld); }
  if (H) { _s.center.y += elev(_s.center.x, -_s.center.z); _s.radius = _s.radius * 1.08 + 3; }
  return this.intersectsSphere(_s);
};
THREE.Frustum.prototype.intersectsSprite = function (sprite) {
  _s.center.set(0, 0, 0); _s.radius = 0.7071067811865476 * 2; _s.applyMatrix4(sprite.matrixWorld);
  if (H) _s.center.y += elev(_s.center.x, -_s.center.z);
  return this.intersectsSphere(_s);
};

// buildings: keep roofs level. The vertices are given in scene space (x, y up, z = -north) with y measured from
// the ground; ground-level vertices (y < 0.3) go down to the lower of the local ground and the building's
// anchor ground, so walls reach the slope; the rest sits on the anchor. The shader then adds elev() back.
export function flattenOnGround(pos, from, to, ax, ay) {
  if (!H) return;
  const ha = elev(ax, ay);
  for (let v = from; v < to; v++) {
    const x = pos.getX(v), y = pos.getY(v), z = pos.getZ(v), e = elev(x, -z);
    pos.setY(v, (y < 0.3 ? Math.min(e, ha) - 0.6 + y : ha + y) - e);
  }
  pos.needsUpdate = true;
}
// the same for plain arrays [x, y, z, x, y, z, …]
export function flattenArray(p, from, to, ax, ay) {
  if (!H) return;
  const ha = elev(ax, ay);
  for (let k = from; k < to; k += 3) { const e = elev(p[k], -p[k + 2]), y = p[k + 1]; p[k + 1] = (y < 0.3 ? Math.min(e, ha) - 0.6 + y : ha + y) - e; }
}
