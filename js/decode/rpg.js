// The radar's own housekeeping messages carried in Level II: RDA status (type 2),
// performance/maintenance (type 3) and the volume coverage pattern (type 5).
// Layouts from ICD 2620002, as laid out in github.com/danielway/nexrad (MIT).
import { nexradDate } from './level2.js';
import { ALARMS } from './alarms.js';
import { readItems } from './perf.js';

const flags = (v, names) => names.filter(([bit]) => v & bit).map(([, name]) => name);
const one = (v, names) => flags(v, names).join(', ') || '—';
const BAMS = 360 / 65536;
const angle = (raw) => { const a = raw * BAMS; return a > 180 ? a - 360 : a; };

export function parseStatus(dv) {
  if (dv.byteLength < 80) return null;
  const u = (o) => dv.getUint16(o), s = (o) => dv.getInt16(o);
  const power = u(6), vcp = s(14), alarms = [];
  for (let o = 52; o < 80; o += 2) {
    const raw = u(o), code = raw & 0x7fff;
    if (!code) continue;
    const [severity, device, text, kind] = ALARMS[code] ?? ['', '', `Alarm code ${code}`, ''];
    alarms.push({ code, cleared: !!(raw & 0x8000), severity, device, text, kind });
  }
  return {
    state: one(u(0), [[2, 'Start-up'], [4, 'Standby'], [8, 'Restart'], [16, 'Operate']]),
    operability: one(u(2), [[2, 'On-line'], [4, 'Maintenance required'], [8, 'Maintenance mandatory'],
      [16, 'Commanded shut down'], [32, 'Inoperable']]),
    level: u(2) & 48 ? 3 : u(2) & 8 ? 2 : u(2) & 4 ? 1 : 0, // how bad
    control: one(u(4), [[2, 'Local only'], [4, 'RPG (remote) only'], [8, 'Local or remote']]),
    onGenerator: !!(power & 1),
    utility: !!(power & 2),
    generatorOn: !!(power & 4),
    txPower: u(8), // average watts
    moments: { r: !!(u(12) & 4), v: !!(u(12) & 8), w: !!(u(12) & 16) }, // being sent
    calibH: s(10) / 100,
    calibV: s(44) / 100,
    vcp: Math.abs(vcp),
    vcpLocal: vcp < 0,
    build: u(18) / 100 > 2 ? u(18) / 100 : u(18) / 10,
    mode: one(u(20), [[2, 'Test'], [4, 'Operational'], [8, 'Maintenance']]),
    superRes: one(u(22), [[2, 'Enabled'], [4, 'Disabled']]),
    cmd: !!(u(24) & 1),
    avset: one(u(26), [[2, 'Enabled'], [4, 'Disabled']]),
    summary: flags(u(28), [[2, 'Tower/utilities'], [4, 'Pedestal'], [8, 'Transmitter'], [16, 'Receiver'],
      [32, 'RDA control'], [64, 'Communication'], [128, 'Signal processor']]),
    perfCheck: u(50) & 2 ? 'In progress' : u(50) & 1 ? 'Pending' : '',
    alarms,
  };
}

export function parsePerformance(dv) {
  if (dv.byteLength < 960) return null; // older builds used another layout
  const u = (o) => dv.getUint16(o), f = (o) => dv.getFloat32(o);
  return {
    route: ['Normal', 'Backup in use', 'Down', 'Backup commanded down', 'Not installed'][u(22)] ?? '—',
    transmitter: ['Ready', 'Alarm', 'Maintenance', 'Recycle', 'Preheat'][u(404)] ?? '—',
    peakPower: f(416), peakPowerH: f(412), peakPowerV: f(420), // kW
    recycles: dv.getUint32(432),
    onGenerator: u(468) === 1,
    generatorAuto: u(472) === 1,
    radomeHatchOpen: u(514) === 0,
    shelterTemp: f(520), outsideTemp: f(524), transmitterTemp: f(528), generatorTemp: f(536), radomeTemp: f(540), // °C
    fuel: u(564), // percent
    noiseH: f(708), noiseV: f(720), // K
    zdrOffset: f(800),
    checkTime: dv.getUint32(936) * 1000,
    items: readItems(dv), // everything in the message, for the Performance Data window
  };
}

