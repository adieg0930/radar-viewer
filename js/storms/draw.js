// Inflow arrows and updraft pulse labels on the map.
const near = (angle) => Math.abs(angle - 90);
export const inflowColor = (angle) => (near(angle) <= 30 ? '#ff5252' : near(angle) <= 60 ? '#ffd54f' : '#b0bec5');
export const pulseColor = (change) => (change >= 1.5 ? '#ff6b6b' : change <= -1.5 ? '#64b5f6' : '#fff');

function label(ctx, text, x, y, color) {
  ctx.lineWidth = 3; ctx.strokeStyle = '#000'; ctx.lineJoin = 'round';
  ctx.strokeText(text, x, y);
  ctx.fillStyle = color;
  ctx.fillText(text, x, y);
}

function arrow(ctx, [x1, y1], [x2, y2], color, width, head = 9) {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const path = () => {
    ctx.beginPath();
    ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
    ctx.moveTo(x2 - head * Math.cos(a - 0.5), y2 - head * Math.sin(a - 0.5));
    ctx.lineTo(x2, y2);
    ctx.lineTo(x2 - head * Math.cos(a + 0.5), y2 - head * Math.sin(a + 0.5));
    ctx.stroke();
  };
  const dash = ctx.getLineDash();
  ctx.lineWidth = width + 2.5; ctx.strokeStyle = '#000'; path();
  ctx.setLineDash(dash); ctx.lineWidth = width; ctx.strokeStyle = color; path();
}

const inside = (rect, [x, y]) => x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
const hits = (a, b) => a[0] < b[0] + b[2] && b[0] < a[0] + a[2] && a[1] < b[1] + b[3] && b[1] < a[1] + a[3];

/** The first of a few spots around (x, y) where a w x h box covers no other, or null. */
export function place(taken, x, y, w, h) {
  const spots = [[x - w - 8, y + 4], [x + 8, y + 4], [x - w - 8, y - h - 4], [x + 8, y - h - 4], [x - w / 2, y + 12], [x - w / 2, y - h - 12]];
  for (const [left, top] of spots) {
    const box = [left, top, w, h];
    if (!taken.some((t) => hits(t, box))) { taken.push(box); return box; }
  }
  return null;
}

/**
 * `project(lon, lat)` -> [x, y]. Storms without rotation get a dashed arrow.
 * Labels go where `taken` (boxes already used) leaves room.
 */
export function drawInflow(ctx, rect, storms, project, taken = []) {
  ctx.save();
  ctx.font = 'bold 12px ui-monospace, monospace';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle'; ctx.lineCap = 'round';
  const labels = [];
  for (const s of storms) {
    if (!s.inflow) continue;
    const { kdp, zdr, angle, km } = s.inflow;
    const a = project(kdp.lon, kdp.lat), b = project(zdr.lon, zdr.lat);
    if (!inside(rect, a) && !inside(rect, b)) continue;
    const color = inflowColor(angle);
    // storm motion, for comparison: a thin dashed white arrow
    const to = ((s.dir + 180) * Math.PI) / 180, long = Math.max(28, Math.hypot(b[0] - a[0], b[1] - a[1]) * 0.8);
    ctx.setLineDash([4, 4]);
    arrow(ctx, a, [a[0] + long * Math.sin(to), a[1] - long * Math.cos(to)], '#fff', 1, 6);
    ctx.setLineDash(s.mdaSR === null ? [7, 5] : []);
    arrow(ctx, a, b, color, 3);
    ctx.setLineDash([]);
    for (const [p, fill] of [[a, '#3ddc84'], [b, '#ff4fd8']]) {
      ctx.beginPath(); ctx.arc(p[0], p[1], 4.5, 0, 7);
      ctx.fillStyle = fill; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#000'; ctx.stroke();
    }
    // "?" when the storm table had no motion for this storm and an average stands in
    labels.push({ s, b, color, text: `${s.ident} ${Math.round(angle)}°${s.assumed ? '?' : ''} ${Math.round(km)}km`, rank: (s.mdaSR === null ? 0 : 1000) + 180 - near(angle) });
  }
  for (const { b, color, text } of labels.sort((p, q) => q.rank - p.rank)) {
    const box = place(taken, b[0], b[1], ctx.measureText(text).width + 4, 14);
    if (box) label(ctx, text, box[0] + 2, box[1] + 7, color);
  }
  ctx.restore();
}

