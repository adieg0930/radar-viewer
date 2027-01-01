// Built-in colour tables, written in .pal syntax so they double as examples.
export const DEFAULT_TABLES = {
  REF: `Units: dBZ
Step: 10
Color: -30 100 100 100 130 130 130
Color: 5 90 100 110 120 150 170
Color: 10 64 128 180 35 70 160
Color: 20 0 230 0 0 140 0
Color: 35 255 255 0 230 180 0
Color: 45 255 140 0 230 90 0
SolidColor: 50 255 0 0
Color: 55 190 0 0 140 0 0
Color: 60 255 0 255 180 0 180
Color: 65 150 80 200 110 50 170
Color: 70 255 255 255 200 200 200
Color: 80 120 120 120`,
  VEL: `Units: KTS
Step: 10
Color: -140 255 0 255
Color: -100 120 0 200
Color: -80 0 0 200
Color: -64 0 200 255
Color: -50 160 255 255
Color: -40 0 255 0
Color: -10 0 90 0
Color: -1 110 130 110
Color: 0 130 120 120
Color: 1 130 110 110
Color: 10 100 0 0
Color: 40 255 0 0
Color: 50 255 140 140
Color: 64 255 200 100
Color: 80 255 120 0
Color: 100 130 60 0
Color: 140 255 255 255
RF: 119 0 125`,
  SW: `Units: KTS
Step: 5
Color: 0 40 40 40
Color: 6 110 110 110
Color: 12 0 190 0
Color: 18 255 255 0
Color: 24 255 140 0
Color: 30 255 0 0
Color: 40 255 0 255
Color: 50 255 255 255`,
  ZDR: `Units: dB
Step: 1
Color: -8 40 40 40
Color: -2 130 130 130
Color: -0.5 200 200 200
Color: 0 140 120 180
Color: 0.5 0 60 190
Color: 1 0 200 220
Color: 1.5 0 200 80
Color: 2 255 255 0
Color: 3 255 140 0
Color: 4 230 0 0
Color: 5 160 0 0
Color: 6 255 100 200
Color: 8 255 255 255`,
  RHO: `Units: CC
Step: 0.1
Color: 0.2 20 20 70
Color: 0.45 40 40 160
Color: 0.65 60 100 230
Color: 0.75 100 180 250
Color: 0.8 90 230 90
Color: 0.85 200 240 40
Color: 0.9 255 210 0
Color: 0.93 255 120 0
Color: 0.95 230 20 0
SolidColor: 0.97 150 0 30
Color: 1.0 220 40 140
Color: 1.06 255 180 220`,
  PHI: `Units: deg
Step: 60
Color: 0 30 30 90
Color: 60 0 150 220
Color: 120 0 190 60
Color: 180 240 230 0
Color: 240 250 120 0
Color: 300 220 0 40
Color: 360 240 120 240`,
  KDP: `Units: deg/km
Step: 1
Color: -2 80 80 80
Color: -0.5 150 150 150
Color: 0 90 70 60
Color: 0.25 130 0 0
Color: 0.5 0 120 200
Color: 1 0 200 90
Color: 2 255 255 0
Color: 3 255 120 0
Color: 4 230 0 0
Color: 6 255 0 255
Color: 8 255 255 255`,
  ROT: `Units: 10^-3/s
Step: 5
Color4: -30 120 255 255 255
Color4: -12 0 120 255 255
Color4: -5 40 60 120 200
Color4: -2 40 40 40 0
Color4: 2 40 40 40 0
Color4: 5 130 50 30 200
Color4: 12 255 60 0 255
Color4: 20 255 230 0 255
Color4: 30 255 255 255 255`,
  NROT: `Units: NROT
Step: 0.5
Color4: -4 120 255 255 255
Color4: -2 0 140 255 255
Color4: -1 0 60 180 255
Color4: -0.3 40 40 40 0
Color4: 0.3 40 40 40 0
Color4: 0.5 90 70 60 200
Color4: 1 220 40 0 255
Color4: 1.5 255 140 0 255
Color4: 2 255 240 0 255
Color4: 3 255 0 255 255
Color4: 4 255 255 255 255`,
  DIV: `Units: 10^-3/s
Step: 5
Color4: -30 0 255 255 255
Color4: -10 0 90 255 255
Color4: -4 30 50 130 220
Color4: -2 40 40 40 0
Color4: 2 40 40 40 0
Color4: 4 130 40 40 220
Color4: 10 255 60 0 255
Color4: 30 255 255 0 255`,
  TDS: `Units: CC
Step: 0.1
Color: 0.2 255 255 255
Color: 0.5 255 0 255
Color: 0.7 200 0 120
Color: 0.82 140 0 70`,
  GUST: `Units: kt
Step: 10
SolidColor: 25 110 110 110
SolidColor: 30 70 130 180
SolidColor: 35 0 200 0
SolidColor: 40 250 230 0
SolidColor: 50 255 140 0
SolidColor: 58 230 0 0
SolidColor: 65 255 0 255
SolidColor: 75 255 255 255
`,
  ZDRC: `Units: kft
Step: 2
SolidColor: 1 70 130 180
SolidColor: 2 0 190 200
SolidColor: 4 0 200 0
SolidColor: 6 250 230 0
SolidColor: 8 255 140 0
SolidColor: 10 230 0 0
SolidColor: 13 255 0 255`,
  HC: `Units: class
SolidColor: 10 156 156 156
SolidColor: 20 118 118 118
SolidColor: 30 255 176 176
SolidColor: 40 0 255 255
SolidColor: 50 0 144 255
SolidColor: 60 0 251 144
SolidColor: 70 0 187 0
SolidColor: 80 208 208 96
SolidColor: 90 210 132 132
SolidColor: 100 255 0 0
SolidColor: 110 160 20 20
SolidColor: 120 255 255 0
SolidColor: 140 231 0 255
SolidColor: 150 119 0 125`,
  EET: `Units: kft
Step: 10
SolidColor: 0 90 90 90
SolidColor: 10 0 150 200
SolidColor: 20 0 90 220
SolidColor: 30 0 180 0
SolidColor: 40 240 230 0
SolidColor: 50 255 120 0
SolidColor: 60 230 0 0
SolidColor: 70 255 0 255`,
  VIL: `Units: kg/m2
Step: 10
Color: 0.5 90 90 90
Color: 5 0 130 200
Color: 15 0 190 0
Color: 30 240 230 0
Color: 40 255 120 0
Color: 50 230 0 0
Color: 60 255 0 255
Color: 80 255 255 255`,
  PRECIP: `Units: in
Step: 1
SolidColor: 0.01 120 120 120
SolidColor: 0.1 0 190 255
SolidColor: 0.25 0 100 255
SolidColor: 0.5 0 200 0
SolidColor: 1 255 255 0
SolidColor: 1.5 255 180 0
SolidColor: 2 255 100 0
SolidColor: 3 230 0 0
SolidColor: 4 160 0 0
SolidColor: 6 255 0 255
SolidColor: 8 150 80 200
SolidColor: 10 255 255 255`,
};

