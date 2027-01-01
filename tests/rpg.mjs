// Radar status messages, alarm decoding and following the chunk feed.
import { Sweep, filterAlarms, render, cutTag, lastAlarm } from '../js/rpg/panel.js';
import { temperatureHeights, barb } from '../js/rpg/envdata.js';
import { MB, groundLevel, colorIndex, offset, sample, probeAt } from '../js/rpg/misc.js';
import { parseAlarmHistory } from '../js/rpg/extras.js';
import { regions } from '../js/rpg/clutter.js';
import assert from 'node:assert/strict';
import { ITEMS, TABS } from '../js/decode/perf.js';
import { perfHtml, shown as perfValue } from '../js/rpg/perf.js';
import { parseGsm, parseStatusLog, summarizeLog } from '../js/decode/rpgstat.js';
import { readRpg, parseStatus, parsePerformance, parseVcp, parsePrf } from '../js/decode/rpg.js';
import { LiveStatus, emptyReport, merge, newReport } from '../js/rpg/status.js';

const DAY = 20000; // any modified Julian date
/** One fixed-size frame holding a message, as in the metadata record. */
function frame(type, body, ms = 0) {
  const u8 = new Uint8Array(2432), dv = new DataView(u8.buffer);
  dv.setUint16(12, (16 + body.length) / 2);
  u8[15] = type;
  dv.setUint16(18, DAY); dv.setUint32(20, ms);
  u8.set(body, 28);
  return u8;
}
function words(length, values) {
  const u8 = new Uint8Array(length), dv = new DataView(u8.buffer);
  for (const [at, v] of Object.entries(values)) dv.setUint16(+at, v & 0xffff);
  return u8;
}

// status: maintenance mandatory, pedestal summary, one alarm raised and one cleared
const status = words(120, { 0: 16, 2: 8, 4: 4, 6: 2, 8: 1300, 10: 63, 14: 212, 18: 2420, 20: 4,
  22: 2, 24: 1, 26: 2, 28: 4, 52: 40, 54: 0x8000 | 20 });
let s = parseStatus(new DataView(status.buffer));
assert.equal(s.state, 'Operate');
assert.equal(s.operability, 'Maintenance mandatory');
assert.equal(s.level, 2);
assert.equal(s.vcp, 212);
assert.equal(s.vcpLocal, false);
assert.equal(s.build, 24.2);
assert.equal(s.calibH, 0.63);
assert.deepEqual(s.summary, ['Pedestal']);
assert.deepEqual(s.alarms.map((a) => [a.code, a.cleared, a.text]),
  [[40, false, 'FILAMENT POWER SUPPLY OFF'], [20, true, 'RPG LINK - RED ALARM (NO RX)']]);
s = parseStatus(new DataView(words(120, { 14: -35, 52: 799 }).buffer));
assert.equal(s.vcp, 35);
assert.equal(s.vcpLocal, true);
assert.equal(s.alarms[0].text, 'Alarm code 799'); // not in the table
assert.equal(parseStatus(new DataView(new ArrayBuffer(40))), null);

// VCP: two cuts, the second a SAILS cut
const vcp = words(22 + 92, { 2: 2, 4: 212, 6: 2, 18: 1 | (1 << 1), 22: 91, 68: 91, 96: 1 });
const v = parseVcp(new DataView(vcp.buffer));
assert.equal(v.number, 212);
assert.equal(v.sails, 1);
assert.deepEqual(v.cuts.map((c) => [c.angle.toFixed(1), c.sails]), [['0.5', false], ['0.5', true]]);
assert.equal(parseVcp(new DataView(words(30, { 2: 2, 6: 9 }).buffer)), null); // cut list cut short

const got = readRpg([frame(2, status, 5000), frame(5, vcp)], emptyReport());
assert.equal(got.status.length, 1);
assert.equal(got.status[0].time, (DAY - 1) * 86400000 + 5000);
assert.equal(got.vcp.cuts.length, 2);

