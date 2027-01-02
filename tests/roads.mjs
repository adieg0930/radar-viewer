// Census roads and their names. node tests/roads.mjs
import assert from 'node:assert/strict';
import { TIERS, blocksFor, blockUrl, shortName, parseRoads, stitch, RoadTier } from '../js/roads/census.js';
import { placeNames } from '../js/roads/labels.js';

assert.deepEqual(blocksFor([-88.65, 37.05, -88.55, 37.12], 0.1), [[-887, 370], [-887, 371], [-886, 370], [-886, 371]]);
assert.match(blockUrl(TIERS.local, [-887, 370]), /MapServer\/8\/query\?geometry=-88\.7000%2C37\.0000%2C-88\.6000%2C37\.1000/);
assert.deepEqual(['US Hwy 62', 'State Hwy 994', 'I- 24', 'Broadway St', null].map(shortName), ['US 62', 'Hwy 994', 'I-24', 'Broadway St', '']);

const feature = (id, name, path, code = 'S1400') => ({ attributes: { OID: id, NAME: name, MTFCC: code }, geometry: { paths: [path] } });
assert.equal(parseRoads({ features: [feature('1', 'A', [[0, 0], [1, 0]]), feature('2', 'Lot', [[0, 1], [1, 1]], 'S1780')] }).length, 1);
assert.throws(() => parseRoads({ error: {} }));

const chains = stitch([[[1, 0], [2, 0]], [[0, 0], [1, 0]], [[3, 0], [2, 0]], [[9, 9], [9, 8]]]);
assert.deepEqual(chains.map((c) => c.length).sort(), [2, 4]); // three pieces make one road

let fail = true, changes = 0, clock = 0;
const answer = { features: [feature('1', 'Broadway St', [[-88.65, 37.05], [-88.62, 37.05]]), feature('2', 'US Hwy 62', [[-88.65, 37.05], [-88.62, 37.05]])] };
const tier = new RoadTier(TIERS.local, { onChange: () => changes++, now: () => clock, get: async () => (fail ? { ok: false, status: 503 } : { ok: true, json: async () => answer }) });
const view = [-88.69, 37.01, -88.61, 37.09], settle = () => new Promise((r) => setTimeout(r, 10));
tier.want(view); await settle();
assert.ok(!tier.covers(view) && changes === 0 && tier.busy === 0);
fail = false; clock = 61000; tier.want(view); await settle();
assert.ok(tier.covers(view) && changes === 1);
assert.equal(tier.lines.length, 1); // shared pavement drawn once
tier.want([-89.5, 36.5, -88.5, 37.5]); assert.equal(tier.busy, 6); // no more than six at a time
await settle();

const project = (x, y) => [x * 100, y * 100], rect = { x: 0, y: 0, w: 400, h: 400 };
const road = (name, points) => ({ name, points, box: [-9, -9, 9, 9] });
const place = (roads) => placeNames(roads, { rect, view: [0, 0, 4, 4], project, measure: (n) => n.length * 6, taken: new Set() });
assert.equal(place([road('Main St', [[0.5, 1], [3.5, 1]])]).length, 1);
assert.equal(place([road('Main St', [[3.5, 1], [0.5, 1]])])[0].angle, 0); // not upside down
assert.equal(place([road('Main St', [[1, 1], [1.2, 1]])]).length, 0);     // too short for its name
assert.equal(place([road('Main St', [[0.5, 1], [3.5, 1]]), road('Oak St', [[0.5, 1.02], [1, 1.02]])]).length, 1); // never on top of another name
console.log('roads: all passed');
