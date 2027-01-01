// Melting layer product: tilt names, the packet layout, and the feed's choices.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { meltingCode, parseMelting, MeltingFeed } from '../js/melting/feed.js';
import { inverse } from '../js/render/geo.js';

assert.deepEqual([0.48, 0.9, 1.3, 1.5, 1.8, 2.4, 3.1, 3.4].map(meltingCode), ['N0M', 'NAM', 'N1M', 'N1M', 'NBM', 'N2M', 'N3M', 'N3M']);
assert.equal(meltingCode(4.3), null);
assert.equal(meltingCode(0), null);

/** A code 166 message with one ring of radius `km` per level. */
function make(levels) {
  const w16 = [];
  const push = (...v) => v.forEach((x) => w16.push(x & 0xffff));
  const rings = levels.map(([level, km]) => {
    const r = km * 4, pts = [[0, r], [r, 0], [0, -r], [-r, 0], [0, r]];
    return [0x0802, 2, level, 0x0e03, 0x8000, ...pts[0], (pts.length - 1) * 4, ...pts.slice(1).flat()];
  }).flat();
  const pdb = new Array(51).fill(0); // halfwords 10..60
  const set = (byte, v) => { pdb[byte / 2] = v & 0xffff; };
  const set32 = (byte, v) => { set(byte, v >>> 16); set(byte + 2, v); };
  set(0, -1); set32(2, 37068); set32(6, -88772); set(22, 20000); set32(24, 3600); set(40, 5); set32(90, 60);
  push(166, 0, 0, 0, 0, 0, 0, 0, 0);
  w16.push(...pdb);
  push(-1, 1, 0, 0, 1, -1, 0, rings.length * 2, ...rings);
  const u8 = new Uint8Array(w16.length * 2);
  w16.forEach((v, i) => { u8[2 * i] = v >> 8; u8[2 * i + 1] = v & 255; });
  return u8;
}

const got = parseMelting(make([[1, 240], [2, 180], [3, 160], [4, 120]]));
assert.equal(got.elev, 0.5);
assert.equal(got.time, 19999 * 86400000 + 3600000);
assert.deepEqual(got.rings.map((r) => r.level), [1, 2, 3, 4]);
const [lon, lat] = got.rings[0].points[1]; // due east
const back = inverse(got.lat, got.lon, lat, lon);
assert.ok(Math.abs(back.s - 240000) < 1 && Math.abs(back.az - 90) < 1e-6);
assert.throws(() => parseMelting(new Uint8Array(200)), /melting layer/);

// a real file, if one is at hand: node tests/melting.mjs path/to/N0M
if (process.argv[2]) {
  const real = parseMelting(new Uint8Array(fs.readFileSync(process.argv[2])));
  for (const r of real.rings) {
    const d = r.points.map(([x, y]) => inverse(real.lat, real.lon, y, x).s / 1000);
    console.log('ring', r.level, r.points.length, 'points', Math.min(...d).toFixed(1), '-', Math.max(...d).toFixed(1), 'km');
  }
  console.log(real.elev, new Date(real.time).toISOString());
}

// the feed: asks once, answers from memory, and drops rings that belong to another time
const time = Date.UTC(2027, 0, 1, 12, 0, 0);
let listed = 0, changes = 0;
const feed = new MeltingFeed({
  list: async () => { listed++; return ['PAH_N0M_2027_01_01_11_59_30']; },
  get: async () => make([[1, 240]]),
  onChange: () => changes++,
});
assert.equal(feed.want('KPAH', 0.5, time).note, 'loading…');
feed.want('KPAH', 0.5, time);
await new Promise((r) => setTimeout(r, 10));
assert.equal(listed, 1);
assert.equal(changes, 1);
assert.equal(feed.want('KPAH', 8, time).note, 'none for this tilt');
const empty = new MeltingFeed({ list: async () => [], get: async () => assert.fail('nothing to fetch') });
empty.want('KPAH', 0.5, time);
await new Promise((r) => setTimeout(r, 10));
assert.deepEqual(empty.want('KPAH', 0.5, time), { data: null, note: 'no file near this time' });
console.log('melting: ok');
