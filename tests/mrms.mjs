import assert from 'node:assert/strict';
import { deflateSync, gzipSync, crc32 } from 'node:zlib';
import { PRODUCTS, HEIGHTS, GROUPS, folderOf, regionFor, product } from '../js/mrms/catalog.js';
import { decodeGrid, gridValue } from '../js/mrms/grid.js';

const folders = PRODUCTS.flatMap((p) => (p.levels ? p.levels.map((k) => folderOf(p, k)) : [p.folder]));
assert.equal(folders.length, 243);
assert.equal(new Set(folders).size, 243);
assert.equal(GROUPS.reduce((n, g) => n + g.products.length, 0), PRODUCTS.length);
assert.equal(folderOf(product('MergedZdr'), 0.5), 'MergedZdr_00.50');
assert.equal(folderOf(product('MergedZdr'), 19), 'MergedZdr_19.00');
assert.equal(HEIGHTS.length, 33);
assert.equal(regionFor('PAHG'), 'ALASKA');
assert.equal(regionFor('TJUA'), 'CARIB');
assert.equal(regionFor('KPAH'), 'CONUS');

// a small file the way MRMS writes them, every PNG filter used
function png(samples, nx, ny) {
  const chunk = (type, body) => {
    const t = Buffer.concat([Buffer.from(type), body]);
    const out = Buffer.alloc(12 + body.length);
    out.writeUInt32BE(body.length); t.copy(out, 4); out.writeUInt32BE(crc32(t), 8 + body.length);
    return out;
  };
  const rows = [];
  let above = Buffer.alloc(nx * 2);
  for (let y = 0; y < ny; y++) {
    const raw = Buffer.alloc(nx * 2);
    for (let x = 0; x < nx; x++) raw.writeUInt16BE(samples[y * nx + x], 2 * x);
    const f = y % 5, out = Buffer.alloc(nx * 2 + 1);
    out[0] = f;
    for (let i = 0; i < nx * 2; i++) {
      const a = i >= 2 ? raw[i - 2] : 0, b = above[i], c = i >= 2 ? above[i - 2] : 0;
      const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
      const guess = [0, a, b, (a + b) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? b : c][f];
      out[i + 1] = raw[i] - guess;
    }
    rows.push(out);
    above = raw;
  }
  const head = Buffer.alloc(13);
  head.writeUInt32BE(nx); head.writeUInt32BE(ny, 4); head[8] = 16;
  const packed = deflateSync(Buffer.concat(rows));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', head),
    chunk('IDAT', packed.subarray(0, 7)), chunk('IDAT', packed.subarray(7)), chunk('IEND', Buffer.alloc(0))]);
}
function grib(samples, nx, ny) {
  const section = (num, body) => { const h = Buffer.alloc(5); h.writeUInt32BE(body.length + 5); h[4] = num; return Buffer.concat([h, body]); };
  const grid = Buffer.alloc(67);
  grid.writeUInt32BE(nx, 25); grid.writeUInt32BE(ny, 29);
  grid.writeUInt32BE(54995000, 41); grid.writeUInt32BE(230005000, 45);
  grid.writeUInt32BE(10000, 58); grid.writeUInt32BE(10000, 62);
  const pack = Buffer.alloc(16);
  pack.writeUInt32BE(nx * ny); pack.writeUInt16BE(41, 4); pack.writeFloatBE(-9990, 6); pack.writeUInt16BE(0, 10); pack.writeUInt16BE(1, 12); pack[14] = 16;
  const parts = [section(3, grid), section(5, pack), section(6, Buffer.from([255])), section(7, png(samples, nx, ny))];
  const head = Buffer.alloc(16);
  head.write('GRIB'); head[6] = 209; head[7] = 2;
  const all = Buffer.concat([head, ...parts, Buffer.from('7777')]);
  all.writeBigUInt64BE(BigInt(all.length), 8);
  return all;
}
const nx = 41, ny = 23;
const samples = Uint16Array.from({ length: nx * ny }, (_, i) => (i * 257 + (i % 13) * 911) % 11000);
const g = await decodeGrid(new Uint8Array(gzipSync(grib(samples, nx, ny))));
assert.equal(g.nx, nx); assert.equal(g.ny, ny); assert.equal(g.template, 41);
assert.deepEqual([...g.levels[0].data], [...samples]);
assert.ok(Math.abs(g.lat0 - 54.995) < 1e-9 && Math.abs(g.lon0 + 129.995) < 1e-9);
assert.ok(Math.abs(gridValue(g, 54.995 - 0.03, -129.995 + 0.05) - (-9990 + samples[3 * nx + 5]) / 10) < 1e-6);
assert.equal(gridValue(g, 60, -100), null);
assert.equal(g.levels[1].nx, 20); assert.equal(g.levels[1].ny, 11);
assert.equal(g.levels[1].data[0], Math.max(samples[0], samples[1], samples[nx], samples[nx + 1]));

// thinned: the largest value of each block survives
const small = await decodeGrid(new Uint8Array(grib(samples, nx, ny)), 21);
assert.equal(small.thinned, 2); assert.equal(small.nx, 21); assert.equal(small.ny, 12);
assert.equal(small.levels[0].data[21 + 1], Math.max(samples[2 * nx + 2], samples[2 * nx + 3], samples[3 * nx + 2], samples[3 * nx + 3]));
assert.equal(small.levels[0].data[11 * 21 + 20], samples[22 * nx + 40]);
assert.ok(Math.abs(small.lat0 - 54.99) < 1e-9);
console.log('mrms: ok');