DEFAULT_TABLES.SRV = DEFAULT_TABLES.VEL;

// MRMS. "Scale" turns the file's metric values into the units shown.
const solid = (pairs) => pairs.map(([v, c]) => `SolidColor: ${v} ${c}`).join('\n');
const HAIL = solid([[0.1, '120 120 120'], [0.5, '0 190 255'], [0.75, '0 100 255'], [1, '0 200 0'], [1.5, '255 255 0'], [1.75, '255 180 0'], [2, '255 100 0'], [2.5, '230 0 0'], [3, '160 0 0'], [4, '255 0 255']]);
const RAIN = DEFAULT_TABLES.PRECIP.replace('Units: in', 'Units: in\nScale: 0.0393701');
const TEMPS = [[-40, '255 0 255'], [-30, '130 0 200'], [-20, '40 60 200'], [-10, '0 140 255'], [0, '170 230 255'], [0.01, '0 130 70'], [10, '80 200 40'], [20, '250 230 0'], [30, '255 110 0'], [40, '200 0 0'], [50, '255 150 200']];
const temps = (units, f) => `Units: ${units}\nStep: ${units === 'F' ? 20 : 10}\n${units === 'F' ? 'Scale: 1.8\nOffset: 32\n' : ''}${TEMPS.map(([c, rgb]) => `Color: ${f(c)} ${rgb}`).join('\n')}`;
// Equal-width steps ("Even: 1"): flat blocks, or ramps that finish at "End".
const ramps = (rows, end) => `Even: 1\nEnd: ${end}\n${rows.map(([v, from, to]) => `Color: ${v} ${from} ${to}`).join('\n')}`;
const flow = (v, end) => ramps([['110 110 110', '210 210 210'], ['255 255 0', '148 148 0'], ['255 122 0', '255 164 80'],
  ['255 108 108', '136 0 0'], ['139 0 130', '255 80 255'], ['0 0 255', '0 38 105']].map(([a, b], i) => [v[i], a, b]), end);
