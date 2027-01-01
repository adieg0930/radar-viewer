// The RPG's Misc menu and its Model Data Viewer. The menu's other buttons act
// on the site's own computer, so only the viewer works here; it draws HRRR
// analysis fields where the RPG draws the model data it was sent.
const NM = 1.852; // km
export const HALF = 400; // km from the radar to each edge of the map
export const MB = [1000, 975, 950, 925, 900, 875, 850, 825, 800, 775, 750, 725, 700, 675, 650, 625, 600, 575, 550, 525, 500, 475, 450, 425, 400, 375, 350, 325, 300, 275, 250, 225, 200];
export const FIELDS = { T: 'Temperature', RH: 'Relative Humidity', SP: 'Surface Pressure' };
// the viewer's bar, coldest first
export const COLORS = ['#00f0f0', '#4682b4', '#0000e0', '#00f000', '#00c000', '#008c00', '#2e8b57', '#ffff00', '#ffd700', '#ffa500', '#ff0000', '#c80000', '#8b0000', '#ff00ff', '#9932cc', '#ffffff'];
const RGB = COLORS.map((c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)));
const RANGES = { T: [-60, 50], RH: [0, 100] };

const stamp = (t) => { const s = new Date(t).toISOString(); return `${s.slice(5, 7)}/${s.slice(8, 10)}/${s.slice(0, 4)} ${s.slice(11, 19)}`; };
const button = (label, view) => (view ? `<button class="steel-btn" data-view="${view}">${label}</button>` : `<button class="steel-btn" disabled>${label}</button>`);
const press = (act, label, on) => `<span class="press" data-act="${act}"><span class="radio${on ? ' on' : ''}"><i></i>${label}</span></span>`;

/** The first level at or above the ground, where the viewer opens. */
export const groundLevel = (surface) => MB.find((p) => p <= surface) ?? MB.at(-1);

/** The files a field needs: [set, level folder, variable]. */
export function wanted(field, level) {
  return field === 'SP'
    ? [['sfc', 'surface', 'PRES'], ['sfc', 'surface', 'HGT']]
    : ['TMP', 'DPT', 'HGT'].map((name) => ['prs', `${level}mb`, name]);
}

const es = (t) => Math.exp((17.67 * t) / (t + 243.5));

/** The field's value and height (m MSL) at a place: °C, % or mb. */
export function sample(grid, field, lat, lon) {
  const hgt = grid.get('HGT', lat, lon);
  if (field === 'SP') return { hgt, value: grid.get('PRES', lat, lon) / 100 };
  const t = grid.get('TMP', lat, lon) - 273.15;
  return { hgt, value: field === 'T' ? t : Math.min(100, (100 * es(grid.get('DPT', lat, lon) - 273.15)) / es(t)) };
}

/** Latitude and longitude `east`, `north` km from a place. */
export function offset(lat, lon, east, north) {
  const D = Math.PI / 180, d = Math.hypot(east, north) / 6371, a = Math.atan2(east, north);
  const p1 = lat * D;
  const p2 = Math.asin(Math.sin(p1) * Math.cos(d) + Math.cos(p1) * Math.sin(d) * Math.cos(a));
  const dl = Math.atan2(Math.sin(a) * Math.sin(d) * Math.cos(p1), Math.cos(d) - Math.sin(p1) * Math.sin(p2));
  return [p2 / D, lon + dl / D];
}

export const colorIndex = (value, [lo, hi]) => Math.max(0, Math.min(COLORS.length - 1, Math.floor(((value - lo) / (hi - lo || 1)) * COLORS.length)));

/** Colour every pixel of the map, once for a grid and field. */
function render(grid, field, size) {
  const rgba = new Uint8ClampedArray(size * size * 4);
  const values = new Float32Array(size * size);
  let lo = Infinity, hi = -Infinity;
  for (let y = 0, i = 0; y < size; y++) {
    for (let x = 0; x < size; x++, i++) {
      const [lat, lon] = offset(grid.lat, grid.lon, ((x + 0.5) / size * 2 - 1) * HALF, (1 - (y + 0.5) / size * 2) * HALF);
      const { value } = sample(grid, field, lat, lon);
      values[i] = value;
      if (value < lo) lo = value;
      if (value > hi) hi = value;
    }
  }
  const range = RANGES[field] ?? [Math.floor(lo), Math.ceil(hi)]; // pressure spans what is there
  for (let i = 0; i < values.length; i++) {
    const c = Number.isFinite(values[i]) ? RGB[colorIndex(values[i], range)] : [0, 0, 0];
    rgba.set([...c, 255], i * 4);
  }
  return { rgba, range };
}

