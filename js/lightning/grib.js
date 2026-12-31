// Just enough GRIB2 for MRMS: regular lat/lon grid with PNG packing.
const inflate = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('deflate'))).arrayBuffer());
export const gunzip = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

/** Grayscale/RGB PNG -> { width, height, bpp, pixels } (bytes, big endian samples). */
async function decodePng(u8) {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  let p = 8, width, height, bpp;
  const idat = [];
  while (p + 8 <= u8.length) {
    const len = dv.getUint32(p), type = String.fromCharCode(...u8.subarray(p + 4, p + 8));
    if (type === 'IHDR') {
      width = dv.getUint32(p + 8); height = dv.getUint32(p + 12);
      const depth = u8[p + 16], color = u8[p + 17];
      bpp = (depth / 8) * ({ 0: 1, 2: 3, 6: 4 }[color] ?? 1);
      if (depth < 8) throw new Error('PNG: unsupported bit depth');
    } else if (type === 'IDAT') idat.push(u8.subarray(p + 8, p + 8 + len));
    else if (type === 'IEND') break;
    p += 12 + len;
  }
  const raw = await inflate(new Uint8Array(await new Blob(idat).arrayBuffer()));
  const stride = width * bpp, out = new Uint8Array(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)], src = y * (stride + 1) + 1, dst = y * stride;
    for (let x = 0; x < stride; x++) {
      const a = x >= bpp ? out[dst + x - bpp] : 0, b = y ? out[dst - stride + x] : 0;
      let v = raw[src + x];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const c = y && x >= bpp ? out[dst - stride + x - bpp] : 0;
        const pp = a + b - c, pa = Math.abs(pp - a), pb = Math.abs(pp - b), pc = Math.abs(pp - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[dst + x] = v;
    }
  }
  return { width, height, bpp, pixels: out };
}

/** Return the grid cells with a value above zero as Float32Array [lon, lat, value, ...]. */
export async function positiveCells(u8) {
  if (String.fromCharCode(...u8.subarray(0, 4)) !== 'GRIB' || u8[7] !== 2) throw new Error('Not a GRIB2 file');
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const signed32 = (o) => { const v = dv.getUint32(o); return v & 0x80000000 ? -(v & 0x7fffffff) : v; };
  const signed16 = (o) => { const v = dv.getUint16(o); return v & 0x8000 ? -(v & 0x7fff) : v; };
  let p = 16, grid, pack, data;
  while (p + 4 < u8.length && String.fromCharCode(...u8.subarray(p, p + 4)) !== '7777') {
    const len = dv.getUint32(p), num = u8[p + 4];
    if (num === 3) {
      if (dv.getUint16(p + 12) !== 0) throw new Error('GRIB2: unsupported grid');
      grid = { ni: dv.getUint32(p + 30), nj: dv.getUint32(p + 34), lat1: signed32(p + 46) / 1e6, lon1: signed32(p + 50) / 1e6,
        di: dv.getUint32(p + 63) / 1e6, dj: dv.getUint32(p + 67) / 1e6, scan: u8[p + 71] };
    } else if (num === 5) {
      pack = { template: dv.getUint16(p + 9), r: dv.getFloat32(p + 11), e: signed16(p + 15), d: signed16(p + 17), bits: u8[p + 19] };
    } else if (num === 6 && u8[p + 5] !== 255) throw new Error('GRIB2: bitmaps unsupported');
    else if (num === 7) data = u8.subarray(p + 5, p + len);
    p += len;
  }
  const scale = 2 ** pack.e, dec = 10 ** -pack.d, out = [];
  if (!pack.bits || !data?.length) return new Float32Array(0); // constant field: nothing to plot
  if (pack.template !== 41) throw new Error(`GRIB2: unsupported packing ${pack.template}`);
  const { bpp, pixels } = await decodePng(data);
  const north = !(grid.scan & 0x40);
  for (let k = 0, o = 0; k < grid.ni * grid.nj; k++, o += bpp) {
    let x = 0;
    for (let b = 0; b < bpp; b++) x = x * 256 + pixels[o + b];
    const v = (pack.r + x * scale) * dec;
    if (v > 1e-6) {
      const i = k % grid.ni, j = (k / grid.ni) | 0;
      let lon = grid.lon1 + i * grid.di;
      if (lon > 180) lon -= 360;
      out.push(lon, grid.lat1 + (north ? -j : j) * grid.dj, v);
    }
  }
  return Float32Array.from(out);
}
