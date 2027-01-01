// node tests/vwp.mjs [a real NVW file ...]
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { parseVwp, parseVad } from '../js/decode/l3info.js';
import { VwpFeed } from '../js/vwp/feed.js';

const sizes = [];
for (const path of process.argv.slice(2)) {
  const bytes = new Uint8Array(readFileSync(path));
  const v = parseVwp(bytes), table = parseVad(bytes).levels;
  assert.ok(v.columns.length >= 1 && v.columns.length <= 11);
  assert.ok(v.columns.every((c, i) => !i || c.time > v.columns[i - 1].time));
  assert.ok(v.columns.every((c) => c.levels.every((l) => l.ft >= 1000 && l.ft <= 50000 && l.dir >= 0 && l.dir <= 360 && l.rms >= 1 && l.rms <= 5)));
  // the newest column's barbs are rows of the newest volume's table
  const newest = v.columns.at(-1);
  assert.ok(newest.levels.length && newest.levels.every((l) => table.some((r) => r.ft === l.ft && r.dir === l.dir && r.kt === l.kt)), 'barbs match the table');
  sizes.push(`${v.columns.length} times, ${v.columns.reduce((n, c) => n + c.levels.length, 0)} barbs`);

  const key = `PAH_NVW_${new Date(v.time).toISOString().slice(0, 19).replace(/[-T:]/g, '_')}`;
  let reads = 0;
  const feed = new VwpFeed({ list: async (site, t) => (new Date(t).getUTCDate() === new Date(v.time).getUTCDate() ? [key] : []), get: async () => { reads++; return bytes; } });
  const got = await feed.load('KPAH', v.time, 1);
  assert.equal(got.columns.length, v.columns.filter((c) => c.time >= v.time - 3600000).length);
  assert.ok(got.columns.at(-1).levels.some((l) => l.rmsKt != null));
  await feed.load('KPAH', v.time, 3);
  assert.equal(reads, 1); // a file is only fetched once
}
console.log('vwp: ok', sizes.join(' | '));
