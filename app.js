// UM Campus Map — a pannable map of Kuala Lumpur with the Universiti Malaya campus in 3D.
// Base map: OpenFreeMap vector tiles (OpenStreetMap data), restyled in warm paper colours with a teal accent.
// Campus layer: data/campus.json (built by build_site_data.py from OpenStreetMap).
/* global maplibregl */
import { styleFor, FACULTY_STYLES } from './styles.js?v=13';
const $ = (s) => document.querySelector(s);
const isSmall = matchMedia('(max-width: 680px)').matches;

// ----------------------------------------------------------------------------- palette
const TEAL = '#1d2b45', TEAL2 = '#6f84a8';
const CATS = {
  academic: { color: '#a9c6ca', label: 'Teaching & research' },
  library: { color: '#b9a8cf', label: 'Library' },
  residential: { color: '#ecc196', label: 'Residential college' },
  admin: { color: '#dc9a86', label: 'Administration' },
  hall: { color: '#e6aebb', label: 'Hall & museum' },
  sport: { color: '#a8cf95', label: 'Sports' },
  food: { color: '#efd585', label: 'Food & café' },
  medical: { color: '#8fc3c9', label: 'Medical' },
  religious: { color: '#c4d197', label: 'Mosque & surau' },
  utility: { color: '#cfc9bb', label: 'Utility' },
  other: { color: '#e7d9c0', label: 'Other' },
};
const NEIGHBOUR = '#f1e9da';
const P = {
  ground: '#eadfc9', campus: '#efe6d2', residential: '#e6dbc4', commercial: '#e9d6c6', industrial: '#ddd5c8',
  wood: '#8ab673', grass: '#b4d784', park: '#bfdc93', pitch: '#a9d07d', water: '#9cc3c6', waterEdge: TEAL2,
  road: '#b8aeb2', minor: '#d2cacb', pavement: '#ebdfc8', casing: '#cdbfa8', walk: '#e6d7be', marking: '#f4ead3', rail: '#7d7f86',
  building: '#ece2d1', buildingEdge: '#cdbfa8', ink: '#5c5047',
};

// ----------------------------------------------------------------------------- base style (OpenMapTiles schema)
// road widths: one zoom curve on the outside, a width per road class inside
const roadW = (w) => {
  const m = (f) => ['match', ['get', 'class'], ['motorway', 'trunk'], w.major * f, ['primary', 'secondary'], w.primary * f, 'tertiary', w.tertiary * f, 'service', w.service * f, w.minor * f];
  return ['interpolate', ['exponential', 1.6], ['zoom'], 12, m(0.25), 15, m(1), 18, m(6)];
};
const style = {
  version: 8,
  glyphs: 'https://tiles.openfreemap.org/fonts/{fontstack}/{range}.pbf',
  sources: {
    omt: { type: 'vector', url: 'https://tiles.openfreemap.org/planet', attribution: '<a href="https://openfreemap.org" target="_blank">OpenFreeMap</a> · <a href="https://www.openmaptiles.org/" target="_blank">© OpenMapTiles</a> · <a href="https://www.openstreetmap.org/copyright" target="_blank">© OpenStreetMap contributors</a>' },
    dem: { type: 'raster-dem', tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'], encoding: 'terrarium', tileSize: 256, maxzoom: 14,
      attribution: '<a href="https://registry.opendata.aws/terrain-tiles/" target="_blank">AWS Terrain Tiles</a> · Heights: <a href="https://sites.research.google/gr/open-buildings/temporal" target="_blank">Google Open Buildings (CC BY 4.0)</a> · 3D models: <a href="https://polyfork.dev" target="_blank">Polyfork (CC BY 4.0)</a> · Buses: <a href="https://data.gov.my" target="_blank">Prasarana via data.gov.my</a> · Names: <a href="https://overturemaps.org" target="_blank">Overture Maps</a>' },
  },
  layers: [
    { id: 'bg', type: 'background', paint: { 'background-color': P.ground } },
    { id: 'landuse', type: 'fill', source: 'omt', 'source-layer': 'landuse',
      paint: { 'fill-color': ['match', ['get', 'class'], 'residential', P.residential, ['commercial', 'retail'], P.commercial, 'industrial', P.industrial,
        ['university', 'college', 'school', 'hospital'], P.campus, ['cemetery'], '#d5dcc0', ['stadium', 'pitch', 'playground'], P.pitch, P.ground] } },
    { id: 'landcover', type: 'fill', source: 'omt', 'source-layer': 'landcover',
      paint: { 'fill-color': ['match', ['get', 'class'], 'wood', P.wood, ['grass', 'farmland'], P.grass, 'wetland', '#a9cfa2', 'sand', '#ecd9a8', P.grass], 'fill-opacity': 0.95 } },
    { id: 'park', type: 'fill', source: 'omt', 'source-layer': 'park', paint: { 'fill-color': P.park, 'fill-opacity': 0.8 } },
    { id: 'hillshade', type: 'hillshade', source: 'dem',
      paint: { 'hillshade-shadow-color': TEAL, 'hillshade-highlight-color': '#fffcf3', 'hillshade-accent-color': '#8d9a8f', 'hillshade-exaggeration': 0.3, 'hillshade-illumination-direction': 315 } },
    { id: 'water', type: 'fill', source: 'omt', 'source-layer': 'water', paint: { 'fill-color': P.water } },
    { id: 'water-edge', type: 'line', source: 'omt', 'source-layer': 'water', paint: { 'line-color': P.waterEdge, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.4, 17, 1.4] } },
    { id: 'waterway', type: 'line', source: 'omt', 'source-layer': 'waterway', paint: { 'line-color': P.water, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1, 17, 5] } },
    { id: 'path', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 14, filter: ['in', ['get', 'class'], ['literal', ['path', 'track']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': P.walk, 'line-width': ['interpolate', ['linear'], ['zoom'], 14, 0.8, 18, 4] } },
    { id: 'road-casing', type: 'line', source: 'omt', 'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': P.casing, 'line-width': roadW({ major: 5.2, primary: 4.2, tertiary: 3.4, service: 1.8, minor: 2.8 }) } },
    { id: 'road-pavement', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 14,
      filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': P.pavement, 'line-width': roadW({ major: 4.7, primary: 3.8, tertiary: 3.0, service: 1.5, minor: 2.5 }) } },
    { id: 'road', type: 'line', source: 'omt', 'source-layer': 'transportation',
      filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor', 'service']]],
      layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary'], P.road, P.minor],
        'line-width': roadW({ major: 4.2, primary: 3.2, tertiary: 2.5, service: 1.1, minor: 2 }) } },
    { id: 'road-marking', type: 'line', source: 'omt', 'source-layer': 'transportation', minzoom: 15,
      filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary']]],
      paint: { 'line-color': P.marking, 'line-width': 1, 'line-dasharray': [3, 3] } },
    { id: 'rail', type: 'line', source: 'omt', 'source-layer': 'transportation', filter: ['in', ['get', 'class'], ['literal', ['rail', 'transit']]],
      paint: { 'line-color': P.rail, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 0.8, 17, 2.2], 'line-dasharray': [4, 2] } },
    { id: 'building-flat', type: 'fill', source: 'omt', 'source-layer': 'building', minzoom: 13,
      paint: { 'fill-color': P.building, 'fill-outline-color': P.buildingEdge } },
    { id: 'road-name', type: 'symbol', source: 'omt', 'source-layer': 'transportation_name', minzoom: 14,
      layout: { 'symbol-placement': 'line', 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']], 'text-font': ['Noto Sans Regular'], 'text-size': 11 },
      paint: { 'text-color': '#6b6a66', 'text-halo-color': '#fbf6ea', 'text-halo-width': 1.4 } },
    { id: 'place', type: 'symbol', source: 'omt', 'source-layer': 'place', filter: ['in', ['get', 'class'], ['literal', ['suburb', 'neighbourhood', 'quarter', 'city', 'town']]],
      layout: { 'text-field': ['coalesce', ['get', 'name:en'], ['get', 'name']], 'text-font': ['Noto Sans Bold'], 'text-size': ['match', ['get', 'class'], 'city', 15, 12],
        'text-transform': 'uppercase', 'text-letter-spacing': 0.12 },
      paint: { 'text-color': '#7a7d73', 'text-halo-color': P.ground, 'text-halo-width': 1.5 } },
  ],
};

// ----------------------------------------------------------------------------- map
// the map can't be dragged far from campus: the bounds take in the mapped area and the bus and shuttle routes
// (lon 101.634-101.674, lat 3.102-3.139) with about 500 m to spare; zooming out stops at the whole area
const MAP_BOUNDS = [[101.629, 3.097], [101.680, 3.144]];
const map = new maplibregl.Map({
  container: 'map', style, center: [101.6555, 3.1225], zoom: 14.8, pitch: 52, bearing: -25, maxPitch: 70, minZoom: 13, maxZoom: 24,
  maxBounds: MAP_BOUNDS, attributionControl: false, hash: false,
});
map.dragRotate.enable();
map.touchZoomRotate.enableRotation();

