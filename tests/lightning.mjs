// node tests/lightning.mjs <GLM .nc> [<MRMS-like .grib2.gz>]  -> prints what the decoders see.
import { readFileSync } from 'node:fs';
import { glmFlashes } from '../js/lightning/glm.js';
import { gunzip, positiveCells } from '../js/lightning/grib.js';

const [glm, grib] = process.argv.slice(2);
const f = glmFlashes(new Uint8Array(readFileSync(glm)));
const sum = (a, k, n) => a.filter((_, i) => i % n === k).reduce((s, v) => s + v, 0);
console.log(JSON.stringify({ flashes: f.length / 2, lon: sum(f, 0, 2), lat: sum(f, 1, 2) }));
if (grib) {
  const c = await positiveCells(await gunzip(new Uint8Array(readFileSync(grib))));
  console.log(JSON.stringify({ cells: c.length / 3, lon: sum(c, 0, 3), lat: sum(c, 1, 3), value: sum(c, 2, 3) }));
}
