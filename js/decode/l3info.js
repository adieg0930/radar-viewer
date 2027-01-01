// Level III products read for what they say rather than drawn: the VAD wind
// profile (48, NVW), the melting layer (166, N0M) and the hour's rain array
// (170, DAA). Layouts from ICD 2620001.
import { bunzip2 } from './bzip2.js';
import { nexradDate } from './level2.js';

const PDB = 18; // the product description block follows the message header

function open(u8) {
  const head = String.fromCharCode(...u8.subarray(0, 80));
  const m = /(SDUS|NOUS|NXUS)\d\d [A-Z]{4} \d{6}[^\r]*\r\r\n[A-Z0-9 ]{4,6}\r\r\n/.exec(head);
  const buf = u8.subarray(m ? m.index + m[0].length : 0);
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  return {
    buf, dv, code: dv.getUint16(0),
    elev: dv.getInt16(PDB + 40) * 0.1,
    alt: dv.getInt16(PDB + 10), // radar height, ft above sea level
    time: nexradDate(dv.getUint16(PDB + 22), dv.getInt32(PDB + 24) * 1000),
  };
}

/** The wind profile's table: height (ft above sea level), direction, speed (kt), RMS (kt). */
export function parseVad(u8) {
  const { buf, dv, code, time, alt } = open(u8);
  if (code !== 48) throw new Error(`Not a VAD wind profile (product ${code})`);
  const levels = [];
  let p = dv.getUint32(PDB + 98) * 2; // tabular block
  if (p) {
    p += 8 + 18 + 102; // its header, then a second message header and description
    const pages = dv.getUint16(p + 2);
    p += 4;
    for (let n = 0; n < pages && p + 2 <= buf.length; n++) {
      for (let len = dv.getInt16(p); len !== -1 && p + 2 + len <= buf.length; len = dv.getInt16(p)) {
        const line = String.fromCharCode(...buf.subarray(p + 2, p + 2 + len));
        p += 2 + len;
        // ALT U V W DIR SPD RMS ...
        const m = /^\s*(\d{3})\s+(?:-?[\d.]+|NA)\s+(?:-?[\d.]+|NA)\s+(?:-?[\d.]+|NA)\s+(\d{3})\s+(\d{3})\s+([\d.]+|NA)/.exec(line);
        if (m) levels.push({ ft: +m[1] * 100, dir: +m[2], kt: +m[3], rms: m[4] === 'NA' ? null : +m[4] });
      }
      p += 2;
    }
  }
  levels.sort((a, b) => a.ft - b.ft);
  return { time, alt, levels };
}

/**
 * The wind profile's own time-height picture: wind barbs for the last several
 * volume scans (up to 11), placed by the product's time and height labels. A
 * barb's color number (1 to 5) is its RMS class. Heights are ft above sea level.
 */
