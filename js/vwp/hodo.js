// The hodograph and the table of wind numbers, as markup.
import { windAt, toWind, MAX_GAP } from './wind.js';

const BANDS = [[0, 1000, '#ff4fd8', '0–1'], [1000, 3000, '#ff4a3d', '1–3'], [3000, 6000, '#38e04a', '3–6'],
  [6000, 9000, '#f2e53c', '6–9 km']];

const dirKt = (w) => `${String(w.dir).padStart(3, '0')}° ${Math.round(w.kt)} kt`;
const wind = (uv) => (uv ? dirKt(toWind(uv)) : '—');

/** The hodograph, `size` pixels square. `a` is analyze()'s result. */
export function hodoSvg(profile, a, motion, size) {
  const pts = profile.points;
  const drawn = [...pts.filter((p) => p.m < 9000), windAt(pts, 9000)].filter(Boolean); // what sets the scale
  const marks = [['R', a.motions.right], ['L', a.motions.left], ['M', a.motions.mean],
    typeof motion === 'object' ? ['SRV', a.storm] : null].filter((m) => m && m[1]);
  // fit the winds, the storm motions and the origin, at one scale both ways
  const all = [{ u: 0, v: 0 }, ...drawn, ...marks.map((m) => m[1])];
  const us = all.map((p) => p.u), vs = all.map((p) => p.v);
  const span = Math.max(Math.max(...us) - Math.min(...us), Math.max(...vs) - Math.min(...vs), 30) * 1.16;
  const cu = (Math.max(...us) + Math.min(...us)) / 2, cv = (Math.max(...vs) + Math.min(...vs)) / 2;
  const k = size / span;
  const X = (u) => +(size / 2 + (u - cu) * k).toFixed(1), Y = (v) => +(size / 2 - (v - cv) * k).toFixed(1);
  const step = span > 110 ? 20 : 10;
  const far = Math.hypot(Math.abs(cu) + span / 2, Math.abs(cv) + span / 2);
  let rings = `<path d="M0 ${Y(0)}h${size}M${X(0)} 0v${size}" class="grid"/>`;
  for (let r = step; r < far; r += step) {
    rings += `<circle cx="${X(0)}" cy="${Y(0)}" r="${(r * k).toFixed(1)}" class="grid"/>`;
    // number each ring where it crosses whichever half-axis is on screen
    const at = [[r, 0], [0, r], [-r, 0], [0, -r]].find(([u, v]) => Math.abs(u - cu) < span / 2 - 12 / k && Math.abs(v - cv) < span / 2 - 12 / k);
    if (at) rings += `<text x="${X(at[0]) + 2}" y="${Y(at[1]) - 2}" class="faint">${r}</text>`;
  }
  // the area the selected storm's inflow sweeps through the lowest 3 km
  let swept = '';
  const three = a.layers[2];
  if (a.storm && !three.why) {
    const low = [pts[0], ...pts.filter((p) => p.m > pts[0].m && p.m < 3000), windAt(pts, 3000)];
    swept = `<path d="M${X(a.storm.u)} ${Y(a.storm.v)}${low.map((p) => `L${X(p.u)} ${Y(p.v)}`).join('')}Z" class="swept"/>`;
  }
  // one line per height band, cut at the band edges and broken at holes
  let lines = '';
  for (const [from, to, color] of BANDS) {
    const inside = [windAt(pts, from), ...pts.filter((p) => p.m > from && p.m < to), windAt(pts, to)].filter(Boolean);
    for (let i = 1; i < inside.length; i++) {
      const p = inside[i - 1], q = inside[i];
      const i0 = pts.findLastIndex((x) => x.m <= p.m), i1 = pts.findIndex((x) => x.m >= q.m);
      const hole = i0 >= 0 && i1 >= 0 && pts[i1].m - pts[i0].m > MAX_GAP;
      lines += `<path d="M${X(p.u)} ${Y(p.v)}L${X(q.u)} ${Y(q.v)}" stroke="${color}" class="trace${hole ? ' hole' : ''}"/>`;
    }
  }
  const ticks = [500, 1000, 2000, 3000, 4000, 5000, 6000, 9000].map((m) => {
    const p = windAt(pts, m);
    return p ? `<circle cx="${X(p.u)}" cy="${Y(p.v)}" r="7" class="tick"/><text x="${X(p.u)}" y="${Y(p.v) + 3}" class="mid tickn">${m < 1000 ? '.5' : m / 1000}</text>` : '';
  }).join('');
  const start = pts[0] ? `<circle cx="${X(pts[0].u)}" cy="${Y(pts[0].v)}" r="3.5" fill="#fff"/>` : '';
  const storms = marks.map(([name, uv]) => {
    const on = a.storm && Math.abs(uv.u - a.storm.u) < 0.01 && Math.abs(uv.v - a.storm.v) < 0.01;
    return `<g class="storm${on ? ' on' : ''}"><path d="M${X(uv.u) - 4} ${Y(uv.v) - 4}l8 8m0-8l-8 8"/><text x="${X(uv.u) + 7}" y="${Y(uv.v) + 4}">${name}</text></g>`;
  }).join('');
  const key = BANDS.map(([, , color, name], i) => `<text x="${6 + i * 34}" y="${size - 6}" style="fill:${color}">${name}</text>`).join('');
  return `<svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" role="img" aria-label="Hodograph">${rings}${swept}${lines}${start}${ticks}${storms}${key}</svg>`;
}

/** The numbers under it. */
export function statsHtml(profile, a, notes) {
  const rows = a.layers.map((l) => `<tr><th>${l.name}</th>${l.why ? '<td>—</td><td>—</td><td>—</td>'
    : `<td>${Math.round(l.shear.kt)}</td><td>${l.srh === null ? (l.name === '0–6 km' ? '' : '—') : Math.round(l.srh)}</td><td>${wind(l.mean)}</td>`}</tr>`).join('');
  const why = new Map(); // one line per reason, naming the layers it applies to
  for (const l of a.layers) if (l.why) why.set(l.why, [...(why.get(l.why) ?? []), l.name]);
  const missing = [...why].map(([reason, names]) => `${names.join(', ')}: ${reason}`);
  if (a.stormWhy) missing.push(`No Bunkers storm motion (${a.stormWhy}), so no SRH. Choose “SRV setting” to use that motion instead.`);
  const line = (name, value) => `<tr><th>${name}</th><td colspan="3">${value}</td></tr>`;
  const ft = (m) => `${(Math.round(m / 0.3048 / 100) * 100).toLocaleString('en-US')} ft AGL`;
  return `<table><thead><tr><th>Layer</th><th>Shear<br>kt</th><th>SRH<br>m²/s²</th><th>Mean wind</th></tr></thead><tbody>${rows}</tbody></table>`
    + '<table class="more"><tbody>'
    + line('Right mover', wind(a.motions.right))
    + line('Left mover', wind(a.motions.left))
    + line('0–6 km mean', wind(a.motions.mean))
    + line('SR inflow 0–1 km', a.inflow ? `from ${dirKt(a.inflow)}` : '—')
    + line('Critical angle', a.critical === null ? '—' : `${Math.round(a.critical)}°`)
    + line('Max wind ≤3 km', a.jet ? `${dirKt(a.jet)} at ${ft(a.jet.m)}` : '—')
    + '</tbody></table>'
    + [...missing, ...notes].map((t) => `<p>${t.replace(/[<&]/g, ' ')}</p>`).join('');
}
