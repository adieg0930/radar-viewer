// ProbSevere contours, drawn as AWIPS does: the inner line is colored by the probability of any
// severe weather, and an outer line, colored by ProbTor, appears when ProbTor is 3% or more.
export const TOR_RING = 3;

// Read from the AWIPS ProbSevere color bar (CIMSS Satellite Blog, May 2025).
const STOPS = [[0, 93, 88, 98], [5, 122, 78, 168], [10, 141, 68, 246], [20, 80, 78, 250], [30, 26, 87, 253], [40, 115, 170, 249],
  [50, 205, 235, 245], [60, 213, 185, 247], [70, 227, 125, 248], [80, 242, 57, 250], [85, 254, 3, 250], [100, 254, 3, 250]];

export function probColor(p) {
  const v = Math.max(0, Math.min(100, p ?? 0));
  let i = 1;
  while (i < STOPS.length - 1 && STOPS[i][0] < v) i++;
  const a = STOPS[i - 1], b = STOPS[i], f = (v - a[0]) / (b[0] - a[0]);
  return `rgb(${[1, 2, 3].map((k) => Math.round(a[k] + (b[k] - a[k]) * f)).join(',')})`;
}

/** The outline pushed `by` pixels outward, square to its edges, so long thin storms keep an even gap. */
export function grow(ring, by) {
  const points = ring.filter((p, i) => { const q = ring[(i + 1) % ring.length]; return Math.hypot(p[0] - q[0], p[1] - q[1]) > 0.5; });
  if (points.length < 3) return ring;
  const at = (i) => points[(i + points.length) % points.length];
  const turn = Math.sign(points.reduce((s, [x, y], i) => s + x * at(i + 1)[1] - at(i + 1)[0] * y, 0)) || 1;
  const normal = (a, b) => { const dx = b[0] - a[0], dy = b[1] - a[1], d = Math.hypot(dx, dy); return [(dy / d) * turn, (-dx / d) * turn]; };
  return points.map((p, i) => {
    const a = normal(at(i - 1), p), b = normal(p, at(i + 1));
    let x = a[0] + b[0], y = a[1] + b[1];
    const d = Math.hypot(x, y);
    if (d < 1e-6) [x, y] = a; else { x /= d; y /= d; }
    const reach = by / Math.max(0.5, x * a[0] + y * a[1]); // a sharp corner must not fly off
    return [p[0] + x * reach, p[1] + y * reach];
  });
}

function outline(ctx, points, color, width) {
  ctx.beginPath();
  points.forEach(([x, y], i) => { if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
  ctx.closePath();
  ctx.strokeStyle = '#000'; ctx.lineWidth = width + 2; ctx.stroke();
  ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke();
}

/** `view` is [west, south, east, north]; `project(lon, lat)` -> [x, y]. */
export function drawProbSevere(ctx, storms, view, project) {
  ctx.save();
  ctx.lineJoin = 'round';
  ctx.setLineDash([]);
  // strongest last, so it stays on top
  for (const s of [...storms].sort((a, b) => (a.severe ?? 0) - (b.severe ?? 0))) {
    const [x0, y0, x1, y1] = s.box;
    if (x1 < view[0] || x0 > view[2] || y1 < view[1] || y0 > view[3]) continue;
    for (const ring of s.rings) {
      const points = ring.map(([lon, lat]) => project(lon, lat));
      const width = s.severe >= 50 ? 4 : 2.5;
      if (s.tor !== null && s.tor >= TOR_RING) outline(ctx, grow(points, width / 2 + 4), probColor(s.tor), 2.5);
      if (s.severe !== null) outline(ctx, points, probColor(s.severe), width);
    }
  }
  ctx.restore();
}
