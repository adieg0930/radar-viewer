// Surface station plots on the map overlay.
import { category } from './metar.js';

export const CATEGORY_COLOR = { VFR: '#3ddc5a', MVFR: '#4aa8ff', IFR: '#ff5a4d', LIFR: '#e45cff' };
const RANK = { LIFR: 0, IFR: 1, MVFR: 2, VFR: 3 };
const COVER = { FEW: 0.25, SCT: 0.5, BKN: 0.75, OVC: 1 };

function label(ctx, str, x, y, color, align) {
  ctx.textAlign = align;
  ctx.strokeText(str, x, y);
  ctx.fillStyle = color;
  ctx.fillText(str, x, y);
}

function barb(ctx, dir, speed) {
  const a = (dir * Math.PI) / 180;
  const ux = Math.sin(a), uy = -Math.cos(a); // toward where the wind comes from
  const px = -uy, py = ux; // barbs sit clockwise of the staff (northern hemisphere)
  const len = 26, step = 4, blade = 9;
  const at = (d) => [ux * d, uy * d];
  const tip = (d, size) => [ux * (d + size * 0.35) + px * size, uy * (d + size * 0.35) + py * size];
  let left = Math.round(speed / 5) * 5;
  const path = new Path2D(), flags = new Path2D();
  path.moveTo(...at(5));
  path.lineTo(...at(len));
  let d = len;
  while (left >= 50) {
    flags.moveTo(...at(d)); flags.lineTo(...tip(d - step, blade)); flags.lineTo(...at(d - step * 1.3));
    flags.closePath();
    d -= step * 1.6; left -= 50;
  }
  while (left >= 10) { path.moveTo(...at(d)); path.lineTo(...tip(d, blade)); d -= step; left -= 10; }
  if (left >= 5) {
    if (d === len) d -= step; // a lone half barb is set in from the end
    path.moveTo(...at(d)); path.lineTo(...tip(d, blade / 2));
  }
  for (const [color, width] of [['#000', 3.4], ['#fff', 1.4]]) {
    ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(path);
  }
  ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.stroke(flags);
  ctx.fillStyle = '#fff'; ctx.fill(flags);
}

function station(ctx, ob, x, y, scale, picked) {
  const cat = category(ob);
  const color = CATEGORY_COLOR[cat] ?? '#bbb';
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  if (ob.spd !== null && ob.spd >= 3 && ob.dir !== null && ob.dir > 0) barb(ctx, ob.dir, ob.spd);

  // sky cover circle, coloured by flight category
  const amount = Math.max(0, ...ob.sky.map((l) => COVER[l.cover] ?? 0));
  ctx.beginPath(); ctx.arc(0, 0, 5, 0, 7);
  ctx.fillStyle = '#000'; ctx.fill();
  if (amount) {
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.arc(0, 0, 5, -Math.PI / 2, -Math.PI / 2 + amount * 2 * Math.PI); ctx.closePath();
    ctx.fillStyle = color; ctx.fill();
  }
  ctx.beginPath(); ctx.arc(0, 0, 5, 0, 7);
  ctx.strokeStyle = color; ctx.lineWidth = 1.6; ctx.stroke();
  if (ob.sky.some((l) => l.cover === 'VV')) { ctx.beginPath(); ctx.moveTo(-3.5, -3.5); ctx.lineTo(3.5, 3.5); ctx.moveTo(3.5, -3.5); ctx.lineTo(-3.5, 3.5); ctx.stroke(); }
  if (ob.spd === 0 || picked) { ctx.beginPath(); ctx.arc(0, 0, 8.5, 0, 7); ctx.strokeStyle = picked ? '#ffe14d' : '#fff'; ctx.lineWidth = 1.2; ctx.stroke(); }

  ctx.font = 'bold 11px ui-monospace, monospace';
  ctx.lineWidth = 3; ctx.strokeStyle = '#000';
  if (ob.t !== null) label(ctx, String(Math.round(ob.t)), -8, -6, '#ff8a7a', 'right');
  if (ob.td !== null) label(ctx, String(Math.round(ob.td)), -8, 14, '#7ee87e', 'right');
  const vis = ob.vis !== null && ob.vis < 7 ? fraction(ob.vis) : '';
  const wx = [vis, ob.wx].filter(Boolean).join(' ');
  if (wx) label(ctx, wx, -10, 4, '#ffd54f', 'right');
  if (ob.mslp !== null) label(ctx, String(Math.round(ob.mslp * 10) % 1000).padStart(3, '0'), 8, -6, '#eee', 'left');
  else if (ob.alti !== null) label(ctx, ob.alti.toFixed(2), 8, -6, '#eee', 'left');
  label(ctx, ob.id.replace(/^K/, ''), 8, 14, '#bbb', 'left');
  if (ob.gust !== null) label(ctx, `G${Math.round(ob.gust)}`, 0, 25, '#ffb74d', 'center');
  ctx.restore();
}

const fraction = (v) => {
  if (v >= 2.5) return String(Math.round(v));
  const q = Math.round(v * 4);
  return [String(q >> 2 || ''), ['', '¼', '½', '¾'][q % 4]].join('') || '0';
};

/**
 * Draw as many stations as fit without overlapping, worst flight category first.
 * Returns what was drawn as [{x, y, ob}] for tapping.
 */
export function drawStations(ctx, rect, obs, project, scale, pickedId) {
  // every station takes part in deciding who has room, on screen or not, so
  // that panning never changes which ones show
  const inside = [];
  for (const ob of obs) {
    const [x, y] = project(ob.lon, ob.lat);
    inside.push({ x, y, ob, rank: ob.station === pickedId ? -1 : RANK[category(ob)] ?? 4 });
  }
  inside.sort((a, b) => a.rank - b.rank || (a.ob.id < b.ob.id ? -1 : 1));
  const kept = [];
  for (const s of inside) {
    if (kept.some((d) => Math.abs(d.x - s.x) < 58 * scale && Math.abs(d.y - s.y) < 38 * scale)) continue;
    kept.push(s);
  }
  const drawn = kept.filter(({ x, y }) => x >= rect.x - 30 && x <= rect.x + rect.w + 30 && y >= rect.y - 30 && y <= rect.y + rect.h + 30);
  // most important last, so it ends up on top
  for (let i = drawn.length - 1; i >= 0; i--) station(ctx, drawn[i].ob, drawn[i].x, drawn[i].y, scale, drawn[i].ob.station === pickedId);
  return drawn;
}
