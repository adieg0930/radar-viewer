// node tests/hrrr.mjs
import assert from 'node:assert/strict';
import { unblosc } from '../js/env/blosc.js';
import { Hrrr, gridPoint, values } from '../js/env/hrrr.js';

const bytes = (s) => new Uint8Array(Buffer.from(s, 'base64'));
const floats = (u) => new Float32Array(unblosc(u).slice().buffer);

// Blosc (LZ4, shuffled) written by numcodecs: a smooth ramp and a little noise
const ramp = floats(bytes('AgEhBGAJAABgCQAA0wAAABQAAAANAAAAHwABAP//QVAAAAAAAFgAAAAQAAEAFUABABWAAQAVwAEAACIAAgIABScAFUAnABWAJwASwCQAAAIADygAjRUgAQAGqgAVYAEABtwAFaABAAbmABXgAQAA6gACAgAFTwAPUADyUICAgICAPQAAAB96AQAPH3sBABQffAEAFB99AQAUH34BABQffwEAFB+AAQA8H4EBADwfggEAPB+DAQA8H4QBABRQhISEhIQNAAAAH0MBAP//QVBDQ0NDQw=='));
assert.equal(ramp.length, 600);
ramp.forEach((v, i) => assert.equal(v, Math.round((250 + i / 40) * 4) / 4));
assert.deepEqual([...floats(bytes('AgEzBAABAAAAAQAAEAEAABk9oTot9Zg+zFuMvtT9Y7+cyui+jNx9vyNZdj0sjKs/fgL8vnHXHr+UzPo+5bm2Pm3j1z0nM26/haHvvGT/MT85D6y/nUzqvkRb87+TD6W/+b3rv7u7cL6wO6K/KeOKPluDID7Taj++lxIhwMfnCb/tqEa9iw7oPX3bw78UnPS+OoB6v/UPT7+Hy4c/mLpOv3s1Bb1gZ2I/12YVv/7D5L0GO+I9BaCCPaHOnL9p75s97e2tP9YIxr+BAFw/4m/0PWc3JL/TBgBAdCNDP0yCmb/3m5g97qETPxpQQb410y4/PDqIvbzQKj+CIbg/NPgsv5EDUD6nNu2+p1ICPv71l78='))].map((v) => +v.toFixed(5)), [0.00123, 0.29875, -0.27414, -0.89059, -0.45467, -0.99165, 0.06014, 1.34022, -0.49221, -0.62047, 0.48984, 0.35689, 0.10541, -0.93047, -0.02925, 0.6953, -1.34421, -0.45762, -1.90122, -1.28954, -1.84174, -0.23509, -1.26745, 0.27126, 0.15675, -0.18693, -2.51676, -0.53869, -0.0485, 0.11331, -1.53014, -0.47775, -0.97852, -0.80884, 1.0609, -0.80753, -0.03252, 0.88439, -0.5836, -0.1117, 0.11046, 0.06378, -1.22506, 0.07614, 1.35882, -1.54714, 0.85938, 0.11935, -0.64147, 2.00042, 0.76226, -1.19929, 0.07452, 0.57669, -0.18878, 0.68291, -0.06652, 0.66725, 1.43852, -0.67566, 0.20314, -0.46331, 0.12727, -1.18719]);

// the model grid: its first and last points, and outside it
assert.deepEqual(gridPoint(21.138123, -122.719528), { col: 0, row: 0 });
assert.deepEqual(gridPoint(47.842195, -60.917193), { col: 1798, row: 1058 });
assert.equal(gridPoint(61.2, -149.9), null);
assert.equal(gridPoint(18.4, -66.0), null);

