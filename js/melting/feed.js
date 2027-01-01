// The radar's own melting layer product (Level III code 166, "ML"): for one tilt, four rings
// showing where the beam passes through the melting layer.
import { bunzip2 } from '../decode/bzip2.js';
import { destination } from '../render/geo.js';
import { latest, listL3, fetchObject, keyTime } from '../data/s3.js';

// AWIPS mnemonic and elevation of each tilt that has one
const TILTS = [['N0M', 0.5], ['NAM', 0.9], ['N1M', 1.4], ['NBM', 1.8], ['N2M', 2.4], ['N3M', 3.3]];
export const MAX_AGE = 20 * 60000;

/** The product for a tilt, or null where the radar makes none (volume products, above 3.4°). */
export function meltingCode(elev) {
  if (!(elev > 0) || elev > 3.8) return null;
  return TILTS.reduce((a, b) => (Math.abs(b[1] - elev) < Math.abs(a[1] - elev) ? b : a))[0];
}

/**
 * Rings are numbered from the outside in, as the product colors them:
 * 1 beam bottom leaves the layer, 2 beam center leaves, 3 beam center enters, 4 beam top enters.
 * Returns { lat, lon, time, elev, rings: [{ level, points: [[lon, lat]] }] }.
 */
export function parseMelting(u8) {
  const head = String.fromCharCode(...u8.subarray(0, 80));
  const m = /(SDUS|NOUS|NXUS)\d\d [A-Z]{4} \d{6}[^\r]*\r\r\n[A-Z0-9 ]{4,6}\r\r\n/.exec(head);
  const buf = u8.subarray(m ? m.index + m[0].length : 0);
  let dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  if (dv.getUint16(0) !== 166) throw new Error(`Not a melting layer product (code ${dv.getUint16(0)})`);
  const pdb = 18;
  const lat = dv.getInt32(pdb + 2) / 1000, lon = dv.getInt32(pdb + 6) / 1000;
  const time = (dv.getUint16(pdb + 22) - 1) * 86400000 + dv.getInt32(pdb + 24) * 1000;
  const elev = dv.getInt16(pdb + 40) / 10;
  const out = { lat, lon, time, elev, rings: [] };
  const symOff = dv.getUint32(pdb + 90) * 2;
  if (!symOff) return out;
  let sym = buf.subarray(symOff);
  if (sym[0] === 0x42 && sym[1] === 0x5a) sym = bunzip2(sym);
  dv = new DataView(sym.buffer, sym.byteOffset, sym.byteLength);

  // positions are quarter kilometres east and north of the radar
  const at = (p) => {
    const x = dv.getInt16(p) / 4, y = dv.getInt16(p + 2) / 4;
    const [la, lo] = destination(lat, lon, (Math.atan2(x, y) * 180) / Math.PI, Math.hypot(x, y) * 1000);
    return [lo, la];
  };
  // block header: -1, id, length, layer count; each layer: -1, length, packets
  const layers = dv.getUint16(8);
  let p = 10;
  for (let l = 0; l < layers; l++) {
    const end = p + 6 + dv.getUint32(p + 2);
    p += 6;
    let level = 0;
    while (p + 4 <= end) {
      const code = dv.getUint16(p);
      if (code === 0x0802) { level = dv.getUint16(p + 4); p += 6; continue; }
      if (code === 0x0e03) {
        const points = [at(p + 4)];
        const bytes = dv.getUint16(p + 8);
        for (let q = p + 10; q < p + 10 + bytes; q += 4) points.push(at(q));
        out.rings.push({ level, points });
        p += 10 + bytes;
        continue;
      }
      p += 4 + dv.getUint16(p + 2); // any other packet states its own length
    }
    p = end;
  }
  return out;
}

/**
 * Keeps the rings for what is on screen. want() answers at once with what is on hand and
 * calls onChange when something newer has arrived.
 */
export class MeltingFeed {
  constructor({ onChange = () => {}, list = listL3, get = fetchObject, now = () => Date.now() } = {}) {
    Object.assign(this, { onChange, list, get, now });
    this.asked = new Map(); // site|tilt|minute -> { data, note, until }
    this.files = new Map(); // key -> parsed product
    this.shown = new Map(); // site|tilt -> newest data, shown while the next is being read
  }

  /** { data, note } for a radar, elevation and volume time. */
  want(site, elev, time) {
    const code = meltingCode(elev);
    if (!code) return { data: null, note: 'none for this tilt' };
    const place = `${site}|${code}`, id = `${place}|${Math.floor(time / 60000)}`;
    let entry = this.asked.get(id);
    if (!entry || (entry.until && this.now() > entry.until)) {
      entry = { data: entry?.data ?? null, note: 'loading…', until: 0 };
      this.asked.set(id, entry);
      if (this.asked.size > 200) this.asked.delete(this.asked.keys().next().value);
      this.load(entry, place, site, code, time);
    }
    const data = entry.data ?? this.shown.get(place);
    const near = data && data.rings.length && Math.abs(time - data.time) <= MAX_AGE ? data : null;
    return { data: near, note: near ? '' : entry.note };
  }

  async load(entry, place, site, code, time) {
    try {
      const [key] = await latest((t) => this.list(site, code, t), time + 60000, 1);
      if (!key || time - keyTime(key) > MAX_AGE) {
        Object.assign(entry, { data: null, note: 'no file near this time', until: this.now() + 60000 });
      } else {
        let data = this.files.get(key);
        if (!data) {
          data = parseMelting(await this.get('l3', key));
          this.files.set(key, data);
          if (this.files.size > 40) this.files.delete(this.files.keys().next().value);
        }
        // an older volume's rings may only mean this one's are not out yet, so look again
        Object.assign(entry, { data, note: data.rings.length ? '' : 'nothing in the product', until: time - data.time > 120000 ? this.now() + 60000 : 0 });
        this.shown.set(place, data);
      }
    } catch {
      Object.assign(entry, { note: 'unavailable', until: this.now() + 20000 });
    }
    this.onChange();
  }
}
