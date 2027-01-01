// Every incorporated town and census designated place, with its 2020 population,
// from the Census Bureau's TIGERweb service. Loaded in 3 degree blocks as the
// map is zoomed in; the bundled city list covers everything until then.
const SERVICE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/tigerWMS_Census2020/MapServer';
const LAYERS = [26, 28]; // incorporated places, census designated places
export const BLOCK = 3; // degrees

export function blocksFor([w, s, e, n]) {
  const out = [];
  for (let x = Math.floor(w / BLOCK); x <= Math.floor(e / BLOCK); x++) {
    for (let y = Math.floor(s / BLOCK); y <= Math.floor(n / BLOCK); y++) out.push([x * BLOCK, y * BLOCK]);
  }
  return out;
}

export const blockUrl = (layer, [w, s]) => `${SERVICE}/${layer}/query?${new URLSearchParams({
  geometry: `${w},${s},${w + BLOCK},${s + BLOCK}`, geometryType: 'esriGeometryEnvelope', inSR: '4326',
  spatialRel: 'esriSpatialRelIntersects', outFields: 'BASENAME,POP100,INTPTLAT,INTPTLON', returnGeometry: 'false', f: 'json',
})}`;

// A place that straddles two blocks is returned for both; its own point decides which keeps it.
export function parsePlaces(json, [w, s]) {
  if (!Array.isArray(json?.features)) throw new Error('unexpected answer from the Census service');
  return json.features.flatMap(({ attributes: a }) => {
    const lat = Number(a.INTPTLAT), lon = Number(a.INTPTLON);
    const inside = lon >= w && lon < w + BLOCK && lat >= s && lat < s + BLOCK;
    return inside && a.BASENAME ? [[a.BASENAME, lon, lat, Number(a.POP100) || 0]] : [];
  });
}

// The bundled list ([name, lon, lat, population], largest first) plus the places it lacks.
export function mergePlaces(base, extra) {
  const known = new Map();
  for (const c of base) {
    if (!known.has(c[0])) known.set(c[0], []);
    known.get(c[0]).push(c);
  }
  const added = extra.filter(([name, lon, lat]) =>
    !known.get(name)?.some((c) => Math.abs(c[1] - lon) < 0.15 && Math.abs(c[2] - lat) < 0.15));
  return [...base, ...added].sort((a, b) => b[3] - a[3]);
}

export class CensusTowns {
  constructor({ onChange, get = (url) => fetch(url), now = () => Date.now() }) {
    Object.assign(this, { onChange, get, now, base: [], blocks: new Map(), asked: new Map(), list: [], failed: false });
  }

  setBase(list) {
    this.base = list;
    this.rebuild();
  }

  rebuild() {
    this.list = mergePlaces(this.base, [...this.blocks.values()].flat());
  }

  // asks for whatever blocks the view touches; a failed one is tried again after a minute
  want(bounds) {
    for (const block of blocksFor(bounds)) {
      const id = block.join();
      if (this.blocks.has(id) || this.now() - (this.asked.get(id) ?? -Infinity) < 60000) continue;
      this.asked.set(id, this.now());
      this.load(id, block);
    }
  }

  async load(id, block) {
    try {
      const parts = await Promise.all(LAYERS.map(async (layer) => {
        const res = await this.get(blockUrl(layer, block));
        if (!res.ok) throw new Error(`${res.status} from the Census service`);
        return parsePlaces(await res.json(), block);
      }));
      this.blocks.set(id, parts.flat());
      this.failed = false;
      this.rebuild();
    } catch {
      this.failed = true;
    }
    this.onChange();
  }
}
