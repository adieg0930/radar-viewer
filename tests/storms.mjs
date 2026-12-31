// node tests/storms.mjs
import assert from 'node:assert/strict';
import { separation, zdrColumns, stormDepths } from '../js/storms/analysis.js';
import { fillMotion, pulses, collapses, StormMonitor } from '../js/storms/monitor.js';
import { columns, gustField, stewart } from '../js/products/column.js';
import { radialDelta } from '../js/storms/collapse.js';
import { place, inflowColor, pulseColor } from '../js/storms/draw.js';

// Angle is measured clockwise from where the storm is heading (motion is "from").
const at = { x: 0, y: 0 };
const east = 270; // moving east
assert.equal(Math.round(separation(at, { x: 0, y: -5000 }, east).angle), 90); // to the south: on its right
assert.equal(Math.round(separation(at, { x: 5000, y: 0 }, east).angle), 0);
assert.equal(Math.round(separation(at, { x: 0, y: 5000 }, east).angle), -90);
assert.equal(Math.round(separation(at, { x: 3, y: 4 }, east).km), 5);

// A storm without a motion takes the others' average, then the fallback.
const filled = fillMotion([{ dir: 350, spd: 20 }, { dir: 10, spd: 20 }, { dir: null, spd: null }], { dir: 90, spd: 5 });
assert.ok(filled[2].assumed && (filled[2].dir < 0.01 || filled[2].dir > 359.99));
assert.ok(filled[2].spd > 19 && filled[2].spd < 20.01);
assert.deepEqual(fillMotion([{ dir: null, spd: null }], { dir: 90, spd: 5 })[0], { dir: 90, spd: 5, assumed: true });

// Pulse: change against the scan before, matched by storm ID.
const storm = (ident, kft, lat = 35) => ({ ident, lat, lon: -97, column: { kft, atLeast: false } });
const scans = [
  { time: 0, storms: [storm('A0', 4), storm('B0', 9)] },
  { time: 300000, storms: [storm('A0', 7), storm('B0', 9, 36)] },
];
const [a, b] = pulses(scans);
assert.equal(a.change, 3); assert.equal(a.minutes, 5); assert.deepEqual(a.history, [4, 7]);
assert.equal(b.change, null); // 110 km away: another storm that reused the ID
assert.deepEqual(pulses([]), []);

// The monitor runs one pass at a time and then the newest request.
const seen = [];
const monitor = new StormMonitor({
  list2: async (site, t) => (new Date(t).getUTCDate() === 2 ? ['x/KTLX20200102_000000_V06', 'x/KTLX20200102_001000_V06'] : []),
  list3: async () => [], motion: () => ({ dir: 0, spd: 0 }), onChange: () => {},
});
monitor.scan = async (site, key) => { seen.push(key.slice(-10)); return { time: 1, storms: [] }; };
const day = Date.UTC(2020, 0, 2);
await Promise.all([monitor.update('KTLX', day + 60000, 1), monitor.update('KTLX', day + 11 * 60000, 1)]);
await new Promise((r) => setTimeout(r, 20));
assert.deepEqual(seen, ['000000_V06', '001000_V06']);
assert.equal(monitor.busy, false);

// Labels stay off each other.
const taken = [];
const boxes = Array.from({ length: 8 }, () => place(taken, 100, 100, 40, 14)).filter(Boolean);
assert.ok(boxes.length >= 4 && boxes.length < 8);
assert.equal(inflowColor(90), '#ff5252'); assert.equal(inflowColor(0), '#b0bec5'); assert.equal(pulseColor(2), '#ff6b6b');

