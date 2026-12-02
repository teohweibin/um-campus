// The promenade round Tasik Varsiti: a footpath a few metres back from the water, all the way round, as people
// walk it. OpenStreetMap maps only pieces of it, so it is drawn from the lake's own outline: smoothed, then
// pushed outwards. Used for the paving (world.js), the trees along it (scene3d.js) and walking/cycling (explore.js).
const LAKE = 'Tasik Varsiti';
export const PATH_OFFSET = 7, PATH_WIDTH = 2.6;      // metres from the water to the path's centre line; its width

let cache = null;
export function lakeRing(D, offset = PATH_OFFSET) {
  const w = D.water.find((x) => x.n === LAKE && x.f);
  if (!w) return null;
  let P = []; for (let i = 0; i < w.f.length; i += 2) P.push([w.f[i], w.f[i + 1]]);
  if (P.length > 2 && P[0][0] === P.at(-1)[0] && P[0][1] === P.at(-1)[1]) P.pop();
  for (let k = 0; k < 2; k++) {                       // Chaikin: round the corners so the offset can't fold over itself
    const Q = [];
    for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; Q.push([a[0] * 0.75 + b[0] * 0.25, a[1] * 0.75 + b[1] * 0.25], [a[0] * 0.25 + b[0] * 0.75, a[1] * 0.25 + b[1] * 0.75]); }
    P = Q;
  }
  let A = 0; for (let i = 0; i < P.length; i++) { const a = P[i], b = P[(i + 1) % P.length]; A += a[0] * b[1] - b[0] * a[1]; }
  const out = A > 0 ? -1 : 1;                          // the left normal points inside a counter-clockwise ring
  const R = P.map((p, i) => {
    const a = P[(i - 1 + P.length) % P.length], b = P[(i + 1) % P.length], dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
    return [p[0] + (-dy / L) * out * offset, p[1] + (dx / L) * out * offset];
  });
  R.push(R[0]);
  return { pts: R, water: w.f };
}
export function promenade(D) { return (cache ||= lakeRing(D) || { pts: [] }); }