export function parseVwp(u8) {
  const { buf, dv, code, time, alt } = open(u8);
  if (code !== 48) throw new Error(`Not a VAD wind profile (product ${code})`);
  const barbs = [], texts = [];
  let p = dv.getUint32(PDB + 90) * 2; // symbology block
  if (p) {
    const layers = dv.getUint16(p + 8);
    p += 10;
    for (let n = 0; n < layers && p + 6 <= buf.length; n++) {
      const end = Math.min(buf.length, p + 6 + dv.getUint32(p + 2));
      p += 6;
      while (p + 4 <= end) {
        const packet = dv.getUint16(p), bytes = dv.getUint16(p + 2), at = p + 4;
        if (packet === 4) {
          barbs.push({ rms: dv.getInt16(at), x: dv.getInt16(at + 2), y: dv.getInt16(at + 4), dir: dv.getInt16(at + 6), kt: dv.getInt16(at + 8) });
        } else if (packet === 8) {
          texts.push({ x: dv.getInt16(at + 2), y: dv.getInt16(at + 4), text: String.fromCharCode(...buf.subarray(at + 6, at + bytes)) });
        }
        p = at + bytes;
      }
      p = end;
    }
  }
  // times run along the bottom, heights (kft) down the left side
  const foot = Math.max(...texts.map((t) => t.y));
  const times = texts.filter((t) => t.y === foot && /^\d{4}$/.test(t.text)).sort((a, b) => a.x - b.x);
  const first = Math.min(...times.map((t) => t.x));
  const heights = texts.filter((t) => t.x < first && t.y < foot && /^ *\d{1,2}$/.test(t.text));
  const columns = times.map(({ x, text }) => {
    const day = new Date(time);
    let at = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), +text.slice(0, 2), +text.slice(2));
    if (at > time + 5 * 60000) at -= 86400000; // before midnight
    return { x, time: at, levels: [] };
  });
  for (const b of barbs) {
    const column = columns.findLast((c) => c.x <= b.x);
    let row = null;
    for (const h of heights) if (!row || Math.abs(h.y - b.y) < Math.abs(row.y - b.y)) row = h;
    if (column && row) column.levels.push({ ft: +row.text * 1000, dir: b.dir, kt: b.kt, rms: b.rms });
  }
  for (const c of columns) { delete c.x; c.levels.sort((a, b) => a.ft - b.ft); }
  return { time, alt, columns };
}

/** Whether the hour's rain array (170, DAA) holds any: its null-product flag is zero. */
export function parseAccum(u8) {
  const { dv, code, time } = open(u8);
  if (code !== 170) throw new Error(`Not an accumulation array (product ${code})`);
  return { time, accum: dv.getUint8(PDB + 41) === 0 };
}

/** Height (m above the radar) of the beam centre at a range, with standard refraction. */
export const beamHeight = (range, elevDeg) => range * Math.sin(elevDeg * Math.PI / 180) + range ** 2 / (2 * (4 / 3) * 6371000);

/**
 * The melting layer is drawn as four rings on the lowest tilt: where the beam's
 * top edge, centre (bottom), centre (top) and bottom edge cross it. The two
 * centre rings give its bottom and top.
 */
export function parseMelting(u8) {
  const opened = open(u8);
  const { code, elev, time, alt } = opened;
  let { buf, dv } = opened;
  if (code !== 166) throw new Error(`Not a melting layer product (${code})`);
  let p = dv.getUint32(PDB + 90) * 2;
  if (!p) return { time, alt, elev, rings: [] };
  if (buf[p] === 0x42 && buf[p + 1] === 0x5a) {
    buf = bunzip2(buf.subarray(p));
    dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
    p = 0;
  }
  const layers = dv.getUint16(p + 8);
  p += 10;
  const rings = [];
  for (let n = 0; n < layers && p + 6 <= buf.length; n++) {
    const end = p + 6 + dv.getUint32(p + 2);
    p += 6;
    while (p + 2 <= end && p + 2 <= buf.length) {
      const packet = dv.getUint16(p);
      if (packet === 0x0802) { p += 6; continue; } // colour of the next ring
      if (packet !== 0x0e03) break;
      const points = [[dv.getInt16(p + 4), dv.getInt16(p + 6)]];
      const bytes = dv.getUint16(p + 8);
      p += 10;
      for (let k = 0; k < bytes; k += 4) points.push([dv.getInt16(p + k), dv.getInt16(p + k + 2)]);
      p += bytes;
      const ranges = points.map(([i, j]) => Math.hypot(i, j) * 250).sort((a, b) => a - b); // quarter km
      rings.push(ranges[ranges.length >> 1]);
    }
    p = end;
  }
  rings.sort((a, b) => a - b);
  return { time, alt, elev, rings };
}

/** Bottom and top of the melting layer in metres above the radar, or null. */
export function meltingLayer({ rings, elev }) {
  if (rings.length !== 4) return null;
  return { bottom: beamHeight(rings[1], elev), top: beamHeight(rings[2], elev) };
}