/**
 * A small tag by each storm: column depth, its change, and the last few scans as
 * bars. Shallow, steady columns are left as a dot so the tags that matter fit.
 */
export function drawPulse(ctx, rect, list, project, taken = []) {
  ctx.save();
  ctx.font = 'bold 11px ui-monospace, monospace';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const rank = (p) => Math.abs(p.change ?? 0) * 10 + p.kft;
  for (const p of [...list].sort((a, b) => rank(b) - rank(a))) {
    const [x, y] = project(p.lon, p.lat);
    if (!inside(rect, [x, y])) continue;
    const change = p.change ?? 0;
    const color = pulseColor(change);
    ctx.beginPath(); ctx.arc(x, y, 3.5, 0, 7); ctx.fillStyle = color; ctx.fill();
    ctx.lineWidth = 1; ctx.strokeStyle = '#000'; ctx.stroke();
    if (p.kft < 5 && Math.abs(change) < 1.5) continue;
    const moved = Math.abs(change) >= 0.5 ? ` ${change > 0 ? '▲' : '▼'}${Math.abs(change).toFixed(1)}` : '';
    const text = `${p.ident} ${p.atLeast ? '≥' : ''}${Math.round(p.kft)}k${moved}`;
    const bars = p.history.length > 1 ? p.history.length : 0;
    const wide = ctx.measureText(text).width + 8;
    const box = place(taken, x, y, wide + bars * 4, 16);
    if (!box) continue;
    const [left, top, w, h] = box;
    ctx.fillStyle = '#000b'; ctx.fillRect(left, top, w, h);
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.strokeRect(left, top, w, h);
    ctx.fillStyle = color; ctx.fillText(text, left + 4, top + 8.5);
    const most = Math.max(8, ...p.history.filter((v) => v !== null));
    p.history.forEach((v, i) => {
      if (!bars || v === null) return;
      const tall = Math.max(1, (v / most) * 12);
      ctx.fillStyle = i === p.history.length - 1 ? color : '#888';
      ctx.fillRect(left + wide - 2 + i * 4, top + 14 - tall, 3, tall);
    });
  }
  ctx.restore();
}

/** A triangle and tag on each storm with a falling core or a downburst wind signature. */
export function drawCollapse(ctx, rect, list, project, taken = []) {
  ctx.save();
  ctx.font = 'bold 12px ui-monospace, monospace';
  ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
  const rank = (c) => (c.falling ? 1000 : 0) + (c.outflow ?? 0) + (c.marc ?? 0);
  const shown = [...list].sort((a, b) => rank(b) - rank(a))
    .map((c) => [c, ...project(c.lon, c.lat)]).filter(([, x, y]) => inside(rect, [x, y]));
  // every triangle first, so no tag is laid under one
  for (const [c, x, y] of shown) {
    const color = collapseColor(c);
    ctx.beginPath(); ctx.moveTo(x - 8, y - 6); ctx.lineTo(x + 8, y - 6); ctx.lineTo(x, y + 8); ctx.closePath();
    ctx.fillStyle = color; ctx.fill(); ctx.lineWidth = 1.5; ctx.strokeStyle = '#000'; ctx.stroke();
    taken.push([x - 8, y - 6, 16, 14]);
  }
  for (const [c, x, y] of shown) {
    const color = collapseColor(c);
    const parts = [c.ident];
    if (c.falling) parts.push(`core ▼${Math.round(c.drop * 0.00328084)}k`);
    if (c.outflow) parts.push(`out ${Math.round(c.outflow * 1.943844)}kt`);
    if (c.marc) parts.push(`MARC ${Math.round(c.marc * 1.943844)}kt`);
    const text = parts.join(' ');
    const box = place(taken, x, y, ctx.measureText(text).width + 8, 16);
    if (!box) continue;
    ctx.fillStyle = '#000b'; ctx.fillRect(...box);
    ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.strokeRect(...box);
    ctx.fillStyle = color; ctx.fillText(text, box[0] + 4, box[1] + 8.5);
  }
  ctx.restore();
}
export const collapseColor = (c) => (c.falling && c.outflow ? '#ff5252' : c.falling ? '#ff9800' : c.outflow ? '#4dd0e1' : '#ffd54f');
