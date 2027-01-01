// GRIB2 for MRMS: a regular lat/lon grid, PNG or simple packing. The grids reach
// 14000 x 7000, so the picture is unpacked a row at a time and can be thinned on
// the way (keeping the largest value of each block, so peaks are not lost).
const gunzip = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

/** Unfilter a PNG and hand over each row of samples as it arrives. */
async function pngRows(u8, onRow) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = 8, width, height, bpp;
  const idat = [];
  while (p + 8 <= u8.length) {
    const len = dv.getUint32(p), type = String.fromCharCode(...u8.subarray(p + 4, p + 8));
    if (type === 'IHDR') {
      width = dv.getUint32(p + 8); height = dv.getUint32(p + 12);
      const depth = u8[p + 16], color = u8[p + 17];
      bpp = (depth / 8) * ({ 0: 1, 2: 3, 6: 4 }[color] ?? 1);
      if (depth < 8 || u8[p + 20]) throw new Error('PNG: unsupported layout');
    } else if (type === 'IDAT') idat.push(u8.subarray(p + 8, p + 8 + len));
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const stride = width * bpp;
  let row = new Uint8Array(stride), above = new Uint8Array(stride), filter = 0, x = -1, y = 0;
  const reader = new Blob(idat).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  for (;;) {
    const { value: chunk, done } = await reader.read();
    if (done) break;
    for (let i = 0; i < chunk.length && y < height;) {
      if (x < 0) { filter = chunk[i++]; x = 0; continue; }
      const end = Math.min(stride, x + chunk.length - i);
      if (filter === 0) { row.set(chunk.subarray(i, i + end - x), x); i += end - x; x = end; }
      else if (filter === 1) for (; x < end; x++) row[x] = chunk[i++] + (x >= bpp ? row[x - bpp] : 0);
      else if (filter === 2) for (; x < end; x++) row[x] = chunk[i++] + above[x];
      else if (filter === 3) for (; x < end; x++) row[x] = chunk[i++] + (((x >= bpp ? row[x - bpp] : 0) + above[x]) >> 1);
      else {
        for (; x < end; x++) {
          const a = x >= bpp ? row[x - bpp] : 0, b = above[x], c = x >= bpp ? above[x - bpp] : 0;
          const pa = Math.abs(b - c), pb = Math.abs(a - c), pc = Math.abs(a + b - 2 * c);
          row[x] = chunk[i++] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c);
        }
      }
      if (x === stride) {
        onRow(row, y++, bpp);
        [row, above] = [above, row];
        x = -1;
      }
    }
  }
  if (y !== height) throw new Error('PNG: cut short');
  return { width, height };
}

/** Max-pooled copies, each half the size of the one before (what a GPU calls mip levels). */
export function pyramid(data, nx, ny, count = 6) {
  const levels = [{ data, nx, ny }];
  while (levels.length < count && (nx > 1 || ny > 1)) {
    const from = levels[levels.length - 1];
    nx = Math.max(1, from.nx >> 1); ny = Math.max(1, from.ny >> 1);
    const to = new from.data.constructor(nx * ny);
    for (let j = 0; j < ny; j++) {
      const a = Math.min(2 * j, from.ny - 1) * from.nx, b = Math.min(2 * j + 1, from.ny - 1) * from.nx;
      for (let i = 0; i < nx; i++) {
        const l = Math.min(2 * i, from.nx - 1), r = Math.min(2 * i + 1, from.nx - 1);
        let v = from.data[a + l];
        if (from.data[a + r] > v) v = from.data[a + r];
        if (from.data[b + l] > v) v = from.data[b + l];
        if (from.data[b + r] > v) v = from.data[b + r];
        to[j * nx + i] = v;
      }
    }
    levels.push({ data: to, nx, ny });
  }
  return levels;
}

/**
 * Decode a (gzipped) GRIB2 file. The grid keeps the file's whole numbers X; a
 * value is (r + X * e) * d. Cell [0,0] is centred on lat0/lon0, rows go south.
 * `widest` is the most columns wanted: wider grids are thinned to fit.
 */
