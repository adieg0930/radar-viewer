// NEXRAD Level III (NIDS) radial product parser.
import { bunzip2 } from './bzip2.js';
import { MISSING, RF } from '../products/field.js';

// product code -> [kind, gate size km, value mapper]
const P = {
  19: ['REF', 1, 'legacy'], 27: ['VEL', 1, 'legacy'], 56: ['SRM', 1, 'legacy'],
  94: ['REF', 1, 'digital'], 99: ['VEL', 0.25, 'digital'],
  153: ['REF', 0.25, 'digital'], 154: ['VEL', 0.25, 'digital'], 155: ['SW', 0.25, 'sw'],
  159: ['ZDR', 0.25, 'generic'], 161: ['RHO', 0.25, 'generic'], 163: ['KDP', 0.25, 'generic'],
  165: ['HC', 0.25, 'hc'], 177: ['HC', 0.25, 'hc'],
  134: ['VIL', 1, 'vil'], 135: ['EET', 1, 'eet'],
  169: ['PRECIP', 2, 'legacy'], 171: ['PRECIP', 2, 'legacy'],
  170: ['PRECIP', 0.25, 'precip'], 172: ['PRECIP', 0.25, 'precip'], 173: ['PRECIP', 0.25, 'precip'],
  174: ['PRECIPDIFF', 0.25, 'precip'], 175: ['PRECIPDIFF', 0.25, 'precip'],
};

const s16 = (v) => (v & 0x8000 ? v - 0x10000 : v);
const float16 = (v) => {
  const frac = v & 0x3ff, exp = (v >> 10) & 0x1f;
  const x = exp ? 2 ** (exp - 16) * (1 + frac / 1024) : frac / 512;
  return v >> 15 ? -x : x;
};
const float32 = (a, b) => {
  const dv = new DataView(new ArrayBuffer(4));
  dv.setUint16(0, a & 0xffff); dv.setUint16(2, b & 0xffff);
  return dv.getFloat32(0);
};

function legacyLut(thr) {
  const lut = new Float32Array(16).fill(MISSING);
  thr.forEach((t, i) => {
    const codes = (t >>> 8) & 0xff;
    let val = t & 0xff;
    if (codes & 0x80) { lut[i] = val === 3 ? RF : MISSING; return; }
    if (codes & 0x40) val *= 0.01; else if (codes & 0x20) val *= 0.05; else if (codes & 0x10) val *= 0.1;
    if (codes & 0x01) val = -val;
    lut[i] = val;
  });
  return lut;
}

function makeLut(code, mapper, thr) {
  if (mapper === 'legacy') return legacyLut(thr);
  const lut = new Float32Array(mapper === 'generic' || mapper === 'precip' ? (thr[5] & 0xffff) + 1 : 256).fill(MISSING);
  if (mapper === 'digital' || mapper === 'sw') {
    const min = s16(thr[0] & 0xffff) * 0.1, inc = thr[1] * 0.1;
    const lo = mapper === 'sw' ? 129 : 2, hi = mapper === 'sw' ? 167 : 255;
    const n = Math.min(thr[2], hi - lo + 1);
    for (let i = 0; i < n; i++) lut[i + lo] = min + i * inc;
    if (code === 99 || code === 154 || mapper === 'sw') lut[1] = RF;
  } else if (mapper === 'generic' || mapper === 'precip') {
    const scale = float32(thr[0], thr[1]), offset = float32(thr[2], thr[3]);
    const max = thr[5] & 0xffff, lead = thr[6], trail = thr[7];
    if (lead > 1) lut[1] = RF;
    // precipitation accumulations are coded in hundredths of an inch
    const k = mapper === 'precip' ? 0.01 : 1;
    for (let i = lead; i <= max - trail; i++) lut[i] = ((i - offset) / scale) * k;
  } else if (mapper === 'hc') {
    for (let i = 10; i < 256; i++) lut[i] = Math.floor(i / 10) * 10;
    lut[150] = RF;
  } else if (mapper === 'vil') {
    const linScale = float16(thr[0]), linOff = float16(thr[1]), start = thr[2] & 0xffff;
    const logScale = float16(thr[3]), logOff = float16(thr[4]);
    for (let i = 2; i < 255; i++) lut[i] = i < start ? (i - linOff) / linScale : Math.exp((i - logOff) / logScale);
  } else if (mapper === 'eet') {
    for (let i = 2; i < 256; i++) lut[i] = ((i & thr[0]) - thr[2]) / thr[1];
  }
  return lut;
}

