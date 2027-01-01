// Draws the melting layer rings: dotted where an edge of the beam meets the layer,
// solid where the beam center does.

export function drawMelting(ctx, data, project, color, width) {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  for (const { level, points } of data.rings) {
    ctx.setLineDash(level === 1 || level === 4 ? [0.1, width * 2.5] : []);
    ctx.beginPath();
    points.forEach(([lon, lat], i) => {
      const [x, y] = project(lon, lat);
      if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
    });
    ctx.stroke();
  }
  ctx.restore();
}
