// usage: node tests/couplet.mjs
import assert from 'node:assert/strict';
import { measure, intensityOdds } from '../js/tools/couplet.js';
import { destination } from '../js/render/geo.js';

const radar = { lat: 37, lon: -88 };
const at = (az, s, value) => {
  const [lat, lon] = destination(radar.lat, radar.lon, az, s);
  return { lat, lon, value, height: 500, ground: s };
};
// two gates 667 m apart across a beam due north, -22.9 and 6.1 kt
const a = at(0, 40000, -22.9 / 1.943844), half = (667 / 40000) * (180 / Math.PI);
const b = at(half, 40000, 6.1 / 1.943844);
const m = measure(radar, 0.5, a, b);
assert.equal(m.dv.toFixed(1), '29.0');
assert.equal(m.vrot.toFixed(1), '14.5');
assert.equal(m.diameter.toFixed(2), '0.36');
assert.equal(m.shear.toFixed(1), '22.4');
assert.deepEqual(m.warnings, []);
// along the beam, same sign, high and on an upper tilt
const bad = measure(radar, 2.4, { ...at(90, 40000, 5), height: 4000 }, { ...at(90, 50000, 9), height: 4000 });
assert.equal(bad.warnings.length, 5);
assert.deepEqual([intensityOdds(14.5).ef2, intensityOdds(45).ef2.toFixed(1), intensityOdds(75).ef4], [1, '19.8', 8.1]);
assert.equal(intensityOdds(110), null);
console.log('couplet: OK');
