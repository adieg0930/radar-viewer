// usage: node tests/scan.mjs <MetPy staticdata dir>
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readProduct, parseCells, parseMesos } from '../js/scan/products.js';
import * as T from '../js/scan/tables.js';
import { ScanData, strikeRate, trendWindow } from '../js/scan/data.js';
import { ModelPoints, envUrl, envAt } from '../js/scan/env.js';
import { fetchProfile } from '../js/env/profile.js';
import { retryAt } from '../js/env/meteo.js';
import { beamAt, yScale } from '../js/scan/trend.js';
import { parseLevel3 } from '../js/decode/level3.js';

const dir = `${process.argv[2]}/nids`;
const file = (code) => new Uint8Array(fs.readFileSync(`${dir}/KOUN_SDUS${{ NCR: 54, NMD: 34, DVL: 54 }[code]}_${code}TLX_201305202016`));
const col = (cols, key) => cols.find((c) => c.key === key);

// products
const ncr = readProduct(file('NCR'));
const cells = parseCells(ncr);
assert.equal(ncr.code, 37);
assert.equal(cells.length, ncr.graphic.filter((l) => /^\s{2,}[A-Z]\d\s/.test(l)).length, 'every attribute row is read');
assert.deepEqual(cells[0], { ident: 'M0', azm: 309, rng: 8, tvs: 'TVS', mdaSR: 13, posh: 30, poh: 30, hSize: 0.75, vil: 30,
  dbz: 65, dbzHt: 10.2, top: 18.1, dir: 226, spd: 16 });
const e1 = cells.find((c) => c.ident === 'E1'); // unknown hail
assert.deepEqual([e1.poh, e1.hSize, e1.mdaSR, e1.vil], [null, null, null, 52]);
const mesos = parseMesos(readProduct(file('NMD')));
assert.equal(mesos.length, 6);
assert.deepEqual([mesos[0].ident, mesos[0].strmID, mesos[0].llVr, mesos[0].llgtg, mesos[0].htMxVr, mesos[0].maxVr, mesos[0].msi, mesos[0].dir],
  ['10', 'M0', 74, 83, 16, 77, 9464, null]);
assert.deepEqual([mesos[1].base, mesos[1].depth, mesos[1].dir, mesos[1].spd], [11, 22, 266, 5]);

// table rules
const cc = T.CELL_COLUMNS;
assert.equal(cc.map((c) => c.key).join(' '),
  'ident azm rng tvs mdaSR posh poh hSize vil dbz dbzHt top dir spd polh svrwx hvyPr pPos cgRate cape sreh county');
assert.equal(T.level(col(cc, 'vil'), 14), T.COLORS.none);
assert.equal(T.level(col(cc, 'vil'), 15), T.COLORS.lower);
assert.equal(T.level(col(cc, 'vil'), 30), T.COLORS.mid);
assert.equal(T.level(col(cc, 'vil'), 61), T.COLORS.upper);
assert.equal(T.level(col(cc, 'hSize'), 1.5), T.COLORS.mid);
assert.equal(T.cellColor(col(cc, 'tvs'), { tvs: 'TVS' }), T.COLORS.tvs);
assert.equal(T.format(col(cc, 'hSize'), { hSize: 1.75 }), '1.75');
assert.equal(T.format(col(cc, 'poh'), { poh: null }), 'NONE');
assert.equal(T.format(col(cc, 'cape'), { cape: null }), 'N/A');
assert.equal(T.sortRows(cells, col(cc, 'vil'))[0].vil, 79);
assert.equal(T.sortRows(cells, col(cc, 'vil'), true)[0].vil, 3);
assert.equal(T.sortRows(cells, col(cc, 'poh')).at(-1).poh, null);
assert.equal(T.sortRows(cells, null)[0].ident, 'M0');
assert.equal(T.sortRows(cells, col(cc, 'ident'))[0].ident, 'A1');

// derived values
assert.deepEqual(T.probabilities({ maxvil: 55, isvg20: 10 }, -88, { spd700: 40, frz: 4000 }),
  { polh: 22, svrwx: 40, hvyPr: 40, vilOnly: true });
const east = T.probabilities({ maxvil: 40, isvg20: 5 }, -80, { spd700: 30, frz: 4000 });
assert.deepEqual([east.svrwx, east.polh, east.vilOnly], [51, 68, false]);
assert.equal(T.probabilities({ maxvil: null, isvg20: null }, -88, null).polh, null);

const grid = T.vilGrid(parseLevel3(file('DVL')));
const d0 = cells.find((c) => c.ident === 'D0');
const around = T.vilAround(grid, d0.azm, d0.rng);
assert.ok(around.maxvil >= 45 && around.maxvil <= 70 && around.isvg20 > 3, JSON.stringify(around));
assert.equal(around.maxvil % 5, 0);

