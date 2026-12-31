// node tests/dealias.mjs <level2 file> <outdir> : writes raw and dealiased velocity of each sweep
import fs from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { parseLevel2 } from '../js/decode/level2.js';
import { sweepField } from '../js/products/field.js';
import { dealias } from '../js/products/dealias.js';

const [file, out] = process.argv.slice(2);
let buf = fs.readFileSync(file);
if (file.endsWith('.gz')) buf = gunzipSync(buf);
const vol = parseLevel2(new Uint8Array(buf.buffer, buf.byteOffset, buf.length));
const meta = [];
vol.sweeps.forEach((s, i) => {
  if (!s.moments.includes('VEL')) return;
  const f = sweepField(vol, s, 'VEL');
  const t = performance.now();
  const d = dealias(f);
  meta.push({ i, el: s.elev, nrays: f.nrays, ngates: f.ngates, nyq: f.nyquist, ms: Math.round(performance.now() - t) });
  fs.writeFileSync(`${out}/raw${i}.bin`, Buffer.from(f.data.buffer));
  fs.writeFileSync(`${out}/dea${i}.bin`, Buffer.from(d.buffer));
});
fs.writeFileSync(`${out}/meta.json`, JSON.stringify(meta));
