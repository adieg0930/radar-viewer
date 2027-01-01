// usage: node tests/metar.mjs
import assert from 'node:assert/strict';
import { networksFor, metarUrl, parseCsv, category, latestAt } from '../js/obs/metar.js';

const near = networksFor([-89.0, 36.9, -88.5, 37.2]); // around Paducah
assert.deepEqual(near.sort(), ['IL_ASOS', 'KY_ASOS']);
const url = new URL(metarUrl(near, Date.parse('2026-12-31T12:00Z'), Date.parse('2026-12-31T13:00Z')));
assert.equal(url.searchParams.getAll('network').length, 2);
assert.equal(url.searchParams.get('sts'), '2026-12-31T12:00Z');
assert.deepEqual(url.searchParams.getAll('report_type'), ['3', '4']);

const head = 'station,valid,lon,lat,tmpf,dwpf,drct,sknt,gust,alti,mslp,vsby,wxcodes,skyc1,skyc2,skyc3,skyc4,skyl1,skyl2,skyl3,skyl4,metar';
const obs = parseCsv(`${head}
PAH,2026-12-31 12:53,-88.7738,37.0608,34.00,30.00,320.00,12.00,21.00,30.02,1017.20,2.50,-SN BR,BKN,OVC,M,M,800.00,1500.00,M,M,KPAH 311253Z 32012G21KT 2 1/2SM -SN BR BKN008 OVC015 01/M01 A3002, RMK AO2
PAH,2026-12-31 11:53,-88.7738,37.0608,35.00,30.00,0.00,0.00,M,30.00,M,10.00,M,CLR,M,M,M,M,M,M,M,KPAH 311153Z 00000KT 10SM CLR
`);
assert.equal(obs.length, 2);
assert.equal(obs[0].id, 'KPAH');
assert.ok(obs[0].raw.endsWith(', RMK AO2'));
assert.equal(category(obs[0]), 'IFR');
assert.equal(category(obs[1]), 'VFR');
assert.equal(obs[1].gust, null);
assert.equal(latestAt(obs, Date.parse('2026-12-31T13:00Z'))[0].t, 34);
assert.equal(latestAt(obs, Date.parse('2026-12-31T12:00Z'))[0].t, 35);
assert.equal(latestAt(obs, Date.parse('2026-12-31T15:00Z')).length, 0);
assert.throws(() => parseCsv('<html>oops</html>'));
console.log('metar: OK');

// a request that never answers is given up on, and asking again is possible
{
  const { MetarFeed } = await import('../js/obs/feed.js');
  let calls = 0;
  const feed = new MetarFeed({ timeout: 30, request: () => (++calls === 1 ? new Promise(() => {}) : Promise.resolve({ ok: true, text: async () => 'station,valid,lon,lat\n' })) });
  const need = { nets: ['KY_ASOS'], from: 0, to: 1000 };
  await feed.update(need, false);
  if (feed.busy || feed.error !== 'unavailable' || !/no answer/.test(feed.detail)) throw new Error('a hung request was not given up on');
  feed.retry();
  await feed.update(need, false);
  if (calls !== 2 || feed.error || feed.detail) throw new Error('retry did not ask again');
  console.log('hung request and retry: OK');
}

// the service takes ten networks a request, so more are asked for in batches
{
  const { MetarFeed, PER_REQUEST } = await import('../js/obs/feed.js');
  const sizes = [];
  const feed = new MetarFeed({ between: 0, request: async (url) => {
    const nets = new URL(url).searchParams.getAll('network');
    sizes.push(nets.length);
    if (nets.length > PER_REQUEST) return { ok: false, status: 422 };
    return { ok: true, text: async () => `station,valid,lon,lat\n${nets.map((n) => `${n.slice(0, 2)}1,2027-01-01 21:00,-85,36`).join('\n')}` };
  } });
  const nets = Array.from({ length: 29 }, (_, i) => `${String.fromCharCode(65 + Math.floor(i / 26))}${String.fromCharCode(65 + (i % 26))}_ASOS`);
  await feed.update({ nets, from: 0, to: 1000 }, false);
  if (feed.error || sizes.join() !== '10,10,9' || feed.obs.length !== 29) throw new Error(`batches wrong: ${sizes} ${feed.obs.length} ${feed.detail}`);
  console.log('batches: OK');
}

// turned away part way: one more try, and what arrived is kept even if that fails
{
  const { MetarFeed } = await import('../js/obs/feed.js');
  const nets = Array.from({ length: 15 }, (_, i) => `${String.fromCharCode(65 + i)}A_ASOS`);
  let calls = [], refusals = 1;
  const feed = new MetarFeed({ between: 0, again: 0, request: async (url) => {
    const asked = new URL(url).searchParams.getAll('network');
    calls.push(asked[0]);
    if (calls.length > 1 && refusals-- > 0) return { ok: false, status: 429 };
    return { ok: true, text: async () => `station,valid,lon,lat\n${asked.map((n) => `${n.slice(0, 2)}1,2027-01-01 21:00,-85,36`).join('\n')}` };
  } });
  const need = { nets: [nets[12]], fetchNets: nets, from: 0, to: 1000 };
  await feed.update(need, false);
  if (feed.error || calls.length !== 3 || calls[0] !== nets[12] || feed.obs.length !== 15) throw new Error(`retry wrong: ${calls} ${feed.obs.length}`);
  calls = []; refusals = 99; feed.retry(); feed.obs = []; feed.have = { nets: [], from: 0, to: 0, at: 0 };
  await feed.update(need, false);
  if (feed.error !== 'busy' || feed.obs.length !== 10) throw new Error(`partial wrong: ${feed.error} ${feed.obs.length}`);
  console.log('turned away part way: OK');
}