export function parseLevel3(u8) {
  // skip the WMO / AWIPS text header: the message starts after "XXXnnn\r\r\n"
  const head = String.fromCharCode(...u8.subarray(0, 80));
  const m = /(SDUS|NOUS|NXUS)\d\d [A-Z]{4} \d{6}[^\r]*\r\r\n[A-Z0-9 ]{4,6}\r\r\n/.exec(head);
  const start = m ? m.index + m[0].length : 0;
  let buf = u8.subarray(start);
  let dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const code = dv.getUint16(0);
  const spec = P[code];
  if (!spec) throw new Error(`Unsupported Level III product code ${code}`);
  const [kind, gateKm, mapper] = spec;
  const pdb = 18;
  const lat = dv.getInt32(pdb + 2) / 1000, lon = dv.getInt32(pdb + 6) / 1000;
  const altFt = dv.getInt16(pdb + 10);
  const vcp = dv.getInt16(pdb + 16);
  const volTime = (dv.getUint16(pdb + 22) - 1) * 86400000 + dv.getInt32(pdb + 24) * 1000;
  // product dependent halfwords: dep1, dep2, (el number), dep3 ... dep10
  const dep = [dv.getInt16(pdb + 34), dv.getInt16(pdb + 36), dv.getInt16(pdb + 40)];
  const thr = [];
  for (let i = 0; i < 16; i++) thr.push(dv.getUint16(pdb + 42 + 2 * i));
  for (let i = 0; i < 7; i++) dep.push(dv.getInt16(pdb + 74 + 2 * i));
  const symOff = dv.getUint32(pdb + 90) * 2;
  const elev = ['VIL', 'EET', 'PRECIP', 'PRECIPDIFF'].includes(kind) || code === 177 ? 0 : dep[2] * 0.1;

  if (!symOff) return null; // product with no data
  let sym = buf.subarray(symOff);
  if (sym[0] === 0x42 && sym[1] === 0x5a) sym = bunzip2(sym);
  dv = new DataView(sym.buffer, sym.byteOffset, sym.byteLength);

  // symbology block: divider, id, length, nlayers, then layers
  let p = 10; // first layer
  p += 6;
  const packet = dv.getUint16(p); p += 2;
  if (packet !== 16 && packet !== 0xaf1f) throw new Error(`Unsupported packet ${packet.toString(16)}`);
  const ngates = dv.getUint16(p + 2), nrays = dv.getUint16(p + 10);
  p += 12;
  const lut = makeLut(code, mapper, thr);
  const rays = [];
  for (let r = 0; r < nrays; r++) {
    const len = dv.getUint16(p), a0 = dv.getInt16(p + 2) / 10, da = dv.getInt16(p + 4) / 10;
    p += 6;
    const vals = new Float32Array(ngates).fill(MISSING);
    if (packet === 16) {
      for (let g = 0; g < Math.min(len, ngates); g++) {
        const v = lut[sym[p + g]];
        vals[g] = v === undefined ? MISSING : v;
      }
      p += len;
    } else {
      let g = 0;
      for (let i = 0; i < len * 2; i++) {
        const byte = sym[p + i], run = byte >> 4, level = byte & 15;
        for (let k = 0; k < run && g < ngates; k++) vals[g++] = lut[level];
      }
      p += len * 2;
    }
    rays.push({ az: (a0 + da / 2) % 360, width: da, vals });
  }
  rays.sort((a, b) => a.az - b.az);
  const az = new Float32Array(nrays), data = new Float32Array(nrays * ngates);
  rays.forEach((r, i) => { az[i] = r.az; data.set(r.vals, i * ngates); });

  const field = {
    kind, code, az, azWidth: rays[0].width, data, nrays, ngates,
    firstGate: gateKm * 500, gateSize: gateKm * 1000,
    elev, time: volTime, vcp, lat, lon, alt: altFt * 0.3048, nyquist: 0,
  };
  if (code === 56) field.storm = { speedKt: dep[7] * 0.1, dirFrom: dep[8] * 0.1 };
  return field;
}
