// Detail for the 3D streets, painted on canvases (no downloads): asphalt grain with a few darker patches,
// and pavement blocks laid in a running bond with grout lines. The street mesh keeps its vertex colours
// (asphalt, pavements, lines, kerbs); the shader multiplies the grain in, picking paving where the vertex
// colour is the sandy pavement colour. Both are sampled by ground position, so nothing needs UVs.
import * as THREE from 'three';
import { camPosUniform } from './terrain.js?v=7';

let s = 4271;
const r = () => ((s = (s * 16807) % 2147483647) / 2147483647);

// red: fine aggregate speckle; green: soft blotches (patching, oil, wear) to break the repeat
function asphalt() {
  const N = 256, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d');
  const img = x.createImageData(N, N), d = img.data;
  const blot = new Float32Array(N * N);
  for (let k = 0; k < 26; k++) {                                   // soft blotches, wrapped so the tile repeats cleanly
    const cx = r() * N, cy = r() * N, rad = 18 + r() * 46, a = (r() < 0.5 ? -1 : 1) * (0.4 + r() * 0.6);
    for (let y = -rad; y <= rad; y++) for (let xx = -rad; xx <= rad; xx++) {
      const q = Math.hypot(xx, y) / rad; if (q > 1) continue;
      const px = ((Math.floor(cx + xx) % N) + N) % N, py = ((Math.floor(cy + y) % N) + N) % N;
      blot[py * N + px] += a * (1 - q * q);
    }
  }
  for (let i = 0; i < N * N; i++) {
    const speck = r(), stone = r() < 0.05 ? (r() < 0.5 ? -0.35 : 0.3) : 0;   // the odd light or dark stone
    d[i * 4] = Math.max(0, Math.min(255, 128 + (speck - 0.5) * 70 + stone * 255));
    d[i * 4 + 1] = Math.max(0, Math.min(255, 128 + Math.tanh(blot[i] * 2.2) * 120));   // patches strong enough to survive mipmapping
    d[i * 4 + 2] = 128; d[i * 4 + 3] = 255;
  }
  x.putImageData(img, 0, 0);
  return c;
}
// pavement: 4 x 8 blocks per tile (60 x 30 cm), every other row shifted by half a block, each block its own shade
function paving() {
  const N = 256, c = document.createElement('canvas'); c.width = c.height = N; const x = c.getContext('2d');
  x.fillStyle = 'rgb(80,80,80)'; x.fillRect(0, 0, N, N);          // grout
  const bw = N / 4, bh = N / 8;
  for (let row = 0; row < 8; row++) for (let col = -1; col < 5; col++) {
    const off = row % 2 ? bw / 2 : 0, v = 200 + Math.floor((r() - 0.5) * 46);
    x.fillStyle = `rgb(${v},${v},${v})`;
    x.fillRect(col * bw + off + 2.5, row * bh + 2.5, bw - 5, bh - 5);
  }
  const img = x.getImageData(0, 0, N, N), d = img.data;            // a little grain on every block
  for (let i = 0; i < N * N; i++) { const g = (r() - 0.5) * 22; d[i * 4] += g; d[i * 4 + 1] += g; d[i * 4 + 2] += g; }
  x.putImageData(img, 0, 0);
  return c;
}
const tex = (canvas) => { const t = new THREE.CanvasTexture(canvas); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; t.colorSpace = THREE.NoColorSpace; return t; };

// patch a vertex-coloured street material (MeshLambertMaterial) to multiply the detail in
export function detailStreets(material) {
  const tA = tex(asphalt()), tP = tex(paving());
  material.onBeforeCompile = function (shader) {
    THREE.Material.prototype.onBeforeCompile.call(this, shader);    // terrain uniforms (terrain.js)
    shader.uniforms.tAsph = { value: tA }; shader.uniforms.tPave = { value: tP };
    // the map's own terrain can sit up to ~15 cm above the street surface, and its detail changes as the camera
    // moves, so bits of it flickered through the roads. Each street vertex is drawn 40 cm nearer the camera along
    // its line of sight: the picture doesn't move, but the streets win the depth test against the terrain.
    shader.uniforms.uCamPos = camPosUniform;
    shader.vertexShader = 'uniform vec3 uCamPos;\nvarying vec2 vGround;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', '#include <begin_vertex>\n\tvGround = ( modelMatrix * vec4( transformed, 1.0 ) ).xz;')
      .replace('#include <project_vertex>', [
        'vec4 wpS = terrLift( modelMatrix * vec4( transformed, 1.0 ) );',
        'vec3 toCam = uCamPos - wpS.xyz; float dc = length( toCam );',
        'wpS.xyz += toCam / max( dc, 1e-3 ) * min( 0.4, dc * 0.5 );',
        'vec4 mvPosition = viewMatrix * wpS;',
        'gl_Position = projectionMatrix * mvPosition;'].join('\n'));
    shader.fragmentShader = 'uniform sampler2D tAsph; uniform sampler2D tPave; varying vec2 vGround;\n' + shader.fragmentShader.replace('#include <color_fragment>', [
      '#include <color_fragment>',
      '{',
      '  vec3 vc = vColor.rgb; float lum = dot( vc, vec3( 0.3333 ) ), sat = max( vc.r, max( vc.g, vc.b ) ) - min( vc.r, min( vc.g, vc.b ) );',
      '  float walk = smoothstep( 0.03, 0.07, vc.r - vc.b ) * step( sat, 0.35 ) * step( 0.12, lum );',   // warm, unsaturated: pavements (asphalt is neutral grey, lines are saturated)
      '  vec2 a = texture2D( tAsph, vGround / 3.5 ).rg, mid = texture2D( tAsph, vGround / 11.0 ).rg, big = texture2D( tAsph, vGround / 37.0 ).rg;',
      '  float grain = mix( 0.82, 1.16, a.r ) * mix( 0.78, 1.2, mid.g ) * mix( 0.8, 1.16, big.g );',   // stone grain, patches, wear
      '  float pave = mix( 0.5, 1.12, texture2D( tPave, vGround / 2.4 ).r ) * mix( 0.93, 1.05, big.g );',
      '  diffuseColor.rgb *= mix( grain, pave, walk );',
      '}'].join('\n'));
  };
  material.customProgramCacheKey = () => 'streetDetail';
  material.needsUpdate = true;
}
