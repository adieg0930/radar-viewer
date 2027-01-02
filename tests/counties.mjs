// Detailed county lines. node tests/counties.mjs
import assert from 'node:assert/strict';
import { blocksFor, blockUrl, borders, FineCounties } from '../js/borders/counties.js';

assert.deepEqual(blocksFor([-89.5, 36.5, -87.5, 37.5]), [[-90, 36], [-88, 36]]);
assert.match(blockUrl([-90, 36]), /geometry=-90%2C36%2C-88%2C38/);
const left = [[[0, 0], [1, 0], [1, 1], [0, 1], [0, 0]]], right = [[[1, 0], [2, 0], [2, 1], [1, 1], [1, 0]]];
const count = (lines) => lines.reduce((n, l) => n + l.length - 1, 0);
const here = [[0, 0], [2, 0]], elsewhere = [[10, 10]];
let got = borders(new Map([['21001', left], ['21003', right]]), here);
assert.equal(count(got.county), 7); // the shared side once
assert.equal(count(got.state), 6); // one state: only the outer edge
got = borders(new Map([['21001', left], ['17001', right]]), here);
assert.equal(count(got.state), 7); // two states: the shared side too
assert.equal(count(borders(new Map([['21001', left]]), elsewhere).state), 0); // outside loaded blocks
assert.equal(count(borders(new Map([['21001', left], ['17001', right]]), elsewhere).state), 1);

let fail = true, changes = 0, clock = 0;
const answer = { features: [{ attributes: { GEOID: '21145' }, geometry: { rings: left } }] };
const fine = new FineCounties({ onChange: () => changes++, now: () => clock, get: async () => (fail ? { ok: false, status: 503 } : { ok: true, json: async () => answer }) });
const view = [-89.5, 36.5, -87.5, 37.5], settle = () => new Promise((r) => setTimeout(r, 10));
fine.want(view); await settle();
assert.ok(!fine.covers(view) && changes === 0);
fail = false; fine.want(view); await settle();
assert.equal(changes, 0); // not asked again within a minute
clock = 61000; fine.want(view); await settle();
assert.ok(fine.covers(view) && changes === 2);
assert.equal(fine.lines.reduce((n, l) => n + l.length - 1, 0), 4); // one county from two blocks counts once
console.log('counties: all passed');