// QPE-to-FFG ratio and return period share one set of hot colours; below the first step is clear
const HOT = ['255 255 0', '255 227 0', '255 200 0', '255 181 0', '255 160 0', '178 0 0', '200 0 0', '224 0 0', '255 0 0',
  '255 0 255', '212 0 212', '171 0 171', '128 0 128'];
const blocks = (v, colors) => `Even: 1\nSolidColor4: 0 0 0 0 0\n${solid(v.map((x, i) => [x, colors[i]]))}`;
const RATIO = blocks([0.1, 0.2, 0.4, 0.6, 0.8, 1, 1.2, 1.4, 1.6, 1.8, 2, 2.25, 2.5, 2.75, 3, 3.5, 4, 5],
  ['140 140 140', '110 110 110', '80 80 80', '0 181 0', '0 156 0', ...HOT]);
const STEPS = blocks([1, 1.2, 1.4, 1.6, 1.8, 2, 3, 4, 6, 8, 10, 20, 30, 40, 50, 75, 100, 200],
  ['0 255 0', '0 228 0', '0 204 0', '0 180 0', '0 155 0', ...HOT]);
Object.assign(DEFAULT_TABLES, {
  MMESH: `Units: in\nScale: 0.0393701\n${HAIL}`,
  MQPE: RAIN,
  MRATE: `Units: in/hr\nScale: 0.0393701\n${solid([[0.01, '120 120 120'], [0.1, '0 190 255'], [0.25, '0 100 255'], [0.5, '0 200 0'], [1, '255 255 0'], [1.5, '255 180 0'], [2, '255 100 0'], [3, '230 0 0'], [4, '255 0 255'], [6, '255 255 255']])}`,
  MPROB: `Units: %\n${solid([[1, '90 90 90'], [10, '0 130 200'], [20, '0 180 180'], [30, '0 190 0'], [40, '150 210 0'], [50, '240 230 0'], [60, '255 170 0'], [70, '255 110 0'], [80, '230 0 0'], [90, '255 0 255']])}`,
  MSHI: `Units: SHI\n${solid([[1, '90 90 90'], [10, '0 130 200'], [30, '0 190 0'], [60, '240 230 0'], [100, '255 120 0'], [200, '230 0 0'], [400, '255 0 255'], [700, '255 255 255']])}`,
  MTRACK: `Units: 10^-3/s\nStep: 5\nColor4: 3 110 110 110 150\nColor4: 5 130 90 40 220\nColor4: 7 220 180 0 255\nColor4: 10 255 110 0 255\nColor4: 15 230 0 0 255\nColor4: 20 255 0 255 255\nColor4: 30 255 255 255 255`,
  MTOP: `Units: kft\nScale: 3.28084\n${DEFAULT_TABLES.EET.replace('Units: kft\n', '')}`,
  MVILD: `Units: g/m3\n${solid([[0.1, '90 90 90'], [1, '0 130 200'], [2, '0 190 0'], [3, '240 230 0'], [3.5, '255 120 0'], [4, '230 0 0'], [5, '255 0 255'], [6, '255 255 255']])}`,
  MTHICK: `Units: kft\nScale: 3.28084\n${solid([[-30, '110 110 110'], [0, '0 150 220'], [5, '0 190 0'], [10, '240 230 0'], [15, '255 140 0'], [20, '230 0 0'], [25, '255 0 255'], [30, '255 255 255']])}`,
  MHGT: `Units: kft\nScale: 0.00328084\n${solid([[0, '90 90 90'], [3, '0 150 200'], [6, '0 90 220'], [9, '0 180 0'], [12, '240 230 0'], [16, '255 120 0'], [22, '230 0 0'], [30, '255 0 255'], [40, '255 255 255']])}`,
  MCG: `Units: fl/km2/min\n${solid([[0.001, '255 233 74'], [0.01, '255 200 40'], [0.05, '255 154 31'], [0.1, '255 100 40'], [0.3, '255 59 48'], [0.7, '255 59 240'], [1.5, '255 255 255']])}`,
  MJUMP: `Units: level\n${solid([[0.5, '0 190 255'], [2, '240 230 0'], [3, '255 140 0'], [4, '230 0 0'], [6, '255 0 255']])}`,
  MFLAG: `Units: type\n${solid([[1, '0 190 0'], [3, '90 170 255'], [6, '230 40 30'], [7, '255 0 255'], [10, '140 220 160'], [91, '210 220 0'], [96, '255 140 0']])}`,
  MID: `Units: ID\n${solid([[1, '0 130 200'], [2, '0 190 190'], [3, '0 190 0'], [4, '150 210 0'], [5, '240 230 0'], [6, '255 140 0'], [7, '230 0 0'], [8, '255 0 255'], [9, '150 80 200'], [10, '255 255 255']])}`,
  // The FLASH scales follow the colour bars in WDTD's MRMS Products Guide (vlab.noaa.gov/web/wdtd).
  MARI: `Units: yr\n${STEPS}`,
  MFFG: `Units: ratio\nScale: 0.01\n${RATIO}`,
  MUNITQ: `Units: m3/s/km2\n${flow([0, 1, 2, 4, 6, 10], 20)}`,
  MFLOW: `Units: m3/s\n${flow([0, 1, 10, 100, 1000, 10000], 100000)}`,
  MSOIL: `Units: %\n${ramps([[0, '0 0 0', '125 125 125'], [50, '0 255 0', '0 148 0'], [75, '255 160 0', '255 255 0'], [85, '255 0 0', '180 0 0'], [95, '130 0 130', '255 0 255']], 100)}`,
  MQI: `Units: index\nStep: 0.2\nColor: 0.01 120 40 40\nColor: 0.3 230 90 0\nColor: 0.5 240 230 0\nColor: 0.7 0 190 0\nColor: 0.9 0 150 220\nColor: 1 255 255 255`,
  MTEMP: temps('C', (c) => c),
  MTEMPF: temps('F', (c) => (c === 0.01 ? 32.1 : Math.round(c * 1.8 + 32))),
});

