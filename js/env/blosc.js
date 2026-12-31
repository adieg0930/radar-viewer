// Reader for the Blosc containers (LZ4, byte shuffled) that hold Zarr chunks.

/** Decode one LZ4 block into `out`; returns the number of bytes written. */
export function lz4(src, out) {
  let s = 0, d = 0;
  const extra = (n) => {
    if (n !== 15) return n;
    let b;
    do { b = src[s++]; n += b; } while (b === 255);
    return n;
  };
  while (s < src.length) {
    const token = src[s++];
    const literals = extra(token >> 4);
    for (let i = 0; i < literals; i++) out[d++] = src[s++];
    if (s >= src.length) break; // the last sequence is literals only
    const back = src[s] | (src[s + 1] << 8);
    s += 2;
    let length = extra(token & 15) + 4;
    if (!back || back > d || d + length > out.length) throw new Error('bad LZ4 data');
    for (let m = d - back; length > 0; length--) out[d++] = out[m++]; // may overlap itself
  }
  return d;
}

export function unblosc(bytes) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const flags = bytes[2], type = bytes[3];
  const total = view.getUint32(4, true), block = view.getUint32(8, true);
  if (bytes[0] !== 2) throw new Error('not a Blosc chunk');
  if (flags & 2) return bytes.slice(16, 16 + total); // stored as it is
  if (flags >> 5 !== 1) throw new Error('unsupported Blosc compression');
  const out = new Uint8Array(total);
  for (let b = 0; b * block < total; b++) {
    const size = Math.min(block, total - b * block);
    let at = view.getUint32(16 + 4 * b, true);
    // a full block is usually cut into one stream per byte of the value
    const split = !(flags & 16) && size === block && type <= 16 && block / type >= 128 ? type : 1;
    const part = size / split;
    const data = new Uint8Array(size);
    for (let n = 0; n < split; n++) {
      const length = view.getInt32(at, true);
      at += 4;
      const piece = bytes.subarray(at, at + length);
      if (length === part) data.set(piece, n * part);
      else if (lz4(piece, data.subarray(n * part, (n + 1) * part)) !== part) throw new Error('short Blosc block');
      at += length;
    }
    const to = out.subarray(b * block, b * block + size);
    if (!(flags & 1)) { to.set(data); continue; }
    const count = Math.floor(size / type);
    for (let k = 0; k < type; k++) for (let i = 0; i < count; i++) to[i * type + k] = data[k * count + i];
    to.set(data.subarray(count * type), count * type);
  }
  return out;
}
