// Web Mercator (world units 0..1) and spherical geometry helpers.
export const R_EARTH = 6371000;
export const RE43 = (R_EARTH * 4) / 3;
const D = Math.PI / 180;

export const mercX = (lon) => (lon + 180) / 360;
export const mercY = (lat) => 0.5 - Math.asinh(Math.tan(lat * D)) / (2 * Math.PI);
export const invX = (x) => x * 360 - 180;
export const invY = (y) => Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) / D;

/** Ground distance (m) and azimuth (deg) from point 1 to point 2. */
export function inverse(lat1, lon1, lat2, lon2) {
  const p1 = lat1 * D, p2 = lat2 * D, dl = (lon2 - lon1) * D, dp = p2 - p1;
  const a = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  const s = 2 * R_EARTH * Math.asin(Math.sqrt(a));
  const az = Math.atan2(Math.sin(dl) * Math.cos(p2),
    Math.sin(dp) + 2 * Math.sin(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2) / D;
  return { s, az: (az + 360) % 360 };
}

export function destination(lat, lon, az, s) {
  const p = lat * D, t = az * D, d = s / R_EARTH;
  const p2 = Math.asin(Math.sin(p) * Math.cos(d) + Math.cos(p) * Math.sin(d) * Math.cos(t));
  const l2 = lon * D + Math.atan2(Math.sin(t) * Math.sin(d) * Math.cos(p), Math.cos(d) - Math.sin(p) * Math.sin(p2));
  return [p2 / D, l2 / D];
}

/** Ground distance -> slant range along a beam at elevation `el` (4/3 earth). */
export const slantRange = (s, el) => (RE43 * Math.sin(s / RE43)) / Math.cos(el * D + s / RE43);
/** The ground distance under a gate of a 0° beam. */
export const groundRange0 = (r) => RE43 * Math.atan(r / RE43);
