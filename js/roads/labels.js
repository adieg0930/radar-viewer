// Road names written along the road, skipping any that would sit on another label.
const CELL_X = 40, CELL_Y = 16, REPEAT = 320; // CSS pixels

/** Cells of the label grid under a straight run of text from a to b. */
function cellsUnder([ax, ay], [bx, by]) {
  const length = Math.hypot(bx - ax, by - ay), cells = new Set();
  for (let s = 0; s <= length; s += 8) {
    const x = ax + ((bx - ax) * s) / length, y = ay + ((by - ay) * s) / length;
    for (const dy of [-6, 6]) cells.add(`${Math.floor(x / CELL_X)},${Math.floor((y + dy) / CELL_Y)}`);
  }
  return [...cells];
}

/** The point `s` pixels along a polyline whose running lengths are in `along`. */
function pointAt(points, along, s) {
  let i = 1;
  while (i < along.length - 1 && along[i] < s) i++;
  const f = (s - along[i - 1]) / ((along[i] - along[i - 1]) || 1);
  return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * f, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * f];
}

/**
 * Where to write the names: [{ name, x, y, angle }]. `roads` are { name, points,
 * box } in lon/lat, `taken` the grid cells other labels already use.
 */
export function placeNames(roads, { rect, view, project, measure, taken }) {
  const out = [], last = new Map();
  for (const { name, points, box } of roads) {
    if (box[2] < view[0] || box[0] > view[2] || box[3] < view[1] || box[1] > view[3]) continue;
    const screen = points.map(([lon, lat]) => project(lon, lat)), along = [0];
    for (let i = 1; i < screen.length; i++) along.push(along[i - 1] + Math.hypot(screen[i][0] - screen[i - 1][0], screen[i][1] - screen[i - 1][1]));
    const length = along[along.length - 1], width = measure(name) + 6;
    for (let s = width / 2; s <= length - width / 2; s += 40) {
      let a = pointAt(screen, along, s - width / 2), b = pointAt(screen, along, s + width / 2);
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < width * 0.93) continue; // too bent to read
      const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
      if (x < rect.x || x > rect.x + rect.w || y < rect.y || y > rect.y + rect.h) continue;
      if ((last.get(name) ?? []).some(([px, py]) => Math.hypot(px - x, py - y) < REPEAT)) continue;
      const cells = cellsUnder(a, b);
      if (cells.some((c) => taken.has(c))) continue;
      cells.forEach((c) => taken.add(c));
      if (b[0] < a[0]) [a, b] = [b, a]; // never upside down
      out.push({ name, x, y, angle: Math.atan2(b[1] - a[1], b[0] - a[0]) });
      (last.get(name) ?? last.set(name, []).get(name)).push([x, y]);
    }
  }
  return out;
}
