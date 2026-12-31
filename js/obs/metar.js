// Surface observations (METARs) from the Iowa Environmental Mesonet ASOS service.
// (aviationweather.gov sends no CORS header, so a browser page cannot read it.)

const SERVICE = 'https://mesonet.agron.iastate.edu/cgi-bin/request/asos.py';

// rough state boxes [west, south, east, north], only used to pick which networks to ask for
const STATES = {
  AL: [-88.5, 30.2, -84.9, 35.0], AK: [-179.9, 51.2, -129.9, 71.4], AZ: [-114.9, 31.3, -109.0, 37.0], AR: [-94.6, 33.0, -89.6, 36.5],
  CA: [-124.5, 32.5, -114.1, 42.0], CO: [-109.1, 37.0, -102.0, 41.0], CT: [-73.8, 40.9, -71.8, 42.1], DE: [-75.8, 38.4, -75.0, 39.9],
  FL: [-87.7, 24.4, -80.0, 31.0], GA: [-85.6, 30.3, -80.8, 35.0], HI: [-160.3, 18.9, -154.8, 22.3], ID: [-117.3, 42.0, -111.0, 49.0],
  IL: [-91.5, 36.9, -87.0, 42.5], IN: [-88.1, 37.8, -84.8, 41.8], IA: [-96.7, 40.4, -90.1, 43.5], KS: [-102.1, 37.0, -94.6, 40.0],
  KY: [-89.6, 36.5, -81.9, 39.2], LA: [-94.1, 28.9, -88.8, 33.0], ME: [-71.1, 43.0, -66.9, 47.5], MD: [-79.5, 37.9, -75.0, 39.7],
  MA: [-73.5, 41.2, -69.9, 42.9], MI: [-90.4, 41.7, -82.4, 48.3], MN: [-97.3, 43.5, -89.5, 49.4], MS: [-91.7, 30.2, -88.1, 35.0],
  MO: [-95.8, 36.0, -89.1, 40.6], MT: [-116.1, 44.4, -104.0, 49.0], NE: [-104.1, 40.0, -95.3, 43.0], NV: [-120.0, 35.0, -114.0, 42.0],
  NH: [-72.6, 42.7, -70.6, 45.3], NJ: [-75.6, 38.9, -73.9, 41.4], NM: [-109.1, 31.3, -103.0, 37.0], NY: [-79.8, 40.5, -71.8, 45.0],
  NC: [-84.3, 33.8, -75.4, 36.6], ND: [-104.1, 45.9, -96.5, 49.0], OH: [-84.8, 38.4, -80.5, 42.0], OK: [-103.0, 33.6, -94.4, 37.0],
  OR: [-124.6, 42.0, -116.5, 46.3], PA: [-80.5, 39.7, -74.7, 42.3], RI: [-71.9, 41.1, -71.1, 42.0], SC: [-83.4, 32.0, -78.5, 35.2],
  SD: [-104.1, 42.5, -96.4, 45.9], TN: [-90.3, 35.0, -81.6, 36.7], TX: [-106.7, 25.8, -93.5, 36.5], UT: [-114.1, 37.0, -109.0, 42.0],
  VT: [-73.4, 42.7, -71.5, 45.0], VA: [-83.7, 36.5, -75.2, 39.5], WA: [-124.8, 45.5, -116.9, 49.0], WV: [-82.6, 37.2, -77.7, 40.6],
  WI: [-92.9, 42.5, -86.8, 47.1], WY: [-111.1, 41.0, -104.0, 45.0], PR: [-67.3, 17.9, -65.2, 18.5], GU: [144.6, 13.2, 145.0, 13.7],
};

/** IEM networks whose state touches the box [west, south, east, north]. */
export function networksFor([w, s, e, n]) {
  return Object.entries(STATES)
    .filter(([, b]) => b[0] <= e && b[2] >= w && b[1] <= n && b[3] >= s)
    .map(([st]) => `${st}_ASOS`);
}

export function metarUrl(networks, from, to) {
  const q = new URLSearchParams();
  for (const n of networks) q.append('network', n);
  for (const d of ['tmpf', 'dwpf', 'drct', 'sknt', 'gust', 'alti', 'mslp', 'vsby', 'wxcodes',
    'skyc1', 'skyc2', 'skyc3', 'skyc4', 'skyl1', 'skyl2', 'skyl3', 'skyl4', 'metar']) q.append('data', d);
  const iso = (t) => `${new Date(t).toISOString().slice(0, 16)}Z`;
  const fixed = { sts: iso(from), ets: iso(to), tz: 'Etc/UTC', format: 'onlycomma', latlon: 'yes', missing: 'M', trace: 'T' };
  for (const [k, v] of Object.entries(fixed)) q.set(k, v);
  q.append('report_type', '3'); // routine
  q.append('report_type', '4'); // specials
  return `${SERVICE}?${q}`;
}

export function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter((l) => l && !l.startsWith('#'));
  const head = lines.shift()?.split(',') ?? [];
  if (!head.includes('station') || !head.includes('valid')) throw new Error('unexpected reply from the METAR service');
  const raw = head.indexOf('metar');
  const out = [];
  for (const line of lines) {
    const p = line.split(',');
    // the raw report is the only column that could itself hold commas
    if (raw >= 0 && p.length > head.length) p.splice(raw, p.length - head.length + 1, p.slice(raw, raw + p.length - head.length + 1).join(','));
    const row = Object.fromEntries(head.map((h, i) => [h, p[i] === undefined || p[i] === 'M' || p[i] === '' ? null : p[i]]));
    const num = (k) => (row[k] === null || row[k] === undefined || Number.isNaN(Number(row[k])) ? null : Number(row[k]));
    const time = Date.parse(`${row.valid?.replace(' ', 'T')}:00Z`);
    const lat = num('lat'), lon = num('lon');
    if (!time || lat === null || lon === null) continue;
    const sky = [1, 2, 3, 4].map((i) => ({ cover: row[`skyc${i}`]?.trim(), base: num(`skyl${i}`) })).filter((l) => l.cover);
    const first = row.metar?.replace(/^(METAR|SPECI)\s+/, '').split(' ')[0];
    out.push({
      station: row.station, id: /^[A-Z][A-Z0-9]{3}$/.test(first ?? '') ? first : row.station, time, lat, lon,
      t: num('tmpf'), td: num('dwpf'), dir: num('drct'), spd: num('sknt'), gust: num('gust'),
      alti: num('alti'), mslp: num('mslp'), vis: num('vsby'), wx: row.wxcodes ?? '', sky, raw: row.metar ?? '',
    });
  }
  return out;
}

/** Flight category from ceiling (ft) and visibility (mi); null if neither was reported. */
export function category(ob) {
  const ceilings = ob.sky.filter((l) => ['BKN', 'OVC', 'VV'].includes(l.cover) && l.base !== null).map((l) => l.base);
  if (ob.vis === null && !ob.sky.length) return null;
  const c = ceilings.length ? Math.min(...ceilings) : Infinity;
  const v = ob.vis ?? Infinity;
  if (c < 500 || v < 1) return 'LIFR';
  if (c < 1000 || v < 3) return 'IFR';
  if (c <= 3000 || v <= 5) return 'MVFR';
  return 'VFR';
}

/** The latest report of each station as of `time`, nothing older than `maxAge` ms. */
export function latestAt(obs, time, maxAge = 75 * 60000) {
  const best = new Map();
  for (const o of obs) {
    if (o.time > time + 5 * 60000 || o.time < time - maxAge) continue;
    const have = best.get(o.station);
    if (!have || o.time > have.time) best.set(o.station, o);
  }
  return [...best.values()];
}
