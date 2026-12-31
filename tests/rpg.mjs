// Radar status messages, alarm decoding and following the chunk feed.
import assert from 'node:assert/strict';
import { readRpg, parseStatus, parseVcp } from '../js/decode/rpg.js';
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
console.log('rpg: ok');
