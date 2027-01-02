// Town and road names. A name that has been given room keeps it while the map is
// panned, so nothing blinks; the layout starts over only when the zoom or what
// is switched on changes. Positions are kept in mercator units (0..1) and room
// is measured in pixels at the zoom step the layout was made for.
const STEP = 0.25;  // zoom levels a layout lasts
const CELL = 64;    // pixels, for finding neighbors quickly
const REPEAT = 320; // pixels between two copies of one road name
const MOST = 3000;  // names held before starting over

class Space {
  cells = new Map();

  *keys([x0, y0, x1, y1]) {
    for (let x = Math.floor(x0 / CELL); x <= Math.floor(x1 / CELL); x++) {
      for (let y = Math.floor(y0 / CELL); y <= Math.floor(y1 / CELL); y++) yield `${x},${y}`;
    }
  }

  hits(box) {
    for (const key of this.keys(box)) {
      if (this.cells.get(key)?.some((o) => overlap(box, o))) return true;
    }
    return false;
  }

  add(box) {
    for (const key of this.keys(box)) (this.cells.get(key) ?? this.cells.set(key, []).get(key)).push(box);
  }
}

const overlap = (a, b) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** The point `s` along a polyline whose running lengths are in `along`. */
function pointAt(points, along, s) {
  let i = 1;
  while (i < along.length - 1 && along[i] < s) i++;
  const f = (s - along[i - 1]) / ((along[i] - along[i - 1]) || 1);
  return [points[i - 1][0] + (points[i][0] - points[i - 1][0]) * f, points[i - 1][1] + (points[i][1] - points[i - 1][1]) * f];
}

export class LabelLayout {
  constructor() { this.reset(''); }

  reset(key) {
    Object.assign(this, { key, townSpace: new Space(), roadSpace: new Space(), towns: new Set(), roads: [], seen: new WeakSet() });
  }

  /** Call before placing; `shown` names what is switched on. */
  at(zoom, shown = '') {
    const step = Math.floor(zoom / STEP) * STEP, key = `${step}|${shown}`;
    if (key !== this.key || this.towns.size + this.roads.length > MOST) this.reset(key);
    this.scale = 256 * 2 ** step;
  }

  /** True if this town has room for its name (dot at mx, my). */
  town(town, mx, my, width) {
    if (this.towns.has(town)) return true;
    const x = mx * this.scale, y = my * this.scale, box = [x - 3, y - 7, x + width + 6, y + 7];
    if (this.townSpace.hits(box)) return false;
    this.townSpace.add(box);
    this.towns.add(town);
    // towns matter more than road names already there
    this.roads = this.roads.filter((r) => !r.boxes.some((b) => overlap(box, b)));
    return true;
  }

  /** Give a road { name, points: [[lon, lat]] } its name, once. */
  road(road, mercator, measure, group) {
    if (this.seen.has(road)) return;
    this.seen.add(road);
    const line = road.points.map(([lon, lat]) => mercator(lon, lat).map((v) => v * this.scale)), along = [0];
    for (let i = 1; i < line.length; i++) along.push(along[i - 1] + Math.hypot(line[i][0] - line[i - 1][0], line[i][1] - line[i - 1][1]));
    const length = along[along.length - 1], width = measure(road.name) + 6;
    for (let s = width / 2; s <= length - width / 2; s += 40) {
      let a = pointAt(line, along, s - width / 2), b = pointAt(line, along, s + width / 2);
      const run = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (run < width * 0.93) continue; // too bent to read
      const x = (a[0] + b[0]) / 2, y = (a[1] + b[1]) / 2;
      if (this.roads.some((r) => r.name === road.name && Math.hypot(r.x - x, r.y - y) < REPEAT)) continue;
      const boxes = [];
      for (let d = 0; d <= run; d += 8) {
        const px = a[0] + ((b[0] - a[0]) * d) / run, py = a[1] + ((b[1] - a[1]) * d) / run;
        boxes.push([px - 5, py - 6, px + 5, py + 6]);
      }
      if (boxes.some((box) => this.townSpace.hits(box) || this.roadSpace.hits(box))) continue;
      boxes.forEach((box) => this.roadSpace.add(box));
      if (b[0] < a[0]) [a, b] = [b, a]; // never upside down
      this.roads.push({ name: road.name, group, x, y, mx: x / this.scale, my: y / this.scale, angle: Math.atan2(b[1] - a[1], b[0] - a[0]), boxes });
    }
  }
}
