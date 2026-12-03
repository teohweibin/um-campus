// Facade styles per faculty / area, read off photographs of the real buildings (Wikimedia Commons, linked below).
// The photos are only used as a reference for colours and patterns; none is copied into the site.
// pattern: frames | lattice | columns | topband | panels | glass | bands | plain    roof: flat | hip
const C = (file, licence) => ({ url: 'https://commons.wikimedia.org/wiki/File:' + file, licence });

export const FACULTY_STYLES = [
  { key: 'fsktm', match: /Sains Komputer/i, label: 'Computer Science & IT', wall: '#f1eef2', accent: '#8e4f9c', window: '#4f6470', pattern: 'frames',
    refs: [C('Blok_B_Fakulti_Sains_Komputer_dan_Teknologi_Maklumat_Universiti_Malaya.jpg', 'CC BY 4.0'), C('Faculty_of_computer_science_and_information_technology.jpg', 'CC BY-SA 4.0')] },
  { key: 'fass', match: /Seni & Sains Sosial|Sastera/i, label: 'Arts & Social Sciences', wall: '#e9d9a3', accent: '#cdb06a', window: '#6b6a55', pattern: 'lattice',
    refs: [C('Faculty_of_Arts_and_Social_Sciences,_Universiti_Malaya.jpg', 'CC0'), C('Faculty_of_Arts_and_Social_Sciences_of_University_of_Malaya.jpg', 'CC BY-SA 4.0')] },
  { key: 'fbe', match: /Perniagaan|Ekonomi/i, label: 'Business & Economics', wall: '#f1f0eb', accent: '#b6473c', window: '#4d5961', pattern: 'panels', roof: 'hip', roofColour: '#4c535a',
    refs: [C('Faculty_of_business_and_economics_University_of_Malaya.jpg', 'CC BY-SA 4.0'), C('Faculty_of_business_and_accountancy_within_the_faculty_of_business_and_economics_complex.jpg', 'CC BY-SA 4.0')] },
  { key: 'science', match: /^Fakulti Sains$|Geologi/i, label: 'Science', wall: '#ecdba4', accent: '#3f6ea6', window: '#4e6577', pattern: 'columns',
    refs: [C('University_of_Malaya_Faculty_of_Science_Building.jpg', 'CC BY-SA 4.0'), C('Institute_of_Mathematical_Sciences,_Faculty_of_Science,_UM_(230520).jpg', 'CC BY-SA 4.0'), C('Lecture_Hall_Complex,_Faculty_of_Science,_UM_(230520)_01.jpg', 'CC BY-SA 4.0')] },
  { key: 'dentistry', match: /Pergigian/i, label: 'Dentistry', wall: '#e8eaea', accent: '#2f8fb6', window: '#4c5c66', pattern: 'columns',
    refs: [C('Fakulti_Pergigian_UM_2021.jpg', 'CC BY-SA 4.0')] },
  { key: 'api', match: /Pengajian Islam/i, label: 'Academy of Islamic Studies', wall: '#d9dc68', accent: '#f4f2e6', window: '#55625a', pattern: 'frames',
    refs: [C('Hadapan_Akademi_Pengajian_Islam_Universiti_Malaya.jpg', 'CC BY 4.0'), C('Bangunan_perpustakaan_Akademi_Pengajian_Islam_Universiti_Malaya.jpg', 'CC BY 4.0')] },
  { key: 'ummc', match: /Pusat Perubatan|Perubatan/i, label: 'UM Medical Centre & Medicine', wall: '#eceeef', accent: '#c7423a', window: '#55636d', pattern: 'topband',
    refs: [C('Pusat_Perubatan_Universiti_Malaya.jpg', 'CC BY-SA 4.0'), C('Faculty_of_medicine_beside_the_faculty_of_pharmacy.jpg', 'CC BY-SA 4.0')] },
  { key: 'pharmacy', match: /Farmasi/i, label: 'Pharmacy', wall: '#eff0ef', accent: '#2c3c5e', window: '#2c3c5e', pattern: 'glass',
    refs: [C('Faculty_of_pharmacy_of_the_University_of_Malaya.jpg', 'CC BY-SA 4.0')] },
  { key: 'law', match: /Undang/i, label: 'Law', wall: '#c98f68', accent: '#9a4c35', window: '#5a4f47', pattern: 'bands', roof: 'hip', roofColour: '#9a4c35',
    refs: [C('Malaya_University_Faculty_of_Laws_Building.jpg', 'CC BY-SA 4.0')] },
  { key: 'fll', match: /Bahasa & Linguistik/i, label: 'Languages & Linguistics', wall: '#efe6d8', accent: '#c64f7e', window: '#55626a', pattern: 'columns',
    refs: [C('University_of_Malaya_Faculty_of_Languages_and_Linguistics.jpg', 'CC BY-SA 4.0')] },
  { key: 'edu', match: /Pendidikan/i, label: 'Education', wall: '#efe6d3', accent: '#8a6a4f', window: '#56616a', pattern: 'bands',
    refs: [C('Building_of_Faculty_of_Education_Universiti_Malaya.jpg', 'CC BY 4.0'), C('Faculty_of_Education_Research_Hub_Universiti_Malaya.jpg', 'CC BY 4.0')] },
  { key: 'pasum', match: /Pusat Asasi/i, label: 'Centre for Foundation Studies', wall: '#f2efe8', accent: '#8e3b3b', window: '#55626a', pattern: 'topband', roof: 'hip', roofColour: '#5a3a35',
    refs: [C('Center_for_Foundation_Studies_in_Sciences,_University_of_Malaya.jpg', 'CC BY-SA 4.0')] },
  { key: 'eng', match: /Kejuruteraan/i, label: 'Engineering', wall: '#f2ede2', accent: '#e1ad4c', window: '#4f6470', pattern: 'frames',
    refs: [C('Menara_Kejuruteraan_UM_2022.jpg', 'CC BY-SA 4.0'), C('Fakulti_Kejuruteraan_UM_2022.jpg', 'CC BY-SA 4.0')] },
  { key: 'college', match: /Kolej Kediaman/i, label: 'Residential colleges', wall: '#efe4cf', accent: '#b8653f', window: '#5a5f62', pattern: 'bands', roof: 'hip', roofColour: '#a8583c',
    refs: [C('Pemandangan_Kolej_Kediaman_Tuanku_Kurshiah.jpg', 'CC BY 4.0'), C('13th_Residential_College_Universiti_Malaya_(KK13),_Petaling_Jaya_(221023).jpg', 'CC BY-SA 4.0')] },
];
export const DEFAULT_STYLE = { key: 'default', wall: '#ece6da', accent: null, window: '#5d7178', pattern: 'plain' };

