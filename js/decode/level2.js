// NEXRAD Level II (Archive II, message type 31) parser.
import { bunzip2 } from './bzip2.js';

const str = (u8, o, n) => String.fromCharCode(...u8.subarray(o, o + n));
export const nexradDate = (days, ms) => (days - 1) * 86400000 + ms;

/** Split a volume file into its (usually bzip2 compressed) LDM records. */
export function splitRecords(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const magic = str(u8, 0, 4);
  let header = null, pos = 0;
  if (magic === 'AR2V' || magic === 'ARCH') {
    header = { date: nexradDate(dv.getUint32(12), dv.getUint32(16)), icao: str(u8, 20, 4) };
    pos = 24;
  }
  const records = [];
  // Uncompressed volume
  if (u8.length > pos + 6 && !(u8[pos + 4] === 0x42 && u8[pos + 5] === 0x5a)) {
    records.push({ data: u8.subarray(pos), compressed: false });
    return { header, records };
  }
  while (pos + 4 <= u8.length) {
    const size = Math.abs(dv.getInt32(pos)); pos += 4;
    if (!size || pos + size > u8.length) break;
    records.push({ data: u8.subarray(pos, pos + size), compressed: u8[pos] === 0x42 && u8[pos + 1] === 0x5a });
    pos += size;
  }
  return { header, records };
}

const MOMENTS = { REF: 'REF', VEL: 'VEL', 'SW ': 'SW', ZDR: 'ZDR', PHI: 'PHI', RHO: 'RHO' };

export class Level2Volume {
  constructor(header) {
    this.icao = header?.icao || '';
    this.time = header?.date || 0;
    this.sweeps = [];
    this.site = null;
    this.vcp = 0;
    this._cur = null;
  }

  addRecord(u8) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let pos = 0;
    while (pos + 28 <= u8.length) {
      const size = dv.getUint16(pos + 12);
      const type = u8[pos + 15];
      if (type === 31 && size) {
        this._msg31(u8, dv, pos + 28);
        pos += 12 + size * 2;
      } else {
        pos += 2432;
      }
    }
  }

  _msg31(u8, dv, s) {
    if (s + 32 > u8.length) return;
    const ms = dv.getUint32(s + 4), day = dv.getUint16(s + 8);
    const az = dv.getFloat32(s + 12);
    const status = u8[s + 21], elNum = u8[s + 22];
    const elev = dv.getFloat32(s + 24);
    const nBlocks = dv.getUint16(s + 30);
    let sw = this._cur;
    if (!sw || sw.elNum !== elNum || status === 0 || status === 3 || status === 5) {
      if (sw) sw.done = true;
      sw = this._cur = { elNum, radials: [], time: nexradDate(day, ms), nyquist: 0 };
      this.sweeps.push(sw);
    }
    const rad = { az, elev, nyquist: 0, moments: {} };
    for (let i = 0; i < nBlocks && i < 10; i++) {
      const b = s + dv.getUint32(s + 32 + 4 * i);
      if (b <= s || b + 28 > u8.length) continue;
      const kind = str(u8, b, 1), name = str(u8, b + 1, 3);
      if (kind === 'R' && name === 'VOL') {
        if (!this.site) {
          this.site = { lat: dv.getFloat32(b + 8), lon: dv.getFloat32(b + 12),
            alt: dv.getInt16(b + 16) + dv.getUint16(b + 18) };
          this.vcp = dv.getUint16(b + 40);
        }
      } else if (kind === 'R' && name === 'RAD') {
        rad.nyquist = dv.getInt16(b + 16) * 0.01;
      } else if (kind === 'D' && MOMENTS[name]) {
        const ngates = dv.getUint16(b + 8);
        const wordSize = u8[b + 19];
        const nbytes = ngates * (wordSize >> 3);
        if (b + 28 + nbytes > u8.length) continue;
        let raw;
        if (wordSize === 16) {
          raw = new Uint16Array(ngates);
          for (let g = 0; g < ngates; g++) raw[g] = dv.getUint16(b + 28 + 2 * g);
        } else {
          raw = u8.slice(b + 28, b + 28 + ngates);
        }
        rad.moments[MOMENTS[name]] = {
          raw, ngates, first: dv.getInt16(b + 10), size: dv.getInt16(b + 12),
          scale: dv.getFloat32(b + 20), offset: dv.getFloat32(b + 24),
        };
      }
    }
    sw.radials.push(rad);
    if (status === 2 || status === 4) sw.done = true; // end of elevation / volume
  }

  /** Sort out per-sweep metadata once all records are in. */
  finish() {
    this._cur = null;
    this.sweeps = this.sweeps.filter((s) => s.radials.length > 30);
    this.sweeps.forEach(describeSweep);
    this.tilts = groupTilts(this.sweeps);
    this.finished = true;
    return this;
  }
}

function describeSweep(s) {
  const e = s.radials.map((r) => r.elev).sort((a, b) => a - b);
  s.elev = e[e.length >> 1];
  s.nyquist = s.radials[s.radials.length >> 1].nyquist;
  s.moments = [...new Set(s.radials.flatMap((r) => Object.keys(r.moments)))];
}

/** Group sweeps into tilts (angles within 0.15 deg are the same tilt). */
function groupTilts(sweeps) {
  const tilts = [];
  for (const s of [...sweeps].sort((a, b) => a.elev - b.elev)) {
    let t = tilts[tilts.length - 1];
    if (!t || s.elev - t.max > 0.15) tilts.push(t = { sweeps: [], min: s.elev, max: s.elev });
    t.sweeps.push(s); t.max = s.elev;
  }
  for (const t of tilts) {
    t.angle = Math.round(((t.min + t.max) / 2) * 10) / 10;
    t.sweeps.sort((a, b) => a.time - b.time);
  }
  return tilts;
}

/**
 * Newest data for every tilt out of several scans (oldest first), which may still
 * be arriving. A sweep is replaced once another scan has a later one of the same
 * kind (surveillance, Doppler...) at that angle; repeats within one scan are kept.
 * Returns {volume, used: the parts that contributed}.
 */
export function composeVolume(parts) {
  const kind = (s) => [...s.moments].sort().join();
  const all = [];
  parts.forEach((part, order) => {
    for (const s of part.sweeps) {
      if (!part.finished && (!s.done || s.radials.length <= 30)) continue;
      if (s.elev === undefined) describeSweep(s);
      all.push({ s, part, order, kind: kind(s) });
    }
  });
  const beats = (a, b) => a.part !== b.part && a.kind === b.kind && Math.abs(a.s.elev - b.s.elev) <= 0.2
    && (a.s.time > b.s.time || (a.s.time === b.s.time && a.order > b.order));
  const kept = all.filter((x) => !all.some((y) => beats(y, x)));
  const out = kept.map((x) => x.s);
  const used = [...new Set(kept.map((x) => x.part))].reverse();
  const newest = out.reduce((a, b) => (!a || b.time > a.time ? b : a), null);
  const from = used[0] ?? parts[parts.length - 1];
  const volume = Object.assign(new Level2Volume(), {
    icao: from?.icao || '', site: parts.map((p) => p.site).filter(Boolean).pop() ?? null, vcp: from?.vcp ?? 0,
    time: newest?.time ?? 0, sweeps: out, tilts: groupTilts(out), finished: true,
  });
  return { volume, used };
}

export function parseLevel2(u8, decompress = bunzip2) {
  const { header, records } = splitRecords(u8);
  const vol = new Level2Volume(header);
  for (const r of records) vol.addRecord(r.compressed ? decompress(r.data) : r.data);
  return vol.finish();
}
