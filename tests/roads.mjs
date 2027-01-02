// Census roads and their names. node tests/roads.mjs
import assert from 'node:assert/strict';
import { TIERS, blocksFor, blockUrl, shortName, routeOf, along, parseRoads, stitch, RoadTier } from '../js/roads/census.js';
import { LabelLayout } from '../js/roads/labels.js';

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
assert.equal(tier.lines.local.length, 1); // shared pavement drawn once
tier.want([-89.5, 36.5, -88.5, 37.5]); assert.equal(tier.busy, 6); // no more than six at a time
await settle();

// federal and state routes
assert.deepEqual([['I', 'I-24'], ['U', 'US 62'], ['S', 'Hwy 994'], ['M', 'Broadway St'], [null, 'US 45']].map(([t, n]) => routeOf(t, n)), ['federal', 'federal', 'state', '', 'federal']);
const on = along([[[0, 0], [0.02, 0]]]);
assert.ok(on([[0.001, 0.0001], [0.015, 0.0001]]) && !on([[0.001, 0], [0.001, 0.01]]));
const road = (id, route, path, name = id) => ({ id, name, route, paths: [path] });
const highways = new RoadTier(TIERS.secondary, { onChange: () => {} });
highways.blocks.set('a', [road('US 62', 'federal', [[0, 0], [0.02, 0]]), road('Old Mayfield Rd', '', [[0.002, 0], [0.018, 0]]),
  road('Hwy 994', 'state', [[0, 0.01], [0.02, 0.01]]), road('Bypass', '', [[0, 0.02], [0.02, 0.02]])]);
highways.rebuild();
assert.deepEqual([highways.lines.federal.length, highways.lines.state.length], [1, 2]); // a second name draws no second line
assert.equal(highways.named.find((r) => r.name === 'Old Mayfield Rd').group, 'federal');
assert.equal(highways.named.find((r) => r.name === 'Bypass').group, 'state');

// names: positions in mercator 0..1, a layout at zoom 0 being 256 pixels across
const mercator = (x, y) => [x / 256, y / 256], measure = (n) => n.length * 6;
const line = (name, points) => ({ name, points });
const layout = new LabelLayout();
layout.at(0);
const main = line('Main St', [[50, 100], [350, 100]]);
layout.road(main, mercator, measure, 'local');
assert.equal(layout.roads.length, 1);
layout.road(main, mercator, measure, 'local'); layout.road(line('Main St', main.points), mercator, measure, 'local');
assert.equal(layout.roads.length, 1); // not written twice close together, even after a reload
layout.road(line('Oak St', [[50, 102], [100, 102]]), mercator, measure, 'local');
assert.equal(layout.roads.length, 1); // never on top of another name
layout.road(line('Elm St', [[350, 200], [50, 200]]), mercator, measure, 'local');
assert.equal(layout.roads[1].angle, 0); // not upside down
assert.ok(layout.town('big', 10 / 256, 10 / 256, 40) && !layout.town('small', 30 / 256, 12 / 256, 40));
assert.ok(layout.town('big', 10 / 256, 10 / 256, 40)); // what has room keeps it
assert.ok(layout.town('under Main', 50 / 256, 100 / 256, 60) && layout.roads.length === 1); // a town outranks a road name
layout.at(0.1); assert.equal(layout.towns.size, 2); // same zoom step
layout.at(0.3); assert.equal(layout.towns.size, 0);
console.log('roads: all passed');