export function parseVcp(dv) {
  if (dv.byteLength < 22 || dv.getUint16(2) !== 2) return null;
  const number = dv.getUint16(4), count = dv.getUint16(6), extra = dv.getUint16(18);
  if (!count || dv.byteLength < 22 + 46 * count) return null;
  const velRes = { 2: 0.5, 4: 1 }[dv.getUint8(10)] ?? 0; // m/s
  const cuts = [];
  for (let i = 0; i < count; i++) {
    const o = 22 + 46 * i, sup = dv.getUint16(o + 28);
    cuts.push({
      angle: angle(dv.getUint16(o)),
      wave: ['—', 'CS', 'CD', 'CD', 'Batch', 'SPP'][dv.getUint8(o + 3)] ?? '—',
      sails: !!(sup & 1), mrle: !!(sup & 16), mpda: !!(sup & 512), base: !!(sup & 1024),
      // pulse repetition: the surveillance pulse train and the Doppler one in each of three sectors
      surv: { prf: dv.getUint8(o + 5), pulses: dv.getUint16(o + 6) },
      doppler: [24, 32, 40].map((at) => ({ prf: dv.getUint16(o + at), pulses: dv.getUint16(o + at + 2) })),
      rate: (dv.getUint16(o + 8) >> 3) * (22.5 / 2048), // degrees per second
    });
  }
  return {
    velRes,
    number, cuts,
    sails: extra & 1 ? (extra >> 1) & 7 : 0,
    mrle: extra & 16 ? (extra >> 5) & 7 : 0,
  };
}

/**
 * The clutter filter map (message 15): for each elevation segment and each
 * degree of azimuth, a run of range zones [end in km, operation], where the
 * operation is 0 filter off, 1 bypass map decides, 2 filter forced on.
 */
export function parseClutter(dv) {
  if (dv.byteLength < 6) return null;
  const count = dv.getUint16(4);
  if (count < 1 || count > 5) return null;
  const time = nexradDate(dv.getUint16(0), dv.getUint16(2) * 60000);
  const segments = [];
  let p = 6;
  for (let e = 0; e < count; e++) {
    const azimuths = [];
    for (let a = 0; a < 360; a++) {
      if (p + 2 > dv.byteLength) return null;
      const zones = dv.getUint16(p);
      p += 2;
      if (p + zones * 4 > dv.byteLength) return null;
      const runs = [];
      for (let z = 0; z < zones; z++, p += 4) runs.push([dv.getUint16(p + 2), dv.getUint16(p)]);
      azimuths.push(runs);
    }
    segments.push(azimuths);
  }
  return { time, segments };
}

/**
 * The pulse repetition frequencies the radar can use (message 32), in Hz, by
 * waveform: 1 surveillance, 2 Doppler, 5 staggered pulse pair. A VCP's PRF
 * number n means the n-th entry of its waveform's list.
 */
export function parsePrf(dv) {
  if (dv.byteLength < 4) return null;
  const tables = {};
  let p = 4;
  for (let w = dv.getUint16(0); w > 0; w--) {
    if (p + 4 > dv.byteLength) return null;
    const wave = dv.getUint16(p), count = dv.getUint16(p + 2);
    p += 4;
    if (p + count * 4 > dv.byteLength) return null;
    tables[wave] = Array.from({ length: count }, (_, i) => dv.getUint32(p + 4 * i) / 1000);
    p += count * 4;
  }
  return Object.keys(tables).length ? tables : null;
}