// helicity: a quarter-circle hodograph is positive for the right mover, a straight calm column is zero
const turning = [...Array(61)].map((_, i) => {
  const z = i * 100, a = (Math.min(z, 3000) / 3000) * (Math.PI / 2);
  return { z, u: 20 - 20 * Math.cos(a) + Math.max(0, z - 3000) / 500, v: 20 * Math.sin(a) };
});
const srh = T.helicity(turning);
assert.ok(srh > 150 && srh < 700, `${srh}`);
assert.ok(Math.abs(T.helicity(turning.map((l) => ({ z: l.z, u: 0, v: 0 })))) < 1e-9);
assert.equal(T.helicity(turning.slice(0, 20)), null);

const counties = JSON.parse(fs.readFileSync(new URL('../data/county_names.json', import.meta.url)));
assert.equal(T.countyAt(counties, 37.08, -88.62), 'McCracken');
assert.equal(T.countyAt(counties, 35.34, -97.49), 'Cleveland');
assert.equal(T.countyAt(counties, 25, -60), null);

// CG: 0.01 flashes/km2/min over every 0.01 degree box within 10 km
const lit = [];
for (let y = -15; y <= 15; y++) for (let x = -15; x <= 15; x++) lit.push(-97 + x / 100, 35 + y / 100, 0.01);
const rate = strikeRate(Float32Array.from(lit), 35, -97);
assert.ok(Math.abs(rate - Math.PI) < 0.1, `${rate}`);

// graphs
const w = trendWindow(Date.UTC(2013, 4, 20, 20, 16));
assert.deepEqual([new Date(w.start).toISOString().slice(11, 16), new Date(w.end).toISOString().slice(11, 16)], ['19:30', '20:30']);
assert.equal(yScale([0, 70.1, 10], [40]).max, 70.1);
const tall = yScale([0, 70.1, 10], [79]);
assert.deepEqual([tall.over, tall.max, tall.labels.at(-1)], [true, 80, 80]);
assert.ok(Math.abs(beamAt(0.5, 60).center - 5.8) < 0.1, `${beamAt(0.5, 60).center}`);

// model request: several points at once
assert.match(envUrl([['35.25', '-97.50'], ['35.50', '-97.00']], '2013-05-20'), /latitude=35\.25,35\.50&longitude=-97\.50,-97\.00&/);

assert.match(envUrl([['35.25', '-97.50']], '2013-12-31'), /start_date=2013-12-31&end_date=2014-01-01&/);

// model values change between the hours
const two = { hourly: { time: [0, 3600], cape: [1000, 2000], freezing_level_height: [4000, null] } };
assert.equal(envAt(two, 0).cape, 1000);
assert.equal(envAt(two, 900000).cape, 1250);
assert.equal(envAt(two, 3600000).cape, 2000);
assert.equal(envAt(two, 9000000).cape, 2000);
assert.equal(envAt(two, 900000).frz, 4000);

