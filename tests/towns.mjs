// node tests/towns.mjs
import assert from 'node:assert/strict';
import { blocksFor, blockUrl, parsePlaces, mergePlaces, CensusTowns } from '../js/towns/census.js';

assert.deepEqual(blocksFor([-89, 36.5, -88, 37.5]), [[-90, 36]]);
assert.equal(blocksFor([-92, 34, -86, 40]).length, 9);
assert.match(blockUrl(26, [-90, 36]), /\/26\/query\?geometry=-90%2C36%2C-87%2C39&/);
const feature = (BASENAME, POP100, lat, lon) => ({ attributes: { BASENAME, POP100, INTPTLAT: lat, INTPTLON: lon } });
const answer = { features: [feature('Smithland', 240, '+37.1387939', '-088.4048112'),
  feature('Paducah', 27137, '+37.0708921', '-088.6444767'), feature('Outside', 5, '+39.5', '-088.0')] };
const got = parsePlaces(answer, [-90, 36]);
assert.deepEqual(got.map((p) => [p[0], p[3]]), [['Smithland', 240], ['Paducah', 27137]]);
assert.throws(() => parsePlaces({ error: {} }, [-90, 36]));
const base = [['Paducah', -88.6, 37.083, 24864], ['Salem', -91.535, 37.646, 4992]];
const merged = mergePlaces(base, [...got, ['Salem', -88.241, 37.265, 722]]);
assert.deepEqual(merged.map((p) => p[0]), ['Paducah', 'Salem', 'Salem', 'Smithland']); // no second Paducah, both Salems

let changes = 0, calls = 0, fail = true, clock = 0;
const towns = new CensusTowns({ onChange: () => changes++, now: () => clock,
  get: async () => { calls++; return fail ? { ok: false, status: 503 } : { ok: true, json: async () => answer }; } });
towns.setBase(base);
const settle = () => new Promise((r) => setTimeout(r, 5));
towns.want([-89, 36.5, -88, 37.5]); await settle();
assert.equal(towns.failed, true); assert.equal(towns.list.length, 2);
towns.want([-89, 36.5, -88, 37.5]); assert.equal(calls, 2); // not asked again straight away
fail = false; clock = 61000;
towns.want([-89, 36.5, -88, 37.5]); await settle();
assert.equal(towns.failed, false); assert.ok(towns.list.some((p) => p[0] === 'Smithland'));
towns.want([-89, 36.5, -88, 37.5]); assert.equal(calls, 4); assert.equal(changes, 2);
console.log('ok');