let D, umFeatures = [], nbFeatures = [], current = null, homeView = null;
let activeCats = new Set(Object.keys(CATS));
const layers = { labels: true, trees: true, neighbours: true, realistic: true };
// realistic: each faculty's real wall colours (styles.js); otherwise colour by use, with the legend's isolation
function applyColours() {
  const sel = ['boolean', ['feature-state', 'sel'], false];
  map.setPaintProperty('um-3d', 'fill-extrusion-color', layers.realistic ? ['case', sel, TEAL, ['get', 'wall']]
    : ['case', sel, TEAL, ['in', ['get', 'cat'], ['literal', [...activeCats]]], ['get', 'color'], '#ece7dc']);
  // once the 3D layer draws the campus blocks itself, colour those instead
  three?.setColours((b) => (layers.realistic ? styleFor(b, D.zones).wall : !b.u ? NEIGHBOUR : activeCats.has(b.cat) ? (CATS[b.cat] || CATS.other).color : '#ece7dc'));
}
function setRealistic(on) {
  layers.realistic = on;
  document.querySelector('[data-layer="realistic"]')?.classList.toggle('on', on);
  if (on) activeCats = new Set(Object.keys(CATS));
  three?.setRealistic(on);
  applyColours();
  buildUI.drawLegend?.();
}
const markers = [];

// campus.json stores metres east/north of an origin; convert back to longitude/latitude
let toLL;
const ring = (f) => { const r = []; for (let i = 0; i < f.length; i += 2) r.push(toLL(f[i], f[i + 1])); if (r.length && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1])) r.push(r[0]); return r; };

function toGeo() {
  const lat0 = D.origin.lat, lon0 = D.origin.lon, kx = 111320 * Math.cos(lat0 * Math.PI / 180);
  toLL = (x, y) => [lon0 + x / kx, lat0 + y / 110574];
  const bFeat = (b, i) => ({
    type: 'Feature', id: i,
    properties: { i, cat: b.cat || '', color: b.u ? (CATS[b.cat] || CATS.other).color : NEIGHBOUR, wall: b.u ? styleFor(b, D.zones).wall : NEIGHBOUR, h: b.h, mh: b.mh || 0,
      name: b.n ? (b.code ? `${b.code} · ${b.n}` : b.n) : '' },
    geometry: { type: 'Polygon', coordinates: [ring(b.f), ...(b.ho || []).map(ring)] },
  });
  D.buildings.forEach((b, i) => (b.u ? umFeatures : nbFeatures).push(bFeat(b, i)));
  const zones = D.zones.map((z, i) => ({ type: 'Feature', properties: { i, kind: z.kind,
    label: z.kind === 'college' && z.short ? `${z.short} · ${(z.en || z.name).replace(/\s*\(KK\d+\)/, '')}` : (z.en || z.name) },
  geometry: { type: 'Polygon', coordinates: [ring(z.f)] } }));
  const zoneLabels = D.zones.map((z, i) => ({ type: 'Feature', properties: zones[i].properties, geometry: { type: 'Point', coordinates: toLL(z.c[0], z.c[1]) } }));
  const campus = D.campus.map((f) => ({ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [ring(f)] } }));
  let seed = 7;
  const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const greens = ['#8ab673', '#9fc27a', '#7aa865', '#adca7c', '#6f9f58'];
  const trees = D.trees.map(([x, y, decor]) => ({ type: 'Feature', properties: { c: greens[Math.floor(rnd() * (decor ? 5 : 4))], r: 0.8 + rnd() * 0.5 },
    geometry: { type: 'Point', coordinates: toLL(x, y) } }));
  return { zones, zoneLabels, campus, trees };
}

function addCampus() {
  const g = toGeo();
  const fc = (features) => ({ type: 'FeatureCollection', features });
  map.addSource('zones', { type: 'geojson', data: fc(g.zones) });
  map.addSource('zone-labels', { type: 'geojson', data: fc(g.zoneLabels) });
  map.addSource('campus', { type: 'geojson', data: fc(g.campus) });
  map.addSource('trees', { type: 'geojson', data: fc(g.trees) });
  map.addSource('um', { type: 'geojson', data: fc(umFeatures), promoteId: 'i' });
  map.addSource('nb', { type: 'geojson', data: fc(nbFeatures), promoteId: 'i' });

  const before = 'building-flat';
  // night: a warm glow at every street lamp along the roads, the whole city over (the 3D scene draws later, so its
  // buildings cover the glows behind them); shown only at night, see applyTheme
  if (!map.hasImage('lamp-glow')) {
    const N = 64, cv = document.createElement('canvas'); cv.width = cv.height = N; const g = cv.getContext('2d');
    const gr = g.createRadialGradient(N / 2, N / 2, 0, N / 2, N / 2, N / 2);
    gr.addColorStop(0, 'rgba(255,246,222,1)'); gr.addColorStop(0.12, 'rgba(255,214,140,0.95)'); gr.addColorStop(0.35, 'rgba(255,176,80,0.42)');
    gr.addColorStop(0.7, 'rgba(255,150,60,0.1)'); gr.addColorStop(1, 'rgba(255,140,50,0)');
    g.fillStyle = gr; g.fillRect(0, 0, N, N);
    map.addImage('lamp-glow', g.getImageData(0, 0, N, N), { pixelRatio: 2 });
  }
  map.addLayer({ id: 'street-lamps', type: 'symbol', source: 'omt', 'source-layer': 'transportation', minzoom: 12.5,
    filter: ['in', ['get', 'class'], ['literal', ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'minor']]],
    layout: { visibility: 'none', 'symbol-placement': 'line', 'symbol-spacing': ['interpolate', ['linear'], ['zoom'], 13, 34, 16, 70],
      'icon-image': 'lamp-glow', 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-rotation-alignment': 'viewport', 'icon-pitch-alignment': 'viewport',
      'icon-size': ['interpolate', ['linear'], ['zoom'], 12.5, 0.45, 15, 0.8, 17, 1.2] },
    paint: { 'icon-opacity': ['interpolate', ['linear'], ['zoom'], 12.5, 0, 13.5, 0.9, 16.5, 0.85, 17.5, 0] } }, before);
  map.addLayer({ id: 'zone-fill', type: 'fill', source: 'zones', paint: { 'fill-color': ['match', ['get', 'kind'], 'college', '#f1e2cc', 'hospital', '#e2e7d9', 'sport', '#e5ead0', '#ebe5d6'], 'fill-opacity': 0.75 } }, 'hillshade');
  map.addLayer({ id: 'zone-line', type: 'line', source: 'zones', minzoom: 14, paint: { 'line-color': TEAL, 'line-opacity': 0.35, 'line-width': 1, 'line-dasharray': [3, 2] } }, before);
  map.addLayer({ id: 'campus-line', type: 'line', source: 'campus', paint: { 'line-color': TEAL, 'line-width': ['interpolate', ['linear'], ['zoom'], 12, 1.5, 17, 3], 'line-dasharray': [4, 2.5] } }, before);
  map.addLayer({ id: 'trees', type: 'circle', source: 'trees', minzoom: 14,
    paint: { 'circle-color': ['get', 'c'], 'circle-radius': ['interpolate', ['exponential', 2], ['zoom'], 14, ['*', ['get', 'r'], 1.2], 17, ['*', ['get', 'r'], 6], 19, ['*', ['get', 'r'], 22]],
      'circle-stroke-color': '#5f7f4e', 'circle-stroke-width': ['interpolate', ['linear'], ['zoom'], 15, 0, 17, 0.8], 'circle-pitch-alignment': 'map' } });
  const extrude = (id, source, color, opacity) => map.addLayer({ id, type: 'fill-extrusion', source, minzoom: 12,
    paint: { 'fill-extrusion-color': color, 'fill-extrusion-height': ['get', 'h'], 'fill-extrusion-base': ['get', 'mh'],
      'fill-extrusion-opacity': opacity, 'fill-extrusion-vertical-gradient': false } });
  extrude('nb-3d', 'nb', NEIGHBOUR, 0.95);
  extrude('um-3d', 'um', ['case', ['boolean', ['feature-state', 'sel'], false], TEAL, ['get', 'wall']], 1);
  map.addLayer({ id: 'zone-label', type: 'symbol', source: 'zone-labels', minzoom: 15.4,
    layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Italic'], 'text-size': 13, 'text-max-width': 12 },
    paint: { 'text-color': TEAL, 'text-halo-color': '#f6f3e9', 'text-halo-width': 1.8 } });
  map.addLayer({ id: 'um-label', type: 'symbol', source: 'um', minzoom: 16.6, filter: ['!=', ['get', 'name'], ''],
    layout: { 'text-field': ['get', 'name'], 'text-font': ['Noto Sans Bold'], 'text-size': 9.5, 'text-transform': 'uppercase', 'text-letter-spacing': 0.08,
      'text-max-width': 14, 'text-anchor': 'bottom', 'text-offset': [0, -0.4] },
    paint: { 'text-color': '#1c2738', 'text-halo-color': '#fffcf3', 'text-halo-width': 2 } });

  // landmarks: paper tags with a teal dot
  D.landmarks.forEach((l) => {
    const el = document.createElement('div');
    el.className = 'lbl lm';
    el.textContent = l.en;
    el.addEventListener('click', (e) => { e.stopPropagation(); showLandmark(l, true); });
    const b = l.b != null ? D.buildings[l.b] : null;
    markers.push(new maplibregl.Marker({ element: el, anchor: 'bottom', offset: [0, -6] }).setLngLat(toLL(l.c[0], l.c[1])).addTo(map));
    if (b) el.title = b.n || l.en;
  });
}