// merging keeps each alarm once and the latest status
const report = newReport();
merge(report, got); merge(report, got);
assert.equal(report.alarms.length, 2);
merge(report, readRpg([frame(2, words(120, { 0: 16, 2: 2 }), 9000)], emptyReport()));
assert.equal(report.status.operability, 'On-line');
assert.equal(report.alarms.length, 2);
assert.equal(report.vcp.number, 212);

// the PRF table (message 32), and PRF Control drawing from it
const table = (wave, rates) => { const u8 = new Uint8Array(4 + 4 * rates.length), dv = new DataView(u8.buffer); dv.setUint16(0, wave); dv.setUint16(2, rates.length); rates.forEach((hz, i) => dv.setUint32(4 + 4 * i, Math.round(hz * 1000))); return [...u8]; };
const prfBody = new Uint8Array([0, 3, 0, 0, ...table(1, [321.89, 349.65]), ...table(2, [446.43, 802.14, 857.14, 925.93]), ...table(5, [574.315, 618.129])]);
const prf = parsePrf(new DataView(prfBody.buffer));
assert.deepEqual(prf[1], [321.89, 349.65]);
assert.equal(prf[2][3], 925.93);
assert.equal(parsePrf(new DataView(prfBody.buffer, 0, 12)), null); // cut short
assert.deepEqual(readRpg([frame(32, prfBody)], emptyReport()).prf, prf);
const cut = (wave, surv, doppler) => ({ angle: 0.5, wave, rate: 20, surv: { prf: surv, pulses: 15 }, doppler: doppler.map((p) => ({ prf: p, pulses: p ? 40 : 0 })) });
const shown = render({ status: {}, prf, vcp: { number: 215, cuts: [cut('CS', 1, [0, 0, 0]), cut('CD', 0, [4, 4, 4]), cut('SPP', 2, [0, 0, 0])] } }, 'prf', {}).main;
assert.match(shown, /322 Hz<\/b><br><small>466 km · #1 ×15/);
assert.match(shown, /926 Hz<\/b><br><small>162 km · #4 ×40/);
assert.match(shown, /618 Hz<\/b><br><small>364 km · #2 ×15/);
assert.match(render({ status: {}, vcp: { number: 215, cuts: [cut('CS', 1, [0, 0, 0])] } }, 'prf', {}).main, /1 <small>×15/); // no table: numbers only

// past alarms from the weather service
const past = parseAlarmHistory({ '@graph': [
  { status: 'cleared', message: 'RPG LINK INITIALIZATION ERROR', timestamp: '2026-12-20T13:43:20+00:00' },
  { status: 'mandatory', message: 'GENERATOR SHELTER TEMP EXTREME', timestamp: '2026-12-22T17:06:50+00:00' },
  { status: 'cleared', message: 'no time' },
] });
assert.deepEqual(past.map((a) => [a.status, a.time]), [['mandatory', Date.UTC(2026, 11, 22, 17, 6, 50)], ['cleared', Date.UTC(2026, 11, 20, 13, 43, 20)]]);
const alarmsView = render({ status: { summary: [] }, alarms: [] }, 'alarms', { live: true, since: 0, extra: { history: { data: past } } }).main;
assert.match(alarmsView, /Alarm history/);
assert.match(alarmsView, /lamp-orange[\s\S]*GENERATOR SHELTER TEMP EXTREME/);
assert.match(alarmsView, /Back to 12\/20\/26/);

// following the feed: joins near the newest chunk, then reads only new ones, then the next volume
const read = [];
const volumes = { 7: [] };
const add = (id, num, time, type = 'I') => volumes[id].push({ key: `${id}:${num}`, num, time, type });
for (let n = 1; n <= 20; n++) add(7, n, 1000, n === 1 ? 'S' : 'I');
const feed = {
  newestVolume: async () => ({ id: 7, time: Date.now() }),
  volumeChunks: async (site, id) => volumes[id] ?? [],
  fetchObject: async (bucket, key) => { read.push(key); return key; },
};
const live = new LiveStatus('KXXX', async () => [], feed);
assert.equal(await live.poll(), true);
assert.deepEqual(read.splice(0), ['7:1', '7:18', '7:19', '7:20']);
assert.equal(await live.poll(), false);
add(7, 21, 1000, 'E');
await live.poll();
assert.deepEqual(read.splice(0), ['7:21']);
volumes[8] = [];
add(8, 1, Date.now() + 1000, 'S'); add(8, 2, volumes[8][0].time);
await live.poll();
assert.deepEqual(read.splice(0), ['8:1', '8:2']);
// ---- the bar round the radome: fills, closes its circle, then starts over
const sw = new Sweep();
sw.set({ cut: 1, elev: 0.5, start: 40, swept: 60 });
assert.equal(sw.step(0.1).swept, 60); // joining mid-cut shows where the radar is
sw.set({ cut: 1, elev: 0.5, start: 40, swept: 120 });
assert.equal(sw.step(1).swept, 80); // eased, never past what was reported
for (let i = 0; i < 20; i++) sw.step(0.5);
assert.equal(sw.now.swept, 120);
sw.set({ cut: 2, elev: 0.9, start: 300, swept: 60 });
assert.equal(sw.step(0.1).cut, 1); // still closing the old circle
for (let i = 0; i < 100 && sw.now.swept < 360; i++) sw.step(0.1);
assert.deepEqual([sw.now.cut, sw.now.swept], [1, 360]);
for (let i = 0; i < 10 && sw.now.cut === 1; i++) sw.step(0.2);
assert.deepEqual([sw.now.cut, sw.now.swept], [2, 0]);
for (let i = 0; i < 20; i++) sw.step(0.5);
assert.deepEqual([sw.now.swept, sw.now.start], [60, 300]);

// ---- under the elevation: which SAILS rescan, or the volume's last cut
const cutsOf = (s) => s.split(' ').map((w) => ({ wave: w.replace('*', ''), sails: w.endsWith('*') }));
const twice = { cuts: cutsOf('CS CD CS CD CS* CD* Batch CS* CD* Batch CD CD') };
assert.deepEqual(twice.cuts.map((_, i) => cutTag(twice, i + 1).join(' ')),
  ['', '', '', '', '1st SAILS', '1st SAILS', '', '2nd SAILS', '2nd SAILS', '', '', 'LAST']);
assert.deepEqual(cutTag(twice, 11, { cut: 11 }), ['LAST']); // AVSET stopped short of the list
assert.deepEqual(cutTag(twice, 10, { cut: 11 }), []);
assert.deepEqual(cutTag(null, 3), []);
assert.deepEqual(cutTag({ cuts: [{}, { mrle: true }, {}] }, 2), ['MRLE']);
const radialRec = (cut, status, ms) => {
  const u8 = new Uint8Array(160), dv = new DataView(u8.buffer);
  dv.setUint16(12, 60); u8[15] = 31;
  dv.setUint32(28 + 4, ms); dv.setUint16(28 + 8, 20000); dv.setUint16(28 + 10, 1);
  u8[28 + 20] = 1; u8[28 + 21] = status; u8[28 + 22] = cut; dv.setFloat32(28 + 24, 6.4);
  return u8;
};
assert.equal(readRpg([radialRec(13, 0, 1000)]).last, undefined);
assert.equal(readRpg([radialRec(14, 5, 2000), radialRec(14, 1, 3000)]).last.cut, 14);
assert.equal(readRpg([radialRec(14, 4, 4000)]).last.cut, 14);

// ---- the alarm window's filters
const log = [{ time: Date.UTC(2026, 11, 31, 18, 5, 9), device: 'Transmitter', code: 98, text: 'WAVEGUIDE PRESSURE' },
  { time: Date.UTC(2026, 11, 30, 2, 0, 0), device: 'TowerUtilities', code: 134, text: 'GENERATOR FAIL' }];
const none = { off: new Set(), date: ['', '', ''], time: ['', '', ''], search: '' };
assert.equal(filterAlarms(log, none).length, 2);
assert.deepEqual(filterAlarms(log, { ...none, off: new Set(['UTL']) }).map((a) => a.code), [98]);
assert.deepEqual(filterAlarms(log, { ...none, search: 'generator' }).map((a) => a.code), [134]);
assert.deepEqual(filterAlarms(log, { ...none, date: ['12', '31', ''], time: ['18', '', ''] }).map((a) => a.code), [98]);

// ---- the RPG's status message and status log
const gsm = new Uint8Array(30 + 18 + 4 + 178);
const g = new DataView(gsm.buffer, 30);
g.setUint16(0, 2); g.setUint16(2, DAY); g.setUint32(4, 3600);
g.setInt16(18, -1); g.setUint16(20, 178);
for (const [at, value] of [[4, 2], [8, 215], [58, 2 | 4], [60, 4 | 64], [62, 2], [64, 0]]) g.setUint16(18 + at, value);
const msg = parseGsm(gsm);
assert.equal(msg.time, (DAY - 1) * 86400000 + 3600000);
assert.deepEqual([msg.mode, msg.vcp, msg.rpgState], ['Precip', 215, 'Operate']);
assert.deepEqual(msg.rpgOper, ['Online', 'Maintenance Required']);
assert.deepEqual(msg.rpgAlarms, ['Wideband Failure', 'RPG Input Buffer Load Shed']);
assert.throws(() => parseGsm(new Uint8Array(40)));

const xdr = (s) => {
  const out = new Uint8Array(4 + Math.ceil(s.length / 4) * 4);
  new DataView(out.buffer).setUint32(0, s.length);
  out.set([...s].map((c) => c.charCodeAt(0)), 4);
  return out;
};
const entry = (text) => [xdr('Msg Type'), xdr('Type=string; Value=RPG INFO;'), xdr(`${text}\n\0`)];
const lines = parseStatusLog(new Uint8Array([
  entry('Dec 31,26 [16:00:00] >>  MSF SETUP: PRECIP:A/215/20.0dBZ/ 160km^2,CLEAR AIR:M/ 35/20min,IMC:N/ 8hrs'),
  entry('Dec 31,26 [17:00:00] >>  MODEL DATA: 12/31/26 16:00 RUC13  1hr Forecast Valid At 17Z Being Used By RPG'),
  entry('Dec 31,26 [17:58:08] >>  MSF STATUS:     36km^2 > 20.0dBZ, in VCP 35, recommended CLEAR AIR mode is in use'),
  entry('Dec 31,26 [18:00:00] >>  MSF STATUS:    139km^2 > 30.0dBZ, in VCP 35, recommend PRECIP mode for   0.0hrs'),
].flat().flatMap((part) => [...part])));
assert.equal(lines.length, 4);
assert.equal(lines[0].time, Date.UTC(2026, 11, 31, 16));
assert.equal(lines[0].type, 'RPG INFO');
assert.deepEqual(summarizeLog(lines), {
  switching: { precip: 'Auto', precipVcp: 215, clear: 'Manual', clearVcp: 35 },
  conflict: true, modelValid: '17Z', to: Date.UTC(2026, 11, 31, 18),
});
assert.equal(summarizeLog(lines.slice(0, 3)).conflict, false);
assert.deepEqual(summarizeLog([]), { switching: null, conflict: null, modelValid: null, to: null });

;

// ---- Environmental Data: temperature heights from a model profile, and the two windows
const air = { elev: 200, valid: Date.UTC(2026, 11, 31, 18), levels: [
  { z: 200, p: 990, t: 10, td: 2 }, { z: 2000, p: 795, t: -2, td: -6 }, { z: 5000, p: 540, t: -22, td: -30 }, { z: 8000, p: 356, t: -42, td: -50 }] };
const th = temperatureHeights(air);
assert.ok(th.t0w < th.t0 && th.t0 < th.m20 && th.m25w <= th.m20 + 3);
assert.equal(th.t0.toFixed(1), ((200 + 1800 * 10 / 12) * 3.28084 / 1000).toFixed(1));
assert.equal(temperatureHeights({ levels: [{ z: 0, p: 1000, t: -30, td: -35 }] }).t0, null);
assert.match(barb(0, 0, 270, 0), /circle/);
assert.equal(barb(0, 0, 270, 50).match(/M0 -?\d+L/g).length, 1); // one flag
assert.equal(barb(0, 0, 270, 25).match(/l9 -3/g).length, 2);
const radarSays = { status: { time: 0 } };
const winds = { time: air.valid, alt: 1000, levels: [{ ft: 1500, dir: 350, kt: 10 }, { ft: 3000, dir: 10, kt: 65 }] };
const ed = render(radarSays, 'environ', { live: false, extra: { vad: { data: winds }, melting: { data: null } }, model: { profile: air } }).main;
assert.match(ed, /class="dir"/);
assert.match(ed, /-25C Tw/);
assert.doesNotMatch(ed, /NaN|undefined/);
assert.match(ed, /d="M[\d. ]+M[\d. ]+" class="dir"/); // through north the line breaks
const dataEntry = render(radarSays, 'envdata', { live: false, extra: { vad: { data: winds }, melting: { data: null } }, model: { profile: air }, units: 'ms' }).main;
assert.match(dataEntry, /<th>1\.5<\/th><td>350<\/td><td>5\.1<\/td>/);
assert.doesNotMatch(dataEntry, /NaN|undefined/);
const noModel = render(radarSays, 'envdata', { live: false, extra: { vad: { error: 'down' }, melting: { data: null } }, model: { loading: false, profile: null } }).main;
assert.match(noModel, /No HRRR analysis/);
assert.doesNotMatch(noModel, /NaN|undefined/);
const labelled = [...ed.matchAll(/<text x="308" y="([\d.]+)"/g)].map((m) => +m[1]).sort((a, b) => a - b);
assert.ok(labelled.length === 4 && labelled.every((v, i) => !i || v - labelled[i - 1] >= 9.9));

// ---- Misc and the Model Data Viewer
const menu = render(radarSays, 'misc', {}).main;
assert.equal(menu.match(/disabled/g).length, 5);
assert.match(menu, /data-view="modeldata">Model Data Viewer/);
assert.deepEqual([groundLevel(1013), groundLevel(1000), groundLevel(840)], [1000, 1000, 825]);
assert.equal(MB.length, 33);
assert.deepEqual([colorIndex(-60, [-60, 50]), colorIndex(50, [-60, 50]), colorIndex(-80, [-60, 50])], [0, 15, 0]);
const [north, east] = [offset(37, -88, 0, 111.2), offset(37, -88, 100, 0)];
assert.ok(Math.abs(north[0] - 38) < 0.01 && Math.abs(north[1] + 88) < 0.001 && east[1] > -87 && Math.abs(east[0] - 37) < 0.01);
const flat = { lat: 37, lon: -88, valid: air.valid, get: (name) => ({ TMP: 283.15, DPT: 283.15, HGT: 1000, PRES: 99000 })[name] };
assert.deepEqual([sample(flat, 'T', 37, -88).value.toFixed(1), sample(flat, 'RH', 37, -88).value, sample(flat, 'SP', 37, -88).value], ['10.0', 100, 990]);
assert.deepEqual(probeAt(flat, 'T', 1, 0.5), { azran: '90° 216 nm', hgt: '3.3 kft', value: '10.0 C' });
const viewer = render(radarSays, 'modeldata', { mdv: { level: 925, field: 'T', rings: true, grid: { data: flat } } }).main;
assert.match(viewer, /Temperature Level: 925 mb · Valid Date\/Time: 12\/31\/2026 18:00:00 · Fcst Hour: 00/);
assert.doesNotMatch(viewer, /NaN|undefined/);
assert.match(render(radarSays, 'modeldata', { mdv: { level: 925, grid: { data: null } } }).main, /No HRRR analysis/);
// the Alarms line: the newest message from any source, cleared or not
{
  const at = Date.UTC(2026, 11, 31, 23);
  const quiet = { alarms: [] };
  const extra = {
    log: { data: { lines: [{ time: at, type: 'RDA MAM ALARM', text: 'RDA ALARM ACTIVATED: NOISE DEGRADED' }, { time: at + 1, type: 'RPG INFO', text: 'x' }] } },
    history: { data: [{ time: at - 1000, status: 'cleared', text: 'OLD ONE' }] },
  };
  assert.deepEqual(lastAlarm(quiet, extra, true), { time: at, cleared: false, text: 'NOISE DEGRADED', tone: 'orange' });
  extra.history.data[0].time = at + 5000;
  assert.deepEqual(lastAlarm(quiet, extra, true), { time: at + 5000, cleared: true, text: 'OLD ONE', tone: 'ok' });
  assert.equal(lastAlarm(quiet, extra, false), null);
}

// clutter map -> editor regions: the whole circle, then what differs from it
const plain = () => [[511, 1]];
const segment = Array.from({ length: 360 }, plain);
for (let az = 212; az < 312; az++) segment[az] = [[68, 1], [246, 2], [511, 1]];
for (let az = 350; az < 370; az++) segment[az % 360] = [[20, 0], [511, 1]]; // through north
assert.deepEqual(regions(segment), [
  { from: 0, to: 360, start: 0, stop: 511, op: 1 },
  { start: 68, stop: 246, op: 2, from: 212, to: 312 },
  { start: 0, stop: 20, op: 0, from: 350, to: 10 },
]);
// the performance message: every item is read from its ICD halfword
{
  const dv = new DataView(new ArrayBuffer(960)), at = (hw) => (hw - 1) * 2;
  dv.setUint16(at(235), 1); dv.setUint16(at(283), 69); dv.setFloat32(at(209), 688.8); dv.setUint32(at(217), 70000);
  dv.setUint16(at(444), 5); dv.setFloat32(at(223), 2); [...'IRIS'].forEach((c, i) => dv.setUint8(at(100) + i, c.charCodeAt(0)));
  const p = parsePerformance(dv);
  assert.deepEqual([p.items[235], p.items[283], p.items[217], p.items[100], p.items[223], p.fuel, p.recycles], [1, 69, 70000, 'IRIS', 2, 69, 70000]);
  const item = (hw) => ITEMS.find((i) => i.hw === hw), of = (hw) => perfValue(item(hw), p.items[hw]);
  assert.deepEqual(of(235), { text: 'Generator Power', bad: true });
  assert.deepEqual(of(233), { text: 'Fail', bad: true }); // 0 is the fault here
  assert.deepEqual(of(137), { text: 'OK', bad: false });
  assert.deepEqual(of(444), { text: 'Fail: Doppler', bad: true });
  assert.equal(of(283).text, '69%');
  assert.equal(of(209).text, '688.8 kW');
  assert.equal(of(469).text, 'N/A');
  assert.equal(perfValue(item(261), 20, true).text, '68.0 °F');
  assert.equal(perfValue(item(261), NaN).text, 'N/A');
  assert.equal(perfValue(item(45), 35, true).text, '95.0 °F');
  assert.equal(perfValue(item(45), 35).text, '35 °C');
  assert.equal(perfValue(item(2), 9).text, 'Code 9');
  assert.equal(new Set(ITEMS.map((i) => i.hw)).size, ITEMS.length); // no halfword listed twice
  assert.ok(ITEMS.every((i) => i.hw >= 2 && i.hw <= 480));
  const report = { performance: { ...p, time: Date.UTC(2026, 11, 31, 12) } };
  for (const [id] of TABS) assert.match(perfHtml(report, { tab: id, close: '' }), /<fieldset>/);
  assert.match(perfHtml(report, { tab: 'tower', close: '' }), /Generator Fuel Level<\/th><td>69%/);
  assert.match(perfHtml({ performance: null }, { close: '', live: true }), /No performance message/);
}
console.log('rpg: ok');
