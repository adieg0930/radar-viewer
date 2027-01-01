// A CWA and the country around it: which METAR stations fall in, and the box
// to ask the service for.
import { covers } from '../warn/feed.js';

export const BUFFER_KM = 160.934; // 100 miles; the viewer passes the distance chosen

const LAT_KM = 111.2;

/** True inside the area or within `km` of its outline. `area` is {rings, box}. */
export function within(area, lon, lat, km = BUFFER_KM) {
  const kx = LAT_KM * Math.max(0.1, Math.cos(lat * Math.PI / 180));
  const [w, s, e, n] = area.box;
  if (lon < w - km / kx || lon > e + km / kx || lat < s - km / LAT_KM || lat > n + km / LAT_KM) return false;
  if (covers(area, lon, lat)) return true;
  for (const ring of area.rings) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      // the edge as km from the point, and how near it comes
      const ax = (ring[j][0] - lon) * kx, ay = (ring[j][1] - lat) * LAT_KM;
      const dx = (ring[i][0] - lon) * kx - ax, dy = (ring[i][1] - lat) * LAT_KM - ay;
      const t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / (dx * dx + dy * dy || 1)));
      if (Math.hypot(ax + t * dx, ay + t * dy) <= km) return true;
    }
  }
  return false;
}

/** [west, south, east, north] of the area and its buffer. */
export function bufferedBox({ box: [w, s, e, n] }, km = BUFFER_KM) {
  const dy = km / LAT_KM, far = Math.min(85, Math.max(Math.abs(s), Math.abs(n)) + dy);
  const dx = km / (LAT_KM * Math.cos(far * Math.PI / 180));
  return [w - dx, s - dy, e + dx, n + dy];
}