// ----------------------------------------------------------------------------- camera
const zoomForSpan = (span, lat) => Math.log2((40075016.686 * Math.cos(lat * Math.PI / 180) * map.getContainer().clientHeight) / (512 * 2 * span));
function flyTo(x, y, span = 300, opts = {}) {
  const [lon, lat] = toLL(x, y);
  map.flyTo({ center: [lon, lat], zoom: Math.min(zoomForSpan(span, lat), 19), pitch: opts.pitch ?? Math.max(map.getPitch(), 45),
    bearing: opts.bearing ?? map.getBearing(), duration: opts.duration ?? 1400, essential: true });
}
function goHome(animate = true) {
  const v = homeView;
  animate ? map.flyTo({ ...v, duration: 1400 }) : map.jumpTo(v);
}

// ----------------------------------------------------------------------------- selection + info card
let selId = null;
function highlight(b) {
  three?.highlight(b && b.u ? b : null);
  if (selId != null) map.setFeatureState({ source: D.buildings[selId].u ? 'um' : 'nb', id: selId }, { sel: false });
  selId = null;
  if (!b) return;
  const i = D.buildings.indexOf(b);
  if (b.u) { map.setFeatureState({ source: 'um', id: i }, { sel: true }); selId = i; }
}
const spanFor = (b) => Math.max(90, Math.sqrt(b.a || 400) * 2 + b.h * 1.2);
// fly to a building and zoom so the whole of it is in view, clear of the info card and the toolbar
function fitBuilding(b) {
  if (document.body.classList.contains('exploring')) return;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < b.f.length; i += 2) { x0 = Math.min(x0, b.f[i]); x1 = Math.max(x1, b.f[i]); y0 = Math.min(y0, b.f[i + 1]); y1 = Math.max(y1, b.f[i + 1]); }
  const pad = Math.max(6, b.h * 0.55); // room for the walls and roof seen at an angle
  const H = map.getContainer().clientHeight, W = map.getContainer().clientWidth;
  const infoOpen = !$('#info').hidden;
  const padding = isSmall
    ? { top: 130, bottom: infoOpen ? Math.round(H * 0.5) : 90, left: 30, right: 30 }
    : { top: 140, bottom: 90, left: 60, right: infoOpen ? 390 : 90 };
  if (padding.left + padding.right > W - 80) padding.left = padding.right = 30;
  const bearing = map.getBearing();
  const cam = map.cameraForBounds([toLL(x0 - pad, y0 - pad), toLL(x1 + pad, y1 + pad)], { padding, bearing });
  if (!cam) return;
  const zoom = Math.min(cam.zoom - 0.1, 19.5); // a little extra room for the tilted view
  map.flyTo({ center: cam.center, zoom, bearing, pitch: 50, duration: 1200, essential: true });
}
function selectBuilding(b, fly) { highlight(b); current = { b }; renderInfo(); if (fly) fitBuilding(b); }
function showLandmark(l, fly) {
  const b = l.b != null ? D.buildings[l.b] : null;
  highlight(b); current = { l, b }; renderInfo();
  if (fly) { if (b) fitBuilding(b); else flyTo(l.c[0], l.c[1], l.span || 300); }
  $('#lmMenu').hidden = true;
}
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const zoneName = (z) => z.en || z.name;
// every floor of a building, top to bottom, with anything we know is on it ("Aras 2", "Level 3" in names inside)
function floorsOf(b) {
  const base = b.mh || 0, onFloor = {};
  // floor uses recorded in OpenStreetMap (level / addr:floor on places inside the building)
  for (const [lv, names] of Object.entries(b.fl || {})) (onFloor[+lv] ||= []).push(...names);
  const top = Math.max(0, ...Object.keys(onFloor).map(Number));
  const levels = Math.max(+b.lv || Math.max(1, Math.round((b.h - base) / 3.6)), top + 1);
  const FL = (b.h - base) / levels;
  const lowest = Math.min(0, ...Object.keys(onFloor).map(Number));
  const loose = [];
  for (const t of b.in || []) {
    const m = t.match(/\b(?:aras|level|tingkat|lantai|floor)\s*(\d+|G)\b/i);
    if (m) { const n = /g/i.test(m[1]) ? 0 : +m[1]; (onFloor[n] ||= []).push(t.replace(/,?\s*(aras|level|tingkat|lantai|floor)\s*(\d+|G)\b,?/i, '').trim()); }
    else loose.push(t);
  }
  const floors = [];
  for (let i = levels - 1; i >= lowest; i--) floors.push({ i, label: i === 0 ? 'Ground floor' : i < 0 ? `Basement ${-i}` : `Level ${i}`, z0: base + Math.max(i, 0) * FL, z1: base + (Math.max(i, 0) + 1) * FL, items: [...new Set(onFloor[i] || [])] });
  return { levels, FL, floors, loose };
}
function floorsHtml(b) {
  const F = floorsOf(b);
  return `<div class="floors"><div class="floors-head"><span class="micro">Floors</span><span class="micro muted">${F.floors.length}</span></div>
    <ol class="floor-list">${F.floors.map((f) => `<li data-fl="${f.i}"><b>${f.label}</b>${f.items.length ? `<small>${f.items.map(esc).join(' · ')}</small>` : ''}</li>`).join('')}</ol>
    ${F.loose.length ? `<p class="floors-note"><span class="micro muted">Inside, floor not known</span><br>${F.loose.map(esc).join(' · ')}</p>` : ''}
    </div>`;
}
function renderInfo() {
  if (!current) return;
  const { b, l } = current;
  const zone = b && b.z != null ? D.zones[b.z] : null;
  let html = '';
  if (l) html += `<div class="micro rust">Landmark</div><h3>${esc(l.en)}</h3><p class="desc">${esc(l.d_en)}</p>`;
  if (b && b.u) {
    const cat = CATS[b.cat] || CATS.other;
    if (!l) html += `<div class="micro rust">${esc(zone ? zoneName(zone) : 'Universiti Malaya')}</div><h3>${esc(b.n || 'Unnamed building')}</h3>`;
    html += `<div class="tags">${b.code ? `<span class="tag">No. ${esc(b.code)}</span>` : ''}<span class="tag"><i style="background:${cat.color}"></i>${esc(cat.label)}</span></div>`;
    html += '<dl>';
    html += `<dt>Footprint</dt><dd>${(b.a || 0).toLocaleString('en')} m²</dd><dt>Ground</dt><dd>${Math.round(b.g)} m above sea level</dd>`;
    if (b.ns) html += `<dt>Name</dt><dd>${{ part: 'from the building it is part of', osm: 'from an OpenStreetMap point inside', overture: 'from an Overture Maps place inside' }[b.ns]}</dd>`;
    html += '</dl>' + floorsHtml(b) + '<dl>';
  } else if (b) {
    html += `<div class="micro rust">Outside campus</div><h3>Neighbouring building</h3><dl>`;
  } else html += '<dl>';
  const [lon, lat] = toLL(...(b ? b.c : l.c));
  html += `<dt>Location</dt><dd>${lat.toFixed(5)}, ${lon.toFixed(5)}</dd></dl><div class="actions">`;
  if (b) html += `<a class="button" href="https://www.openstreetmap.org/${b.id}" target="_blank" rel="noopener">OpenStreetMap ↗</a>`;
  html += `<button class="button primary" id="dirToHere">Directions to here</button><button class="button" id="dirFromHere">From here</button>`;
  html += `<a class="button" href="https://www.google.com/maps/dir/?api=1&destination=${lat.toFixed(6)},${lon.toFixed(6)}" target="_blank" rel="noopener">Google Maps ↗</a></div>`;
  if (window.__um?.explore) html += `<div class="start-here"><span class="micro muted">Start here in 3D</span><div class="start-btns">${[['walk', 'Walk'], ['bike', 'Bike'], ['drive', 'Drive']].map(([m, t]) => `<button class="button" data-start="${m}">${t}</button>`).join('')}</div></div>`;
  if (current.fromList && listState) html = `<button class="button back" id="backToList">‹ Back to ${esc(listState.title)}</button>` + html;
  $('#infoBody').innerHTML = html;
  $('#info').hidden = false;
  three?.highlightFloor?.(null);
  $('#backToList')?.addEventListener('click', () => showList(listState));
  if (b && b.u) {
    const F = floorsOf(b);
    $('#infoBody').querySelectorAll('[data-fl]').forEach((li) => li.addEventListener('click', () => {
      const on = !li.classList.contains('on');
      $('#infoBody').querySelectorAll('[data-fl]').forEach((x) => x.classList.remove('on'));
      const f = F.floors.find((x) => x.i === +li.dataset.fl);
      if (on) { li.classList.add('on'); three?.highlightFloor?.(b, f.z0 + 0.05, f.z1 - 0.05); } else three?.highlightFloor?.(null);
    }));
  }
  const here = { label: l ? l.en : b && b.n ? (b.code ? b.code + ' · ' : '') + b.n : 'Selected building', x: (b ? b.c : l.c)[0], y: (b ? b.c : l.c)[1] };
  const dirs = window.__um?.directions;
  $('#dirToHere').onclick = () => (dirs ? dirs.open({ to: here }) : null);
  $('#infoBody').querySelectorAll('[data-start]').forEach((btn) => (btn.onclick = () => startAt(btn.dataset.start, here.x, here.y)));
  $('#dirFromHere').onclick = () => (dirs ? dirs.open({ from: here }) : null);
  if (!dirs) { $('#dirToHere').disabled = true; $('#dirFromHere').disabled = true; }
}
// explore from a chosen place: the map centres on it and the player starts on the nearest path or road
function startAt(mode, x, y) {
  const ex = window.__um?.explore; if (!ex) return;
  closeInfo();
  for (const d of DROPS) if ($(d)) $(d).hidden = true;
  map.jumpTo({ center: toLL(x, y) });
  ex.enter(mode);
}
function closeInfo() { current = null; listState = null; highlight(null); three?.highlightFloor?.(null); focusRoute(null); $('#info').hidden = true; }

