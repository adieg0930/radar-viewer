// Text parts of the Level III storm products the SCAN tables are built from:
// NCR (37) carries the combined storm cell attribute table in its graphic block,
// NMD (141) lists the mesocyclone detections in its tabular block.
import { bunzip2 } from '../decode/bzip2.js';

const latin = (u8) => String.fromCharCode(...u8);

/** Header fields plus the graphic and tabular text of a storm product. */
export function readProduct(u8) {
  const m = /(SDUS|NOUS|NXUS)\d\d [A-Z]{4} \d{6}[^\r]*\r\r\n[A-Z0-9 ]{4,6}\r\r\n/.exec(latin(u8.subarray(0, 80)));
  let buf = u8.subarray(m ? m.index + m[0].length : 0);
  // everything after the description block may be bzip2 compressed
  if (buf[120] === 0x42 && buf[121] === 0x5a) {
    const body = bunzip2(buf.subarray(120));
    const whole = new Uint8Array(120 + body.length);
    whole.set(buf.subarray(0, 120)); whole.set(body, 120);
    buf = whole;
  }
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const pdb = 18;
  const product = {
    code: dv.getUint16(0),
    lat: dv.getInt32(pdb + 2) / 1000,
    lon: dv.getInt32(pdb + 6) / 1000,
    alt: dv.getInt16(pdb + 10) * 0.3048,
    vcp: dv.getInt16(pdb + 16),
    time: (dv.getUint16(pdb + 22) - 1) * 86400000 + dv.getInt32(pdb + 24) * 1000,
    graphic: [], // lines of text, page after page
    tabular: [],
  };
  const gra = dv.getUint32(pdb + 94) * 2, tab = dv.getUint32(pdb + 98) * 2;
  if (gra) product.graphic = graphicText(buf, dv, gra);
  if (tab) product.tabular = tabularText(buf, dv, tab);
  return product;
}

// graphic alphanumeric block: divider, id, length(4), pages, then each page's packets
function graphicText(buf, dv, start) {
  const lines = [];
  let p = start + 8;
  const pages = dv.getUint16(p); p += 2;
  for (let k = 0; k < pages && p + 4 <= buf.length; k++) {
    const end = p + 4 + dv.getUint16(p + 2);
    p += 4;
    while (p + 4 <= end && p + 4 <= buf.length) {
      const packet = dv.getUint16(p), len = dv.getUint16(p + 2);
      // packet 8 is colored text: color, i, j, characters
      if (packet === 8) lines.push(latin(buf.subarray(p + 10, p + 4 + len)));
      p += 4 + len;
    }
    p = end;
  }
  return lines;
}

// tabular block: divider, id, length(4), a second header and description block
// (8 + 102 + 10 bytes), then pages of length-prefixed lines ending in 0xFFFF
function tabularText(buf, dv, start) {
  const lines = [];
  let p = start + 8 + 120;
  if (p + 4 > buf.length || dv.getUint16(p) !== 0xffff) return lines;
  const pages = dv.getUint16(p + 2);
  p += 4;
  for (let k = 0; k < pages; k++) {
    while (p + 2 <= buf.length && dv.getUint16(p) !== 0xffff) {
      const len = dv.getUint16(p);
      lines.push(latin(buf.subarray(p + 2, p + 2 + len)));
      p += 2 + len;
    }
    p += 2;
  }
  return lines;
}

// "<11", ">18.1", "NONE", "UNKNOWN" -> number or null
const num = (s) => {
  const v = parseFloat(String(s).replace(/^[<>\s]+/, ''));
  return Number.isFinite(v) ? v : null;
};

// the table is fixed width: slice by column, as the values can run together
const CELL_ROW = /^\s{2,}([A-Z]\d)\s+(\d+)\/\s*(\d+)\s+(TVS|ETVS|NONE|UNKNOWN)?\s*(NONE|UNKNOWN|\d+)\s+(.*)$/;

/** Rows of the combined attribute table, in the order the radar ranked them. */
export function parseCells(product) {
  const cells = [];
  for (const line of product.graphic) {
    const m = CELL_ROW.exec(line);
    if (!m) continue;
    const [, id, az, ran, tvs, mda, rest] = m;
    // POSH/POH/SIZE  VIL DBZM  HT  TOP  DIR/SPD
    const r = /^(?:(UNKNOWN)|\s*(\d+)\/\s*(\d+)\/\s*([<>]?\s*[\d.]+))\s+(\S+)\s+(\d+)\s+([<>]?\s*[\d.]+)\s+([<>]?\s*[\d.]+)\s*(.*)$/.exec(rest);
    if (!r) continue;
    const [, , posh, poh, size, vil, dbz, ht, top, motion] = r;
    const mv = /(\d+)\/\s*(\d+)/.exec(motion);
    cells.push({
      ident: id, azm: +az, rng: +ran,
      tvs: tvs ?? 'NONE',
      mdaSR: num(mda),
      posh: num(posh), poh: num(poh), hSize: num(size),
      vil: num(vil), dbz: num(dbz), dbzHt: num(ht), top: num(top),
      dir: mv ? +mv[1] : null, spd: mv ? +mv[2] : null,
    });
  }
  return cells;
}

/** Rows of the mesocyclone detection table. */
export function parseMesos(product) {
  const mesos = [];
  for (const line of product.tabular) {
    // columns: CIRC AZ/RAN SR STM RV DV BASE DEPTH STMREL% RV KFT TVS [DIR/SPD] MSI
    const t = line.replace(/([<>])\s+/g, '$1').replace(/\/\s+/g, '/').trim().split(/\s+/);
    if (t.length < 13 || !/^\d+$/.test(t[0]) || !/^\d+\/\d+$/.test(t[1])) continue;
    const [azm, rng] = t[1].split('/').map(Number);
    // the strength rank can carry a low-topped (L) or shallow (M) suffix
    const sr = /^(\d+)([A-Z]?)$/.exec(t[2]);
    const mv = t.length > 13 ? /^(\d+)\/(\d+)$/.exec(t[12]) : null;
    mesos.push({
      ident: t[0], azm, rng,
      mdaSR: sr ? +sr[1] : null, srSuffix: sr?.[2] ?? '',
      strmID: t[3],
      llVr: num(t[4]), llgtg: num(t[5]), base: num(t[6]), depth: num(t[7]), relDep: num(t[8]),
      maxVr: num(t[10]), htMxVr: num(t[9]),
      tvs: t[11],
      dir: mv ? +mv[1] : null, spd: mv ? +mv[2] : null,
      msi: num(t[t.length - 1]),
    });
  }
  return mesos;
}
