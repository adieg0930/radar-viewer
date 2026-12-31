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

export const HC_LABELS = { 10: 'Biological', 20: 'Ground clutter', 30: 'Ice crystals', 40: 'Dry snow',
  50: 'Wet snow', 60: 'Light-mod rain', 70: 'Heavy rain', 80: 'Big drops', 90: 'Graupel', 100: 'Hail/rain',
  110: 'Large hail', 120: 'Giant hail', 140: 'Unknown', 150: 'Range folded' };

export const HC_CODES = { 10: 'BI', 20: 'GC', 30: 'IC', 40: 'DS', 50: 'WS', 60: 'RA', 70: 'HR', 80: 'BD',
  90: 'GR', 100: 'HA', 110: 'LH', 120: 'GH', 140: 'UK', 150: 'RF' };