// ---------- one bus or shuttle route: its stops in order down a line in the route colour
const KEEP_CAPS = new Set(['UM', 'LRT', 'MRT', 'KTM', 'KL', 'PJ', 'PPUM', 'UMMC', 'API', 'APM', 'FSKTM', 'RC', 'SK', 'SRK', 'UIA', 'TNB', 'TM', 'PKNS']);
const stopName = (n) => {
  n = n.replace(/^\(M\d?\)\s*/, '').replace(/^KL\d+\s+/, '');
  if (n !== n.toUpperCase()) return n;                       // already mixed case
  return n.toLowerCase().replace(/[a-z0-9'’]+/g, (w) => (KEEP_CAPS.has(w.toUpperCase()) || /^kk\d/.test(w) ? w.toUpperCase() : w[0].toUpperCase() + w.slice(1)));
};
function focusRoute(id) {                                   // show only this route on the map (null: all of them)
  const only = (base) => (id ? ['all', base, ['==', ['get', 'id'], id]] : base);
  const sh = ['==', ['get', 'kind'], 'shuttle'], bus = ['!=', ['get', 'kind'], 'shuttle'];
  for (const [l, f] of [['shuttle-route', sh], ['shuttle-route-casing', sh], ['bus-route', bus], ['bus-route-casing', bus]]) if (map.getLayer(l)) map.setFilter(l, only(f));
}
function showRoute(r, back) {
  listState = null; current = null; highlight(null);
  const loop = r.path.loop, name = r.schedule ? `UM Shuttle ${r.short || r.id}` : `Bus ${r.id}`;
  const status = r.schedule ? `${r.runningNote()} · Monday to Friday` : `${[...window.__um.explore.vehicles.values()].filter((v) => v.route === r.id && !v.sched).length} live now`;
  const stops = r.stops.map((st, i) => `<li data-i="${i}"><span>${esc(stopName(st.name))}</span>${i === 0 ? '<small>Start</small>' : ''}</li>`).join('')
    + (loop && stopName(r.stops.at(-1).name) !== stopName(r.stops[0].name) ? `<li class="end" data-i="0"><span>${esc(stopName(r.stops[0].name))}</span><small>Back to the start</small></li>` : '');
  $('#infoBody').innerHTML = `<div class="micro rust">${r.schedule ? 'UM Shuttle · timetable' : 'Rapid KL bus · live'}</div>
    <h3><span class="route-badge" style="--c:${r.color}">${esc(r.short || r.id)}</span>${esc(name)}</h3>
    <p class="route-status">${esc(status)} · ${r.stops.length} stops · ${(r.path.L / 1000).toFixed(1)} km</p>
    <ol class="route-stops" style="--c:${r.color}">${stops}</ol>
    <div class="actions"><button class="button" id="rideRoute">Ride ${esc(r.short || r.id)}</button>${back ? '<button class="button" id="routeBack">All routes</button>' : ''}</div>`;
  $('#info').hidden = false;
  focusRoute(r.id);
  const xs = r.stops.map((p) => p.x), ys = r.stops.map((p) => p.y);
  map.fitBounds([toLL(Math.min(...xs), Math.min(...ys)), toLL(Math.max(...xs), Math.max(...ys))], { padding: innerWidth < 760 ? { top: 110, bottom: Math.round(innerHeight * 0.5), left: 30, right: 30 } : { top: 120, bottom: 80, left: 60, right: 420 }, pitch: 0, duration: 1200, maxZoom: 16.5 });
  $('.route-stops').onclick = (e) => { const li = e.target.closest('li[data-i]'); if (li) { const p = r.stops[+li.dataset.i]; map.flyTo({ center: toLL(p.x, p.y), zoom: 17.5, duration: 1000 }); } };
  $('#rideRoute').onclick = () => { closeInfo(); window.__um.explore.enter('bus', r.id); };
  $('#routeBack')?.addEventListener('click', () => { focusRoute(null); showList(legendList(back)); });
}

// ---------- full lists opened from the map legend, shown in the card on the right
let listState = null;
function showList(st) {
  listState = st; current = null; highlight(null); three?.highlightFloor?.(null);
  const draw = (q = '') => {
    const words = q.toLowerCase().split(/\s+/).filter(Boolean);
    const items = st.items.filter((it) => words.every((w) => (it.label + ' ' + (it.sub || '')).toLowerCase().includes(w)));
    $('#listItems').innerHTML = items.map((it, i) => `<li data-i="${st.items.indexOf(it)}">${it.dot ? `<i style="background:${it.dot}"></i>` : ''}<span>${esc(it.label)}</span>${it.sub ? `<small>${esc(it.sub)}</small>` : ''}</li>`).join('') || '<li class="muted">No match</li>';
    $('#listCount').textContent = `${items.length} of ${st.items.length}`;
  };
  $('#infoBody').innerHTML = `<div class="micro rust">${esc(st.kind || 'Map legend')}</div><h3>${st.dot ? `<i class="h-dot" style="background:${st.dot}"></i>` : ''}${esc(st.title)}</h3>
    ${st.reset ? '<button class="button" id="listReset">Show all building types</button>' : ''}
    <input class="list-filter" id="listFilter" placeholder="Filter this list" autocomplete="off"><div class="micro muted" id="listCount"></div>
    <ol class="item-list" id="listItems"></ol>`;
  $('#info').hidden = false;
  draw();
  $('#listFilter').addEventListener('input', (e) => draw(e.target.value));
  $('#listItems').onclick = (e) => { const li = e.target.closest('li[data-i]'); if (li) st.items[+li.dataset.i].go(); };
  $('#listReset')?.addEventListener('click', () => { activeCats = new Set(Object.keys(CATS)); setRealistic(true); closeInfo(); });
}
const centroid = (f) => { let x = 0, y = 0; for (let i = 0; i < f.length; i += 2) { x += f[i]; y += f[i + 1]; } return [x / (f.length / 2), y / (f.length / 2)]; };
const flyArea = (c, span = 200) => { highlight(null); flyTo(c[0], c[1], span); };
function legendList(key) {
  const um = D.buildings.filter((b) => b.u);
  const bItem = (b) => ({ label: (b.code ? b.code + ' · ' : '') + (b.n || 'Unnamed building'), sub: b.z != null ? zoneName(D.zones[b.z]) : '', go: () => { current = { b, fromList: true }; highlight(b); renderInfo(); fitBuilding(b); } });
  // food: every place to eat (data/campus.json "food", from build_food.py), not only the buildings marked as food;
  // one inside a campus building opens that building's card
  if (key === 'food' && D.food?.length) {
    const inPoly = (x, y, f) => { let c = false; for (let i = 0, j = f.length - 2; i < f.length; j = i, i += 2) if ((f[i + 1] > y) !== (f[j + 1] > y) && x < ((f[j] - f[i]) * (y - f[i + 1])) / (f[j + 1] - f[i + 1] + 1e-12) + f[i]) c = !c; return c; };
    const home = (p) => um.find((b) => Math.abs(b.c[0] - p.p[0]) < 150 && Math.abs(b.c[1] - p.p[1]) < 150 && inPoly(p.p[0], p.p[1], b.f));
    const zoneOf = (p) => D.zones.find((z) => inPoly(p.p[0], p.p[1], z.f));
    const items = D.food.map((p) => {
      const b = home(p), z = zoneOf(p);
      return { label: p.n, sub: [p.k, b?.n && b.n !== p.n ? b.n : z ? zoneName(z) : ''].filter(Boolean).join(' · '),
        go: b ? () => { current = { b, fromList: true }; highlight(b); renderInfo(); fitBuilding(b); } : () => flyArea(p.p, 120) };
    });
    return { title: CATS.food.label, dot: CATS.food.color, kind: `${items.length} places to eat`, reset: true, items };
  }
  if (CATS[key]) {
    const list = um.filter((b) => b.cat === key).sort((a, b2) => (!a.n) - (!b2.n) || (a.n || '').localeCompare(b2.n || ''));
    return { title: CATS[key].label, dot: CATS[key].color, kind: `${list.length} campus buildings`, reset: true, items: list.map(bItem) };
  }
  const named = (arr, pred) => [...new Map(arr.filter((a) => a.n && pred(a)).map((a) => [a.n, a])).values()];
  if (key === 'road') {
    const seen = new Map();
    for (const r of D.roads) if (r.n && !seen.has(r.n)) { const m = Math.floor(r.p.length / 6) * 3; seen.set(r.n, { label: r.n, sub: r.k.replace(/_/g, ' '), go: () => flyArea([r.p[m], r.p[m + 1]], 220) }); }
    return { title: 'Roads', dot: '#b8aeb2', kind: 'Named roads', items: [...seen.values()].sort((a, b) => a.label.localeCompare(b.label)) };
  }
  if (key === 'water') return { title: 'Lakes & rivers', dot: '#9cc3c6', kind: 'Named water', items: named(D.water, () => true).map((a) => ({ label: a.n, sub: a.k, go: () => flyArea(centroid(a.f || a.l), 300) })) };
  const woods = new Set(['wood', 'forest', 'nature_reserve', 'scrub']);
  if (key === 'wood') return { title: 'Woodland', dot: '#8ab673', kind: 'Named woods & gardens', items: named(D.green, (a) => woods.has(a.k) && a.f).map((a) => ({ label: a.n, sub: a.k.replace(/_/g, ' '), go: () => flyArea(centroid(a.f), 400) })) };
  if (key === 'park') return { title: 'Parks & fields', dot: '#b4d784', kind: 'Named parks, fields & courts', items: named(D.green, (a) => !woods.has(a.k) && a.f).sort((a, b) => a.n.localeCompare(b.n)).map((a) => ({ label: a.n, sub: (a.k || '').replace(/_/g, ' '), go: () => flyArea(centroid(a.f), 160) })) };
  if (key === 'boundary') return { title: 'Faculties & colleges', dot: TEAL, kind: 'Inside the campus boundary', items: D.zones.map((z) => ({ label: zoneName(z), sub: z.kind === 'college' ? 'Residential college' : z.kind === 'hospital' ? 'Hospital' : 'Faculty / area', go: () => flyArea(z.c, 260) })).sort((a, b) => a.label.localeCompare(b.label)) };
  if (key === 'shuttle') {
    const rs = Object.values(window.__um.explore?.routes || {}).filter((r) => r.schedule);
    return { title: 'UM Shuttle', dot: rs[0]?.color || TEAL, kind: 'Weekday shuttle routes (timetable)', items: rs.map((r) => ({ dot: r.color, label: `Route ${r.short || r.id}`, sub: `${r.stops.length} stops · ${r.runningNote()}`, go: () => showRoute(r, 'shuttle') })) };
  }
  if (key === 'T789' || key === 'T815') {
    const r = window.__um.explore?.routes?.[key];
    if (!r) return null;
    showRoute(r); return 'shown';
  }
  return null;
}
$('#infoClose').onclick = closeInfo;

map.on('click', (e) => {
  const ids = ['um-3d', ...(layers.neighbours ? ['nb-3d'] : []), ...(map.getLayer('lm-hit') ? ['lm-hit'] : [])];
  const hit = map.queryRenderedFeatures(e.point, { layers: ids })[0];
  if (hit) selectBuilding(D.buildings[hit.properties.i], true); else closeInfo();
  closeMenus();
});
map.on('mousemove', (e) => {
  const hit = map.queryRenderedFeatures(e.point, { layers: map.getLayer('lm-hit') ? ['um-3d', 'lm-hit'] : ['um-3d'] }).length;
  map.getCanvas().style.cursor = hit ? 'pointer' : '';
});

// ----------------------------------------------------------------------------- search
let searchIndex = [], resultSel = 0, resultItems = [];
function buildSearch() {
  D.landmarks.forEach((l) => searchIndex.push({ label: l.en, keys: D.buildings[l.b]?.n || '', sub: 'Landmark', pri: 3, go: () => showLandmark(l, true) }));
  D.zones.forEach((z) => searchIndex.push({ label: zoneName(z), keys: [z.name, z.short].join(' '), sub: z.kind === 'college' ? 'Residential college' : 'Faculty / area', pri: 2,
    go: () => { closeInfo(); flyTo(z.c[0], z.c[1], 260); } }));
  D.buildings.forEach((b) => { if (b.u && b.n) searchIndex.push({ label: (b.code ? b.code + ' · ' : '') + b.n, keys: '', sub: CATS[b.cat].label, pri: 1, go: () => selectBuilding(b, true) }); });
  [...D.green, ...D.water].forEach((a) => {
    if (!a.n || !a.f) return;
    let sx = 0, sy = 0;
    for (let i = 0; i < a.f.length; i += 2) { sx += a.f[i]; sy += a.f[i + 1]; }
    const c = [sx / (a.f.length / 2), sy / (a.f.length / 2)];
    searchIndex.push({ label: a.n, keys: a.k || '', sub: 'Place', pri: 0, go: () => { closeInfo(); flyTo(c[0], c[1], 180); } });
  });
  D.pois.forEach((p) => searchIndex.push({ label: p.n, keys: p.k || '', sub: (p.k || 'place').replace(/_/g, ' '), pri: 0, go: () => { closeInfo(); flyTo(p.p[0], p.p[1], 130); } }));
  searchIndex.forEach((s) => (s.hay = (s.label + ' ' + s.keys).toLowerCase().replace(/['’]/g, '')));
}
const norm = (s) => s.toLowerCase().replace(/['’]/g, '').trim();
function runSearch() {
  const q = norm($('#search').value), ul = $('#results');
  if (!q) { ul.hidden = true; return; }
  const words = q.split(/\s+/);
  resultItems = searchIndex.filter((s) => words.every((w) => s.hay.includes(w)))
    .map((s) => ({ s, score: s.pri * 10 + (norm(s.label).startsWith(q) ? 20 : 0) - s.label.length / 50 }))
    .sort((a, b) => b.score - a.score).slice(0, 12).map((x) => x.s);
  resultSel = 0;
  ul.innerHTML = resultItems.map((s, i) => `<li data-i="${i}" class="${i === 0 ? 'active' : ''}">${esc(s.label)}<small>${esc(s.sub)}</small></li>`).join('') || '<li>No match</li>';
  ul.hidden = false;
}
function choose(i) { const s = resultItems[i]; if (!s) return; s.go(); $('#results').hidden = true; $('#search').blur(); }
$('#search').addEventListener('input', runSearch);
$('#search').addEventListener('keydown', (e) => {
  const lis = [...$('#results').children];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    e.preventDefault();
    resultSel = Math.max(0, Math.min(lis.length - 1, resultSel + (e.key === 'ArrowDown' ? 1 : -1)));
    lis.forEach((li, i) => li.classList.toggle('active', i === resultSel));
  } else if (e.key === 'Enter') choose(resultSel);
  else if (e.key === 'Escape') $('#results').hidden = true;
});
$('#results').addEventListener('click', (e) => { const li = e.target.closest('li[data-i]'); if (li) choose(+li.dataset.i); });

// ----------------------------------------------------------------------------- panels
function closeMenus() { $('#lmMenu').hidden = true; $('#results').hidden = true; }
// the toolbar dropdowns: opening one closes the others
const DROPS = ['#exMenu', '#lmMenu', '#legend'];
function toggleDrop(id) { const open = $(id).hidden; for (const d of DROPS) if ($(d)) $(d).hidden = true; $(id).hidden = !open; }
document.addEventListener('click', (e) => {
  if (!e.target.closest('.dropdown')) { $('#lmMenu').hidden = true; $('#exMenu').hidden = true; $('#legend').hidden = true; }
  if (!e.target.closest('.search')) $('#results').hidden = true;
});
addEventListener('keydown', (e) => { if (e.key === 'Escape') { closeInfo(); closeMenus(); $('#drawer').hidden = true; } });

function placePanels() {
  if (isSmall) return;
  const card = $('#card'), below = card.offsetTop + card.offsetHeight + 12, h = $('#workspace').clientHeight;
  $('#info').style.top = `${below}px`;
  $('#info').style.maxHeight = `${h - below - 160}px`;
  $('#legend').style.maxHeight = `${h - below - 90}px`;
}
addEventListener('resize', placePanels);
function credits() {
  const list = [...new Set(Object.values(map.getStyle().sources).map((x) => x.attribution).filter(Boolean))];
  $('#attrPop').innerHTML = list.join(' · ');
}
$('#attrBtn').onclick = (e) => {
  e.stopPropagation(); credits();
  const open = $('#attrPop').hidden; $('#attrPop').hidden = !open; $('#attrBtn').setAttribute('aria-expanded', String(open));
};
document.addEventListener('click', (e) => { if (!e.target.closest('.foot-right')) { $('#attrPop').hidden = true; $('#attrBtn').setAttribute('aria-expanded', 'false'); } });

function buildUI() {
  const um = D.buildings.filter((b) => b.u), mapped = um.filter((b) => b.hs === 'h' || b.hs === 'l').length, sat = um.filter((b) => b.hs === 'o').length, est = um.length - mapped - sat;
  ($('#note') || {}).innerHTML = `${um.length.toLocaleString('en')} campus buildings in 3D, ${D.zones.length} faculty and college grounds and ${D.trees.length.toLocaleString('en')} trees on an open map of Kuala Lumpur; ${Math.round(est / um.length * 100)}% of heights are estimates.<a href="https://www.openstreetmap.org/relation/4046604" target="_blank" rel="noopener">OpenStreetMap ↗</a>`;
  $('#sizeTxt').textContent = 'Lembah Pantai, Kuala Lumpur';
  ($('#statusTxt') || {}).textContent = `OSM · ${(D.fetched || '').slice(0, 10)}`;

  $('#lmMenu').innerHTML = D.landmarks.map((l, i) => `<li data-i="${i}"><b>●</b>${esc(l.en)}</li>`).join('');
  $('#lmMenu').onclick = (e) => { const li = e.target.closest('li'); if (li) showLandmark(D.landmarks[+li.dataset.i], true); };
  $('#lmBtn').onclick = (e) => { e.stopPropagation(); toggleDrop('#lmMenu'); };

  const counts = {};
  um.forEach((b) => (counts[b.cat] = (counts[b.cat] || 0) + 1));
  const drawLegend = () => {
    $('#legendList').innerHTML = Object.entries(CATS).filter(([k]) => counts[k])
      .map(([k, c]) => `<li data-k="${k}" class="${activeCats.has(k) ? '' : 'off'}"><i style="background:${c.color}"></i>${esc(c.label)}<b>${k === 'food' && D.food?.length ? D.food.length : counts[k]}</b></li>`).join('')
      + `<li data-k="" class="${layers.neighbours ? '' : 'off'}" style="cursor:default"><i style="background:${NEIGHBOUR}"></i>Outside campus<b>${nbFeatures.length.toLocaleString('en')}</b></li>`;
  };
  drawLegend();
  $('#legendList').onclick = (e) => {
    const li = e.target.closest('li[data-k]');
    if (!li || !li.dataset.k) return;
    const k = li.dataset.k;
    activeCats = new Set([k]);
    if (layers.realistic) setRealistic(false);
    applyColours();
    drawLegend();
    showList(legendList(k));
  };
  document.querySelector('.ground-key').onclick = (e) => {
    const li = e.target.closest('li[data-g]');
    const st = li && legendList(li.dataset.g);
    if (st && st !== 'shown') showList(st);
  };
  buildUI.drawLegend = drawLegend;
  $('#legendBtn').onclick = (e) => { e.stopPropagation(); toggleDrop('#legend'); };

  $('#drawerBody').innerHTML = `
    <section><h3>About this map</h3><p>An unofficial map of the Universiti Malaya main campus at Lembah Pantai, Kuala Lumpur. You can pan anywhere in the city; the campus buildings are drawn in 3D, coloured by what they are used for. It is a student project and is not affiliated with the university. Landmark models are approximations drawn from photographs, some building names are inferred, and the traffic, pedestrians and night lighting are simulated.</p></section>
    <section><h3>Building heights</h3><p>${mapped} of ${um.length} campus buildings have a height or floor count in OpenStreetMap. ${sat} more take their height from satellite imagery (Google Open Buildings 2.5D, ${D.heights_year}), which Google reports to within about 1.5 m where it was tested; Malaysia was not among the tested regions. The remaining ${est} are estimated from the kind of building. Heights are used to draw the buildings and are not shown on their cards.</p></section>
    <section><h3>Building names</h3><p>Names come from OpenStreetMap. Where a campus building has no name there, it takes the name of the building it is part of, or of a department, lab, office or college mapped inside it in OpenStreetMap or Overture Maps; shops and units inside bigger buildings are listed as “Inside” instead. Buildings with no such record stay unnamed rather than guessed.</p></section>
    <section><h3>Building colours</h3><p>Buildings show the wall colours of the real buildings. Picking a use in the Map legend colours buildings by what they are used for instead, inferred from their names and map tags. Trees in woods and gardens without mapped trees are placed for illustration.</p></section>
    <section><h3>Landmarks</h3>${D.landmarks.map((l) => `<p><b>${esc(l.en)}.</b> ${esc(l.d_en)}</p>`).join('')}</section>
    <section><h3>Directions</h3><p>Walking routes follow the mapped footpaths and roads (not motorways); driving routes follow the roads and their one-way rules, timed at typical speeds for each road type. Bus trips use T789, T815 and the UM shuttles, ride them in their own direction of travel, and add the waiting time: the live bus's arrival when one is coming, the next departure in the timetable for the shuttles, otherwise half the usual time between buses.</p></section>
    <section><h3>Buses</h3><p>Routes T789 and T815 with their stops come from Prasarana's GTFS Static feed; the moving buses are live positions from Prasarana's GTFS Realtime feed, both published on data.gov.my and refreshed every 20 seconds. Between updates a bus is moved along its route at its last reported speed. When no bus is live, “Ride” runs a simulated bus on the real route.</p><p>The UM shuttle routes AB, BA, C, D, E and 13 follow the university's route chart and its October 2024 timetable (Monday to Friday, no service during Friday prayers 12:30–14:30). Shuttles have no live positions, so the shuttles on the map run to the timetable and real buses may be early or late.</p></section>
    <section class="sources"><h3>Sources</h3><ul>
        <li><a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap contributors</a> (ODbL): campus buildings, roads, paths and street details.</li>
        <li><a href="https://openfreemap.org" target="_blank" rel="noopener">OpenFreeMap</a> · <a href="https://www.openmaptiles.org/" target="_blank" rel="noopener">© OpenMapTiles</a>: base map.</li>
        <li><a href="https://registry.opendata.aws/terrain-tiles/" target="_blank" rel="noopener">AWS Terrain Tiles</a>: terrain.</li>
        <li><a href="https://sites.research.google/gr/open-buildings/temporal" target="_blank" rel="noopener">Google Open Buildings 2.5D</a> (CC BY 4.0): building heights.</li>
        <li><a href="https://registry.opendata.aws/dataforgood-fb-forests/" target="_blank" rel="noopener">Meta &amp; World Resources Institute, High Resolution Canopy Height Maps</a> (CC BY 4.0): where trees stand and how tall they are.</li>
        <li><a href="https://overturemaps.org" target="_blank" rel="noopener">Overture Maps Foundation</a> (CDLA-Permissive-2.0): building names.</li>
        <li><a href="https://developer.data.gov.my/realtime-api/gtfs-realtime" target="_blank" rel="noopener">Prasarana via data.gov.my</a> (CC BY 4.0): T789 and T815 routes and live buses.</li>
        <li>Universiti Malaya, Office of the Chief Facility Officer (JPPHB): UM shuttle route chart and timetable.</li>
        <li><a href="https://polyfork.dev" target="_blank" rel="noopener">Polyfork</a> (CC BY 4.0): 3D models of trees, plants, street furniture, vehicles and people.</li>
        <li>Style inspired by <a href="https://april-zhu.com/pocketcity" target="_blank" rel="noopener">Pocket City</a> by April Zhu.</li>
      </ul>
    </section>`;
  buildSearch();
}
$('#notesBtn').onclick = () => { $('#drawer').hidden = !$('#drawer').hidden; };
$('#drawerClose').onclick = () => { $('#drawer').hidden = true; };
const vis = (on) => (on ? 'visible' : 'none');
document.querySelectorAll('[data-layer]').forEach((chip) => (chip.onclick = () => {
  const k = chip.dataset.layer;
  layers[k] = !layers[k];
  chip.classList.toggle('on', layers[k]);
  if (k === 'trees') { map.setLayoutProperty('trees', 'visibility', vis(layers.trees)); three?.setGreenery(layers.trees); }
  if (k === 'neighbours') { map.setLayoutProperty('nb-3d', 'visibility', vis(layers.neighbours)); three?.setNeighbours?.(layers.neighbours); buildUI.drawLegend?.(); }
  if (k === 'realistic') { layers[k] = !layers[k]; setRealistic(!layers[k]); return; }
  if (k === 'labels') {
    ['zone-label', 'um-label', 'road-name', 'place'].forEach((id) => map.setLayoutProperty(id, 'visibility', vis(layers.labels)));
    markers.forEach((m) => (m.getElement().style.display = layers.labels ? '' : 'none'));
  }
}));
$('#homeBtn').onclick = () => { closeInfo(); goHome(); };
$('#zoomIn').onclick = () => map.zoomIn();
$('#zoomOut').onclick = () => map.zoomOut();
$('#compass').onclick = () => map.easeTo({ bearing: 0, duration: 600 });

// ----------------------------------------------------------------------------- HUD
function updateHud() {
  $('#needle').style.transform = `rotate(${-map.getBearing()}deg)`;
  const lat = map.getCenter().lat;
  const mpp = (40075016.686 * Math.cos(lat * Math.PI / 180)) / (512 * Math.pow(2, map.getZoom()));
  const nice = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 10000];
  let len = nice[0];
  for (const n of nice) if (n / mpp <= 90) len = n;
  $('#scaleBar').style.width = `${len / mpp}px`;
  $('#scaleTxt').textContent = len >= 1000 ? `${len / 1000} km` : `${len} m`;
  if (homeView) $('#zoomPct').textContent = `${Math.round(Math.pow(2, map.getZoom() - homeView.zoom) * 100)}%`;
}
map.on('move', updateHud);

// landmark tags: hide any tag that would overlap one already placed (nearest to the camera first)
let declutterQueued = false;
function declutter() {
  declutterQueued = false;
  if (!layers.labels) return;
  const placed = [];
  const items = markers.map((m) => ({ m, el: m.getElement(), p: map.project(m.getLngLat()) }))
    .sort((a, b) => b.p.y - a.p.y);
  for (const it of items) {
    const w = it.el.offsetWidth || 120, h = it.el.offsetHeight || 26;
    const r = { x0: it.p.x - w / 2 - 4, x1: it.p.x + w / 2 + 4, y0: it.p.y - h - 10, y1: it.p.y };
    const hit = placed.some((q) => r.x0 < q.x1 && r.x1 > q.x0 && r.y0 < q.y1 && r.y1 > q.y0);
    it.el.style.visibility = hit ? 'hidden' : 'visible';
    if (!hit) placed.push(r);
  }
}
map.on('move', () => { if (!declutterQueued) { declutterQueued = true; requestAnimationFrame(declutter); } });

function directionPlaces() {
  const out = [];
  D.landmarks.forEach((l) => out.push({ label: l.en, sub: 'Landmark', x: l.c[0], y: l.c[1] }));
  D.zones.forEach((z) => out.push({ label: zoneName(z), sub: z.kind === 'college' ? 'Residential college' : 'Faculty / area', x: z.c[0], y: z.c[1] }));
  D.buildings.forEach((b) => { if (b.u && b.n) out.push({ label: (b.code ? b.code + ' · ' : '') + b.n, sub: CATS[b.cat]?.label || 'Building', x: b.c[0], y: b.c[1] }); });
  [...D.green, ...D.water].forEach((a) => {
    if (!a.n || !a.f) return;
    let sx = 0, sy = 0; for (let i = 0; i < a.f.length; i += 2) { sx += a.f[i]; sy += a.f[i + 1]; }
    out.push({ label: a.n, sub: 'Place', x: sx / (a.f.length / 2), y: sy / (a.f.length / 2) });
  });
  D.pois.forEach((p) => out.push({ label: p.n, sub: (p.k || 'place').replace(/_/g, ' '), x: p.p[0], y: p.p[1] }));
  return out;
}


// ----------------------------------------------------------------------------- dark mode (night: street lights on)
const NIGHT_PAINT = [
  ['bg', 'background-color', '#1b2130'],
  ['landuse', 'fill-color', ['match', ['get', 'class'], 'residential', '#1f2636', ['commercial', 'retail'], '#222838', 'industrial', '#20242e',
    ['university', 'college', 'school', 'hospital'], '#1e2a30', ['cemetery'], '#1d2a22', ['stadium', 'pitch', 'playground'], '#234a2d', '#1b2130']],
  ['landcover', 'fill-color', ['match', ['get', 'class'], 'wood', '#1c3324', ['grass', 'farmland'], '#264530', 'wetland', '#1f3a36', 'sand', '#302e26', '#264530']],
  ['park', 'fill-color', '#2a4a32'],
  ['hillshade', 'hillshade-shadow-color', '#000000'], ['hillshade', 'hillshade-highlight-color', '#2a3440'],
  ['water', 'fill-color', '#2b3d66'], ['water-edge', 'line-color', '#4a64a0'], ['waterway', 'line-color', '#2b3d66'],
  ['path', 'line-color', '#30363d'], ['road-casing', 'line-color', '#0d1115'], ['road-pavement', 'line-color', '#262c32'],
  ['road', 'line-color', ['match', ['get', 'class'], ['motorway', 'trunk', 'primary', 'secondary'], '#3b424a', '#30363d']],
  ['road-marking', 'line-color', '#9a8650'], ['rail', 'line-color', '#4a545e'],
  ['building-flat', 'fill-color', '#232d40'], ['building-flat', 'fill-outline-color', '#33405a'],
  ['road-name', 'text-color', '#9fabb6'], ['road-name', 'text-halo-color', '#1b2130'],
  ['place', 'text-color', '#7f8b96'], ['place', 'text-halo-color', '#141a21'],
  ['zone-fill', 'fill-color', ['match', ['get', 'kind'], 'college', '#2a2622', 'hospital', '#1e2b2c', 'sport', '#22382a', '#212a33']],
  ['zone-label', 'text-color', '#b8c5dd'], ['zone-label', 'text-halo-color', '#141a21'],
  ['um-label', 'text-color', '#e3e8ec'], ['um-label', 'text-halo-color', '#141a21'],
  ['nb-3d', 'fill-extrusion-color', '#2a3550'], ['trees', 'circle-color', '#2c4a33'],
  ['bus-stop', 'circle-color', '#141a21'], ['bus-stop-label', 'text-color', '#e3e8ec'], ['bus-stop-label', 'text-halo-color', '#141a21'],
  ['campus-line', 'line-color', '#6f84a8'], ['bus-route-casing', 'line-color', '#141a21'], ['shuttle-route-casing', 'line-color', '#141a21'], ['dir-casing', 'line-color', '#141a21'],
];
const dayPaint = new Map();
let dark = false;
try { dark = localStorage.getItem('um3d-theme') === 'dark'; } catch { /* no storage */ }   // day by default; night only once chosen
function applyTheme() {
  document.documentElement.dataset.theme = dark ? 'dark' : 'light';
  $('#themeBtn')?.setAttribute('aria-pressed', String(dark));
  if ($('#themeBtn')) $('#themeBtn').title = dark ? 'Night. Click for day' : 'Day. Click for night (street lights on)';
  for (const [id, prop, value] of NIGHT_PAINT) {
    if (!map.getLayer(id)) continue;
    const key = id + '|' + prop;
    if (!dayPaint.has(key)) dayPaint.set(key, map.getPaintProperty(id, prop) ?? null);
    const v = dark ? value : dayPaint.get(key);
    if (v != null) map.setPaintProperty(id, prop, v);
  }
  if (map.getLayer('street-lamps')) map.setLayoutProperty('street-lamps', 'visibility', dark ? 'visible' : 'none');
  three?.setNight?.(dark);
  window.__um?.world?.setNight?.(dark);
  if (typeof applyWeather === 'function') applyWeather();
}
// weather: sunny (the default) or rain; remembered in this browser only
let rainy = false;
try { rainy = localStorage.getItem('um3d-weather') === 'rain'; } catch { /* no storage */ }
function applyWeather() {
  document.documentElement.dataset.weather = rainy ? 'rain' : 'sunny';
  $('#weatherBtn')?.setAttribute('aria-pressed', String(rainy));
  if ($('#weatherBtn')) $('#weatherBtn').title = rainy ? 'Weather: rain. Click for sunny weather' : 'Weather: sunny. Click to make it rain';
  window.__um?.three?.setRain?.(rainy);                     // (three is declared further down: go through window.__um)
  window.__um?.world?.setRain?.(rainy);
  rainSound.set(rainy); syncSoundBtn();
}
// rain sound, made in the browser (no audio file): filtered noise for the hiss and patter, plus soft random drips
const rainSound = (() => {
  let ctx = null, master = null, dripTimer = null, wanted = false;
  let muted = false; try { muted = localStorage.getItem('um3d-rain-sound') === 'off'; } catch { /* no storage */ }
  function build() {
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    master = ctx.createGain(); master.gain.value = 0; master.connect(ctx.destination);
    const len = ctx.sampleRate * 3, buf = ctx.createBuffer(2, len, ctx.sampleRate);
    for (let ch = 0; ch < 2; ch++) { const d = buf.getChannelData(ch); let b = 0; for (let i = 0; i < len; i++) { const w = Math.random() * 2 - 1; b = 0.97 * b + 0.03 * w; d[i] = w * 0.6 + b * 2.5; } }
    const layer = (lo, hi, gain) => {
      const src = ctx.createBufferSource(); src.buffer = buf; src.loop = true; src.playbackRate.value = 0.9 + Math.random() * 0.2;
      const hp = ctx.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = lo;
      const lp = ctx.createBiquadFilter(); lp.type = 'lowpass'; lp.frequency.value = hi;
      const g = ctx.createGain(); g.gain.value = gain;
      src.connect(hp).connect(lp).connect(g).connect(master); src.start();
    };
    layer(500, 5200, 0.22);      // hiss of the rain
    layer(80, 700, 0.35);        // the heavier patter on roofs and leaves
  }
  function drip() {
    if (!ctx || !wanted || muted) return;
    const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime, f = 1400 + Math.random() * 2600;
    o.frequency.setValueAtTime(f, t); o.frequency.exponentialRampToValueAtTime(f * 0.55, t + 0.05);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.05 + Math.random() * 0.05, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.07);
    o.connect(g).connect(master); o.start(t); o.stop(t + 0.08);
    dripTimer = setTimeout(drip, 60 + Math.random() * 260);
  }
  function update() {
    const on = wanted && !muted;
    if (on && !ctx) { try { build(); } catch (e) { console.warn('rain sound', e); return; } }
    if (!ctx) return;
    if (on && ctx.state === 'suspended') ctx.resume();
    master.gain.cancelScheduledValues(ctx.currentTime);
    master.gain.linearRampToValueAtTime(on ? 0.5 : 0, ctx.currentTime + 1.2);
    clearTimeout(dripTimer); if (on) drip();
  }
  // browsers only start sound after a click or key press: try again on the first one
  const kick = () => { if (wanted && !muted) update(); };
  addEventListener('pointerdown', kick); addEventListener('keydown', kick);
  return {
    set(on) { wanted = on; update(); },
    get muted() { return muted; },
    toggleMute() { muted = !muted; try { localStorage.setItem('um3d-rain-sound', muted ? 'off' : 'on'); } catch { /* no storage */ } update(); return muted; },
  };
})();
function syncSoundBtn() {
  const b = $('#soundBtn'); if (!b) return;
  b.hidden = !rainy; b.setAttribute('aria-pressed', String(!rainSound.muted));
  b.title = rainSound.muted ? 'Play the rain sound' : 'Mute the rain';
  b.classList.toggle('muted', rainSound.muted);
}
$('#soundBtn').onclick = () => { rainSound.toggleMute(); syncSoundBtn(); };
queueMicrotask(() => applyWeather());
function setWeather(on) { rainy = on; try { localStorage.setItem('um3d-weather', on ? 'rain' : 'sunny'); } catch { /* no storage */ } applyWeather(); }
$('#weatherBtn').onclick = () => setWeather(!rainy);
function setTheme(on) { dark = on; try { localStorage.setItem('um3d-theme', on ? 'dark' : 'light'); } catch { /* no storage */ } applyTheme(); }
$('#themeBtn').onclick = () => setTheme(!dark);
document.documentElement.dataset.theme = dark ? 'dark' : 'light';

// ----------------------------------------------------------------------------- 3D layer: landmarks, windows, greenery (scene3d.js)
let three = null, replacedIds = [];
async function load3D() {
  try {
    const { loadTerrain } = await import('./terrain.js?v=7');
    ($('#statusTxt') || {}).textContent = 'Loading terrain';
    if (await loadTerrain()) {                                    // the map and the 3D layer stand on the same ground
      if (!map.getSource('terrain')) map.addSource('terrain', { ...style.sources.dem });
      map.setTerrain({ source: 'terrain', exaggeration: 1 });
    }
    const { add3D, ASSETS } = await import('./scene3d.js?v=82');
    ($('#statusTxt') || {}).textContent = 'Loading 3D greenery';
    three = await add3D(map, D, { beforeId: 'nb-3d',   // before the map's own 3D buildings, so they take our depth (scene3d.js depthGround)
       onProgress: (n, t) => (($('#statusTxt') || {}).textContent = `3D models ${n}/${t}`) });
    replacedIds = three.replaced;
    window.__um.three = three;
    // the 3D layer now draws the campus blocks; MapLibre keeps them invisible, only for clicking
    map.setPaintProperty('um-3d', 'fill-extrusion-opacity', 0);
    map.setPaintProperty('nb-3d', 'fill-extrusion-opacity', 0);     // the 3D scene draws the outside buildings too (kept for clicks)
    three.setNeighbours?.(layers.neighbours);
    applyColours();
    if (current?.b) three.highlight(current.b);
    const notReplaced = ['!', ['in', ['get', 'i'], ['literal', replacedIds]]];
    map.setFilter('um-3d', notReplaced);
    map.setFilter('nb-3d', notReplaced);
    map.addLayer({ id: 'lm-hit', type: 'fill', source: 'um', filter: ['in', ['get', 'i'], ['literal', replacedIds]], paint: { 'fill-color': TEAL, 'fill-opacity': 0.01 } }, 'zone-label');
    map.setLayerZoomRange('trees', 10, 13.5); // flat tree dots only when zoomed far out; 3D trees take over
    three.setGreenery(layers.trees);
    ($('#statusTxt') || {}).textContent = `OSM · ${(D.fetched || '').slice(0, 10)}`;
    const used = Object.keys(three.counts).map((k) => ASSETS[k]).filter(Boolean);   // (canopyFill is drawn in code, not a model)
    ($('#modelCredits') || {}).innerHTML = used.map((a) => `<a href="https://polyfork.dev/asset/${a.slug}" target="_blank" rel="noopener">${esc(a.name)}</a>`).join(' · ')
      + ' by <a href="https://polyfork.dev" target="_blank" rel="noopener">Polyfork</a>, <a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>.';
    if ($('#landmarkSources')) $('#landmarkSources').innerHTML = Object.entries(three.sources).map(([k, list]) => {
      const l = D.landmarks.find((x) => x.id === k);
      return `<p><b>${esc(l ? l.en : k)}</b>: ${list.map((s) => (s.url ? `<a href="${s.url}" target="_blank" rel="noopener">${esc(s.label)}</a>` : esc(s.label))).join('; ')}</p>`;
    }).join('');
    console.info('3D instances', JSON.stringify(three.counts));
    // explore mode + bus routes with live positions
    const { setupExplore, EXPLORE_MODELS } = await import('./explore.js?v=97');
    const ex = await setupExplore({ map, D, three });
    import('./minimap.js?v=2').then(({ setupMinimap }) => setupMinimap({ map, D, explore: ex })).catch((err) => console.warn('minimap', err));
    window.__um.explore = ex;
    // directions: A → B on foot, by car or by bus
    const { setupDirections } = await import('./directions.js?v=38');
    window.__um.directions = setupDirections({ map, D, explore: ex, places: directionPlaces(), onOpen: () => { $('#info').hidden = true; $('#legend').hidden = true; } });
    // the game world: 3D streets, furniture, parked cars, traffic and pedestrians
    try {
      const { setupWorld, WORLD_MODELS } = await import('./world.js?v=84');
      window.__um.world = await setupWorld({ map, D, three, explore: ex, planner: window.__um.directions.planner, onStatus: (t) => (($('#statusTxt') || {}).textContent = t) });
      // where the 3D streets are (campus data area and the bus-route strips: D.corridor.cover), the map's own flat
      // roads are hidden, so the two don't show through each other in mismatched strips; elsewhere, and when zoomed
      // out past the 3D streets, the map's roads stay
      const cover = D.corridor?.cover;
      if (cover) {
        const ROADS = ['road', 'road-casing', 'road-pavement', 'road-marking'].filter((id) => map.getLayer(id));
        const base = Object.fromEntries(ROADS.map((id) => [id, map.getFilter(id)]));
        let hidden = null;
        const sync = () => {
          const on = map.getZoom() >= 14.3;                          // world.js draws its streets from this zoom
          if (on === hidden) return; hidden = on;
          for (const id of ROADS) map.setFilter(id, on ? ['all', base[id] || true, ['!', ['within', cover]]] : base[id]);
        };
        map.on('zoomend', sync); sync();
      }
      ($('#modelCredits') || {}).innerHTML += ' Streets: ' + Object.values(WORLD_MODELS).map((a) => `<a href="https://polyfork.dev/asset/${a.slug}" target="_blank" rel="noopener">${esc(a.name)}</a>`).join(' · ') + ' by Polyfork (CC BY 4.0).';
      console.info('world', JSON.stringify(window.__um.world.counts));
      applyTheme();
    } catch (err) { console.error('world layer failed', err); }
    $('#exMenu').onclick = (e) => {
      const li = e.target.closest('[data-ex]'); if (!li) return; $('#exMenu').hidden = true;
      if (li.dataset.ex === 'directions') { window.__um.directions.open(); return; }
      const [m, r] = li.dataset.ex.split(':'); closeInfo(); ex.enter(m, r);
    };
    $('#exBtn').onclick = (e) => { e.stopPropagation(); toggleDrop('#exMenu'); };
    // while the Explore menu is open, a pin in the middle of the map shows where Walk, Bike and Drive will start
    const pin = document.createElement('div'); pin.id = 'startPin'; pin.hidden = true;
    pin.innerHTML = '<span class="start-pin-lbl">You start here</span><svg viewBox="0 0 24 32" aria-hidden="true"><path d="M12 1C6 1 1.5 5.4 1.5 11c0 7.6 10.5 20 10.5 20s10.5-12.4 10.5-20C22.5 5.4 18 1 12 1Z"/><circle cx="12" cy="11" r="4"/></svg>';
    $('#map').appendChild(pin);
    // the menu also names the place by the pin (on a phone the open menu covers the pin itself)
    const nearName = () => {
      const c = map.getCenter(), kx = 111320 * Math.cos(D.origin.lat * Math.PI / 180), x = (c.lng - D.origin.lon) * kx, y = (c.lat - D.origin.lat) * 110574;
      let best = null, bd = Infinity;
      for (const l of D.landmarks) { const d = Math.hypot(l.c[0] - x, l.c[1] - y); if (d < Math.min(150, (l.span || 120) * 0.6) && d < bd) { bd = d; best = l.en; } }
      if (!best) for (const b of D.buildings) { if (!b.u || !b.n) continue; const d = Math.hypot(b.c[0] - x, b.c[1] - y); if (d < 90 && d < bd) { bd = d; best = b.n; } }
      return best;
    };
    const syncNote = () => { const n = nearName(); $('#exStartNote').textContent = n ? `Start near ${n} · drag the map to move` : 'Start at the pin · drag the map to move it'; };
    map.on('moveend', () => { if (!$('#exMenu').hidden) syncNote(); });
    const syncPin = () => { pin.hidden = $('#exMenu').hidden || document.body.classList.contains('exploring'); if (!$('#exMenu').hidden) syncNote(); };
    new MutationObserver(syncPin).observe($('#exMenu'), { attributes: true, attributeFilter: ['hidden'] });
    new MutationObserver(syncPin).observe(document.body, { attributes: true, attributeFilter: ['class'] });
    ($('#modelCredits') || {}).innerHTML += ' People and vehicles: ' + Object.values(EXPLORE_MODELS).map((a) => `<a href="https://polyfork.dev/asset/${a.slug}" target="_blank" rel="noopener">${esc(a.name)}</a>`).join(' · ') + ' by Polyfork (CC BY 4.0).';
  } catch (err) {
    console.error('3D layer failed', err);
    ($('#statusTxt') || {}).textContent = `OSM · ${(D.fetched || '').slice(0, 10)}`;
  }
}

// ----------------------------------------------------------------------------- load
placePanels();
try {
  D = await (await fetch('data/campus.json', { cache: 'no-cache' })).json();
  // the strips the off-campus buses run through (build_corridor.py): their buildings, roads, parks and trees join
  // the campus lists, so the map, the 3D scene, the streets and the minimap all draw them like the rest
  try {
    const C = await (await fetch('data/corridor.json?v=3')).json();
    for (const k of ['buildings', 'roads', 'paths', 'green', 'water', 'trees']) if (C[k]) D[k].push(...C[k]);
    if (C.types) for (const b of D.buildings) if (!b.u && C.types[b.id]) b.bt = C.types[b.id];   // OSM types of the neighbourhood, for their look
    D.corridor = { routes: C.routes, radius: C.radius, cover: C.cover };
  } catch (err) { console.warn('corridor.json', err); }
  if (!map.isStyleLoaded()) await new Promise((r) => map.once('load', r));
  addCampus();
  const core = D.districts.find((d) => d.id === 'core') || D.districts[0];
  const [lon, lat] = toLL(core.c[0] + 120, core.c[1] + 220);
  homeView = { center: [lon, lat], zoom: isSmall ? 14.3 : 14.9, pitch: 52, bearing: -25 };
  goHome(false);
  buildUI();
  placePanels();
  updateHud();
  map.once('idle', declutter);
  applyTheme();
  $('#loading').classList.add('done');
  setTimeout(() => ($('#loading').hidden = true), 600);
  load3D();
} catch (err) {
  console.error(err);
  $('#loadMsg').textContent = 'Could not load data/campus.json — serve this folder over http';
}
window.__um = { map, get D() { return D; } };
