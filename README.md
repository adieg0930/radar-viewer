# radar-viewer

AWIPS-style NEXRAD radar viewer that runs entirely in the browser. It reads the public
Level II and Level III buckets on AWS, decodes them itself and draws with WebGL.
No build step and no dependencies.

## Run it

    python3 serve.py          # then open http://localhost:8000

Or publish with GitHub Pages: repo **Settings → Pages → Deploy from a branch → main / (root)**.
On GitHub Pages the browser must be able to read the buckets directly. If it cannot,
run it with `serve.py`, which relays the requests.

## Using it

| Action | How |
|---|---|
| Pan / zoom | drag, mouse wheel, or pinch |
| Change radar | click a site marker, or use the site list |
| Tilt | ↑ / ↓ or the ▲ ▼ buttons (SAILS cuts appear in a second list) |
| Product | toolbar, or keys 1–9 |
| Panels | 1, 2 or 4 linked panels (key P); click a panel, then pick its product |
| Loop | choose a frame count, then space bar or Loop (← → steps) |
| Past events | enter a UTC time |
| Sample | move the cursor: value, azimuth, range and beam height |
| Your own files | **Open file** or drag a Level II / III file onto the map |

Shareable link example:
`#site=KTLX&time=2013-05-20T20:17Z&product=Z&panels=4&zoom=10&lat=35.33&lon=-97.55`

## Products

**Level II** (every tilt): Z, V, SRV, SW, ZDR, CC, PHI, KDP, ROT, NROT, DIV, TDS.

**Level III**: Z, V (0.5°–3.4°), SRM (0.5, 1.4, 2.4, 3.4°), ZDR, CC, KDP, HC (0.5°–3.4°),
HHC, EET, VIL, one hour and storm total precipitation.

### How the computed products work

* **Dealiasing** is region based (the approach Py-ART uses).
* **SRV** subtracts the storm motion set in Options (default 240° at 30 kt).
* **KDP** in Level II mode is a least squares slope of smoothed PHI over about 4 km.
  It is noisier than the RPG's KDP (Level III).
* **ROT / DIV** are linear least squares azimuthal shear and radial divergence (10⁻³ s⁻¹).
  Positive ROT is cyclonic.
* **NROT** is azimuthal shear from a tighter window divided by 0.01 s⁻¹. It is *not*
  GR2Analyst's NROT, so do not carry its thresholds over.
* **TDS** marks gates with Z ≥ 35 dBZ, CC ≤ 0.82, |ZDR| ≤ 3.5 dB and shear ≥ 0.006 s⁻¹
  within 1.5 km, below 3.5 km. Most thresholds are in Options. A blank panel means
  nothing met them. It is a screening aid, not a confirmation of a tornado.

## Color tables

**Color tables** accepts GRLevelX `.pal` files (`Color`, `Color4`, `SolidColor`, `RF`,
`Units`, `Step`, `Scale`) and AWIPS `.cmap`/`.xml` colormaps (set min and max).
Each product keeps its own table in your browser.

## Limits

* Level II volumes appear once the whole volume is finished, so "live" runs several
  minutes behind. Level III arrives sooner. (The real-time chunk feed is not used.)
* Level II files must be message type 31 (2008 onward).
* WSR-88D sites only; no TDWR.
* For situational awareness and study. Use official systems for warning decisions.

## Layout

    js/decode/     bzip2, Level II and Level III parsers
    js/products/   dealiasing, derived products, product list
    js/render/     WebGL map and geometry
    js/color/      .pal / .cmap parsing and default tables
    data/          sites, counties, states, highways, cities
    tests/         checks against MetPy and Py-ART, headless browser run

To add a product, add it to `js/products/registry.js`, compute it in `computeL2()`
and give it a table in `js/color/defaults.js`.

## Tests

    python3 tests/compare_metpy.py <level2 or level3 files>
    python3 tests/compare_dealias.py <level2 file>
    python3 tests/browser.py <MetPy staticdata dir> <screenshot dir>

## Data credits

NEXRAD data: NOAA, distributed on AWS by NSF Unidata. Boundaries: US Census via
[us-atlas](https://github.com/topojson/us-atlas). Highways: Natural Earth (public domain).
Cities: [GeoNames](https://www.geonames.org/) (CC BY 4.0).