// a stand-in bucket: analyses up to 14Z, every square filled with one value per file
const raw = (value) => { // a Blosc chunk stored without compression
  const n = 150 * 150 * 4, out = new Uint8Array(16 + n), view = new DataView(out.buffer);
  out.set([2, 1, 2, 4]);
  view.setUint32(4, n, true);
  for (let i = 0; i < n; i += 4) view.setFloat32(16 + i, value, true);
  return out;
};
const asked = [];
let missing = '';
const get = async (url) => {
  asked.push(url);
  if (url.includes('list-type')) return new TextEncoder().encode([12, 13, 14].map((h) => `<Prefix>x/20261231_${h}z_anl.zarr/</Prefix>`).join(''));
  if (missing && url.includes(missing)) return null;
  const [level, name] = url.split('.zarr/')[1].split('/');
  if (name === 'UGRD') return raw(level === '10m_above_ground' ? 3 : 6); // wind: 5 m/s at 10 m, 10 aloft
  if (name === 'VGRD') return raw(level === '10m_above_ground' ? 4 : 8);
  if (level === 'surface') return raw(name === 'HGT' ? 300 : 98000);
  if (level === '2m_above_ground') return raw(name === 'TMP' ? 283.15 : 278.15);
  const p = +level.replace('mb', '');
  const z = 44330 * (1 - (p / 1013.25) ** 0.1903);
  return raw(name === 'HGT' ? z : name === 'TMP' ? 288.15 - 0.0065 * z : 280 - 0.0065 * z);
};
const now = Date.UTC(2026, 11, 31, 16, 17);
assert.equal(values(raw(5))[22499], 5);
// older analyses hold 16-bit floats: 0x3C00 = 1, 0xC248 = -3.14..., 0x66B6 = 1718
const narrow = new Uint8Array(16 + 45000);
narrow.set([2, 1, 2, 2]);
new DataView(narrow.buffer).setUint32(4, 45000, true);
[0x3c00, 0xc248, 0x66b6].forEach((v, i) => new DataView(narrow.buffer).setUint16(16 + 2 * i, v, true));
assert.deepEqual([...values(narrow).slice(0, 4)], [1, -3.140625, 1718, 0]);

const model = new Hrrr({ get, now: () => now });
assert.deepEqual(model.peek(37.06, -88.77, now), { loading: true });
await model.preload(37.06, -88.77, now);
const reads = () => asked.filter((u) => !u.includes('list-type')).length;
assert.equal(reads() % 70, 0);
assert.ok(reads() >= 70 && reads() <= 280, `${reads()}`);
assert.ok(asked.some((u) => u.includes('/sfc/20261231/20261231_14z_anl.zarr/surface/HGT/surface/HGT/')), 'newest analysis');
const before = asked.length;
const { profile } = model.peek(37.06, -88.77, now);
model.peek(37.5, -88.2, now);
assert.equal(asked.length, before, 'the cursor reads from memory');
assert.equal(profile.valid, Date.UTC(2026, 11, 31, 14));
assert.equal(profile.elev, 300);
assert.equal(profile.levels[0].z, 302);
assert.ok(Math.abs(profile.levels[0].t - 10) < 1e-3 && profile.levels[0].p === 980);
assert.ok(profile.levels.every((l, i) => !i || l.z > profile.levels[i - 1].z));
assert.ok(profile.levels[1].p <= 975, 'levels below ground are dropped');
// Alaska, and a time before any listed analysis
assert.deepEqual(model.peek(61.2, -149.9, now), { none: true });
model.peek(37.06, -88.77, Date.UTC(2026, 11, 31, 9));
await model.find(Date.UTC(2026, 11, 31, 9)).promise;
assert.deepEqual(model.peek(37.06, -88.77, Date.UTC(2026, 11, 31, 9)), { none: true });
// the newest analysis is listed but still uploading: use the one before
missing = '14z_anl.zarr/500mb/DPT/';
let clock = now;
const partial = new Hrrr({ get, now: () => clock });
await partial.preload(37.06, -88.77, now);
await partial.preload(37.06, -88.77, now);
assert.equal(partial.peek(37.06, -88.77, now).profile.valid, Date.UTC(2026, 11, 31, 13));
// once it is complete it takes over
missing = '';
clock = now + 4 * 60000;
partial.peek(37.06, -88.77, now);
await partial.find(now).promise;
await partial.preload(37.06, -88.77, now);
assert.equal(partial.peek(37.06, -88.77, now).profile.valid, Date.UTC(2026, 11, 31, 14));
// nothing complete at all: leave it to the other service
missing = '/500mb/DPT/';
const none = new Hrrr({ get, now: () => now });
for (let i = 0; i < 4; i++) await none.preload(37.06, -88.77, now);
none.peek(37.06, -88.77, now);
await none.find(now).promise;
assert.deepEqual(none.peek(37.06, -88.77, now), { none: true });
// low-level wind: 10 m and the pressure levels within 5000 ft of the ground
{
  missing = '';
  const windy = new Hrrr({ get, now: () => now });
  const wind = await windy.lowWind(37.06, -88.77, now);
  const used = asked.filter((u) => u.includes('/UGRD/')).map((u) => u.split('.zarr/')[1].split('/')[0]);
  assert.ok(used.includes('10m_above_ground') && used.includes('850mb') && !used.includes('700mb'), used.join());
  assert.equal(wind.speed, (5 + (used.length - 1) * 10) / used.length);
  assert.equal(wind.valid, Date.UTC(2026, 11, 31, 14));
}
console.log('hrrr: ok');
