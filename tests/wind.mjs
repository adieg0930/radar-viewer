// Wind numbers against cases that can be worked by hand. node tests/wind.mjs
import assert from 'node:assert/strict';
import { toUV, toWind, buildProfile, windAt, layer, shear, meanWind, helicity, bunkers, analyze } from '../js/vwp/wind.js';
import { nearestWind, SurfaceWind } from '../js/vwp/surface.js';

const near = (a, b, tol = 0.01) => assert.ok(Math.abs(a - b) <= tol, `${a} != ${b}`);
const MS = 0.514444;
for (const [dir, kt] of [[360, 10], [90, 25], [225, 40]]) {
  const w = toWind(toUV(dir, kt));
  assert.equal(w.dir, dir % 360);
  near(w.kt, kt);
}

// a straight hodograph: 0 to 60 kt of westerly shear over 6 km, no v
const straight = { points: Array.from({ length: 13 }, (_, i) => ({ m: i * 500, u: i * 5, v: 0 })), surface: true };
near(shear(layer(straight, 0, 6000).points).kt, 60);
near(meanWind(layer(straight, 0, 6000).points).u, 30);
near(windAt(straight.points, 750).u, 7.5);
const m = bunkers(straight);
near(m.mean.u, 30);
near(m.right.v, -7.5 / MS); // the right mover goes 7.5 m/s to the right of the shear
near(m.left.v, 7.5 / MS);
// straight-line shear gives the two movers equal and opposite helicity: du × 7.5 m/s
near(helicity(layer(straight, 0, 3000).points, m.right), 30 * MS * 7.5, 0.05);
near(helicity(layer(straight, 0, 3000).points, m.left), -30 * MS * 7.5, 0.05);
const a = analyze(straight, 'right');
near(a.critical, Math.atan2(7.5 / MS, 30) * 180 / Math.PI, 0.01); // shear east, storm southeast of the surface wind
near(a.layers[1].srh, 10 * MS * 7.5, 0.05);
assert.equal(a.layers[3].srh, null);

// nothing is made up: short, holed or high-based profiles say why
const short = { points: straight.points.slice(0, 5) }; // stops at 2 km
assert.match(layer(short, 0, 3000).why, /stop at 2\.0 km/);
assert.match(bunkers(short).why, /stop at/);
assert.equal(analyze(short, 'right').storm, null);
assert.ok(analyze(short, { dir: 240, kt: 30 }).layers[1].srh !== null); // a given motion still works
const holed = { points: straight.points.filter((p) => p.m <= 1000 || p.m >= 4000) };
assert.match(layer(holed, 0, 3000).why, /gap from 1\.0 km to 4\.0 km/);
assert.match(layer({ points: straight.points.slice(2) }, 0, 3000).why, /lowest wind is 1\.0 km up/);

// heights above the radar, one wind a height, the surface put underneath
const levels = [{ ft: 2000, dir: 270, kt: 20, rms: 5 }, { ft: 2000, dir: 270, kt: 24, rms: 2 }, { ft: 3000, dir: 270, kt: 30, rms: 1 }];
const p = buildProfile(levels, 1000, { dir: 180, kt: 5 });
assert.equal(p.points.length, 3);
assert.equal(p.points[0].m, 0);
near(p.points[1].m, 304.8);
near(p.points[1].u, 24);

const site = { id: 'KPAH', lat: 37.07, lon: -88.77 }, t = Date.UTC(2027, 0, 1, 15);
const ob = (id, lat, dir, spd, time = t - 600000) => ({ station: id, id, lat, lon: -88.77, dir, spd, time });
assert.equal(nearestWind([ob('A', 37.3, 200, 8), ob('B', 37.08, null, 4), ob('C', 39, 180, 9)], site, t).id, 'A'); // B is variable
assert.equal(nearestWind([ob('B', 37.08, null, 0)], site, t).kt, 0); // calm
assert.equal(nearestWind([ob('A', 37.1, 200, 8, t - 3 * 3600000)], site, t), null); // stale

let clock = t, calls = 0, ok = false;
const feed = new SurfaceWind({ now: () => clock, request: async () => { calls++; return { ok, status: 429, text: async () => 'station,valid,lon,lat,drct,sknt,metar\nPAH,2027-01-01 14:53,-88.77,37.06,200,8,KPAH 011453Z' }; } });
await assert.rejects(feed.get(site, t - 3600000 * 5), /429/);
await assert.rejects(feed.get(site, t - 3600000 * 5), /429/);
assert.equal(calls, 1); // not hammered
ok = true; clock += 61000;
assert.equal(await feed.get(site, t - 3600000 * 5), null);
assert.equal(calls, 2); // tried again after a minute, even for a past hour
assert.equal((await feed.get(site, t)).id, 'KPAH');
console.log('wind: all passed');
