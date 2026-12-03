# UM Campus

An unofficial, interactive 3D map of the Universiti Malaya main campus (Lembah Pantai, Kuala Lumpur), with a third-person street mode where you can walk, drive or ride the real T789 and T815 buses. It is a student project and is not affiliated with the university.

## Run it

It is a static website with no build step and no server code:

```bash
python3 -m http.server 8766    # then open http://localhost:8766
```

It can also be published as-is with GitHub Pages, Netlify or Vercel.

## Features

- **Map**: you can pan, zoom and tilt anywhere in Kuala Lumpur, with the UM campus drawn in 3D.
  - Search for a building, faculty or residential college.
  - Clicking a building flies to it and opens an info card with its floors and what is inside.
  - The Map legend lists every building of each kind.
  - Light and dark mode.
- **3D campus**
  - Landmarks are hand-built from photographs: Dewan Tunku Canselor, the Main Library, Masjid Ar-Rahman, the Museum of Asian Art and the Za'ba Memorial Library.
  - Faculty buildings take their wall colours, facades and roofs from photographs.
  - Trees stand where Meta & WRI's canopy height map shows a crown, at its measured height. Shrubs and street furniture are placed where the map has them.
- **Explore**
  - Walk the streets, or drive a car and press **F** to take or leave a parked car.
  - Ride a live T789 or T815 bus, or a UM shuttle (AB, BA, C, D, E, 13) running to its weekday timetable.
  - Press **C** to switch between the Chase, High and Top views.
  - At night street lamps, headlights and lit windows come on, and the walking character carries a lantern.
- **Directions** from A to B on foot, by car or by bus. Bus trips follow the buses' own routes and use live arrival times for T789 and T815, and the timetable for the UM shuttles. **Start in 3D** then follows the route automatically.
- **Street world**
  - Lane markings, pavements, zebra crossings, traffic lights, gates with guards, bus shelters and parked cars.
  - Traffic that keeps left and stops at red lights, and pedestrians on the footpaths.

## Files

| File | Contents |
|---|---|
| `index.html`, `style.css` | Page layout and styles |
| `favicon.svg` | Site icon: a map pin with a small campus inside |
| `textures/` | Wall and roof textures (plaster, concrete) and their normal maps, from ambientCG (CC0) |
| `app.js` | Map, search, info cards, legend, Field notes, light and dark mode |
| `scene3d.js`, `landmarks.js`, `styles.js` | 3D campus buildings, landmarks, faculty styles, vegetation |
| `explore.js` | Walk, drive and bus modes, camera, live buses |
| `directions.js` | Route planning and the directions panel |
| `world.js` | Streets, street furniture, parked cars, traffic, pedestrians, night lighting |
| `data/campus.json` | Campus buildings, roads, paths, trees and landmarks |
| `data/corridor.json` | Buildings, roads, parks and trees along the off-campus bus routes (C, D, T789, T815) |
| `data/bus.json` | T789 and T815 routes and stops |
| `data/shuttle.json` | UM shuttle routes AB, BA, C, D, E and 13 with their stops and weekday timetable |
| `data/streets.json` | Crossings, signals, gates, car parks, drains, fences, covered walkways |
| `models/models.json` | Optional custom 3D models that replace buildings (empty by default) |

## Licence

The website's code and design are © 2026 teohweibin, all rights reserved: please ask before copying, reusing or redeploying them. The map data in `data/` stays open under the ODbL 1.0, and third-party data, software and models keep their own licences (below). See [LICENSE](LICENSE) for the full terms.

## Data sources and licences

| Source | Used for | Licence |
|---|---|---|
| © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright) | Buildings, roads, paths, street details | ODbL 1.0 |
| [OpenFreeMap](https://openfreemap.org) / © [OpenMapTiles](https://www.openmaptiles.org/) | Base map tiles | OpenMapTiles licence, OSM data under ODbL |
| [AWS Terrain Tiles](https://registry.opendata.aws/terrain-tiles/) | Terrain | See the registry page for the underlying sources |
| [Google Open Buildings 2.5D Temporal](https://sites.research.google/gr/open-buildings/temporal) | Building heights | CC BY 4.0 |
| [Meta & WRI High Resolution Canopy Height Maps](https://registry.opendata.aws/dataforgood-fb-forests/) | Tree positions and heights | CC BY 4.0 |
| [Overture Maps Foundation](https://overturemaps.org) | Building names | CDLA-Permissive-2.0 |
| [Prasarana via data.gov.my](https://developer.data.gov.my/realtime-api/gtfs-realtime) | Bus routes, stops and live positions | CC BY 4.0 |
| [Universiti Malaya, Office of the Chief Facility Officer](https://jpphb.um.edu.my/transport) | UM shuttle route chart and timetable (October 2024) | Published by the university |
| [Polyfork](https://polyfork.dev) | 3D models of trees, plants, street furniture, vehicles and people (loaded from Polyfork's site, not stored here) | CC BY 4.0 |
| [ambientCG](https://ambientcg.com) | Wall and roof textures on campus buildings: Painted Plaster 017 and Concrete 034, resized (`textures/`) | CC0 1.0 |

The files in `data/` are derived from the OpenStreetMap database and are available under the [Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

The site uses [MapLibre GL JS](https://maplibre.org) (BSD-3-Clause) and [three.js](https://threejs.org) (MIT), loaded from public CDNs. Its layout and drawing style are inspired by [Pocket City](https://april-zhu.com/pocketcity) by April Zhu.
