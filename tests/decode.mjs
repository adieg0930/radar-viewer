// node tests/decode.mjs <level2 file> | <level3 files...>  (prints summaries as JSON)
import fs from 'node:fs';
import { parseLevel2 } from '../js/decode/level2.js';
import { parseLevel3 } from '../js/decode/level3.js';
import { sweepField, isValid } from '../js/products/field.js';
import { gunzipSync } from 'node:zlib';

export function stats(a) {
  let n = 0, s = 0, mn = 1e9, mx = -1e9;
  for (const v of a) if (isValid(v)) { n++; s += v; if (v < mn) mn = v; if (v > mx) mx = v; }
  return { n, sum: +s.toFixed(1), min: +mn.toFixed(3), max: +mx.toFixed(3) };
}
for (const f of process.argv.slice(2)) {
  let buf = fs.readFileSync(f);
  if (f.endsWith('.gz')) buf = gunzipSync(buf);
  const u8 = new Uint8Array(buf.buffer, buf.byteOffset, buf.length);
  const t = Date.now();
  if (String.fromCharCode(...u8.subarray(0, 4)) === 'AR2V') {
    const vol = parseLevel2(u8);
    console.log(f.split('/').pop(), vol.icao, 'vcp', vol.vcp, vol.site, 'ms', Date.now() - t);
    vol.sweeps.forEach((s, i) => {
      const o = {};
      for (const m of s.moments) o[m] = stats(sweepField(vol, s, m).data);
      console.log(JSON.stringify({ i, el: +s.elev.toFixed(2), nray: s.radials.length, nyq: +s.nyquist.toFixed(2), o }));
    });
  } else {
    try {
      const x = parseLevel3(u8);
      console.log(f.split('/').pop(), x.code, x.kind, x.nrays, x.ngates, +x.elev.toFixed(1), JSON.stringify(stats(x.data)), x.storm || '');
    } catch (e) { console.log(f.split('/').pop(), 'ERR', e.message); }
  }
}
