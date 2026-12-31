// Trend graph of one attribute over the last hour, drawn like the AWIPS one:
// 280x180, dots in the threshold color, beam swaths behind echo heights.
import { level } from './tables.js';
import { trendWindow } from './data.js';

export const GRAPH_W = 280, GRAPH_H = 180;
const X = 50, Y = 30, W = 200, H = 120;

const TILTS = {
  12: [0.5, 0.9, 1.3, 1.8, 2.4, 3.1, 4.0, 5.1, 6.4, 8.0, 10.0, 12.5, 15.6, 19.5],
  215: [0.5, 0.9, 1.3, 1.8, 2.4, 3.1, 4.0, 5.1, 6.4, 8.0, 10.0, 12.0, 14.0, 16.7, 19.5],
  35: [0.5, 0.9, 1.3, 1.8, 2.4, 3.1, 4.0, 5.1, 6.4],
  31: [0.5, 1.5, 2.5, 3.5, 4.5],
  121: [0.5, 1.5, 2.4, 3.4, 4.3, 6.0, 9.9, 14.6, 19.5],
};
TILTS[212] = TILTS[112] = TILTS[12];
TILTS[32] = TILTS[31];

/** Beam center height and width (kft) at a range in nautical miles. */
export function beamAt(elev, rngNm) {
  const r = rngNm * 1.852; // km
  const center = (r * Math.sin((elev * Math.PI) / 180) + (r * r) / (2 * 1.21 * 6371)) * 3.28084;
  return { center, width: r * Math.tan((0.95 * Math.PI) / 180) * 3.28084 };
}

/** The y axis grows when a value in the window is above the usual maximum. */
export function yScale([min, range, step], values) {
  const top = Math.max(min + range, ...values);
  const over = top > min + range;
  const labels = [];
  for (let v = min; v <= top + 1e-9; v += step) labels.push(+v.toFixed(2));
  let max = min + range;
  if (over) {
    let next = labels[labels.length - 1];
    if (next < top) { next += step; labels.push(+next.toFixed(2)); }
    max = next;
  }
  return { min, max, labels, over };
}

const hhmm = (t) => new Date(t).toISOString().slice(11, 16);

/**
 * `points` are {time, value}; `time` is that of the table being viewed.
 * `beam` = {vcp, rng} draws where the radar tilts sit at the cell.
 */
export function drawTrend(ctx, column, points, time, beam) {
  const { start, end } = trendWindow(time);
  const shown = points.filter((p) => p.value !== null && p.value !== undefined
    && p.time > start && p.time <= end && p.value >= column.graph[0]);
  const { min, max, labels, over } = yScale(column.graph, shown.map((p) => p.value));
  const px = (t) => X + ((t - start) / (end - start)) * W;
  const py = (v) => Y + H - ((v - min) / (max - min)) * H;

  ctx.fillStyle = 'rgb(225,225,225)';
  ctx.fillRect(0, 0, GRAPH_W, GRAPH_H);
  ctx.fillStyle = 'rgb(80,80,80)';
  ctx.fillRect(0, 0, GRAPH_W, 20);
  if (over) { ctx.fillStyle = 'rgb(225,192,203)'; ctx.fillRect(0, 20, X - 2, Y + H - 20); }
  ctx.fillStyle = '#fff';
  ctx.font = 'bold 11px Courier, monospace';
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(column.units ? `${column.key} (${column.units})` : column.key, GRAPH_W / 2, 10);

  if (beam && column.beam && TILTS[beam.vcp]) {
    ctx.save();
    ctx.beginPath(); ctx.rect(X, Y, W, H); ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    for (const el of TILTS[beam.vcp]) {
      const { center, width } = beamAt(el, beam.rng);
      const thick = Math.max(1, (width / (max - min)) * H);
      ctx.fillRect(X, py(center) - thick / 2, W, thick);
    }
    ctx.restore();
  }

  ctx.font = 'bold 9px Courier, monospace';
  ctx.textAlign = 'left';
  const decimals = column.graph[2] % 1 ? 1 : 0;
  const skip = Math.ceil(labels.length / 12);
  labels.forEach((v, i) => {
    const y = py(v);
    ctx.strokeStyle = 'rgb(190,190,190)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(X, y); ctx.lineTo(X + W, y); ctx.stroke();
    ctx.strokeStyle = '#000';
    ctx.beginPath(); ctx.moveTo(X - 10, y); ctx.lineTo(X, y); ctx.stroke();
    if (i % skip) return;
    ctx.fillStyle = '#000';
    ctx.fillText(v.toFixed(decimals), 5, y);
  });
  ctx.strokeStyle = '#000'; ctx.lineWidth = 3;
  ctx.beginPath(); ctx.moveTo(X, Y); ctx.lineTo(X, Y + H); ctx.lineTo(X + W, Y + H); ctx.stroke();
  ctx.textAlign = 'center'; ctx.fillStyle = '#000'; ctx.lineWidth = 1;
  for (let k = 0; k <= 4; k++) {
    const t = start + (k * (end - start)) / 4;
    ctx.beginPath(); ctx.moveTo(px(t), Y + H); ctx.lineTo(px(t), Y + H + 6); ctx.stroke();
    ctx.fillText(hhmm(t), px(t), Y + H + 15);
  }

  ctx.beginPath();
  shown.forEach((p, i) => (i ? ctx.lineTo(px(p.time), py(p.value)) : ctx.moveTo(px(p.time), py(p.value))));
  ctx.stroke();
  for (const p of shown) {
    ctx.beginPath();
    ctx.arc(px(p.time), py(p.value), 4, 0, 2 * Math.PI);
    ctx.fillStyle = level(column, p.value);
    ctx.fill(); ctx.stroke();
  }
  return shown.length;
}
