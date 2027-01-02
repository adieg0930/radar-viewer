// Roads from the Census Bureau's TIGERweb service, loaded in blocks as the map
// is zoomed in: interstates first, then U.S. and state highways, then streets.
// Highways are split into federal (interstate, U.S.) and state routes.
const SERVICE = 'https://tigerweb.geo.census.gov/arcgis/rest/services/TIGERweb/Transportation/MapServer';
// layer: TIGERweb layer; zoom: where it appears; names: where it is labelled;
// block: tile size in degrees; offset: how far the line may be simplified, degrees
export const TIERS = {
  primary: { layer: 2, zoom: 9, names: 11, block: 1, offset: 0.0001, routes: true },
  secondary: { layer: 6, zoom: 10, names: 11, block: 0.5, offset: 0.0001, routes: true },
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
  outFields: 'OID,NAME,MTFCC,RTTYP', returnGeometry: 'true',
  maxAllowableOffset: String(tier.offset), geometryPrecision: '5', f: 'json',
})}`;

/** "US Hwy 62" -> "US 62", "State Hwy 994" -> "Hwy 994", "I- 24" -> "I-24". */
export const shortName = (name) => (name ?? '')
  .replace(/^US Hwy /, 'US ').replace(/^State (Hwy|Rte|Route|Rd) /, '$1 ').replace(/^I- /, 'I-').trim();

export function parseRoads(json) {
  if (!Array.isArray(json?.features)) throw new Error('unexpected answer from the Census service');
  return json.features
    .filter((f) => !LEAVE_OUT.has(f.attributes.MTFCC))
    .map((f) => {
      const name = shortName(f.attributes.NAME);
      return { id: f.attributes.OID, name, route: routeOf(f.attributes.RTTYP, name), paths: f.geometry?.paths ?? [] };
    });
}

/** 'federal', 'state', or '' for a road carried only under a local name. */
export function routeOf(type, name) {
  if (type === 'I' || type === 'U' || /^(I-|US )/.test(name)) return 'federal';
  return type === 'S' ? 'state' : '';
}

const NEAR = 0.0003, GRID = 0.005; // degrees

/** Answers whether a path lies along any of the given paths (about 30 m). */
export function along(paths) {
  const cells = new Map();
  for (const path of paths) {
    for (let i = 1; i < path.length; i++) {
      const [ax, ay] = path[i - 1], [bx, by] = path[i];
      for (let x = Math.floor((Math.min(ax, bx) - NEAR) / GRID); x <= Math.floor((Math.max(ax, bx) + NEAR) / GRID); x++) {
        for (let y = Math.floor((Math.min(ay, by) - NEAR) / GRID); y <= Math.floor((Math.max(ay, by) + NEAR) / GRID); y++) {
          const key = `${x},${y}`;
          (cells.get(key) ?? cells.set(key, []).get(key)).push([ax, ay, bx, by]);
        }
      }
    }
  }
  const near = ([px, py]) => (cells.get(`${Math.floor(px / GRID)},${Math.floor(py / GRID)}`) ?? []).some(([ax, ay, bx, by]) => {
    const dx = bx - ax, dy = by - ay, t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
    return Math.hypot(px - ax - t * dx, py - ay - t * dy) <= NEAR;
  });
  return (path) => {
    const points = path.flatMap((p, i) => (i ? [[(p[0] + path[i - 1][0]) / 2, (p[1] + path[i - 1][1]) / 2], p] : [p]));
    return points.filter(near).length >= points.length * 0.8;
  };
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
    Object.assign(this, { tier, onChange, get, now, blocks: new Map(), asked: new Map(), busy: 0, lines: {}, named: [] });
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

  // lines: { federal, state } for highway tiers, { local } for streets
  rebuild() {
    const roads = [...new Map([...this.blocks.values()].flat().map((r) => [r.id, r])).values()]; // once, if on two blocks
    const { routes } = this.tier;
    const onFederal = routes && along(roads.filter((r) => r.route === 'federal').flatMap((r) => r.paths));
    const onState = routes && along(roads.filter((r) => r.route === 'state').flatMap((r) => r.paths));
    const drawn = new Set(), byName = new Map();
    this.lines = routes ? { federal: [], state: [] } : { local: [] };
    for (const { name, route, paths } of roads) {
      for (const path of paths) {
        if (path.length < 2) continue;
        let group = routes ? route : 'local', covered = false;
        if (!group) { // a local name: it belongs to whichever route it runs along
          const federal = onFederal(path), state = !federal && onState(path);
          group = federal ? 'federal' : 'state';
          covered = federal || state;
        }
        const key = `${group}|${path[0]}|${path[path.length - 1]}|${path.length}`; // shared pavement draws once
        if (!covered && !drawn.has(key)) this.lines[group].push(path);
        const label = `${group}|${name}`;
        if (name && !drawn.has(`${label}|${key}`)) (byName.get(label) ?? byName.set(label, []).get(label)).push(path);
        drawn.add(key).add(`${label}|${key}`);
      }
    }
    this.named = [...byName].flatMap(([label, paths]) => {
      const [group, name] = label.split('|');
      return stitch(paths).map((points) => ({ name, group, points, box: box(points) }));
    });
  }
}
