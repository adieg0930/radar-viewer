// Model environment under the cursor (Open-Meteo, GFS/regional blend) and the
// Donavon hail technique.
import { meteoJson } from './meteo.js';

// finer spacing low down; fewer variables keeps each request light on the free service
const LEVELS = [1000, 975, 950, 925, 900, 875, 850, 825, 800, 775, 750, 700, 650, 600, 550, 500, 450, 400, 350, 300, 250, 200];
const FIRST_DAY = Date.UTC(2021, 2, 23); // oldest GFS pressure-level data in the archive
const NEEDS = ['temperature', 'dew_point', 'geopotential_height'];

export function profileUrl(lat, lon, time, now = Date.now()) {
  const day = new Date(time).toISOString().slice(0, 10);
  const vars = ['temperature_2m', 'dew_point_2m', 'surface_pressure',
    ...LEVELS.flatMap((p) => NEEDS.map((v) => `${v}_${p}hPa`))].join(',');
  const old = now - time > 3 * 86400000;
  const base = old ? 'https://historical-forecast-api.open-meteo.com/v1/forecast' : 'https://api.open-meteo.com/v1/gfs';
  return `${base}?latitude=${lat}&longitude=${lon}&start_date=${day}&end_date=${day}`
    + `&timeformat=unixtime&hourly=${vars}`;
}

/** Pick the hour nearest `time` out of an Open-Meteo reply -> {elev, valid, levels}. */
export function parseProfile(json, time) {
  const h = json.hourly;
  if (!h?.time?.length) throw new Error('no model data');
  let k = 0;
  h.time.forEach((t, i) => { if (Math.abs(t * 1000 - time) < Math.abs(h.time[k] * 1000 - time)) k = i; });
  const elev = json.elevation ?? 0;
  const levels = [];
  const t2 = h.temperature_2m?.[k], td2 = h.dew_point_2m?.[k], ps = h.surface_pressure?.[k];
  if (t2 != null && td2 != null && ps != null) levels.push({ z: elev + 2, p: ps, t: t2, td: td2 });
  for (const p of LEVELS) {
    const [t, td, z] = NEEDS.map((v) => h[`${v}_${p}hPa`]?.[k]);
    if (t == null || td == null || z == null || z <= elev + 2) continue; // below ground
    levels.push({ z, p, t, td });
  }
  if (levels.length < 3) throw new Error('no model data for that time');
  levels.sort((a, b) => a.z - b.z);
  return { elev, valid: h.time[k] * 1000, levels };
}

// A reply covers the whole day, so it is kept by place and day, and places about
// 20 km apart share one: values aloft change little over that distance.
const STEP = 0.2; // degrees
const snap = (v) => (Math.round(v / STEP) * STEP).toFixed(1);
const hourOf = (time) => Math.round(time / 3600000) * 3600000;
const cache = new Map(); // "lat,lon,day" -> Promise<reply>

export const profileKey = (lat, lon, time) => `${snap(lat)},${snap(lon)},${new Date(hourOf(time)).toISOString().slice(0, 10)}`;
/** True when the profile there can be had without asking the service. */
export const hasProfile = (lat, lon, time) => cache.has(profileKey(lat, lon, time));

export function fetchProfile(lat, lon, time, request, gate) {
  if (time < FIRST_DAY) return Promise.reject(new Error('no model data before Mar 2021'));
  const id = profileKey(lat, lon, time);
  let reply = cache.get(id);
  if (!reply) {
    reply = meteoJson(profileUrl(snap(lat), snap(lon), hourOf(time)), request, gate);
    cache.set(id, reply);
    // forecasts get updated, so look again after an hour; sooner after a failure
    const drop = (ms) => () => setTimeout(() => cache.delete(id), ms)?.unref?.();
    reply.then(drop(3600000), drop(30000));
    if (cache.size > 150) cache.delete(cache.keys().next().value);
  }
  return reply.then((json) => parseProfile(json, hourOf(time)));
}

const es = (t) => 6.112 * Math.exp((17.67 * t) / (t + 243.5)); // hPa

/** Wet bulb temperature (°C) from the psychrometric equation. */
export function wetBulb(t, td, p) {
  if (td >= t) return t;
  const e = es(td);
  let lo = td, hi = t;
  for (let i = 0; i < 40; i++) {
    const tw = (lo + hi) / 2;
    if (es(tw) - 0.00066 * (1 + 0.00115 * tw) * p * (t - tw) > e) hi = tw; else lo = tw;
  }
  return (lo + hi) / 2;
}

/** T, Td, Tw and relative humidity at height z (m MSL), or null outside the profile. */
export function atHeight(profile, z) {
  const L = profile.levels;
  if (z > L[L.length - 1].z) return null;
  let i = 1;
  while (i < L.length - 1 && L[i].z < z) i++;
  const a = L[i - 1], b = L[i];
  const f = Math.max(0, Math.min(1, (z - a.z) / (b.z - a.z)));
  const t = a.t + (b.t - a.t) * f, td = a.td + (b.td - a.td) * f;
  const p = a.p * (b.p / a.p) ** f;
  return { t, td, p, tw: wetBulb(t, td, p), rh: Math.min(100, (100 * es(td)) / es(t)) };
}

/** Highest height (m MSL) where the profile cools through `temp`; null if it never is warmer. */
export function levelOf(profile, temp, wet = false) {
  const val = (l) => (wet ? wetBulb(l.t, l.td, l.p) : l.t);
  const L = profile.levels;
  for (let i = L.length - 1; i > 0; i--) {
    const above = val(L[i]), below = val(L[i - 1]);
    if (below >= temp && above < temp) return L[i - 1].z + ((below - temp) / (below - above)) * (L[i].z - L[i - 1].z);
  }
  return null;
}

// Donavon (2010), 1 inch hail: melting level (ft AGL) -> required 50 dBZ height (ft).
// Table as reproduced in NWS Corpus Christi "Severe Weather Warning Techniques" (2019).
const DONAVON = [[6000, 17116], [6500, 17850], [7000, 18666], [7500, 19563], [8000, 20542], [8500, 21602],
  [9000, 22745], [9500, 23969], [10000, 25274], [10500, 26661], [11000, 28130], [11500, 29680],
  [12000, 31312], [12500, 33025], [13000, 34820], [13500, 36697], [14000, 38665], [14500, 40695], [15000, 42819]];

/** Required 50 dBZ height (ft) for 1" hail, or null if the melting level is outside the table. */
export function donavon(meltingFt) {
  if (meltingFt < DONAVON[0][0] || meltingFt > DONAVON[DONAVON.length - 1][0]) return null;
  let i = 1;
  while (DONAVON[i][0] < meltingFt) i++;
  const [x0, y0] = DONAVON[i - 1], [x1, y1] = DONAVON[i];
  return y0 + ((meltingFt - x0) / (x1 - x0)) * (y1 - y0);
}
