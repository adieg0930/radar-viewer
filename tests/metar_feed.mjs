// usage: node tests/metar_feed.mjs
import assert from 'node:assert/strict';
import { MetarFeed, MIN_GAP, REFRESH } from '../js/obs/feed.js';

let clock = 1e12, status = 429, calls = 0;
const feed = new MetarFeed({
  now: () => clock,
  request: async () => { calls++; return { ok: status === 200, status, text: async () => 'station,valid,lon,lat\n' }; },
});
const need = () => ({ nets: ['FL_ASOS'], fetchNets: ['FL_ASOS', 'GA_ASOS'], from: clock - 75 * 60000, to: clock });

// refused: however often the screen updates (rapid scan), nothing more goes out for a minute
assert.equal(await feed.update(need(), true), 60000);
for (let i = 0; i < 50; i++) { clock += 1000; assert.ok(await feed.update(need(), true) > 0); }
assert.deepEqual([calls, feed.error], [1, 'busy']);
// still refused: the wait doubles
clock += 10000;
assert.equal(await feed.update(need(), true), 120000);
// recovers
status = 200; clock += 120000;
assert.equal(await feed.update(need(), true), null);
assert.deepEqual([calls, feed.error], [3, null]);
// covered: live updates, and a pan into a state already fetched, ask for nothing
for (let i = 0; i < 100; i++) { clock += 2000; await feed.update(need(), true); }
await feed.update({ ...need(), nets: ['FL_ASOS', 'GA_ASOS'] }, true);
assert.equal(calls, 3);
// refreshed after REFRESH
clock += REFRESH;
await feed.update(need(), true);
assert.equal(calls, 4);
// a new region waits out the minimum gap
const far = { nets: ['KY_ASOS'], from: clock - 75 * 60000, to: clock };
assert.equal(await feed.update(far, true), MIN_GAP);
assert.equal(calls, 4);
console.log('metar feed: OK');