// Outside the campus (the neighbourhood and the bus-route strips) there is no faculty to go by: the look comes
// from the building's OpenStreetMap type (b.bt) or, if it has none, its height and size. Colours are picked from
// small palettes of what Kuala Lumpur and Petaling Jaya streets look like, by a hash of the building's id so
// every visit sees the same street.
const HOUSE_WALLS = ['#f3efe6', '#efe3c8', '#f0d9c4', '#e9e4d0', '#dfe7de', '#f2e6b0', '#ead6d2', '#dde3ea', '#f4f1ea', '#e8dcc8'];
const HOUSE_ROOFS = ['#a8583c', '#8c4a35', '#6b4a3a', '#4f565c', '#9a6a4a', '#7a3f33'];
const FLAT_WALLS = ['#f2f1ec', '#e6e7e4', '#efe8da', '#e3e0d6', '#ecebe4', '#dfe2df'];
const FLAT_BANDS = ['#c9c4b6', '#b9bec2', '#c7b7a0', '#a9b4b9'];
const SHOP_WALLS = ['#f0ece4', '#ece4d4', '#e8e9e6', '#f1e6cf'];
const SHOP_BANDS = ['#7a8a96', '#b6473c', '#2f5f8a', '#5d6b4f', '#c08a3e'];
const HOUSE = new Set(['house', 'terrace', 'semidetached_house', 'detached', 'bungalow']);
const FLATS = new Set(['apartments', 'residential', 'dormitory', 'hotel']);
const OFFICE = new Set(['office', 'commercial']);
const SHED = new Set(['roof', 'parking', 'shed', 'greenhouse', 'carport', 'garage', 'garages']);
const INDUSTRY = new Set(['industrial', 'warehouse', 'service', 'transportation']);
function hash(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
const pickOf = (arr, h, salt = 0) => arr[((h >>> salt) % arr.length)];
const looks = new Map();
export function neighbourStyle(b) {
  if (looks.has(b.id)) return looks.get(b.id);
  const h = hash(String(b.id || b.c)), bt = b.bt, ht = b.h || 6, a = b.a || 200;
  const kind = bt && HOUSE.has(bt) ? 'house' : bt && FLATS.has(bt) ? (ht > 12 ? 'flats' : 'house') : bt && OFFICE.has(bt) ? (ht > 24 ? 'tower' : 'shop')
    : bt === 'retail' ? 'shop' : bt && SHED.has(bt) ? 'shed' : bt && INDUSTRY.has(bt) ? 'industry'
    : ht <= 11 && a < 450 ? 'house' : ht >= 45 ? 'tower' : ht >= 18 ? 'flats' : a > 2500 && ht < 14 ? 'industry' : 'block';
  let st;
  if (kind === 'house') st = { key: 'house', wall: pickOf(HOUSE_WALLS, h), window: '#4e5a62', pattern: 'plain', roof: 'hip', roofColour: pickOf(HOUSE_ROOFS, h, 8) };
  else if (kind === 'flats') st = { key: 'flats', wall: pickOf(FLAT_WALLS, h), accent: pickOf(FLAT_BANDS, h, 8), window: '#55626a', pattern: 'bands' };
  else if (kind === 'tower') st = { key: 'tower', wall: '#dde2e5', accent: '#9aa6ae', window: h % 3 ? '#3b5568' : '#2e4a5e', pattern: 'glass' };
  else if (kind === 'shop') st = { key: 'shop', wall: pickOf(SHOP_WALLS, h), accent: pickOf(SHOP_BANDS, h, 8), window: '#4d5961', pattern: 'topband' };
  else if (kind === 'industry') st = { key: 'industry', wall: '#d9d7d0', window: '#5a6166', pattern: 'plain', concrete: true };
  else if (kind === 'shed') st = { key: 'shed', wall: '#cfd2d2', window: '#5a6166', pattern: 'plain', noWindows: true, concrete: true };
  else st = { key: 'block', wall: pickOf(['#ece6da', '#eee9e0', '#e6e3db', '#efe4d0', '#e2e4e0'], h), accent: pickOf(FLAT_BANDS, h, 8), window: '#55626a', pattern: h % 2 ? 'bands' : 'plain' };
  looks.set(b.id, st);
  return st;
}

export function styleFor(b, zones) {
  if (!b.u) return neighbourStyle(b);
  const z = b.z != null ? zones[b.z] : null;
  if (z) for (const s of FACULTY_STYLES) if (s.match.test(z.name) || (z.en && s.match.test(z.en))) return s;
  if (b.n) for (const s of FACULTY_STYLES) if (s.match.test(b.n)) return s;
  return DEFAULT_STYLE;
}