/** Draw the field, range rings and azimuth lines; returns the scale's range. */
export function paint(canvas, grid, field, rings) {
  const size = canvas.width, g = canvas.getContext('2d');
  grid.painted ??= {};
  const got = grid.painted[field] ??= render(grid, field, size);
  g.putImageData(new ImageData(got.rgba, size, size), 0, 0);
  if (!rings) return got.range;
  const mid = size / 2, px = (km) => (km / HALF) * mid;
  g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 1; g.font = 'bold 11px system-ui, sans-serif'; g.textAlign = 'center';
  g.beginPath();
  for (let a = 0; a < 360; a += 30) {
    g.moveTo(mid, mid);
    g.lineTo(mid + Math.sin(a * Math.PI / 180) * size, mid - Math.cos(a * Math.PI / 180) * size);
  }
  g.stroke();
  for (let nm = 30; nm <= 210; nm += 30) {
    g.beginPath();
    g.arc(mid, mid, px(nm * NM), 0, 2 * Math.PI);
    g.stroke();
    g.fillText(`${nm} nm`, mid, Math.max(11, mid - px(nm * NM) - 3)); // the outer one stays on the map
  }
  return got.range;
}

/** What a tap at (fx, fy), fractions of the map, reads. */
export function probeAt(grid, field, fx, fy) {
  const east = (fx * 2 - 1) * HALF, north = (1 - fy * 2) * HALF;
  const { value, hgt } = sample(grid, field, ...offset(grid.lat, grid.lon, east, north));
  const az = Math.round((Math.atan2(east, north) * 180 / Math.PI + 360)) % 360;
  const unit = { T: ' C', RH: ' %', SP: ' mb' }[field];
  return {
    azran: `${az}° ${Math.round(Math.hypot(east, north) / NM)} nm`,
    hgt: Number.isFinite(hgt) ? `${(hgt * 3.28084 / 1000).toFixed(1)} kft` : '—',
    value: Number.isFinite(value) ? `${value.toFixed(field === 'T' ? 1 : 0)}${unit}` : '—',
  };
}

export const MISC_VIEWS = {
  misc: {
    title: 'Misc',
    html() {
      return `<div class="top">${button('Close', 'main')}</div>
        <div class="menu">${['Restore Adaptation Data', 'Save Adaptation Data', 'HCI Passwords', 'Hardware Configuration', 'View Log File'].map((l) => button(l)).join('')}${button('Model Data Viewer', 'modeldata')}</div>
        <p class="note">Grey buttons work only on the radar site's own computer.</p>`;
    },
  },
  modeldata: {
    title: 'Model Data Viewer',
    html(report, { mdv = {} }) {
      const { level, field = 'T', rings = true, grid, probe } = mdv;
      const range = grid?.data ? grid.data.painted?.[field]?.range ?? RANGES[field] : RANGES[field];
      const levels = MB.map((p) => `<button class="steel-btn${p === level ? ' chosen' : ''}" data-act="lv${p}">${p}</button>`).join('');
      const note = !grid ? '' : grid.loading ? 'Reading HRRR…' : grid.error ?? (grid.data ? '' : 'No HRRR analysis for this place and time.');
      const where = field === 'SP' ? `${FIELDS.SP}` : `${FIELDS[field]} Level: ${level ?? '—'} mb`;
      return `<div class="top">${button('Close', 'misc')}<b>HRRR 3 km</b></div>
        <div class="white">${where} · Valid Date/Time: ${grid?.data ? stamp(grid.data.valid) : 'N/A'} · Fcst Hour: ${grid?.data ? '00' : 'N/A'}</div>
        ${note ? `<p class="note">${note}</p>` : ''}
        <div class="mdv"><div class="map"><canvas width="480" height="480"></canvas></div>
          <div class="scale"><span>${range ? range[0] : ''}</span>${COLORS.map((c) => `<i style="background:${c}"></i>`).join('')}<span>${range ? range[1] : ''}</span></div></div>
        <table class="probe"><tbody>
          <tr><th>Left Button:</th><td>Interrogate</td><th>Azran:</th><td>${probe?.azran ?? ''}</td></tr>
          <tr><th>Middle Button:</th><td>N/A</td><th>Geoptl. Hgt.:</th><td>${probe?.hgt ?? ''}</td></tr>
          <tr><th>Right Button:</th><td>N/A</td><th>Value:</th><td>${probe?.value ?? ''}</td></tr></tbody></table>
        <div class="levels-mb">${levels}</div>
        <div class="mdv-switch">${button('Data Range')}
          <p><b>Filter:</b> <span class="radio"><i></i>On</span> <span class="radio"><i></i>Off</span></p>
          <p><b>Field:</b> ${press('fT', 'T', field === 'T')} ${press('fRH', 'RH', field === 'RH')} ${press('fSP', 'SP', field === 'SP')}</p>
          <p><b>Grid:</b> ${press('gridon', 'On', rings)} ${press('gridoff', 'Off', !rings)}</p></div>`;
    },
  },
};
