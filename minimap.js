// Minimap for the 3D explore modes: a round map in the corner, turned with the camera (what is ahead is up),
// the player as an arrow in the middle. Drawn on a canvas from campus.json (water, green, roads, buildings,
// landmark names) about ten times a second; tap it to switch between near (150 m) and wide (400 m).
import { promenade } from './lakeside.js?v=1';

const PAL = {
  day: { bg: '#efe9dc', water: '#a9cdd0', green: '#cfe0b0', wood: '#b9d39a', road: '#ffffff', casing: '#cfc6b4', path: '#e2d9c6',
    bld: '#ddd4c3', campus: '#cbbd9f', edge: '#b9ad94', text: '#1c2738', halo: '#f6f3e9', route: '#1d2b45', me: '#1d2b45', ring: '#c2a46a' },
  night: { bg: '#161c23', water: '#24394a', green: '#1f2c24', wood: '#22332a', road: '#3a434d', casing: '#262d35', path: '#2c333b',
    bld: '#262d36', campus: '#323b46', edge: '#3c4652', text: '#e3e8ec', halo: '#12171d', route: '#d4b77c', me: '#d4b77c', ring: '#d4b77c' },
};
const WOODS = new Set(['wood', 'forest', 'nature_reserve', 'scrub']);

export function setupMinimap({ map, D, explore }) {
  const box = document.createElement('button');
  box.className = 'minimap'; box.type = 'button'; box.hidden = true; box.title = 'Map: tap to zoom out or in';
  box.innerHTML = '<canvas></canvas><span class="mm-n">N</span><span class="mm-scale"></span>';
  document.body.append(box);
  const cv = box.querySelector('canvas'), ctx = cv.getContext('2d'), north = box.querySelector('.mm-n'), scaleEl = box.querySelector('.mm-scale');
  let radius = 150;                                   // metres from the centre to the edge
  box.addEventListener('click', () => { radius = radius === 150 ? 400 : 150; last = 0; });

  // every shape with its bounding box, so each frame only draws what is near
  const bb = (f, step = 2) => { let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity; for (let i = 0; i < f.length; i += step) { x0 = Math.min(x0, f[i]); x1 = Math.max(x1, f[i]); y0 = Math.min(y0, f[i + 1]); y1 = Math.max(y1, f[i + 1]); } return [x0, y0, x1, y1]; };
  const areas = [];
  for (const g of D.green) if (g.f) areas.push({ f: g.f, b: bb(g.f), c: WOODS.has(g.k) ? 'wood' : 'green' });
  for (const w of D.water) if (w.f) areas.push({ f: w.f, b: bb(w.f), c: 'water' });
  areas.sort((a, b) => (a.c === 'water') - (b.c === 'water'));
  const lines = [];
  for (const r of D.paths) lines.push({ p: r.p, b: bb(r.p, 3), w: 1.6, foot: true });
  const lake = promenade(D).pts; if (lake.length) { const p = lake.flatMap(([x, y]) => [x, y, 0]); lines.push({ p, b: bb(p, 3), w: 2.6, foot: true }); }
  for (const r of D.roads) lines.push({ p: r.p, b: bb(r.p, 3), w: Math.max(3, r.w || 5) });
  const blds = D.buildings.map((b) => ({ f: b.f, b: bb(b.f), u: !!b.u }));
  const marks = D.landmarks.filter((l) => l.c).map((l) => ({ n: l.en, x: l.c[0], y: l.c[1] }));
  const near = (b, cx, cy, R) => b[2] > cx - R && b[0] < cx + R && b[3] > cy - R && b[1] < cy + R;

  let last = 0, size = 0;
  function draw(now) {
    requestAnimationFrame(draw);
    const st = explore.state, on = !!st.mode;
    if (box.hidden === on) box.hidden = !on;
    if (!on || now - last < 90) return;
    last = now;
    const px = Math.round(box.clientWidth * devicePixelRatio);
    if (px !== size) { size = px; cv.width = cv.height = px; }
    if (!size) return;
    const P = PAL[document.documentElement.dataset.theme === 'dark' ? 'night' : 'day'];
    const S = size, k = S / 2 / radius, bear = (map.getBearing() * Math.PI) / 180, R = radius * 1.45;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = P.bg; ctx.fillRect(0, 0, S, S);
    ctx.save();
    ctx.translate(S / 2, S / 2); ctx.rotate(-bear); ctx.scale(k, -k); ctx.translate(-st.x, -st.y);
    const poly = (f) => { ctx.beginPath(); ctx.moveTo(f[0], f[1]); for (let i = 2; i < f.length; i += 2) ctx.lineTo(f[i], f[i + 1]); ctx.closePath(); };
    for (const a of areas) if (near(a.b, st.x, st.y, R)) { poly(a.f); ctx.fillStyle = P[a.c]; ctx.fill(); }
    ctx.lineCap = ctx.lineJoin = 'round';
    const stroke = (l, w, col) => { ctx.beginPath(); ctx.moveTo(l.p[0], l.p[1]); for (let i = 3; i < l.p.length; i += 3) ctx.lineTo(l.p[i], l.p[i + 1]); ctx.lineWidth = w; ctx.strokeStyle = col; ctx.stroke(); };
    const vis = lines.filter((l) => near(l.b, st.x, st.y, R));
    const minW = 1.6 / k;                                 // never thinner than a pixel and a bit
    for (const l of vis) if (l.foot) stroke(l, Math.max(l.w, minW * 0.8), P.path);
    for (const l of vis) if (!l.foot) stroke(l, Math.max(l.w, minW) + 2 / k, P.casing);
    for (const l of vis) if (!l.foot) stroke(l, Math.max(l.w, minW), P.road);
    // the bus route being ridden
    const ride = st.mode === 'bus' && st.ride && explore.routes?.[st.ride.route];
    if (ride) { ctx.beginPath(); ride.path.p.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y))); ctx.lineWidth = 4 / k; ctx.strokeStyle = ride.color; ctx.stroke(); }
    ctx.lineWidth = 0.8 / k; ctx.strokeStyle = P.edge;
    for (const b of blds) if (near(b.b, st.x, st.y, R)) { poly(b.f); ctx.fillStyle = b.u ? P.campus : P.bld; ctx.fill(); ctx.stroke(); }
    ctx.restore();

    // landmark names, upright, at their places
    const toScreen = (x, y) => { const dx = (x - st.x) * k, dy = -(y - st.y) * k, c = Math.cos(-bear), s = Math.sin(-bear); return [S / 2 + dx * c - dy * s, S / 2 + dx * s + dy * c]; };
    ctx.font = `600 ${Math.round(10.5 * devicePixelRatio)}px Jost, system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (const m of marks) {
      const [sx, sy] = toScreen(m.x, m.y), d = Math.hypot(sx - S / 2, sy - S / 2);
      if (d > S * 0.33 || d < 12 * devicePixelRatio) continue;   // not under the rim or the arrow
      ctx.fillStyle = P.ring; ctx.beginPath(); ctx.arc(sx, sy, 3 * devicePixelRatio, 0, Math.PI * 2); ctx.fill();
      const name = m.n.length > 22 ? m.n.slice(0, 21) + '…' : m.n;
      ctx.lineWidth = 3 * devicePixelRatio; ctx.strokeStyle = P.halo; ctx.strokeText(name, sx, sy - 10 * devicePixelRatio);
      ctx.fillStyle = P.text; ctx.fillText(name, sx, sy - 10 * devicePixelRatio);
    }
    // the player: an arrow pointing where they face
    const a = st.h - bear, r = 9 * devicePixelRatio;
    ctx.save(); ctx.translate(S / 2, S / 2); ctx.rotate(a);
    ctx.beginPath(); ctx.moveTo(0, -r); ctx.lineTo(r * 0.72, r * 0.8); ctx.lineTo(0, r * 0.38); ctx.lineTo(-r * 0.72, r * 0.8); ctx.closePath();
    ctx.fillStyle = P.me; ctx.strokeStyle = P.halo; ctx.lineWidth = 2.2 * devicePixelRatio; ctx.fill(); ctx.stroke();
    ctx.restore();
    // north mark on the rim, turning with the map
    const nr = box.clientWidth / 2 - 9;
    north.style.transform = `translate(${-Math.sin(bear) * nr}px, ${-Math.cos(bear) * nr}px)`;
    scaleEl.textContent = `${radius * 2} m`;
  }
  requestAnimationFrame(draw);
}
