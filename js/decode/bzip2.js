// Minimal bzip2 decompressor (NEXRAD Level II/III payloads are bzip2 compressed).
export function bunzip2(input) {
  let pos = 0, bitBuf = 0, bitCnt = 0;
  const readBits = (n) => {
    let v = 0;
    while (n > 0) {
      if (bitCnt === 0) {
        if (pos >= input.length) throw new Error('bzip2: unexpected end of data');
        bitBuf = input[pos++]; bitCnt = 8;
      }
      const take = n < bitCnt ? n : bitCnt;
      v = (v * (1 << take)) + ((bitBuf >>> (bitCnt - take)) & ((1 << take) - 1));
      bitCnt -= take; n -= take;
    }
    return v;
  };
  const readBit = () => {
    if (bitCnt === 0) {
      if (pos >= input.length) throw new Error('bzip2: unexpected end of data');
      bitBuf = input[pos++]; bitCnt = 8;
    }
    return (bitBuf >>> --bitCnt) & 1;
  };

  let out = new Uint8Array(Math.max(1 << 16, input.length * 6)), outLen = 0;
  const grow = (need) => {
    let n = out.length * 2;
    while (n < need) n *= 2;
    const o = new Uint8Array(n); o.set(out.subarray(0, outLen)); out = o;
  };

  if (input[0] !== 0x42 || input[1] !== 0x5a || input[2] !== 0x68) throw new Error('bzip2: bad magic');
  const blockMax = (input[3] - 48) * 100000;
  pos = 4;
  const tt = new Uint32Array(blockMax);

  for (;;) {
    const m1 = readBits(24), m2 = readBits(24);
    if (m1 === 0x177245 && m2 === 0x385090) break;
    if (m1 !== 0x314159 || m2 !== 0x265359) throw new Error('bzip2: bad block header');
    readBits(32); // block CRC (not checked)
    if (readBit()) throw new Error('bzip2: randomised blocks unsupported');
    const origPtr = readBits(24);

    const used16 = readBits(16);
    const seqToUnseq = [];
    for (let i = 0; i < 16; i++) {
      if (used16 & (0x8000 >>> i)) {
        const bits = readBits(16);
        for (let j = 0; j < 16; j++) if (bits & (0x8000 >>> j)) seqToUnseq.push(i * 16 + j);
      }
    }
    const alpha = seqToUnseq.length + 2;
    const nGroups = readBits(3);
    const nSel = readBits(15);
    const mtfG = [0, 1, 2, 3, 4, 5];
    const selectors = new Uint8Array(nSel);
    for (let i = 0; i < nSel; i++) {
      let j = 0;
      while (readBit()) { j++; if (j >= nGroups) throw new Error('bzip2: bad selector'); }
      const v = mtfG[j];
      while (j > 0) { mtfG[j] = mtfG[j - 1]; j--; }
      mtfG[0] = v; selectors[i] = v;
    }

    const tables = [];
    for (let t = 0; t < nGroups; t++) {
      const lens = new Uint8Array(alpha);
      let c = readBits(5);
      for (let i = 0; i < alpha; i++) {
        while (readBit()) c += readBit() ? -1 : 1;
        lens[i] = c;
      }
      const count = new Int32Array(21), first = new Int32Array(21), offset = new Int32Array(21);
      for (let i = 0; i < alpha; i++) count[lens[i]]++;
      let code = 0, off = 0, minL = 20, maxL = 1;
      for (let l = 1; l <= 20; l++) {
        first[l] = code; offset[l] = off;
        code = (code + count[l]) << 1; off += count[l];
        if (count[l]) { if (l < minL) minL = l; if (l > maxL) maxL = l; }
      }
      const perm = new Uint16Array(alpha);
      let k = 0;
      for (let l = 1; l <= 20; l++) for (let i = 0; i < alpha; i++) if (lens[i] === l) perm[k++] = i;
      tables.push({ count, first, offset, perm, minL, maxL });
    }

    const EOB = alpha - 1;
    const mtf = new Uint8Array(256);
    for (let i = 0; i < 256; i++) mtf[i] = i;
    const unzftab = new Int32Array(256);
    let n = 0, grp = 0, gpos = 0, tab = null, run = 0, runN = 1;
    for (;;) {
      if (gpos === 0) {
        if (grp >= nSel) throw new Error('bzip2: selector overflow');
        tab = tables[selectors[grp++]]; gpos = 50;
      }
      gpos--;
      let l = tab.minL, code = readBits(l);
      while (code - tab.first[l] >= tab.count[l]) {
        code = (code << 1) | readBit(); l++;
        if (l > tab.maxL) throw new Error('bzip2: bad huffman code');
      }
      const sym = tab.perm[tab.offset[l] + code - tab.first[l]];
      if (sym <= 1) { run += runN << sym; runN <<= 1; continue; }
      if (run) {
        const b = seqToUnseq[mtf[0]];
        if (n + run > blockMax) throw new Error('bzip2: block overflow');
        unzftab[b] += run;
        while (run--) tt[n++] = b;
        run = 0; runN = 1;
      }
      if (sym === EOB) break;
      let j = sym - 1;
      const v = mtf[j];
      while (j > 0) { mtf[j] = mtf[j - 1]; j--; }
      mtf[0] = v;
      const b = seqToUnseq[v];
      if (n >= blockMax) throw new Error('bzip2: block overflow');
      unzftab[b]++; tt[n++] = b;
    }

    // inverse BWT
    const cftab = new Int32Array(257);
    for (let i = 0; i < 256; i++) cftab[i + 1] = cftab[i] + unzftab[i];
    for (let i = 0; i < n; i++) {
      const b = tt[i] & 0xff;
      tt[cftab[b]++] |= (i << 8);
    }
    // inverse BWT walk + initial run-length decoding
    let p = tt[origPtr] >>> 8, last = -1, rl = 0;
    for (let i = 0; i < n; i++) {
      const e = tt[p]; const b = e & 0xff; p = e >>> 8;
      if (rl === 4) {
        if (outLen + b > out.length) grow(outLen + b);
        out.fill(last, outLen, outLen + b); outLen += b; rl = 0;
        continue;
      }
      if (b === last) rl++; else { rl = 1; last = b; }
      if (outLen >= out.length) grow(outLen + 1);
      out[outLen++] = b;
    }
  }
  return out.slice(0, outLen);
}