const PARSERS = { 2: parseStatus, 3: parsePerformance, 5: parseVcp, 32: parsePrf };

/**
 * Read decompressed Level II records, adding what they hold to `into`:
 * status messages in time order, the latest performance data and VCP, and the
 * newest radial seen (which shows where the antenna is).
 */
/** Which kinds of data one radial carries: reflectivity, velocity, width, dual pol. */
function radialMoments(u8, dv, s) {
  const got = { r: false, v: false, w: false, d: false };
  const kinds = { REF: 'r', VEL: 'v', 'SW ': 'w', ZDR: 'd', PHI: 'd', RHO: 'd' };
  const count = s + 32 <= u8.length ? Math.min(10, dv.getUint16(s + 30)) : 0;
  for (let i = 0; i < count && s + 36 + 4 * i <= u8.length; i++) {
    const b = s + dv.getUint32(s + 32 + 4 * i);
    if (b <= s || b + 4 > u8.length) continue;
    const k = kinds[String.fromCharCode(u8[b + 1], u8[b + 2], u8[b + 3])];
    if (k) got[k] = true;
  }
  return got;
}

export function readRpg(records, into = { status: [], performance: null, vcp: null, radial: null }) {
  let parts = []; // the clutter map comes in several frames
  for (const u8 of records) {
    const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
    let pos = 0;
    while (pos + 28 <= u8.length) {
      const size = dv.getUint16(pos + 12), type = u8[pos + 15];
      if (type === 31 && size) {
        const s = pos + 28;
        if (s + 28 <= u8.length) {
          const time = nexradDate(dv.getUint16(s + 8), dv.getUint32(s + 4));
          // status 5 opens the volume's last elevation (AVSET may have cut it
          // short of the VCP's list), 4 closes it
          if ((u8[s + 21] === 5 || u8[s + 21] === 4) && !(time < into.last?.time)) into.last = { cut: u8[s + 22], time };
          if (!into.radial || time >= into.radial.time) {
            const az = dv.getFloat32(s + 12), num = dv.getUint16(s + 10), status = u8[s + 21];
            const spacing = u8[s + 20] === 1 ? 0.5 : 1;
            // how far round this cut the antenna has come, and where it began
            const swept = status === 2 || status === 4 ? 360 : Math.min(360, num * spacing);
            const start = (az - (num - 1) * spacing + 720) % 360;
            into.radial = { time, az, status, cut: u8[s + 22], elev: dv.getFloat32(s + 24), start, swept, moments: radialMoments(u8, dv, s) };
          }
        }
        pos += 12 + size * 2;
        continue;
      }
      const length = size * 2 - 16;
      if (type === 15 && length > 0 && pos + 28 + length <= u8.length) {
        const total = dv.getUint16(pos + 24), num = dv.getUint16(pos + 26);
        if (num === 1) parts = [];
        if (num === parts.length + 1) parts.push(u8.subarray(pos + 28, pos + 28 + length));
        if (num === total && parts.length === total) {
          const whole = new Uint8Array(parts.reduce((n, x) => n + x.length, 0));
          parts.reduce((at, x) => { whole.set(x, at); return at + x.length; }, 0);
          const map = parseClutter(new DataView(whole.buffer));
          if (map) into.clutter = map;
          parts = [];
        }
      } else if (PARSERS[type] && length > 0 && pos + 28 + length <= u8.length) {
        const msg = PARSERS[type](new DataView(u8.buffer, u8.byteOffset + pos + 28, length));
        const time = nexradDate(dv.getUint16(pos + 18), dv.getUint32(pos + 20));
        if (msg && type === 2) into.status.push({ time, ...msg });
        else if (msg && type === 3) into.performance = { time, ...msg };
        else if (msg && type === 32) into.prf = msg;
        else if (msg) into.vcp = msg;
      }
      pos += 2432;
    }
  }
  into.status.sort((a, b) => a.time - b.time);
  return into;
}
