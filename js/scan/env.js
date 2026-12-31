// Model values at storm cell locations (CAPE, 0-3 km helicity, freezing level,
// 700 mb wind) from Open-Meteo, several points to a request.
import { helicity } from './tables.js';
import { limit, meteoJson, refused } from '../env/meteo.js';

// the free service counts every variable toward its daily limit, so only what SRH needs
const LEVELS = [1000, 950, 925, 900, 850, 800, 700, 600, 500, 450, 400];
const STEP = 0.1; // degrees (about 11 km); cells closer than this share a model point
const snap = (v) => (Math.round(v / STEP) * STEP).toFixed(2);

export function envUrl(points, day, now = Date.now()) {
  const vars = ['cape', 'freezing_level_height', 'wind_speed_10m', 'wind_direction_10m',
    ...LEVELS.flatMap((p) => [`wind_speed_${p}hPa`, `wind_direction_${p}hPa`, `geopotential_height_${p}hPa`])].join(',');
  const old = now - Date.parse(day) > 4 * 86400000;
  const after = new Date(Date.parse(day) + 86400000).toISOString().slice(0, 10); // for times after 23Z
  const base = old ? 'https://historical-forecast-api.open-meteo.com/v1/forecast' : 'https://api.open-meteo.com/v1/gfs';
  return `${base}?latitude=${points.map((p) => p[0]).join(',')}&longitude=${points.map((p) => p[1]).join(',')}`
    + `&start_date=${day}&end_date=${after}&timeformat=unixtime&wind_speed_unit=ms&hourly=${vars}`;
}

/**
 * Values at `time` from one location of an Open-Meteo reply, blended between
 * the hourly values either side so they change from one volume scan to the next.
 */
export function envAt(json, time) {
  const h = json.hourly;
  if (!h?.time?.length) return null;
  let k = 0;
  h.time.forEach((t, i) => { if (t * 1000 <= time) k = i; });
  const next = Math.min(k + 1, h.time.length - 1);
  const span = (h.time[next] - h.time[k]) * 1000;
  const f = span ? Math.max(0, Math.min(1, (time - h.time[k] * 1000) / span)) : 0;
  const a = hourValues(json, k), b = hourValues(json, next);
  return Object.fromEntries(Object.keys(a).map((key) => [key,
    a[key] === null || b[key] === null ? (f < 0.5 ? a : b)[key] : a[key] + (b[key] - a[key]) * f]));
}

function hourValues(json, k) {
  const h = json.hourly;
  const ground = json.elevation ?? 0;
  const wind = (speed, dir, z) => {
    if (speed == null || dir == null || z == null) return null;
    const a = (dir * Math.PI) / 180;
    return { z, u: -speed * Math.sin(a), v: -speed * Math.cos(a) };
  };
  const levels = [wind(h.wind_speed_10m?.[k], h.wind_direction_10m?.[k], 10)];
  for (const p of LEVELS) {
    const z = h[`geopotential_height_${p}hPa`]?.[k];
    if (z == null || z - ground <= 50) continue; // below ground
    levels.push(wind(h[`wind_speed_${p}hPa`]?.[k], h[`wind_direction_${p}hPa`]?.[k], z - ground));
  }
  const profile = levels.filter(Boolean).sort((a, b) => a.z - b.z);
  const w700 = h.wind_speed_700hPa?.[k];
  return {
    cape: h.cape?.[k] ?? null,
    sreh: helicity(profile),
    frz: h.freezing_level_height?.[k] ?? null, // m
    spd700: w700 == null ? null : w700 * 1.943844, // kt
  };
}

export class ModelPoints {
  constructor(request = (url) => fetch(url), gate = limit) {
    this.request = request;
    this.gate = gate;
    this.cache = new Map(); // "lat,lon,day" -> Promise<location json>
  }

  get blockedUntil() { return this.gate.until; }

  /**
   * Environment for each {lat, lon}; null where the service has nothing.
   * `near` (degrees) accepts a point already asked for that close by.
   */
  async at(places, time, near = 0) {
    const day = new Date(time).toISOString().slice(0, 10);
    const ids = places.map((p) => this.id(p, day, near));
    const missing = [...new Set(ids.filter((k) => !this.cache.has(k)))];
    if (missing.length && Date.now() < this.gate.until) throw refused(this.gate.until);
    for (let i = 0; i < missing.length; i += 40) this.fetch(missing.slice(i, i + 40), day);
    return Promise.all(ids.map((k) => this.cache.get(k).then((j) => envAt(j, time))));
  }

  id(place, day, near) {
    const exact = `${snap(place.lat)},${snap(place.lon)},${day}`;
    if (!near || this.cache.has(exact)) return exact;
    let best = exact, least = near;
    for (const key of this.cache.keys()) {
      const [lat, lon, d] = key.split(',');
      const off = Math.max(Math.abs(lat - place.lat), Math.abs(lon - place.lon));
      if (d === day && off <= least) { best = key; least = off; }
    }
    return best;
  }

  fetch(ids, day) {
    const reply = meteoJson(envUrl(ids.map((k) => k.split(',')), day), this.request, this.gate)
      .then((j) => (Array.isArray(j) ? j : [j]));
    ids.forEach((k, i) => {
      const one = reply.then((list) => list[i] ?? {});
      this.cache.set(k, one);
      one.catch(() => setTimeout(() => this.cache.delete(k), 60000)); // back off, then retry
    });
    // forecasts get updated; look again after an hour
    setTimeout(() => ids.forEach((k) => this.cache.delete(k)), 3600000)?.unref?.();
  }
}
