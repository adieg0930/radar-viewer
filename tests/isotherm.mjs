// node tests/isotherm.mjs [level2 file.gz]   (with a file: print samples at 7000 m above the radar)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { heightGrid, surfaceHeight, onSurface } from '../js/products/isotherm.js';
import { beamHeight, isValid, MISSING } from '../js/products/field.js';
import { slantRange, groundRange0 } from '../js/render/geo.js';
import { parseLevel2 } from '../js/decode/level2.js';
import { cutsFor, computeL2 } from '../js/products/registry.js';

const site = { lat: 37.07, lon: -88.77, alt: 150 };
// a profile cooling 6.5 °C/km from 15 °C at sea level: -20 °C at 5385 m
const profile = { valid: 1000, levels: [0, 3000, 6000, 9000].map((z) => ({ z, p: 500, t: 15 - 0.0065 * z, td: -40 })) };
const same = { preload: async () => {}, at: async () => ({ profile }) };
const grid = await heightGrid(site, 0, same, null, -20);
// the warmer surfaces sit lower: 0 °C at 2308 m, -10 °C at 3846 m above sea level
for (const [temp, msl] of [[0, 15 / 0.0065], [-10, 25 / 0.0065]]) {
  const g = await heightGrid(site, 0, same, null, temp);
  assert.ok(g.temp === temp && Math.abs(g.h[0] - (msl - site.alt)) < 0.5);
}
// freezing all the way down: no surface; next to it, the neighbours that have one count
const cold = { levels: profile.levels.map((l) => ({ ...l, t: l.t - 30 })), valid: 0 };
const none = await heightGrid(site, 0, { preload: async () => {}, at: async () => ({ profile: cold }) }, null, 0);
assert.ok(Number.isNaN(surfaceHeight(none, 90, 50000)));
const edge = { naz: 4, nr: 2, dr: 1000, h: new Float32Array(8).fill(NaN) };
edge.h.fill(800, 0, 4);
assert.equal(surfaceHeight(edge, 40, 500), 800);
assert.ok(Number.isNaN(surfaceHeight(edge, 200, 500)));
assert.equal(grid.source, 'HRRR');
assert.ok(grid.h.every((v) => Math.abs(v - (35 / 0.0065 - site.alt)) < 0.5));
assert.ok(Math.abs(surfaceHeight(grid, 359.9, 400000) - grid.h[0]) < 0.5);
const fallback = await heightGrid(site, 0, { preload: async () => {}, at: async () => ({ none: true }) }, async () => profile, -20);
assert.equal(fallback.source, 'Open-Meteo');
assert.equal(fallback.h[5], grid.h[5]);

// two tilts, each the same everywhere: 20 dBZ low and 40 dBZ high
const H = 5000;
const flat = { naz: 4, nr: 2, dr: 1000, h: new Float32Array(8).fill(H) };
const sweep = (elev, dbz) => ({
  elev, time: 0, nyquist: 0,
  radials: Array.from({ length: 360 }, (_, i) => ({
    az: i + 0.5, nyquist: 0,
    moments: { REF: { raw: new Uint8Array(800).fill(dbz === null ? 0 : dbz * 2 + 66), ngates: 800, first: 2000, size: 250, scale: 2, offset: 66 } },
  })),
});
const vol = { site, vcp: 212, time: 5 };
const field = onSurface(vol, [sweep(1, 20), sweep(5, 40)], flat);
const at = (f, ground) => f.data[Math.round((ground - f.firstGate) / f.gateSize)];
const height = (elev, ground) => beamHeight(slantRange(ground, elev), elev);
for (const x of [60000, 100000, 150000]) {
  const s = groundRange0(2000 + Math.round((x - 2000) / 250) * 250);
  const w = (H - height(1, s)) / (height(5, s) - height(1, s));
  if (w > 0 && w < 1) assert.ok(Math.abs(at(field, x) - (20 + 20 * w)) < 0.01, `${x}: ${at(field, x)}`);
}
assert.equal(at(field, 10000), MISSING, 'above the highest beam, close in');
assert.equal(field.ngates, 800, 'as far as the data goes');
assert.equal(at(field, 190000), 20, 'just under the lowest beam, within half a beam width');
// echo below only: it counts where that beam is the nearer one
const half = onSurface(vol, [sweep(1, 20), sweep(5, null)], flat);
for (const x of [60000, 100000, 150000]) {
  const s = groundRange0(2000 + Math.round((x - 2000) / 250) * 250);
  const w = (H - height(1, s)) / (height(5, s) - height(1, s));
  assert.equal(at(half, x), w <= 0.5 ? 20 : MISSING, `${x} ${w}`);
}

if (process.argv[2]) {
  const buf = gunzipSync(fs.readFileSync(process.argv[2]));
  const real = parseLevel2(new Uint8Array(buf.buffer, buf.byteOffset, buf.length));
  const t = Date.now();
  const f = computeL2(real, 0, 'Z20C', -1, { iso: { naz: 4, nr: 2, dr: 1000, h: new Float32Array(8).fill(7000) } });
  const elevs = real.tilts.map((x) => cutsFor(x, 'Z').at(-1)?.elev).filter(Boolean);
  const samples = [];
  for (let i = 0; i < f.nrays; i += 7) {
    for (let g = 0; g < f.ngates; g += 3) {
      const v = f.data[i * f.ngates + g];
      if (isValid(v)) samples.push([f.az[i], f.firstGate + g * f.gateSize, +v.toFixed(2)]);
    }
  }
  console.log(JSON.stringify({ ms: Date.now() - t, gates: f.gates, elevs, samples }));
} else console.log('isotherm: ok');
