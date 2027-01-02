// Roads from the Census Bureau's TIGERweb service, loaded in blocks as the map
// is zoomed in: interstates first, then U.S. and state highways, then streets.
const SERVICE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer';
// layer: TIGERweb layer; zoom: where it appears; names: where it is labelled;
// block: tile size in degrees; offset: how far the line may be simplified, degrees
export const TIERS = {
  primary: { layer: 2, zoom: 9, names: 11, block: 1, offset: 0.0001 },
  secondary: { layer: 6, zoom: 10, names: 11, block: 0.5, offset: 0.0001 },
  local: { layer: 8, zoom: 12, names: 13, block: 0.1, offset: 0.00004 },
};
const KEEP = 48;       // blocks held per tier before the far ones are dropped (phone memory)
const AT_ONCE = 6;     // requests in flight per tier
// trails, walkways, bike paths and parking lot lanes would only be clutter
const LEAVE_OUT = new Set(['S1500', 'S1710', 'S1720', 'S1780', 'S1820', 'S1830']);

export function blocksFor([w, s, e, n], size) {
  const out = [];
  for (let x = Math.floor(w / size); x <= Math.floor(e / size); x++) {
    for (let y = Math.floor(s / size); y <= Math.floor(n / size); y++) out.push([x, y]);
  }
  return out;
}

export const blockUrl = (tier, [x, y]) => `${SERVICE}/${tier.layer}/query?${new URLSearchParams({
  geometry: [x, y, x + 1, y + 1].map((v) => (v * tier.block).toFixed(4)).join(','),
  geometryType: 'esriGeometryEnvelope', inSR: '4326', outSR: '4326', spatialRel: 'esriSpatialRelIntersects',
  outFields: 'OID,NAME,MTFCC', returnGeometry: 'true',
  maxAllowableOffset: String(tier.offset), geometryPrecision: '5', f: 'json',
})}`;

/** "US Hwy 62" -> "US 62", "State Hwy 994" -> "Hwy 994", "I- 24" -> "I-24". */
export const shortName = (name) => (name ?? '')
  .replace(/^US Hwy /, 'US ').replace(/^State (Hwy|Rte|Route|Rd) /, '$1 ').replace(/^I- /, 'I-').trim();

export function parseRoads(json) {
  if (!Array.isArray(json?.features)) throw new Error('unexpected answer from the Census service');
  return json.features
    .filter((f) => !LEAVE_OUT.has(f.attributes.MTFCC))
    .map((f) => ({ id: f.attributes.OID, name: shortName(f.attributes.NAME), paths: f.geometry?.paths ?? [] }));
}

/** Pieces of one road joined end to end, so a name has room to be written. */
export function stitch(paths) {
  const key = (p) => `${p[0]},${p[1]}`;
  const ends = new Map();
  const at = (point) => ends.get(key(point)) ?? ends.set(key(point), []).get(key(point));
  for (const path of paths) { at(path[0]).push(path); at(path[path.length - 1]).push(path); }
  const used = new Set(), chains = [];
  for (const first of paths) {
    if (used.has(first)) continue;
    used.add(first);
    let chain = first.slice();
    for (const flip of [false, true]) {
      if (flip) chain.reverse();
      for (;;) {
        const tip = chain[chain.length - 1];
        const next = at(tip).find((p) => !used.has(p));
        if (!next) break;
        used.add(next);
        const onward = key(next[0]) === key(tip) ? next : next.slice().reverse();
        chain = chain.concat(onward.slice(1));
      }
    }
    chains.push(chain);
  }
  return chains;
}

const box = (points) => points.reduce(([w, s, e, n], [x, y]) => [Math.min(w, x), Math.min(s, y), Math.max(e, x), Math.max(n, y)],
  [Infinity, Infinity, -Infinity, -Infinity]);

export class RoadTier {
  constructor(tier, { onChange, get = (url) => fetch(url), now = () => Date.now() }) {
    Object.assign(this, { tier, onChange, get, now, blocks: new Map(), asked: new Map(), busy: 0, lines: [], named: [] });
  }

  covers(bounds) {
    return blocksFor(bounds, this.tier.block).every((b) => this.blocks.has(b.join()));
  }

  // asks for the blocks in view, a few at a time; a failed one is tried again after a minute
  want(bounds) {
    for (const block of blocksFor(bounds, this.tier.block)) {
      if (this.busy >= AT_ONCE) break;
      const id = block.join();
      if (this.blocks.has(id) || this.now() - (this.asked.get(id) ?? -Infinity) < 60000) continue;
      this.asked.set(id, this.now());
      this.load(id, block, bounds);
    }
  }

  async load(id, block, bounds) {
    this.busy++;
    try {
      const res = await this.get(blockUrl(this.tier, block));
      if (!res.ok) throw new Error(`${res.status} from the Census service`);
      const found = parseRoads(await res.json());
      if (this.blocks.size >= KEEP) {
        const near = new Set(blocksFor(bounds, this.tier.block).map((b) => b.join()));
        for (const key of this.blocks.keys()) if (!near.has(key)) { this.blocks.delete(key); this.asked.delete(key); }
      }
      this.blocks.set(id, found);
      this.busy--;
      this.rebuild();
      this.onChange();
    } catch { this.busy--; /* the bundled roads stay */ }
  }

  rebuild() {
    const roads = new Map([...this.blocks.values()].flat().map((r) => [r.id, r])); // one road on two blocks counts once
    const drawn = new Set(), byName = new Map();
    this.lines = [];
    for (const { name, paths } of roads.values()) {
      for (const path of paths) {
        if (path.length < 2) continue;
        const key = `${path[0]}|${path[path.length - 1]}|${path.length}`; // routes that share pavement draw once
        if (drawn.has(key)) continue;
        drawn.add(key);
        this.lines.push(path);
        if (name) (byName.get(name) ?? byName.set(name, []).get(name)).push(path);
      }
    }
    this.named = [...byName].flatMap(([name, paths]) => stitch(paths).map((points) => ({ name, points, box: box(points) })));
  }
}
