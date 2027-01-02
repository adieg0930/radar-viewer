// Detailed county and state lines from the Census Bureau's 1:500,000 boundaries,
// which are trimmed to the shoreline, loaded in 2 degree blocks once the map is
// zoomed in. The bundled lines stay up until every block on screen has arrived.
// State lines come from the same county shapes, so the two always line up.
const SERVICE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/Generalized_ACS2025/State_County/MapServer/11/query';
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
  geometryPrecision: '5', f: 'json', // not simplified here, so neighbors keep identical shared edges
})}`;

export function parseCounties(json) {
  if (!Array.isArray(json?.features)) throw new Error('unexpected answer from the Census service');
  return json.features.map((f) => [f.attributes.GEOID, f.geometry?.rings ?? []]);
}

/**
 * The county outlines as polylines, a stretch two counties share drawn once, and
 * the state lines among them: where the two sides are in different states, or
 * there is only one side (coast, national border). `counties` is a Map of GEOID
 * to rings. A one-sided stretch only counts inside `blocks`, since outside them
 * the county on the other side may simply not have been loaded.
 */
export function borders(counties, blocks) {
  const segments = new Map();
  for (const [geoid, rings] of counties) {
    const state = geoid.slice(0, 2);
    for (const ring of rings) {
      for (let i = 1; i < ring.length; i++) {
        const a = `${ring[i - 1][0]},${ring[i - 1][1]}`, b = `${ring[i][0]},${ring[i][1]}`;
        const key = a < b ? `${a} ${b}` : `${b} ${a}`;
        const seen = segments.get(key);
        if (seen) { seen.sides++; seen.between ||= seen.state !== state; }
        else segments.set(key, { from: ring[i - 1], to: ring[i], state, sides: 1, between: false });
      }
    }
  }
  const loaded = new Set(blocks.map((b) => b.join()));
  const inside = ({ from, to }) => loaded.has([from[0] + to[0], from[1] + to[1]].map((sum) => Math.floor(sum / 2 / BLOCK) * BLOCK).join());
  const county = [], state = [];
  const add = (lines, { from, to }) => {
    const run = lines[lines.length - 1];
    if (run && run[run.length - 1][0] === from[0] && run[run.length - 1][1] === from[1]) run.push(to);
    else lines.push([from, to]);
  };
  for (const segment of segments.values()) {
    add(county, segment);
    if (segment.between || (segment.sides === 1 && inside(segment))) add(state, segment);
  }
  return { county, state };
}

export class FineCounties {
  constructor({ onChange, get = (url) => fetch(url), now = () => Date.now() }) {
    Object.assign(this, { onChange, get, now, blocks: new Map(), asked: new Map(), lines: [], stateLines: [] });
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
      const counties = new Map([...this.blocks.values()].flat()); // a county on two blocks counts once
      const { county, state } = borders(counties, [...this.blocks.keys()].map((key) => key.split(',').map(Number)));
      Object.assign(this, { lines: county, stateLines: state });
      this.onChange();
    } catch { /* the coarse lines stay */ }
  }
}
