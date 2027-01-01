// Where the radar status comes from: the real-time chunk feed (live), or the
// status messages inside one archived volume.
import { newestVolume, volumeChunks, nextVolume } from '../data/chunks.js';
import { fetchObject } from '../data/s3.js';
import { readRpg } from '../decode/rpg.js';

const CATCH_UP = 3; // chunks behind the newest that are read when joining a volume

export const emptyReport = () => ({ status: [], performance: null, vcp: null, radial: null });

/** Keep the newest of everything, and every alarm message seen along the way. */
export function merge(report, got) {
  for (const s of got.status) {
    for (const a of s.alarms) {
      const same = (x) => x.time === s.time && x.code === a.code && x.cleared === a.cleared;
      if (!report.alarms.some(same)) report.alarms.push({ time: s.time, ...a });
    }
    if (!report.status || s.time >= report.status.time) report.status = s;
  }
  report.alarms.sort((a, b) => b.time - a.time);
  report.alarms.length = Math.min(report.alarms.length, 40);
  if (got.performance) report.performance = got.performance;
  if (got.vcp) report.vcp = got.vcp;
  if (got.prf) report.prf = got.prf;
  if (got.clutter) report.clutter = got.clutter;
  if (got.radial) report.radial = got.radial;
  if (got.last) report.last = got.last;
  return report;
}

export const newReport = () => ({ status: null, performance: null, vcp: null, radial: null, alarms: [] });

/** Follows one radar's feed. `poll()` reads what is new; `report` holds the result. */
export class LiveStatus {
  constructor(site, decode, feed = { newestVolume, volumeChunks, fetchObject }) {
    Object.assign(this, { site, decode, feed });
    this.report = newReport();
    this.since = Date.now(); // alarms are only known from when watching began
    this.cur = null; // { id, time, next }
    this.lastNew = 0;
  }

  async poll() {
    const { site, feed } = this;
    if (this.cur && Date.now() - this.lastNew > 8 * 60000) this.cur = null; // lost the place
    if (!this.cur) {
      const now = await feed.newestVolume(site);
      if (!now || Date.now() - now.time > 30 * 60000) throw new Error(`No real-time data from ${site} in the last 30 minutes`);
      this.cur = { id: now.id, time: now.time, next: 1 };
      this.lastNew = Date.now();
    }
    let chunks = await feed.volumeChunks(site, this.cur.id);
    const ended = chunks.some((c) => c.type === 'E' && c.num < this.cur.next);
    if (ended || Date.now() - this.lastNew > 25000) {
      const id = nextVolume(this.cur.id);
      const after = await feed.volumeChunks(site, id);
      if (after.length && after[0].time > this.cur.time) {
        this.cur = { id, time: after[0].time, next: 1 };
        chunks = after;
      }
    }
    if (this.report.volumeStart !== this.cur.time) delete this.report.last; // a new volume
    this.report.volumeStart = this.cur.time;
    let fresh = chunks.filter((c) => c.num >= this.cur.next);
    if (!fresh.length) return false;
    // joining mid-volume: the first chunk (status, VCP, performance) and the newest few
    if (this.cur.next === 1 && fresh.length > CATCH_UP + 1) fresh = [fresh[0], ...fresh.slice(-CATCH_UP)];
    for (const c of fresh) {
      merge(this.report, readRpg(await this.decode(await feed.fetchObject('chunks', c.key)), emptyReport()));
      this.cur.next = c.num + 1;
    }
    this.lastNew = Date.now();
    return true;
  }
}

/** The report of one whole volume file. */
export async function fileStatus(bytes, decode) {
  const got = readRpg(await decode(bytes), emptyReport());
  return { ...merge(newReport(), got), volumeStart: got.status[0]?.time };
}