// ZDR column: depth above the 0 °C level in a made-up volume.
const nrays = 360, ngates = 240;
// a tall cell ~30 km east of the radar; ZDR stays high up to the given beam
const elevs = [0.5, 1.5, 2.4, 3.4, 4.3, 6, 9.9, 14.6, 19.5];
const moment = (value, offset, scale) => ({ ngates, first: 2125, size: 250, offset, scale, raw: Uint16Array.from({ length: ngates }, (_, g) => Math.round(value(g) * scale + offset)) });
const sweeps = elevs.map((elev, k) => ({
  elev, time: 0, nyquist: 30,
  radials: Array.from({ length: nrays }, (_, i) => {
    const cell = (g) => i >= 85 && i <= 95 && g >= 108 && g <= 120;
    return {
      az: i + 0.5, nyquist: 30,
      moments: {
        ZDR: moment((g) => (cell(g) && k <= 6 ? 2.5 : 0.1), 128, 16),
        REF: moment((g) => (cell(g) ? 45 : 10), 66, 2),
        RHO: moment((g) => (cell(g) ? 0.98 : 0.95), -60, 300),
      },
    };
  }),
}));
const level0 = { naz: 36, nr: 10, dr: 25000, h: new Float32Array(36 * 11).fill(3000), valid: 0, source: 'test' };
const vol = { site: { lat: 35, lon: -97, alt: 0 }, time: 0, vcp: 212 };
const field = zdrColumns(vol, sweeps, level0);
assert.equal(field.kind, 'ZDRC');
assert.ok(field.gates > 0);
// Beams 30 km out: 9.9° is ~5.3 km up, 14.6° ~7.9 km. ZDR drops from 2.5 to 0.1
// between them, so it crosses 1 dB near 6.9 km: ~3.9 km (13 kft) above 0 °C.
const [deep, far] = stormDepths(vol, field, [{ lat: 35, lon: -96.67 }, { lat: 37, lon: -97 }]);
assert.ok(deep.kft > 12 && deep.kft < 14, `depth ${deep.kft}`);
assert.equal(far.why, 'too far');
// Stewart's estimate: VIL 60 kg/m², top 12 km -> about 28 m/s; tall and thin -> none.
assert.ok(Math.abs(stewart(60, 12000) - 28.07) < 0.05);
assert.equal(stewart(5, 15000), 0);
// VIL and tops of the made-up cell (45 dBZ on every tilt), and the gust field.
const cols = columns(vol, sweeps);
const at30 = 90 * cols.ngates + 29;
assert.ok(cols.vil[at30] > 5 && cols.vil[at30] < 30, `vil ${cols.vil[at30]}`);
assert.equal(cols.high[at30], 0); // never 50 dBZ
assert.ok(cols.open[at30]); // still there on the highest beam
assert.equal(gustField(vol, sweeps, null).gates, 0); // so no estimate

// Wind along the beam: 15 m/s out in front of 15 m/s in is 30 m/s of convergence.
const flow = {
  nrays: 360, ngates: 240, firstGate: 2125, gateSize: 250, elev: 2,
  az: Float32Array.from({ length: 360 }, (_, i) => i + 0.5),
  data: Float32Array.from({ length: 360 * 240 }, (_, i) => (i % 240 < 114 ? 15 : -15)),
};
const echo = new Float32Array(360 * 240).fill(40);
assert.equal(radialDelta(flow, echo, 30500, 90, 6000, 1), 30);
assert.equal(radialDelta(flow, echo, 30500, 90, 6000, -1), 0);
const lone = { ...flow, data: flow.data.map((v, i) => (Math.floor(i / 240) === 90 ? v : 0)) };
assert.equal(radialDelta(lone, echo, 30500, 90, 6000, 1), 0); // one radial alone does not count

// A core that drops in both height and VIL is flagged.
const core = (top50, vil, extra = {}) => ({ ident: 'A0', lat: 35, lon: -97, column: { kft: null }, core: { top50, vil, open: false, marc: null, outflow: null, ...extra } });
const step = (time, c) => ({ time, storms: [c] });
let [c] = collapses([step(0, core(9000, 55)), step(300000, core(8800, 52)), step(600000, core(5000, 30, { outflow: 22 }))]);
assert.ok(c.falling && c.drop === 4000 && c.vilDrop === 25 && c.outflow === 22);
assert.deepEqual(collapses([step(0, core(9000, 55)), step(300000, core(8800, 52))]), []); // steady
assert.deepEqual(collapses([step(0, core(9000, 55, { open: true })), step(300000, core(5000, 30))]), []); // top not seen before
[c] = collapses([step(0, core(9000, 55, { marc: 30 }))]);
assert.ok(!c.falling && c.marc === 30);

console.log('storms: ok');
