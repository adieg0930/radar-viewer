// Rapid scan: follow the chunk feed and hand each finished tilt to the engine.
import { fetchObject } from './s3.js';
import { newestVolume, volumeChunks, nextVolume, prevVolume } from './chunks.js';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const BATCH = 12; // chunks fed at a time while catching up, so tilts appear as they load

export class RapidScan {
  /**
   * engine: worker rpc. decode(bytes) -> {header, records} with records decompressed.
   * onUpdate(): a new tilt is in `summary`. onError(message | '').
   */
  constructor({ engine, decode, onUpdate, onError, pollMs = 3000 }) {
    Object.assign(this, { engine, decode, onUpdate, onError, pollMs });
    this.token = 0;
    this.stop();
  }

  stop() {
    this.token++;
    this.site = null;
    this.key = null;
    this.summary = null;
    this.scanTime = 0; // start of the scan being received
  }

  /** baseKey: a finished volume already loaded, which fills the tilts not yet rescanned. */
  start(site, baseKey, baseTime, loadBase) {
    if (this.site === site) return;
    this.stop();
    this.site = site;
    this.key = `rapid:${site}`;
    this._run(this.token, site, baseKey, baseTime, loadBase);
  }

  async _run(token, site, baseKey, baseTime, loadBase) {
    const key = this.key;
    const alive = () => token === this.token;
    let started = false, cur = null, have = baseTime, lastNew = 0, failures = 0, failed = false;
    while (alive()) {
      try {
        if (document.hidden) { await sleep(this.pollMs); continue; }
        if (!started) {
          let r = await this.engine({ type: 'liveStart', args: { key, baseKey } });
          if (baseKey && !r.hasBase) {
            await loadBase(baseKey);
            if (!alive()) return;
            await this.engine({ type: 'liveStart', args: { key, baseKey } });
          }
          started = true;
        }
        if (cur && Date.now() - lastNew > 8 * 60000) cur = null; // fell behind: find the newest again
        if (!cur) {
          const now = await newestVolume(site);
          if (!alive()) return;
          if (!now || Date.now() - now.time > 30 * 60000) throw new Error(`No real-time data from ${site} in the last 30 minutes`);
          // the scan before this one, if the finished volume we hold is older
          const id = prevVolume(now.id);
          const prev = await volumeChunks(site, id);
          if (prev.length && prev[0].time < now.time && prev[0].time > have + 30000) {
            await this._feed(token, `${id}:${prev[0].time}`, prev);
          }
          cur = { id: now.id, time: now.time, next: 1, gaps: 0 };
          lastNew = Date.now();
        }
        if (!alive()) return;

        const chunks = await volumeChunks(site, cur.id);
        if (!alive()) return;
        if (chunks.length && chunks[0].time > cur.time) Object.assign(cur, { time: chunks[0].time, next: 1 });
        const ready = [];
        let next = cur.next;
        for (const c of chunks) {
          if (c.num < next) continue;
          // wait a few polls for a missing chunk, then go on without it
          if (c.num > next && ++cur.gaps <= 4) break;
          ready.push(c);
          next = c.num + 1;
        }
        if (ready.length) {
          this.scanTime = cur.time;
          await this._feed(token, `${cur.id}:${cur.time}`, ready);
          Object.assign(cur, { next, gaps: 0 });
          have = cur.time;
          lastNew = Date.now();
        }
        if (failed && alive()) { failed = false; this.onError(''); }
        failures = 0;

        const ended = chunks.some((c) => c.type === 'E' && c.num < cur.next);
        if (ended || Date.now() - lastNew > 25000) {
          const id = nextVolume(cur.id);
          const after = await volumeChunks(site, id);
          if (after.length && after[0].time > cur.time) {
            cur = { id, time: after[0].time, next: 1, gaps: 0 };
            continue;
          }
        }
        await sleep(this.pollMs);
      } catch (e) {
        if (!alive()) return;
        failed = true;
        this.onError(`Rapid scan: ${e.message}`);
        await sleep(Math.min(60000, this.pollMs * 2 ** failures++));
      }
    }
  }

  async _feed(token, part, chunks) {
    for (let i = 0; i < chunks.length && token === this.token; i += BATCH) {
      const files = await Promise.all(chunks.slice(i, i + BATCH).map((c) => fetchObject('chunks', c.key)));
      const decoded = await Promise.all(files.map((f) => this.decode(f)));
      if (token !== this.token) return;
      const header = decoded.find((d) => d.header)?.header ?? null;
      const records = decoded.flatMap((d) => d.records);
      const summary = await this.engine({ type: 'liveAdd', args: { key: this.key, part, header, records } },
        records.map((r) => r.buffer));
      if (token !== this.token) return;
      if (summary) { this.summary = summary; this.onUpdate(); }
    }
  }
}
