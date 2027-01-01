// The 100-mile buffer around a CWA, on the real outlines. node tests/buffer.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { within, bufferedBox, BUFFER_KM } from '../js/obs/buffer.js';

// a one-degree square on the equator: distances are easy to work out
const square = { box: [0, 0, 1, 1], rings: [[[0, 0], [1, 0], [1, 1], [0, 1]]] };
assert.ok(within(square, 0.5, 0.5, 0));
assert.ok(within(square, 2, 0.5, 112) && !within(square, 2, 0.5, 110)); // 1° east is 111 km
assert.ok(!within(square, 2.1, 2.1)); // 99 miles off each side, but 140 off the corner
assert.ok(within(square, 1.9, 0.5));

const data = JSON.parse(readFileSync(new URL('../data/cwa.json', import.meta.url)));
const [, , rings] = data.find((c) => c[0] === 'PAH');
const box = rings.flat().reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [180, 90, -180, -90]);
const pah = { rings, box };
for (const [name, lat, lon, inside] of [['Paducah', 37.06, -88.77, true], ['Nashville', 36.12, -86.68, true], ['St. Louis', 38.75, -90.37, true],
  ['Memphis', 35.06, -89.99, true], ['Chicago', 41.79, -87.75, false], ['Kansas City', 39.3, -94.71, false], ['Atlanta', 33.64, -84.43, false]]) {
  assert.equal(within(pah, lon, lat), inside, name);
}
const wide = bufferedBox(pah);
assert.ok(wide[0] < box[0] - 1.7 && wide[3] > box[3] + 1.4);
assert.equal(Math.round(BUFFER_KM / 1.609344), 100);
console.log('buffer: all passed');
