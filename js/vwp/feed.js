// The radar's VAD wind profiles (Level III NVW) for as many hours back as asked.
// One file carries the last several volume scans, so only every few are needed.
import { listL3, fetchObject, keyTime } from '../data/s3.js';
import { parseVwp, parseVad } from '../decode/l3info.js';

const DAY = 86400000;

export class VwpFeed {
  constructor({ list = (site, t) => listL3(site, 'NVW', t), get = (key) => fetchObject('l3', key) } = {}) {
    Object.assign(this, { list, get, files: new Map() });
  }

  async read(key) {
    if (!this.files.has(key)) {
      const bytes = await this.get(key);
      this.files.set(key, { ...parseVwp(bytes), table: parseVad(bytes).levels });
      if (this.files.size > 60) this.files.delete(this.files.keys().next().value);
    }
    return this.files.get(key);
  }

  /** The file of the volume scan at `time`, with its full wind table, or null. */
  async volume(site, time) {
    const minute = Math.floor(time / 60000);
    const near = (this.keys?.site === site ? this.keys.list : [])
      .filter((k) => keyTime(k) >= time - 120000 && keyTime(k) <= time + 900000).sort((a, b) => keyTime(a) - keyTime(b));
    for (const key of near.slice(0, 4)) {
      const file = await this.read(key);
      if (Math.floor(file.time / 60000) === minute) return file;
    }
    return null;
  }

  /**
   * {columns: oldest first, each {time, levels}, alt (radar ft MSL)} for the
   * `hours` up to `time`, or no columns when the radar made none then.
   */
  async load(site, time, hours) {
    const from = time - hours * 3600000;
    const keys = [];
    for (let t = from - 3600000; Math.floor(t / DAY) <= Math.floor(time / DAY); t += DAY) keys.push(...await this.list(site, t));
    this.keys = { site, list: keys };
    let rest = keys.filter((k) => keyTime(k) <= time + 60000).sort((a, b) => keyTime(a) - keyTime(b));
    const columns = new Map();
    let alt = null, oldest = Infinity;
    for (let n = 0; n < 24 && rest.length && oldest > from; n++) {
      const key = rest.at(-1);
      const file = await this.read(key);
      alt ??= file.alt;
      for (const c of file.columns) {
        if (c.time < from || c.time > time + 60000) continue;
        const minute = Math.floor(c.time / 60000);
        if (!columns.has(minute)) columns.set(minute, { time: c.time, levels: c.levels });
      }
      // the newest volume also has its full table: the RMS as a number
      const own = columns.get(Math.floor(file.time / 60000));
      if (own) {
        own.levels = own.levels.map((l) => {
          const row = file.table.find((r) => r.ft === l.ft && r.dir === l.dir && r.kt === l.kt);
          return row?.rms == null ? l : { ...l, rmsKt: row.rms };
        });
      }
      oldest = Math.min(oldest, ...file.columns.map((c) => c.time));
      // next: the newest file made about when this one's oldest volume was
      rest = rest.slice(0, -1).filter((k) => keyTime(k) <= oldest + 60000);
    }
    return { alt, columns: [...columns.values()].sort((a, b) => a.time - b.time) };
  }
}
