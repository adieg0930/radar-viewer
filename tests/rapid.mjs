// node tests/rapid.mjs <directory of real-time chunk files from one volume>
// Feeds the chunks one at a time and compares the result with parsing the whole volume.
import { readFileSync, readdirSync } from 'node:fs';
import assert from 'node:assert';
import { splitRecords, parseLevel2, Level2Volume, composeVolume } from '../js/decode/level2.js';
import { bunzip2 } from '../js/decode/bzip2.js';

const dir = process.argv[2];
const names = readdirSync(dir).sort((a, b) => a.split('-')[2] - b.split('-')[2]);
const files = names.map((n) => new Uint8Array(readFileSync(`${dir}/${n}`)));
const whole = parseLevel2(new Uint8Array(Buffer.concat(files)));

let live, previous = 0;
const firstSeen = [];
files.forEach((f, i) => {
  const { header, records } = splitRecords(f);
  live ??= new Level2Volume(header);
  for (const r of records) live.addRecord(r.compressed ? bunzip2(r.data) : r.data);
  const { volume } = composeVolume([live]);
  if (volume.sweeps.length > previous) firstSeen.push(`${names[i].slice(-5)}:${volume.sweeps.at(-1).elev.toFixed(1)}`);
  previous = volume.sweeps.length;
});

const shape = (v) => v.tilts.map((t) => `${t.angle}:${t.sweeps.map((s) => `${s.radials.length}/${[...s.moments].sort()}`)}`);
const { volume } = composeVolume([live]);
console.log('site', volume.icao, 'chunks', files.length, 'sweeps', volume.sweeps.length, 'tilts', volume.tilts.map((t) => t.angle).join(' '));
console.log('tilt appears at chunk:', firstSeen.join(' '));
assert.deepStrictEqual(shape(volume), shape(whole), 'chunk by chunk differs from the whole volume');

// a newer scan that only has its first tilts must replace those and keep the rest
const next = new Level2Volume(splitRecords(files[0]).header);
for (const f of files.slice(0, Math.ceil(files.length / 4))) {
  for (const r of splitRecords(f).records) next.addRecord(r.compressed ? bunzip2(r.data) : r.data);
}
for (const s of next.sweeps) s.time += 600000;
const mixed = composeVolume([whole, next]).volume;
const fresh = mixed.sweeps.filter((s) => s.time >= whole.sweeps[0].time + 600000).length;
console.log('after a newer partial scan: sweeps', mixed.sweeps.length, 'of which new', fresh, '| tilts', mixed.tilts.length);
assert.strictEqual(mixed.tilts.length, whole.tilts.length);
assert.ok(fresh > 0 && fresh < mixed.sweeps.length);
console.log('OK');
