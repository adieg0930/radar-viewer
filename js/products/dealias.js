// Region-based velocity dealiasing (same idea as Py-ART's dealias_region_based):
// label connected gates of similar velocity, then merge neighbouring regions,
// strongest shared boundary first, choosing the Nyquist fold that matches them.
import { MISSING, isValid } from './field.js';

export function dealias(field) {
  const { data, nrays, ngates } = field;
  const nyq = field.nyquist;
  const out = Float32Array.from(data);
  if (!nyq) return out;
  const interval = 2 * nyq;
  const N = nrays * ngates;
  const label = new Int32Array(N).fill(-1);
  const bin = new Int8Array(N).fill(-1);
  for (let i = 0; i < N; i++) {
    if (isValid(data[i])) bin[i] = Math.max(0, Math.min(2, Math.floor(((data[i] + nyq) / interval) * 3)));
  }
  // connected components (azimuth wraps)
  const stack = new Int32Array(N);
  const size = [];
  let nreg = 0;
  for (let s = 0; s < N; s++) {
    if (bin[s] < 0 || label[s] >= 0) continue;
    let top = 0, count = 0;
    stack[top++] = s; label[s] = nreg;
    while (top) {
      const i = stack[--top]; count++;
      const r = (i / ngates) | 0, g = i - r * ngates;
      const nb = [g > 0 ? i - 1 : -1, g < ngates - 1 ? i + 1 : -1,
        ((r + 1) % nrays) * ngates + g, ((r - 1 + nrays) % nrays) * ngates + g];
      for (const j of nb) {
        if (j >= 0 && label[j] < 0 && bin[j] === bin[s]) { label[j] = nreg; stack[top++] = j; }
      }
    }
    size.push(count); nreg++;
  }
  if (!nreg) return out;

  // boundaries between regions, bridging small gaps of missing data
  const adj = Array.from({ length: nreg }, () => new Map()); // other -> [count, sum(mine - other)]
  const addEdge = (a, b, va, vb) => {
    let e = adj[a].get(b);
    if (!e) adj[a].set(b, (e = [0, 0]));
    e[0]++; e[1] += va - vb;
  };
  const link = (i, j) => {
    const a = label[i], b = label[j];
    if (a === b) return;
    addEdge(a, b, data[i], data[j]);
    addEdge(b, a, data[j], data[i]);
  };
  const GAP_RANGE = 40, GAP_AZ = 12;
  for (let r = 0; r < nrays; r++) {
    for (let g = 0; g < ngates; g++) {
      const i = r * ngates + g;
      if (label[i] < 0) continue;
      for (let k = g + 1; k < ngates && k <= g + GAP_RANGE; k++) {
        if (label[r * ngates + k] >= 0) { link(i, r * ngates + k); break; }
      }
      for (let k = 1; k <= GAP_AZ; k++) {
        const j = ((r + k) % nrays) * ngates + g;
        if (label[j] >= 0) { link(i, j); break; }
      }
    }
  }

  // greedy merge with a lazy max-heap keyed on boundary length
  const heap = [];
  const push = (item) => {
    heap.push(item);
    let c = heap.length - 1;
    while (c > 0) {
      const p = (c - 1) >> 1;
      if (heap[p][0] >= heap[c][0]) break;
      [heap[p], heap[c]] = [heap[c], heap[p]]; c = p;
    }
  };
  const pop = () => {
    const top = heap[0], last = heap.pop();
    if (heap.length) {
      heap[0] = last;
      let p = 0;
      for (;;) {
        let c = 2 * p + 1;
        if (c >= heap.length) break;
        if (c + 1 < heap.length && heap[c + 1][0] > heap[c][0]) c++;
        if (heap[p][0] >= heap[c][0]) break;
        [heap[p], heap[c]] = [heap[c], heap[p]]; p = c;
      }
    }
    return top;
  };
  for (let a = 0; a < nreg; a++) for (const [b, e] of adj[a]) if (a < b) push([e[0], a, b]);

  const parent = new Int32Array(nreg), fold = new Int32Array(nreg);
  const members = Array.from({ length: nreg }, (_, i) => [i]);
  const total = size.slice();
  for (let i = 0; i < nreg; i++) parent[i] = i;

  while (heap.length) {
    let [w, a, b] = pop();
    a = parent[a]; b = parent[b];
    if (a === b) continue;
    if (total[a] < total[b]) [a, b] = [b, a];
    const e = adj[a].get(b);
    if (!e || e[0] !== w) continue; // stale entry
    const k = Math.round(e[1] / e[0] / interval); // b must shift by k folds to match a
    // shift region b and everything already merged into it
    for (const m of members[b]) { parent[m] = a; fold[m] += k; members[a].push(m); }
    members[b] = [];
    total[a] += total[b];
    adj[a].delete(b); adj[b].delete(a);
    for (const [c, eb] of adj[b]) {
      const sum = eb[1] + eb[0] * k * interval; // b's values moved up by k folds
      let ea = adj[a].get(c);
      if (!ea) adj[a].set(c, (ea = [0, 0]));
      ea[0] += eb[0]; ea[1] += sum;
      adj[c].delete(b);
      adj[c].set(a, [ea[0], -ea[1]]);
      push([ea[0], a, c]);
    }
    adj[b].clear();
  }

  // anchor each connected group so that its typical fold is zero
  const sum = new Float64Array(nreg), cnt = new Float64Array(nreg);
  for (let i = 0; i < N; i++) {
    const l = label[i];
    if (l < 0) continue;
    sum[parent[l]] += data[i] + fold[l] * interval;
    cnt[parent[l]]++;
  }
  for (let i = 0; i < N; i++) {
    const l = label[i];
    if (l < 0) { if (!(out[i] < -8000)) out[i] = MISSING; continue; }
    const root = parent[l];
    out[i] = data[i] + (fold[l] - Math.round(sum[root] / cnt[root] / interval)) * interval;
  }
  return out;
}
