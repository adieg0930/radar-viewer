// Watches, warnings and advisories from the Iowa Environmental Mesonet (IEM),
// for any time: storm-based warning polygons, special weather statements and the
// county/zone products (watches, flood watches, areal flood products).
// IEM's own Cloudflare-fronted address; its usual one has been timing out and now redirects here.
export const IEM = 'https://iem.weather.im';

/** Layer groups, listed in the order they are drawn (last on top). */
export const GROUPS = [
  { id: 'watch', name: 'Watches (tornado yellow, severe pink)', short: 'Watch', color: '#db7093' },
  { id: 'fwatch', name: 'Flood watches', short: 'Flood watch', color: '#2e8b57' },
  { id: 'flood', name: 'Flood warnings and advisories', short: 'Flood', color: '#19c37d' },
  { id: 'sps', name: 'Special weather statements', short: 'SPS', color: '#ffe4b5' },
  { id: 'marine', name: 'Marine warnings', short: 'Marine', color: '#ff9f1c' },
  { id: 'ffw', name: 'Flash flood warnings', short: 'FFW', color: '#00ff3c' },
  { id: 'svr', name: 'Severe thunderstorm warnings', short: 'SVR', color: '#ffe000' },
  { id: 'tor', name: 'Tornado warnings', short: 'TOR', color: '#ff2020' },
];
const RANK = Object.fromEntries(GROUPS.map((g, i) => [g.id, i]));

/** Which group a VTEC phenomenon and significance belong to; null if not shown. */
export function groupOf(phenomena, significance) {
  const ps = `${phenomena}.${significance}`;
  if (ps === 'TO.W' || ps === 'EW.W') return 'tor';
  if (ps === 'SV.W' || ps === 'SQ.W' || ps === 'DS.W') return 'svr';
  if (ps === 'FF.W') return 'ffw';
  if (ps === 'MA.W') return 'marine';
  if (ps === 'TO.A' || ps === 'SV.A') return 'watch';
  if (ps === 'FF.A' || ps === 'FA.A' || ps === 'FL.A' || ps === 'CF.A' || ps === 'LS.A') return 'fwatch';
  if (['FL', 'FA', 'CF', 'LS'].includes(phenomena) && (significance === 'W' || significance === 'Y')) return 'flood';
  return null;
}

// a watch spans several offices under one number
const eventKey = (wfo, ph, sig, etn) => `${ph === 'TO' || ph === 'SV' ? (sig === 'A' ? '' : wfo) : wfo}.${ph}.${sig}.${etn}`;

const ringsOf = (g) => (!g ? [] : g.type === 'Polygon' ? g.coordinates : g.coordinates.flat());

function bounds(rings) {
  let x0 = 180, y0 = 90, x1 = -180, y1 = -90;
  for (const r of rings) {
    for (const [x, y] of r) {
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
    }
  }
  return [x0, y0, x1, y1];
}

export function fromStormBased(geojson) {
  const out = [];
  for (const f of geojson?.features ?? []) {
    const p = f.properties;
    const group = groupOf(p.phenomena, p.significance);
    const rings = ringsOf(f.geometry);
    if (!group || !rings.length) continue;
    const tags = [];
    if (p.is_emergency) tags.push('EMERGENCY');
    if (p.is_pds) tags.push('Particularly dangerous situation');
    if (p.tornadotag) tags.push(`Tornado ${p.tornadotag.toLowerCase()}`);
    if (p.damagetag) tags.push(`Damage threat ${p.damagetag.toLowerCase()}`);
    if (p.floodtag_damage) tags.push(`Flood damage ${p.floodtag_damage.toLowerCase()}`);
    if (p.hailtag) tags.push(`Hail ${p.hailtag}"`);
    if (p.windtag) tags.push(`Wind ${p.windtag} mph`);
    out.push({
      key: eventKey(p.wfo, p.phenomena, p.significance, p.eventid), group, label: p.ps, phenomena: p.phenomena, significance: p.significance,
      wfo: p.wfo, number: p.eventid, expire: Date.parse(p.expire ?? p.polygon_end), tags, areas: [], rings, box: bounds(rings), polygon: true,
      productId: p.product_id ?? null,
    });
  }
  return out;
}

export function fromStatements(geojson) {
  const out = [];
  for (const f of geojson?.features ?? []) {
    const p = f.properties, rings = ringsOf(f.geometry);
    if (!rings.length) continue;
    const tags = [];
    if (+p.max_hail_size > 0) tags.push(`Hail ${p.max_hail_size}"`);
    if (+p.max_wind_gust > 0) tags.push(`Wind ${p.max_wind_gust} mph`);
    if (p.landspout) tags.push(`Landspout ${p.landspout.toLowerCase()}`);
    if (p.waterspout) tags.push(`Waterspout ${p.waterspout.toLowerCase()}`);
    out.push({
      key: String(f.id), group: 'sps', label: 'Special Weather Statement', wfo: p.wfo, expire: Date.parse(p.expire), tags, areas: [],
      rings, box: bounds(rings), polygon: true, productId: f.id ?? null,
    });
  }
  return out;
}

/**
 * County and zone products: one alert per event, outlined by its counties or
 * zones. `shapes` maps a UGC code to {name, rings}. Events in `skip` already
 * have a polygon.
 */