export const HC_LABELS = { 10: 'Biological', 20: 'Ground clutter', 30: 'Ice crystals', 40: 'Dry snow',
  50: 'Wet snow', 60: 'Light-mod rain', 70: 'Heavy rain', 80: 'Big drops', 90: 'Graupel', 100: 'Hail/rain',
  110: 'Large hail', 120: 'Giant hail', 140: 'Unknown', 150: 'Range folded' };

/** Class names for the grids that hold a category (MRMS PrecipFlag codes from NOAA's flag table). */
export const FLAG_LABELS = { 0: 'No precipitation', 1: 'Warm stratiform rain', 3: 'Snow', 6: 'Convective rain', 7: 'Rain and hail',
  10: 'Cold stratiform rain', 91: 'Tropical/stratiform mix', 96: 'Tropical/convective mix' };
export const FLAG_CODES = { 1: 'warm', 3: 'snow', 6: 'conv', 7: 'hail', 10: 'cool', 91: 'trop s', 96: 'trop c' };

export const HC_CODES = { 10: 'BI', 20: 'GC', 30: 'IC', 40: 'DS', 50: 'WS', 60: 'RA', 70: 'HR', 80: 'BD',
  90: 'GR', 100: 'HA', 110: 'LH', 120: 'GH', 140: 'UK', 150: 'RF' };
