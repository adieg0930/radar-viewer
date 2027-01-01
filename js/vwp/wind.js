// Wind numbers from one profile: bulk shear, mean wind, storm motion
// (Bunkers), storm-relative helicity and the like. Winds are u/v in knots and
// heights meters above ground. A layer the data does not cover gives a reason
// instead of a number; nothing is extrapolated.
const FT = 0.3048, MS = 0.514444, RAD = Math.PI / 180;
export const MAX_GAP = 1500; // the widest hole (m) a layer is filled across
export const LOW_ENOUGH = 300; // without a surface wind, the lowest level must be this low (m)
const DEVIATE = 7.5 / MS; // Bunkers' 7.5 m/s off the mean wind, in kt

export const toUV = (dir, kt) => ({ u: -kt * Math.sin(dir * RAD), v: -kt * Math.cos(dir * RAD) });
/** {dir (from), kt} of a u/v wind. */
export const toWind = ({ u, v }) => ({ dir: (Math.round(Math.atan2(-u, -v) / RAD) + 360) % 360, kt: Math.hypot(u, v) });

/**
 * levels: the radar's [{ft MSL, dir, kt, rms}], surface: {dir, kt} or null.
 * Returns {points: lowest first [{m, u, v}], surface: whether one is in it}.
 */
export function buildProfile(levels, radarFt, surface) {
  const best = new Map(); // one wind a height: the one that fit best
  for (const l of levels) {
    const have = best.get(l.ft);
    if (!have || (l.rmsKt ?? l.rms ?? 99) < (have.rmsKt ?? have.rms ?? 99)) best.set(l.ft, l);
  }
  const points = [...best.values()].map((l) => ({ m: (l.ft - radarFt) * FT, ...toUV(l.dir, l.kt) }))
    .filter((p) => p.m > (surface ? 10 : 0)).sort((a, b) => a.m - b.m);
  if (surface) points.unshift({ m: 0, ...toUV(surface.dir, surface.kt) });
  return { points, surface: !!surface };
}

/** The wind at a height, or null outside the data. */
export function windAt(points, m) {
  const i = points.findIndex((p) => p.m >= m);
  if (i < 0) return null;
  const b = points[i];
  if (b.m === m) return { m, u: b.u, v: b.v };
  const a = points[i - 1];
  if (!a) return null;
  const f = (m - a.m) / (b.m - a.m);
  return { m, u: a.u + (b.u - a.u) * f, v: a.v + (b.v - a.v) * f };
}

const km = (m) => `${(m / 1000).toFixed(1)} km`;

/**
 * The points from height `from` to `to`: {points} or {why}. A layer starting at
 * the ground starts at the lowest data, if that is low enough to stand for it.
 */
export function layer({ points }, from, to) {
  if (!points.length) return { why: 'no winds' };
  const low = points[0].m;
  if (from === 0 && low > LOW_ENOUGH) return { why: `lowest wind is ${km(low)} up` };
  const a = from === 0 ? points[0] : windAt(points, from);
  if (!a) return { why: `no winds at ${km(from)}` };
  const top = points.at(-1).m;
  const b = windAt(points, to);
  if (!b) return { why: `winds stop at ${km(top)}` };
  const out = [a, ...points.filter((p) => p.m > a.m && p.m < to), b];
  // a hole counts between measured winds, so look past the cut ends
  const first = points.findLastIndex((p) => p.m <= a.m), last = points.findIndex((p) => p.m >= to);
  for (let i = first; i < last; i++) {
    if (points[i + 1].m - points[i].m > MAX_GAP) return { why: `gap from ${km(points[i].m)} to ${km(points[i + 1].m)}` };
  }
  return { points: out };
}

/** Height-weighted mean wind of a layer's points. */
export function meanWind(points) {
  let u = 0, v = 0, depth = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i], d = b.m - a.m;
    u += (a.u + b.u) / 2 * d;
    v += (a.v + b.v) / 2 * d;
    depth += d;
  }
  return depth ? { u: u / depth, v: v / depth } : { u: points[0].u, v: points[0].v };
}

export function shear(points) {
  const a = points[0], b = points.at(-1);
  return { u: b.u - a.u, v: b.v - a.v, kt: Math.hypot(b.u - a.u, b.v - a.v) };
}

/** Storm-relative helicity (m²/s²) for a storm moving with c = {u, v} kt. */
export function helicity(points, c) {
  let sum = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1], b = points[i];
    sum += (b.u - c.u) * (a.v - c.v) - (a.u - c.u) * (b.v - c.v);
  }
  return sum * MS * MS;
}

/** Bunkers' right and left movers and the 0–6 km mean wind, or {why}. */
export function bunkers(profile) {
  const deep = layer(profile, 0, 6000);
  if (deep.why) return { why: deep.why };
  const mean = meanWind(deep.points);
  const foot = layer(profile, 0, 500), head = layer(profile, 5500, 6000);
  if (foot.why || head.why) return { why: foot.why ?? head.why };
  const lo = meanWind(foot.points), hi = meanWind(head.points);
  const su = hi.u - lo.u, sv = hi.v - lo.v, size = Math.hypot(su, sv);
  if (!size) return { why: 'no shear to steer by' };
  const du = DEVIATE * sv / size, dv = -DEVIATE * su / size;
  return { right: { u: mean.u + du, v: mean.v + dv }, left: { u: mean.u - du, v: mean.v - dv }, mean };
}

export const LAYERS = [['0–500 m', 500], ['0–1 km', 1000], ['0–3 km', 3000], ['0–6 km', 6000]];

/**
 * Everything for a profile. `motion` is 'right', 'left' or a {dir, kt} given by
 * the user. Returns {motions, storm (u/v or null), stormWhy, layers, inflow,
 * critical, jet}.
 */
export function analyze(profile, motion) {
  const motions = bunkers(profile);
  const storm = typeof motion === 'object' ? toUV(motion.dir, motion.kt) : motions[motion] ?? null;
  const stormWhy = storm ? null : motions.why;
  const layers = LAYERS.map(([name, top]) => {
    const l = layer(profile, 0, top);
    if (l.why) return { name, why: l.why };
    return { name, shear: shear(l.points), mean: meanWind(l.points), srh: storm && top <= 3000 ? helicity(l.points, storm) : null };
  });
  let inflow = null;
  const one = layers[1];
  if (storm && !one.why) inflow = toWind({ u: one.mean.u - storm.u, v: one.mean.v - storm.v });
  // between the low-level shear and the storm-relative inflow at the ground
  let critical = null;
  const low = layer(profile, 0, 500);
  if (storm && !low.why) {
    const s = shear(low.points), a = low.points[0];
    const ru = storm.u - a.u, rv = storm.v - a.v;
    const size = s.kt * Math.hypot(ru, rv);
    if (size > 1) critical = Math.acos(Math.max(-1, Math.min(1, (s.u * ru + s.v * rv) / size))) / RAD;
  }
  let jet = null;
  for (const p of profile.points) {
    if (p.m <= 3000 && (!jet || Math.hypot(p.u, p.v) > jet.kt)) jet = { ...toWind(p), m: p.m };
  }
  return { motions, storm, stormWhy, layers, inflow, critical, jet };
}