export function fromCounties(json, shapes, skip = new Set()) {
  const events = new Map();
  for (const row of json?.data ?? []) {
    const group = groupOf(row.phenomena, row.significance);
    if (!group) continue;
    const key = eventKey(row.wfo, row.phenomena, row.significance, row.eventid);
    if (skip.has(key)) continue;
    let a = events.get(key);
    if (!a) {
      a = {
        key, group, label: row.event_label, phenomena: row.phenomena, significance: row.significance, wfo: row.wfo, number: row.eventid,
        begin: Date.parse(row.utc_issue), expire: Date.parse(row.utc_expire), tags: [], areas: [], rings: [], polygon: false, productId: null,
        seen: new Set(),
      };
      events.set(key, a);
    }
    a.expire = Math.max(a.expire, Date.parse(row.utc_expire));
    const shape = shapes.get(row.ugc);
    if (!shape || a.seen.has(row.ugc)) continue;
    a.seen.add(row.ugc);
    a.areas.push(shape.name);
    a.rings.push(...shape.rings);
  }
  return [...events.values()].filter((a) => a.rings.length).map(({ seen, ...a }) => ({ ...a, box: bounds(a.rings) }));
}

/** True if the point is inside the alert's area. */
export function covers(alert, lon, lat) {
  const [x0, y0, x1, y1] = alert.box;
  if (lon < x0 || lon > x1 || lat < y0 || lat > y1) return false;
  let inside = false;
  for (const ring of alert.rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > lat) !== (yj > lat) && lon < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) inside = !inside;
    }
  }
  return inside;
}

/** fetch with one more try: the server drops a request now and then. */
async function request(url, wait = 1500) {
  for (let attempt = 0; ; attempt++) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout?.(30000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return res;
    } catch (e) {
      if (attempt) throw e;
      await new Promise((done) => setTimeout(done, wait));
    }
  }
}

const getJson = async (url) => (await request(url)).json();

const iso = (t) => new Date(t).toISOString().replace(/\.\d+Z$/, 'Z');
const TTL = { sbw: 45000, sps: 90000, county: 120000 };

export class AlertFeed {
  /** `shapes()` resolves to the UGC outline map; only asked for when needed. */
  constructor({ shapes, get = getJson, now = () => Date.now() }) {
    this.shapes = shapes;
    this.get = get;
    this.now = now;
    this.cache = new Map();
    this.last = {}; // newest live answer of each feed, kept through a failed refresh
  }

  fetch(name, live, time) {
    // county products change slowly: one request covers five minutes of a loop
    const step = name === 'county' ? 300000 : 60000;
    const valid = live ? null : iso(Math.floor(time / step) * step);
    const url = name === 'sbw' ? `${IEM}/geojson/sbw.geojson${valid ? `?ts=${valid}` : ''}`
      : name === 'sps' ? `${IEM}/geojson/sps.geojson${valid ? `?valid=${valid}` : ''}`
        : `${IEM}/api/1/vtec/county_zone.json${valid ? `?valid=${valid}` : ''}`;
    let hit = this.cache.get(url);
    if (!hit || (live && this.now() - hit.at > TTL[name])) {
      hit = { at: this.now(), data: this.get(url) };
      this.cache.delete(url);
      this.cache.set(url, hit);
      hit.data.catch(() => this.cache.delete(url));
      if (this.cache.size > 90) this.cache.delete(this.cache.keys().next().value);
    }
    return hit.data;
  }

  /**
   * Everything in effect at `time` (`live`: right now), sorted bottom to top.
   * Resolves to {alerts, failed: [names of feeds that could not be read]}.
   */
  async at(time, live) {
    const failed = [];
    const read = async (name, label) => {
      try {
        const data = await this.fetch(name, live, time);
        if (live) this.last[name] = data;
        return data;
      } catch {
        failed.push(label);
        return live ? this.last[name] ?? null : null;
      }
    };
    const [sbw, sps, county] = await Promise.all([read('sbw', 'warnings'), read('sps', 'statements'), read('county', 'watches')]);
    const storm = fromStormBased(sbw);
    let areas = [];
    if (county?.data?.length) {
      try {
        areas = fromCounties(county, await this.shapes(), new Set(storm.map((a) => a.key)));
      } catch { failed.push('county outlines'); }
    }
    const alerts = [...storm, ...fromStatements(sps), ...areas].sort((a, b) => RANK[a.group] - RANK[b.group]);
    return { alerts, failed };
  }
}

/** UGC code -> outline, from data/county_names.json and data/zones.json. */
export function shapeIndex(counties, zones) {
  const map = new Map();
  for (const [name, rings, ugc] of counties) if (ugc) map.set(ugc, { name, rings });
  for (const [ugc, rings] of Object.entries(zones)) map.set(ugc, { name: ugc, rings });
  return map;
}

/** Full product text, for storm-based warnings and statements. */
export async function productText(id) {
  return (await request(`${IEM}/api/1/nwstext/${encodeURIComponent(id)}`)).text();
}

/** IEM's web page for a product, from an id like 202612311503-KMTR-WGUS86-FLSMTR. */
export function productPage(id) {
  const parts = String(id).split('-');
  return `${IEM}/wx/afos/p.php?pil=${encodeURIComponent(parts[3] ?? '')}&e=${encodeURIComponent(parts[0])}`;
}
