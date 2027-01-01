// The Clutter Regions window, laid out like the RPG's Clutter Regions Editor.
// The map is the radar's own clutter filter map (Level II message 15). The
// RPG's file names and download times are in no feed, so they show as N/A, and
// the region table is worked out from the map itself.
import { MISSING } from '../products/field.js';

const NM = 1.852; // km in a nautical mile
const CODES = [['No Filter', '#000000'], ['Bypass Map', '#f2a93b'], ['All Bins', '#9cba96']];
// the RPG's 16 level reflectivity colours, by the lowest dBZ of each
const LEVELS = [
  [5, '#00ecec'], [10, '#01a0f6'], [15, '#0000f6'], [20, '#00ff00'], [25, '#00c800'], [30, '#009000'],
  [35, '#ffff00'], [40, '#e7c000'], [45, '#ff9000'], [50, '#ff0000'], [55, '#d60000'], [60, '#c00000'],
  [65, '#ff00ff'], [70, '#9955c9'], [75, '#ffffff'],
];

const two = (n) => String(n).padStart(2, '0');
const stamp = (t, short) => {
  const d = new Date(t);
  const day = `${two(d.getUTCMonth() + 1)}/${two(d.getUTCDate())}/`;
  const hm = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`;
  return short ? `${day}${two(d.getUTCFullYear() % 100)} ${hm}Z` : `${day}${d.getUTCFullYear()} ${hm}:${two(d.getUTCSeconds())} UT`;
};

/** How far out one elevation segment's map reaches, km. */
const reach = (azimuths) => Math.max(1, ...azimuths.map((runs) => (runs.length ? runs[runs.length - 1][0] : 0)));

/**
 * One segment of the map (for each degree, zones of [end km, operation]) as the
 * editor's region list: the whole circle with the operation that covers most of
 * it, then each block of neighbouring degrees that differs from that.
 * Each region is { from, to } in degrees, { start, stop } in km, and op.
 */
export function regions(azimuths) {
  const area = [0, 0, 0];
  for (const runs of azimuths) {
    runs.forEach(([end, op], i) => { area[op] = (area[op] ?? 0) + end * end - (i ? runs[i - 1][0] ** 2 : 0); });
  }
  const base = area.indexOf(Math.max(...area));
  const done = [];
  let open = new Map(); // "start stop op" -> region still growing
  azimuths.forEach((runs, az) => {
    const next = new Map();
    // zones next to each other with the same operation are one zone
    const zones = [];
    runs.forEach(([end, op], i) => {
      const start = i ? runs[i - 1][0] : 0, last = zones[zones.length - 1];
      if (end <= start) return;
      if (last && last.op === op && last.stop === start) last.stop = end; else zones.push({ start, stop: end, op });
    });
    for (const z of zones) {
      if (z.op === base) continue;
      const key = `${z.start} ${z.stop} ${z.op}`;
      const region = open.get(key) ?? { ...z, from: az, to: az };
      region.to = az + 1;
      if (!open.has(key)) done.push(region);
      next.set(key, region);
    }
    open = next;
  });
  // a block that runs through north was found in two halves
  for (const head of done.filter((r) => r.from === 0 && r.to < 360)) {
    const tail = done.find((r) => r !== head && r.to === 360 && r.start === head.start && r.stop === head.stop && r.op === head.op);
    if (!tail) continue;
    tail.to = head.to;
    done.splice(done.indexOf(head), 1);
  }
  return [{ from: 0, to: 360, start: 0, stop: reach(azimuths), op: base }, ...done];
}

/** The round "Clutter Map" picture. */
function mapPicture(azimuths) {
  const R = 100, scale = R / reach(azimuths);
  const at = (az, r) => { const t = az * Math.PI / 180; return `${(100 + r * Math.sin(t)).toFixed(1)} ${(100 - r * Math.cos(t)).toFixed(1)}`; };
  // neighbouring degrees with the same zones are drawn as one wedge
  const spans = [];
  azimuths.forEach((runs, az) => {
    const key = JSON.stringify(runs), last = spans[spans.length - 1];
    if (last?.key === key) last.to = az + 1; else spans.push({ key, runs, from: az, to: az + 1 });
  });
  const wedges = spans.flatMap(({ runs, from, to }) => runs.map(([end, op], i) => {
    const r0 = (i ? runs[i - 1][0] : 0) * scale, r1 = end * scale;
    if (r1 <= r0) return '';
    const fill = CODES[op]?.[1] ?? '#888';
    if (to - from >= 360) { // a full ring
      return `<circle cx="100" cy="100" r="${((r0 + r1) / 2).toFixed(1)}" fill="none" stroke="${fill}" stroke-width="${(r1 - r0).toFixed(1)}"/>`;
    }
    const big = to - from > 180 ? 1 : 0;
    return `<path fill="${fill}" stroke="${fill}" stroke-width="0.4" d="M${at(from, r1)}A${r1} ${r1} 0 ${big} 1 ${at(to, r1)}L${at(to, r0)}A${r0} ${r0} 0 ${big} 0 ${at(from, r0)}Z"/>`;
  }));
  return `<svg viewBox="0 0 200 200" role="img" aria-label="Clutter map"><circle cx="100" cy="100" r="${R}" fill="#000"/>${wedges.join('')}</svg>`;
}

const radio = (on, act, label) => `<button class="radio${on ? ' on' : ''}" ${act ? `data-act="${act}"` : 'disabled'}><i></i>${label}</button>`;
const blue = (label, act) => `<button class="blue" ${act ? `data-act="${act}"` : 'disabled'}>${label}</button>`;

/** The window's HTML. `background` is { loading }, { error } or { field }. */
export function clutterHtml(map, { site, segment, nm, background }) {
  const close = '<button class="blue" data-view="main">Close</button>';
  if (!map) return `<div class="cre"><div class="bar">${close}</div><p>No clutter filter map in this data.</p></div>`;
  const n = Math.min(segment, map.segments.length - 1);
  const azimuths = map.segments[n];
  const unit = nm ? 'nm' : 'km';
  const dist = (km) => Math.round(nm ? km / NM : km);
  const list = regions(azimuths);
  const field = background?.field;
  const said = field ? `0.5° ${stamp(field.time, true)}` : background?.loading ? 'reading…' : background?.error ?? 'none within two hours';
  return `<div class="cre">
    <div class="bar">${close}${blue('File')}${blue('Undo')}${blue('Download')}<span class="group">Baseline:${blue('Restore')}${blue('Update')}</span><span class="padlock" title="Read only">🔒</span></div>
    <div class="files">
      <span>Last Downloaded File:</span><b>N/A</b><span>Time Last Downloaded:</span><b class="white">N/A</b>
      <span>Currently Displayed File:</span><b>In use at ${site ?? 'radar'}</b><span>Time Last Modified:</span><b class="white">${stamp(map.time)}</b>
    </div>
    <div class="pictures">
      <div class="left"><canvas width="600" height="600" aria-label="Clutter regions over reflectivity"></canvas>
        <div class="scale"><span><b>ND</b><i style="background:#000"></i></span>${LEVELS.map(([dbz, colour]) => `<span><b>${dbz}</b><i style="background:${colour}"></i></span>`).join('')}<em>dBZ</em></div></div>
      <div class="right">${mapPicture(azimuths)}<div class="caption">Clutter Map</div>
        <div class="key">${[1, 2, 0].map((op) => `<span>${CODES[op][0]}</span><i style="background:${CODES[op][1]}"></i>`).join('')}</div></div>
    </div>
    <div class="opts"><span>Segment:</span>${map.segments.map((_, i) => radio(i === n, `seg${i}`, i + 1)).join('')}
      <span>Mode:</span>${radio(true, 'zoomhint', 'Zoom')}${radio(false, '', 'Sector')}${blue('Reset Zoom', 'unzoom')}
      <span class="group">Units${radio(!nm, 'ukm', 'km')}${radio(nm, 'unm', 'nm')}</span></div>
    <div class="opts"><span>Background:</span>${radio(true, 'zoomhint', `N0B - Base Reflectivity: ${said}`)}${radio(false, '', 'CFC Product')}${blue('Refresh', 'rebg')}</div>
    <div class="opts"><span>Change Background Product</span><select disabled><option>N0B - Base Reflectivity</option></select></div>
    <div class="opts table-head">${blue('Delete')}<span>Elevation Segment ${n + 1}</span></div>
    <table class="regions"><thead><tr><th>Region</th><th>Start Azimuth (deg)</th><th>Stop Azimuth (deg)</th><th>Start Range (${unit})</th><th>Stop Range (${unit})</th><th>Select Code</th></tr></thead>
    <tbody>${list.slice(0, 60).map((r, i) => `<tr><td class="blue">${i + 1}</td><td>${r.from}</td><td>${r.to % 360 || 360}</td><td>${dist(r.start)}</td><td>${dist(r.stop)}</td><td class="blue">${CODES[r.op]?.[0] ?? r.op}</td></tr>`).join('')}</tbody></table>
    ${list.length > 60 ? `<p class="note">And ${list.length - 60} more small regions.</p>` : ''}
    <p class="note">Map: the radar's own clutter filter map from Level II. Regions are worked out from it, so they may be split differently from the office's file. Tap the left picture to zoom. Segment 1 is the lowest.</p>
  </div>`;
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const COLOURS = LEVELS.map(([, colour]) => rgb(colour));

/** For each tenth of a degree, the ray of `field` that covers it, or -1. */
function rayTable(field) {
  const table = new Int32Array(3600).fill(-1);
  const half = Math.max(field.azWidth || 1, 0.5) / 2 + 0.05;
  field.az.forEach((az, ray) => {
    for (let t = Math.ceil((az - half) * 10); t <= (az + half) * 10; t++) table[(t + 3600) % 3600] = ray;
  });
  return table;
}

/**
 * The left picture: reflectivity on black, the outer circle, the regions that
 * differ from the rest, and the corner labels. `zoom` is { k, x, y } with the
 * centre in km east and north of the radar.
 */
export function paintClutter(canvas, map, { segment, zoom, field }) {
  const azimuths = map.segments[Math.min(segment, map.segments.length - 1)];
  const key = [map.time, segment, zoom.k, zoom.x, zoom.y, field?.time ?? 0].join();
  if (canvas.dataset.key === key) return;
  canvas.dataset.key = key;
  const ctx = canvas.getContext('2d');
  const size = canvas.width, mid = size / 2, max = reach(azimuths);
  const scale = (mid - 2) / max * zoom.k; // pixels per km
  ctx.fillStyle = '#000';
  ctx.fillRect(0, 0, size, size);
  if (field) {
    const img = ctx.getImageData(0, 0, size, size), table = rayTable(field);
    for (let py = 0; py < size; py++) {
      const north = zoom.y - (py + 0.5 - mid) / scale;
      for (let px = 0; px < size; px++) {
        const east = zoom.x + (px + 0.5 - mid) / scale;
        const gate = Math.floor((Math.hypot(east, north) * 1000 - field.firstGate) / field.gateSize + 0.5);
        if (gate < 0 || gate >= field.ngates) continue;
        const ray = table[Math.floor((Math.atan2(east, north) * 1800 / Math.PI + 3600) % 3600)];
        if (ray < 0) continue;
        const v = field.data[ray * field.ngates + gate];
        if (v === MISSING || !(v >= 5) || v > 100) continue;
        const colour = COLOURS[Math.min(COLOURS.length - 1, Math.floor(v / 5) - 1)];
        const o = (py * size + px) * 4;
        img.data[o] = colour[0]; img.data[o + 1] = colour[1]; img.data[o + 2] = colour[2];
      }
    }
    ctx.putImageData(img, 0, 0);
  }
  const cx = mid - zoom.x * scale, cy = mid + zoom.y * scale; // where the radar is
  const ring = (km) => { ctx.beginPath(); ctx.arc(cx, cy, km * scale, 0, 2 * Math.PI); ctx.stroke(); };
  ctx.strokeStyle = '#fff';
  ctx.lineWidth = 2.5;
  ring(max);
  for (const r of regions(azimuths).slice(1)) {
    if (r.to - r.from >= 360) {
      if (r.start > 0) ring(r.start);
      ring(r.stop);
      continue;
    }
    const a = (r.from - 90) * Math.PI / 180, b = (r.to - 90) * Math.PI / 180;
    ctx.beginPath();
    ctx.arc(cx, cy, r.stop * scale, a, b);
    ctx.arc(cx, cy, r.start * scale, b, a, true);
    ctx.closePath();
    ctx.stroke();
  }
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 19px Arial, sans-serif';
  const label = (lines, right, bottom) => {
    ctx.textAlign = right ? 'right' : 'left';
    lines.forEach((text, i) => ctx.fillText(text, right ? size - 6 : 6, bottom ? size - 30 + i * 21 : 22 + i * 21));
  };
  label(['CLUTTER REGIONS', stamp(map.time, true)], true, false);
  label(['PRODUCT', field ? stamp(field.time, true) : 'N/A'], false, true);
  label(['BYPASS MAP', 'N/A'], true, true);
}

/** The place, in km east and north, under a tap at (fx, fy) in 0..1 of the canvas. */
export function tapPlace(canvas, map, segment, zoom, fx, fy) {
  const max = reach(map.segments[Math.min(segment, map.segments.length - 1)]);
  const scale = (canvas.width / 2 - 2) / max * zoom.k;
  return { x: zoom.x + (fx - 0.5) * canvas.width / scale, y: zoom.y - (fy - 0.5) * canvas.width / scale };
}
