// The surface wind for the bottom of a radar's wind profile: the nearest METAR
// station with a usable wind. The radar cannot see that low.
import { networksFor, metarUrl, parseCsv, latestAt } from '../obs/metar.js';

export const REACH = 50; // km from the radar
const HOUR = 3600000;

export const kmBetween = (a, b) => Math.hypot((a.lat - b.lat) * 111.2, (a.lon - b.lon) * 111.2 * Math.cos(a.lat * Math.PI / 180));

/** The nearest station's latest wind as of `time`, or null. Variable directions are passed over. */
export function nearestWind(obs, site, time) {
  let best = null;
  for (const o of latestAt(obs, time)) {
    const calm = o.spd === 0;
    if (o.spd === null || (!calm && o.dir === null)) continue;
    const km = kmBetween(site, o);
    if (km <= REACH && (!best || km < best.km)) best = { id: o.id, km, time: o.time, dir: calm ? 0 : o.dir, kt: o.spd };
  }
  return best;
}

export class SurfaceWind {
  constructor({ request = (url) => fetch(url), now = () => Date.now() } = {}) {
    Object.assign(this, { request, now, kept: new Map() });
  }

  /** {id, km, time, dir, kt} or null when no station has one; throws when the service fails. */
  async get(site, time) {
    const hour = Math.floor(time / HOUR) * HOUR;
    const key = `${site.id} ${hour}`;
    let have = this.kept.get(key);
    // an hour that was still filling up is asked for again after five minutes
    const again = have && (have.failed ? this.now() - have.failed >= 60000
      : have.at < hour + HOUR + 600000 && this.now() - have.at >= 300000);
    if (!have || again) {
      const dy = REACH / 111.2, dx = dy / Math.cos(site.lat * Math.PI / 180);
      const nets = networksFor([site.lon - dx, site.lat - dy, site.lon + dx, site.lat + dy]);
      have = { at: this.now(), failed: 0 };
      have.obs = (async () => {
        const res = await this.request(metarUrl(nets, hour - 80 * 60000, hour + HOUR + 600000));
        if (!res.ok) throw new Error(`METAR service error ${res.status}`);
        return parseCsv(await res.text());
      })();
      this.kept.set(key, have);
      if (this.kept.size > 24) this.kept.delete(this.kept.keys().next().value);
    }
    try {
      return nearestWind(await have.obs, site, time);
    } catch (e) {
      have.failed ||= this.now(); // asked again after a minute
      throw e;
    }
  }
}
