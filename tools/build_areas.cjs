// Rebuild the outlines used for CWAs, watches and advisories.
// usage: node build_areas.cjs <node_modules> <cwa topojson> <zones_main.json> <zones_patches.json>
//   cwa: boundary_nws_cwa.json from github.com/redchair218/hydroviewer (NWS w_10nv20 shapefile)
//   zones: from github.com/LiveStormChasers/nws-zones (NWS zone geometry, public domain)
// Writes data/cwa.json, data/zones.json and adds UGC codes to data/county_names.json.
const fs = require('fs');
const path = require('path');
const [modules, cwaFile, zonesFile, patchFile] = process.argv.slice(2);
const topo = require(path.resolve(modules, 'topojson-client'));
const counties = require(path.resolve(modules, 'us-atlas/counties-10m.json'));
const out = path.join(__dirname, '..', 'data');
const read = (f) => JSON.parse(fs.readFileSync(f));
const write = (name, obj) => fs.writeFileSync(path.join(out, name), JSON.stringify(obj));

// Douglas-Peucker, tolerance in degrees
function simplify(ring, tol) {
  if (ring.length <= 4) return ring;
  const keep = new Uint8Array(ring.length);
  keep[0] = keep[ring.length - 1] = 1;
  const todo = [[0, ring.length - 1]];
  while (todo.length) {
    const [a, b] = todo.pop();
    const [x1, y1] = ring[a], dx = ring[b][0] - x1, dy = ring[b][1] - y1, len = dx * dx + dy * dy;
    let far = 0, at = 0;
    for (let i = a + 1; i < b; i++) {
      const px = ring[i][0] - x1, py = ring[i][1] - y1;
      const t = len ? Math.max(0, Math.min(1, (px * dx + py * dy) / len)) : 0;
      const d = Math.hypot(px - t * dx, py - t * dy);
      if (d > far) { far = d; at = i; }
    }
    if (far > tol) { keep[at] = 1; todo.push([a, at], [at, b]); }
  }
  return ring.filter((_, i) => keep[i]);
}

/** Outer rings and holes of a (Multi)Polygon, thinned; islands under `min` degrees are dropped. */
function rings(geometry, tol, min) {
  if (!geometry) return [];
  const all = (geometry.type === 'Polygon' ? [geometry.coordinates] : geometry.coordinates).flat();
  const size = (r) => Math.max(...r.map((p) => p[0])) - Math.min(...r.map((p) => p[0])) + Math.max(...r.map((p) => p[1])) - Math.min(...r.map((p) => p[1]));
  const big = all.reduce((a, b) => (size(b) > size(a) ? b : a));
  return all.filter((r) => r === big || size(r) >= min)
    .map((r) => simplify(r, tol).map((p) => [+p[0].toFixed(3), +p[1].toFixed(3)]))
    .filter((r) => r.length >= 4);
}

const cwa = read(cwaFile);
write('cwa.json', topo.feature(cwa, Object.values(cwa.objects)[0]).features
  .map((f) => [f.properties.CWA, f.properties.CityState, rings(f.geometry, 0.004, 0.05)])
  .sort((a, b) => a[0].localeCompare(b[0])));

const zones = new Map();
for (const file of [zonesFile, patchFile]) { // patches replace the base outline
  for (const f of read(file).features) if (/^[A-Z]{2}Z\d{3}$/.test(f.properties.id)) zones.set(f.properties.id, f.geometry);
}
write('zones.json', Object.fromEntries([...zones].sort().map(([id, g]) => [id, rings(g, 0.008, 0.05)])));

const STATE = { '01': 'AL', '02': 'AK', '04': 'AZ', '05': 'AR', '06': 'CA', '08': 'CO', '09': 'CT', 10: 'DE', 11: 'DC', 12: 'FL', 13: 'GA', 15: 'HI', 16: 'ID', 17: 'IL', 18: 'IN', 19: 'IA', 20: 'KS', 21: 'KY', 22: 'LA', 23: 'ME', 24: 'MD', 25: 'MA', 26: 'MI', 27: 'MN', 28: 'MS', 29: 'MO', 30: 'MT', 31: 'NE', 32: 'NV', 33: 'NH', 34: 'NJ', 35: 'NM', 36: 'NY', 37: 'NC', 38: 'ND', 39: 'OH', 40: 'OK', 41: 'OR', 42: 'PA', 44: 'RI', 45: 'SC', 46: 'SD', 47: 'TN', 48: 'TX', 49: 'UT', 50: 'VT', 51: 'VA', 53: 'WA', 54: 'WV', 55: 'WI', 56: 'WY', 60: 'AS', 66: 'GU', 69: 'MP', 72: 'PR', 78: 'VI' };
// county_names.json lists the counties in the same order as the atlas
const names = read(path.join(out, 'county_names.json'));
const atlas = topo.feature(counties, counties.objects.counties).features.filter((f) => f.geometry);
if (atlas.length !== names.length) throw new Error('county_names.json does not match the atlas');
write('county_names.json', names.map((row, i) => {
  const id = String(atlas[i].id).padStart(5, '0');
  if (row[0] !== atlas[i].properties.name) throw new Error(`county order differs at ${i}`);
  return [row[0], row[1], `${STATE[id.slice(0, 2)]}C${id.slice(2)}`];
}));
