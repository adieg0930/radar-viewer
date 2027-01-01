// Detailed county lines from the Census Bureau's TIGERweb service, loaded in
// 2 degree blocks once the map is zoomed in. The bundled 1:10 million lines
// stay up until every block on screen has arrived.
const SERVICE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/State_County/MapServer/1/query';
export const BLOCK = 2; // degrees
export const FINE_ZOOM = 7;
const KEEP = 60; // blocks held before the far ones are dropped

export function blocksFor([w, s, e, n]) {
  const out = [];
  for (let x = Math.floor(w / BLOCK); x <= Math.floor(e / BLOCK); x++) {
    for (let y = Math.floor(s / BLOCK); y <= Math.floor(n / BLOCK); y++) out.push([x * BLOCK, y * BLOCK]);
  }
  return out;
}

export const blockUrl = ([w, s]) => `${SERVICE}?${new URLSearchParams({
  geometry: `${w},${s},${w + BLOCK},${s + BLOCK}`, geometryType: 'esriGeometryEnvelope', inSR: '4326', outSR: '4326',
  spatialRel: 'esriSpatialRelIntersects', outFields: 'GEOID', returnGeometry: 'true',
  maxAllowableOffset: '0.0002', geometryPrecision: '5', f: 'json', // about 20 m
})}`;

export function parseCounties(json) {
  if (!Array.isArray(json?.features)) throw new Error('unexpected answer from the Census service');
  return json.features.map((f) => [f.attributes.GEOID, f.geometry?.rings ?? []]);
}

/** The rings as polylines, with a stretch two counties share drawn once. */
export function countyLines(counties) {
  const drawn = new Set(), lines = [];
  for (const rings of counties) {
    for (const ring of rings) {
      let run = null;
      for (let i = 1; i < ring.length; i++) {
        const a = `${ring[i - 1][0]},${ring[i - 1][1]}`, b = `${ring[i][0]},${ring[i][1]}`;
        const key = a < b ? `${a} ${b}` : `${b} ${a}`;
        if (drawn.has(key)) { run = null; continue; }
        drawn.add(key);
        if (!run) lines.push(run = [ring[i - 1]]);
        run.push(ring[i]);
      }
    }
  }
  return lines;
}

export class FineCounties {
  constructor({ onChange, get = (url) => fetch(url), now = () => Date.now() }) {
    Object.assign(this, { onChange, get, now, blocks: new Map(), asked: new Map(), lines: [] });
  }

  /** True once every block the view touches is here. */
  covers(bounds) {
    return blocksFor(bounds).every((b) => this.blocks.has(b.join()));
  }

  // asks for whatever blocks the view touches; a failed one is tried again after a minute
  want(bounds) {
    for (const block of blocksFor(bounds)) {
      const id = block.join();
      if (this.blocks.has(id) || this.now() - (this.asked.get(id) ?? -Infinity) < 60000) continue;
      this.asked.set(id, this.now());
      this.load(id, block, bounds);
    }
  }

  async load(id, block, bounds) {
    try {
      const res = await this.get(blockUrl(block));
      if (!res.ok) throw new Error(`${res.status} from the Census service`);
      const found = parseCounties(await res.json());
      if (this.blocks.size >= KEEP) {
        const near = new Set(blocksFor(bounds).map((b) => b.join()));
        for (const key of this.blocks.keys()) if (!near.has(key)) { this.blocks.delete(key); this.asked.delete(key); }
      }
      this.blocks.set(id, found);
      this.lines = countyLines(new Map([...this.blocks.values()].flat()).values()); // a county on two blocks counts once
      this.onChange();
    } catch { /* the coarse lines stay */ }
  }
}
