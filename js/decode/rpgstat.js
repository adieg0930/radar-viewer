// The two RPG files NOAA publishes beside the radar products: the General Status
// Message (Level III code 2) and the Radar Status Log (code 152), which is the
// text of the RPG's own status log. Layouts follow ICD 2620001.
import { bunzip2 } from './bzip2.js';

const bits = (value, names) => names.filter((name, i) => name && (value >> i) & 1);

export function parseGsm(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  // The block starts with a -1 divider and its own length (82, or 178 from build 14 on).
  let at = -1;
  for (let i = 0; i + 4 <= u8.length && at < 0; i++) {
    const len = u8[i] === 0xff && u8[i + 1] === 0xff ? dv.getUint16(i + 2) : 0;
    if ((len === 82 || len === 178) && i + 4 + len <= u8.length) at = i;
  }
  if (at < 18 || dv.getUint16(at - 18) !== 2) throw new Error('not a general status message');
  const h = (offset) => dv.getUint16(at + offset);
  const day = dv.getUint16(at - 16);
  const seconds = dv.getUint32(at - 14);
  return {
    time: (day - 1) * 86400000 + seconds * 1000,
    mode: bits(h(4), ['Clear Air', 'Precip'])[0] ?? null,
    vcp: h(8),
    rpgOper: bits(h(58), ['Load Shed', 'Online', 'Maintenance Required', 'Maintenance Mandatory', 'Commanded Shutdown']),
    rpgAlarms: bits(h(60), [null, 'Node Connectivity', 'Wideband Failure', 'RPG Control Task Failure',
      'Database Failure', null, 'RPG Input Buffer Load Shed', null, 'Product Storage Load Shed',
      null, null, null, 'RPG/RPG Intercomputer Link Failure', 'Redundant Channel Error',
      'Task Failure', 'Media Failure']),
    rpgState: bits(h(62), ['Restart', 'Operate', 'Standby'])[0] ?? null,
    narrowband: bits(h(64), ['Commanded Disconnect', 'Narrowband Load Shed']),
  };
}

// Each log entry is stored as XDR strings: "Msg Type", its value, then the line.
export function parseStatusLog(u8) {
  let start = -1;
  for (let i = 0; i + 3 < u8.length && start < 0; i++) {
    if (u8[i] === 0x42 && u8[i + 1] === 0x5a && u8[i + 2] === 0x68) start = i;
  }
  const data = start < 0 ? u8 : bunzip2(u8.subarray(start));
  const dv = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const text = new TextDecoder('latin1');
  const string = (at) => {
    if (at + 4 > data.length) return null;
    const len = dv.getUint32(at);
    if (len > 2000 || at + 4 + len > data.length) return null;
    return { value: text.decode(data.subarray(at + 4, at + 4 + len)), next: at + 4 + Math.ceil(len / 4) * 4 };
  };
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const out = [];
  for (let at = 0; at + 12 < data.length; at += 4) {
    if (dv.getUint32(at) !== 8 || text.decode(data.subarray(at + 4, at + 12)) !== 'Msg Type') continue;
    const type = string(at + 12);
    const line = type && string(type.next);
    if (!line) continue;
    const m = /^(\w{3}) +(\d+),(\d\d) \[(\d\d):(\d\d):(\d\d)\] >> ?([\s\S]*)$/.exec(line.value.replace(/\0+/g, '').trim());
    if (!m) continue;
    out.push({
      time: Date.UTC(2000 + +m[3], months.indexOf(m[1]), +m[2], +m[4], +m[5], +m[6]),
      type: /Value=([^;]*)/.exec(type.value)?.[1] ?? '',
      text: m[7].trim(),
    });
  }
  return out;
}

/**
 * What the newest lines of the log say about settings the status message leaves
 * out. Anything the log does not mention stays null.
 */
export function summarizeLog(lines) {
  const last = (re) => {
    for (let i = lines.length - 1; i >= 0; i--) {
      const m = re.exec(lines[i].text);
      if (m) return m;
    }
    return null;
  };
  const setup = last(/MSF SETUP: PRECIP:([AM])\/ *(\d+).*CLEAR AIR:([AM])\/ *(\d+)/);
  const fit = last(/MSF STATUS:.*recommend(ed (?:PRECIP|CLEAR AIR) mode is in use| (?:PRECIP|CLEAR AIR) mode)/);
  const model = last(/MODEL DATA: .*Valid At +(\d+Z) Being Used/);
  const mode = (letter) => (letter === 'A' ? 'Auto' : 'Manual');
  return {
    switching: setup && { precip: mode(setup[1]), precipVcp: +setup[2], clear: mode(setup[3]), clearVcp: +setup[4] },
    conflict: fit ? !fit[1].startsWith('ed ') : null,
    modelValid: model?.[1] ?? null,
    to: lines.at(-1)?.time ?? null,
  };
}