// loading an hour of volumes, with everything but the radar files faked
const at = Date.UTC(2013, 4, 20, 20, 16, 43);
const shift = (bytes, minutes) => { // rewrite the volume time in the description block
  const out = bytes.slice();
  const head = /(SDUS)\d\d [A-Z]{4} \d{6}[^\r]*\r\r\n[A-Z0-9 ]{4,6}\r\r\n/.exec(String.fromCharCode(...out.subarray(0, 80)));
  const dv = new DataView(out.buffer, head.index + head[0].length + 18);
  dv.setInt32(24, dv.getInt32(24) - minutes * 60);
  return out;
};
const stampKey = (code, t) => `TLX_${code}_${new Date(t).toISOString().slice(0, 19).replace(/[-T:]/g, '_')}`;
const store = new Map();
for (const m of [75, 20, 10, 0]) for (const code of ['NCR', 'NMD', 'DVL']) store.set(stampKey(code, at - m * 60000), shift(file(code), m));
let modelCalls = 0;
const hour = (v) => Array(24).fill(v);
const model = new ModelPoints(async (url) => {
  modelCalls++;
  const n = url.match(/latitude=([^&]+)/)[1].split(',').length;
  const hourly = { time: [...Array(24)].map((_, i) => Date.UTC(2013, 4, 20, i) / 1000), cape: hour(3200), freezing_level_height: hour(4100),
    wind_speed_10m: hour(8), wind_direction_10m: hour(150) };
  for (const [p, z, s, d] of [[1000, 100, 10, 160], [925, 800, 15, 180], [850, 1500, 18, 200], [700, 3100, 20, 230], [500, 5800, 30, 245], [400, 7500, 40, 250]]) {
    Object.assign(hourly, { [`geopotential_height_${p}hPa`]: hour(z), [`wind_speed_${p}hPa`]: hour(s), [`wind_direction_${p}hPa`]: hour(d) });
  }
  return { ok: true, json: async () => Array.from({ length: n }, () => ({ elevation: 350, hourly })) };
});
let failLightning = true;
const data = new ScanData({
  keys: async (site, code, time, count) => [...store.keys()].filter((k) => k.includes(`_${code}_`)).sort().slice(-count),
  bytes: async (key) => store.get(key),
  lightning: async (t, lon) => { if (failLightning) throw new Error('offline'); return { valid: t, cells: Float32Array.of(lon, 35, 0.01) }; },
  counties: async () => counties,
  model,
  now: () => at + 3600000,
});
const updates = [];
await data.load('KTLX', at + 30000, (u) => updates.push(u));
let last = updates.at(-1);
assert.equal(last.loading, false);
assert.equal(last.history.length, 3, 'the 75 minute old volume is outside the graph window');
assert.equal(last.current.time, at);
assert.equal(last.current.cells.length, cells.length);
assert.equal(last.current.mesos.length, 6);
const row = last.current.cells.find((c) => c.ident === 'D0');
assert.equal(row.cape, 3200);
assert.ok(row.sreh > 100, `${row.sreh}`);
assert.equal(row.county.length > 2, true);
assert.equal(row.cgRate, null);
assert.deepEqual(last.problems, ['lightning unavailable']);
assert.ok(modelCalls >= 1 && modelCalls <= 2);
failLightning = false; // a volume with a failed part is completed again later
await data.load('KTLX', at + 30000, (u) => updates.push(u));
last = updates.at(-1);
assert.deepEqual(last.problems, []);
assert.ok(last.current.cells.every((c) => c.cgRate !== null));
// a newest volume whose VIL file has not arrived yet is read again
const late = stampKey('DVL', at), held = store.get(late);
store.delete(late);
const fresh = new ScanData({ ...data.s, now: () => at + 300000 });
await fresh.load('KTLX', at + 30000, (u) => updates.push(u));
assert.equal(updates.at(-1).current.cells[0].polh, null);
store.set(late, held);
await fresh.load('KTLX', at + 30000, (u) => updates.push(u));
assert.notEqual(updates.at(-1).current.cells[0].polh, null);
// a time with nothing near it
await data.load('KTLX', at + 2 * 3600000, (u) => updates.push(u));
assert.equal(updates.at(-1).current, null);
// once the service says the limit is used up, stop asking for a while
let asked = 0;
const spent = new ModelPoints(async () => { asked++; return { ok: false, status: 429 }; }, { until: 0 });
await assert.rejects(spent.at([{ lat: 37, lon: -88.75 }], at), /request limit/);
await assert.rejects(spent.at([{ lat: 36, lon: -88.75 }], at), /request limit/);
assert.equal(asked, 1);
assert.ok(spent.blockedUntil - Date.now() > 500000);
const busy = new ModelPoints(async () => ({ ok: false, status: 429, json: async () => ({ reason: 'Minutely API request limit exceeded.' }) }), { until: 0 });
await assert.rejects(busy.at([{ lat: 37, lon: -88.75 }], at), /request limit/);
assert.ok(busy.blockedUntil - Date.now() <= 60000);

// cells about 20 km apart get their own model values
const urls = [];
const fine = new ModelPoints(async (url) => { urls.push(url); return { ok: true, json: async () => [{}, {}] }; }, { until: 0 });
await fine.at([{ lat: 37.0, lon: -88.7 }, { lat: 37.2, lon: -88.7 }], at);
assert.match(urls[0], /latitude=37\.00,37\.20&/);
// an older volume may use a point already asked for nearby
await fine.at([{ lat: 37.1, lon: -88.55 }], at, 0.25);
assert.equal(urls.length, 1);

// the cursor profile: one request serves nearby places and every hour of a day
let sent = 0;
const then = Date.UTC(2026, 4, 20, 20); // the profile archive starts in 2021
const shared = { until: 0 };
const reply = { elevation: 100, hourly: { time: [then / 1000], ...Object.fromEntries([1000, 850, 700, 500].flatMap((p, n) => [
  [`temperature_${p}hPa`, [20 - n * 10]], [`dew_point_${p}hPa`, [10 - n * 10]], [`geopotential_height_${p}hPa`, [200 + n * 1800]]])) } };
const ask = async () => { sent++; return { ok: true, json: async () => reply }; };
await fetchProfile(37.01, -88.62, then, ask, shared);
await fetchProfile(37.08, -88.66, then + 3600000, ask, shared);
assert.equal(sent, 1);
// a refusal stops both users of the service until the time it names
const hourly = async () => { sent++; return { ok: false, status: 429, json: async () => ({ reason: 'Hourly API request limit exceeded.' }) }; };
await assert.rejects(fetchProfile(30, -90, then, hourly, shared), /request limit reached, retry after \d\d:00Z/);
await assert.rejects(new ModelPoints(ask, shared).at([{ lat: 30, lon: -90 }], at), /request limit/);
assert.equal(sent, 2);
assert.equal(retryAt('Daily API request limit exceeded.', Date.UTC(2026, 11, 31, 16, 17)), Date.UTC(2027, 0, 1));
console.log('scan: ok');
