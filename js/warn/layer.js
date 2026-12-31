// Draws the watch, warning and advisory outlines on the map.
import { GROUPS } from './feed.js';

const COLOR = Object.fromEntries(GROUPS.map((g) => [g.id, g.color]));
const dashed = (a) => a.significance === 'Y' || a.group === 'sps';

/** The line color of one alert (NWS colors for watches: tornado yellow, severe pink). */
export function colorOf(a) {
  if (a.significance === 'Y' && a.group === 'flood') return '#7dffc0';
  if (a.group === 'watch' && a.phenomena === 'TO') return '#ffff66';
  return COLOR[a.group];
}

/**
 * `view` is [west, south, east, north] of the panel; `project(lon, lat)` -> [x, y].
 * `hidden` is a set of group ids.
 */
export function drawAlerts(ctx, alerts, hidden, view, project) {
  ctx.save();
  ctx.lineJoin = 'round';
  for (const a of alerts) {
    if (hidden.has(a.group)) continue;
    const [x0, y0, x1, y1] = a.box;
    if (x1 < view[0] || x0 > view[2] || y1 < view[1] || y0 > view[3]) continue;
    ctx.beginPath();
    for (const ring of a.rings) {
      ring.forEach(([lon, lat], i) => {
        const [x, y] = project(lon, lat);
        if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
      });
      ctx.closePath();
    }
    const color = colorOf(a);
    ctx.setLineDash(dashed(a) ? [7, 4] : []);
    if (a.polygon) {
      ctx.strokeStyle = '#000'; ctx.lineWidth = a.group === 'tor' || a.group === 'svr' ? 5 : 4;
      ctx.stroke();
      ctx.strokeStyle = color; ctx.lineWidth = a.group === 'tor' || a.group === 'svr' ? 2.6 : 2;
      ctx.stroke();
    } else {
      // county and zone products: a light wash, so the radar stays readable
      ctx.globalAlpha = 0.1; ctx.fillStyle = color; ctx.fill('evenodd');
      ctx.globalAlpha = 0.9; ctx.strokeStyle = color; ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.globalAlpha = 1;
    }
  }
  ctx.restore();
}