export async function decodeGrid(bytes, widest = 7000) {
  let u8 = bytes[0] === 0x1f && bytes[1] === 0x8b ? await gunzip(bytes) : bytes;
  if (String.fromCharCode(...u8.subarray(0, 4)) !== 'GRIB' || u8[7] !== 2) throw new Error('Not a GRIB2 file');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const signed32 = (o) => { const v = dv.getUint32(o); return v & 0x80000000 ? -(v & 0x7fffffff) : v; };
  const signed16 = (o) => { const v = dv.getUint16(o); return v & 0x8000 ? -(v & 0x7fff) : v; };
  let p = 16, grid, pack, body, code = '';
  while (p + 4 < u8.length && String.fromCharCode(...u8.subarray(p, p + 4)) !== '7777') {
    const len = dv.getUint32(p), num = u8[p + 4];
    if (num === 3) {
      if (dv.getUint16(p + 12) !== 0) throw new Error('GRIB2: not a lat/lon grid');
      grid = { nx: dv.getUint32(p + 30), ny: dv.getUint32(p + 34), lat: signed32(p + 46) / 1e6, lon: signed32(p + 50) / 1e6,
        dx: dv.getUint32(p + 63) / 1e6, dy: dv.getUint32(p + 67) / 1e6, scan: u8[p + 71] };
    } else if (num === 4) code = `${u8[6]},${u8[p + 9]},${u8[p + 10]}`; // discipline, category, number
    else if (num === 5) {
      pack = { template: dv.getUint16(p + 9), r: dv.getFloat32(p + 11), e: signed16(p + 15), d: signed16(p + 17), bits: u8[p + 19] };
    } else if (num === 6 && u8[p + 5] !== 255) throw new Error('GRIB2: bitmaps unsupported');
    else if (num === 7) body = u8.subarray(p + 5, p + len);
    p += len;
  }
  if (!grid || !pack) throw new Error('GRIB2: incomplete file');
  if (![0, 41].includes(pack.template)) throw new Error(`GRIB2: unsupported packing ${pack.template}`);

  const { nx, ny } = grid;
  const f = Math.max(1, Math.ceil(nx / widest));
  const w = Math.ceil(nx / f), h = Math.ceil(ny / f);
  const Type = pack.bits > 16 ? Uint32Array : Uint16Array;
  const data = new Type(w * h);
  const south = !(grid.scan & 0x40); // rows run north to south
  const put = (i, j, v) => {
    const k = (((south ? j : ny - 1 - j) / f) | 0) * w + ((i / f) | 0);
    if (v > data[k]) data[k] = v;
  };
  if (pack.bits && body?.length) {
    if (pack.template === 41) {
      const png = await pngRows(body, (row, j, bpp) => {
        const base = (((south ? j : ny - 1 - j) / f) | 0) * w;
        if (bpp === 2) {
          if (f === 1) for (let i = 0; i < nx; i++) data[base + i] = (row[2 * i] << 8) | row[2 * i + 1];
          else {
            for (let i = 0; i < nx; i++) {
              const v = (row[2 * i] << 8) | row[2 * i + 1], k = base + ((i / f) | 0);
              if (v > data[k]) data[k] = v;
            }
          }
          return;
        }
        for (let i = 0, o = 0; i < nx; i++) {
          let v = 0;
          for (let b = 0; b < bpp; b++) v = v * 256 + row[o++];
          put(i, j, v);
        }
      });
      if (png.width !== nx || png.height !== ny) throw new Error('GRIB2: picture and grid disagree');
    } else {
      const per = pack.bits;
      for (let k = 0, bit = 0; k < nx * ny; k++) {
        let v = 0;
        for (let left = per; left > 0;) {
          const take = Math.min(left, 8 - (bit & 7));
          v = v * 2 ** take + ((body[bit >> 3] >> (8 - (bit & 7) - take)) & ((1 << take) - 1));
          bit += take; left -= take;
        }
        put(k % nx, (k / nx) | 0, v);
      }
    }
  }
  const north = south ? grid.lat : grid.lat + (ny - 1) * grid.dy;
  const west = grid.lon > 180 ? grid.lon - 360 : grid.lon;
  return {
    levels: pyramid(data, w, h), nx: w, ny: h, code, template: pack.template, bits: pack.bits,
    lat0: north - ((f - 1) / 2) * grid.dy, lon0: west + ((f - 1) / 2) * grid.dx, dx: grid.dx * f, dy: grid.dy * f, thinned: f,
    r: pack.r, e: 2 ** pack.e, d: 10 ** -pack.d,
  };
}

/** The value in a cell, or null off the grid. */
export function gridValue(g, lat, lon) {
  const i = Math.round((((lon - g.lon0 + 540) % 360) - 180) / g.dx), j = Math.round((g.lat0 - lat) / g.dy);
  if (i < 0 || j < 0 || i >= g.nx || j >= g.ny) return null;
  return (g.r + g.levels[0].data[j * g.nx + i] * g.e) * g.d;
}
