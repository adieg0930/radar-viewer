// usage: node tests/warn.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { AlertFeed, productPage, groupOf, fromStormBased, fromStatements, fromCounties, covers, shapeIndex } from '../js/warn/feed.js';
import { unwarnedType, meets, UNWARNED_DEFAULTS } from '../js/scan/unwarned.js';

const load = (name) => JSON.parse(fs.readFileSync(new URL(`../data/${name}`, import.meta.url)));
const counties = load('county_names.json'), zones = load('zones.json'), cwas = load('cwa.json'), sites = load('sites.json');
const shapes = shapeIndex(counties, zones);

// outlines
assert.equal(shapes.get('KYC145').name, 'McCracken');
assert.ok(shapes.get('KYZ087').rings.length);
assert.equal(cwas.length, 123);
const areaOf = ([, , rings]) => ({ rings, box: [-180, -90, 180, 90] });
const officeAt = (lon, lat) => cwas.find((c) => covers(areaOf(c), lon, lat))?.[0];
assert.equal(officeAt(-88.6, 37.08), 'PAH'); // Paducah
assert.equal(officeAt(-97.44, 35.22), 'OUN');
assert.equal(officeAt(-85.76, 38.25), 'LMK');
const siteList = Array.isArray(sites) ? sites : Object.values(sites);
const pah = siteList.find((s) => s.id === 'KPAH');
assert.equal(officeAt(pah.lon, pah.lat), 'PAH');

// products
assert.deepEqual(['TO.W', 'SV.W', 'FF.W', 'TO.A', 'SV.A', 'FA.A', 'FL.W', 'FA.Y', 'WW.Y', 'WI.Y'].map((s) => groupOf(...s.split('.'))),
  ['tor', 'svr', 'ffw', 'watch', 'watch', 'fwatch', 'flood', 'flood', null, null]);
const square = { type: 'MultiPolygon', coordinates: [[[[-89, 37], [-88, 37], [-88, 38], [-89, 38], [-89, 37]]]] };
const sbw = { features: [{ geometry: square, properties: { phenomena: 'TO', significance: 'W', wfo: 'PAH', eventid: 4, ps: 'Tornado Warning',
  expire: '2026-05-20T22:00:00Z', tornadotag: 'OBSERVED', hailtag: '1.75', windtag: null, is_pds: true, product_id: 'x' } }] };
const [tor] = fromStormBased(sbw);
assert.equal(tor.group, 'tor');
assert.deepEqual(tor.tags, ['Particularly dangerous situation', 'Tornado observed', 'Hail 1.75"']);
assert.ok(covers(tor, -88.5, 37.5) && !covers(tor, -87.5, 37.5));
const [sps] = fromStatements({ features: [{ id: 'p', geometry: { type: 'Polygon', coordinates: square.coordinates[0] },
  properties: { wfo: 'PAH', expire: '2026-05-20T22:00:00Z', max_hail_size: '0.88', max_wind_gust: '40' } }] });
assert.deepEqual([sps.group, sps.tags], ['sps', ['Hail 0.88"', 'Wind 40 mph']]);

const row = (ph, sig, eventid, ugc, wfo = 'PAH') => ({ phenomena: ph, significance: sig, eventid, ugc, wfo, event_label: `${ph}.${sig}`,
  utc_issue: '2026-05-20T20:00:00Z', utc_expire: '2026-05-21T02:00:00Z' });
const county = { data: [row('TO', 'A', 210, 'KYC145'), row('TO', 'A', 210, 'KYC139'), row('TO', 'A', 210, 'ILC127'), row('TO', 'A', 210, 'INC129', 'LMK'),
  row('TO', 'W', 4, 'KYC145'), row('FA', 'A', 2, 'KYZ087'), row('WI', 'Y', 9, 'KYC145'), row('FL', 'W', 3, 'ZZC999')] };
const areas = fromCounties(county, shapes, new Set([tor.key]));
assert.deepEqual(areas.map((a) => [a.group, a.areas.length]), [['watch', 4], ['fwatch', 1]], 'one watch across offices; polygon and unknown areas dropped');
assert.ok(covers(areas[0], -88.6, 37.05));

// the feed: URLs, order, caching and failures
const urls = [];
let clock = Date.parse('2026-05-20T21:00:00Z'), down = false;
const feed = new AlertFeed({
  shapes: async () => shapes, now: () => clock,
  get: async (url) => {
    urls.push(url);
    if (down) throw new Error('offline');
    return url.includes('sbw') ? sbw : url.includes('sps') ? { features: [] } : county;
  },
});
let got = await feed.at(Date.parse('2026-05-20T21:13:40Z'), false);
assert.deepEqual(got.failed, []);
assert.deepEqual(got.alerts.map((a) => a.group), ['watch', 'fwatch', 'tor']);
assert.deepEqual(urls.map((u) => u.split('/').pop()), ['sbw.geojson?ts=2026-05-20T21:13:00Z', 'sps.geojson?valid=2026-05-20T21:13:00Z', 'county_zone.json?valid=2026-05-20T21:10:00Z']);
await feed.at(Date.parse('2026-05-20T21:13:10Z'), false);
assert.equal(urls.length, 3, 'same minute comes from the cache');
await feed.at(clock, true);
await feed.at(clock, true);
assert.equal(urls.length, 6);
assert.ok(urls.slice(3).every((u) => !u.includes('?')));
clock += 180000; down = true;
got = await feed.at(clock, true);
assert.equal(got.alerts.length, 3, 'a failed refresh keeps the last answer');
assert.deepEqual(got.failed.sort(), ['statements', 'warnings', 'watches']);
got = await feed.at(Date.parse('2026-05-19T00:00:00Z'), false);
assert.equal(got.alerts.length, 0, 'but never shows it for another time');

assert.equal(productPage('202612311503-KMTR-WGUS86-FLSMTR'), 'https://mesonet.agron.iastate.edu/wx/afos/p.php?pil=FLSMTR&e=202612311503');

// unwarned storms
const cell = { tvs: 'NONE', mdaSR: null, dbz: 62, vil: 40, hSize: 0.75 };
assert.equal(unwarnedType(cell, UNWARNED_DEFAULTS, false, false), 'svr');
assert.equal(unwarnedType(cell, UNWARNED_DEFAULTS, false, true), null);
assert.equal(unwarnedType(cell, UNWARNED_DEFAULTS, true, false), null);
const spin = { ...cell, mdaSR: 7 };
assert.equal(unwarnedType(spin, UNWARNED_DEFAULTS, false, true), 'tor', 'a severe warning does not cover rotation');
assert.equal(unwarnedType(spin, UNWARNED_DEFAULTS, true, false), null);
assert.equal(unwarnedType({ ...cell, dbz: 45 }, UNWARNED_DEFAULTS, false, false), null);
assert.ok(!meets({ ...cell, hSize: null, dbz: null }, UNWARNED_DEFAULTS.svr));
console.log('warnings, CWA and unwarned checks passed');
