# radar-viewer

AWIPS-style NEXRAD radar viewer that runs entirely in the browser. It reads the public
Level II and Level III buckets on AWS, decodes them itself and draws with WebGL.
It can overlay lightning and reads model temperatures and 50 dBZ heights at the cursor.
No build step and nothing to install.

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
| Past events | pick a date and type the UTC time in 24-hour form, such as 0337 |
| Rapid scan | **Rapid** (on by default): each tilt appears as the radar sends it |
| Sample | move the cursor (tap on a phone): value, range, beam height, model and hail lines |
| Couplet | right-click (long-press) A, then B, on SRV |
| Lightning | **⚡ Lightning**, check layers; tap a name at the bottom right to hide or show |
| Your own files | **Open file** or drag a Level II / III file onto the map |

Shareable link example:
`#site=KTLX&time=2013-05-20T20:17Z&product=Z&panels=4&zoom=10&lat=35.33&lon=-97.55`

## Products

**Level II** (every tilt): Z, V, SRV, SW, ZDR, CC, PHI, KDP, ROT, NROT, DIV, TDS.

**Level II, whole volume:** Z 0°C, Z −10°C, Z −20°C.

**Level III**: Z, V (0.5°–3.4°), SRM (0.5, 1.4, 2.4, 3.4°), ZDR, CC, KDP, HC (0.5°–3.4°),
HHC, EET, VIL, one hour and storm total precipitation.

### How the computed products work

* **Z 0°C, −10°C and −20°C** are reflectivity on those surfaces. The height of each
  round the radar comes from the HRRR analysis (one Open-Meteo profile where
  HRRR has nothing). Each point is interpolated in height between the beams just
  below and above it, out to 300 km. It is blank where no beam reaches that
  height, such as close to the radar, or where the air is colder all the way to
  the ground. They use the reflectivity color table.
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

## Rapid scan

With **Live** and **Rapid** on, Level 2 follows NOAA's real-time chunk feed. Each tilt
(including SAILS repeats) is replaced as soon as it is complete, so different tilts can
be a few minutes apart in age; the label shows the time of the one on screen. Until a
tilt has been rescanned it shows the previous scan. It downloads continuously (roughly
200 MB an hour, plus a few tens of MB at startup), and pauses when the page is hidden.
In Level 3 mode, Rapid checks for new products every 20 seconds instead of every minute.

## Lightning

* **GLM flashes**: GOES East or West flash locations over the last 5, 10 or 15 minutes,
  colored by age (from 2018).
* **CG density**: NLDN cloud-to-ground density over 1, 5, 15 or 30 minutes from MRMS.
  CONUS only, from about late 2020. It is a gridded density, not individual strikes.

Both follow the time of the radar frame on screen.

## METARs

On Level 2, METARs show only inside the radar's CWA and a set distance around
it: 200 miles unless changed under Options (100, 200, 300 or everywhere).
Level 3 and MRMS views show every station on screen.

The **METAR** button plots surface observations for the time on screen: temperature and dew point (°F),
wind barb (kt), gust, visibility and weather, sea level pressure (or altimeter), and a sky cover circle
coloured by flight category. Tap a station for the raw report. **Options → METAR → Plot size** scales the plots.
Data is from the Iowa Environmental Mesonet ASOS service (US stations, routine and special reports);
stations are thinned to avoid overlap and appear from zoom 5.
The service limits how often it can be asked, so requests are spaced out; if it refuses one, the legend says
"server busy, retrying", plots already on screen stay, and the viewer waits a minute or more before trying again.

## Couplet readout

On SRV (SRM in Level III) only, right-click (long-press on a phone) to set point A, then again for
point B. Drag either marker to fine tune it; a third right-click starts over and Esc clears.

* **ΔV** is the difference between the two gates, **Vrot** is ΔV / 2, **shear** is ΔV / separation.
* **EF2+ / EF4+** are SPC (Smith and Thompson) shares by 10 kt Vrot bin, as published in SHARPpy.
  They apply **only if a tornado is occurring** and are not a chance of a tornado.
* A warning appears when the pair falls outside how Vrot is normally sampled (lowest tilt, beam
  under 10,000 ft, points within 5 nm and across the beam, inbound with outbound).

## Cursor readout

* **T, Tw, RH** (relative to water) at the beam center height over the cursor, from the latest HRRR analysis
  (nearest hour, at the closest 3 km model point). It is a model value, not an observation.
  Tw is computed from the psychrometric equation.
* **50 dBZ top**: highest 50 dBZ echo in the column, from all Level II tilts,
  interpolated between beams. "≥" means it is still there on the highest beam.
* **50 dBZ hail height**: how high 50 dBZ has to reach for 1 inch hail, from the Donavon (2010)
  table by melting level, as reproduced in the NWS Corpus Christi
  [warning techniques document](https://www.weather.gov/media/crp/Severe_Weather_Warning_Techniques_Buchanan_2019.pdf).
  The line turns red when the observed echo (Level II) reaches it.

The HRRR values come from the public Zarr copy on AWS (`hrrrzarr`). The squares round the radar are
read in the background and the cursor is looked up from memory, with no request limit. The analysis
runs an hour or two behind the clock; the readout shows its valid time. Outside the HRRR area, or
when no recent analysis is there, the readout asks Open-Meteo instead (from March 2021; free for
non-commercial use, with request limits). To stay inside those it asks only once the cursor rests,
shares a point among places about 20 km apart, and stops until the limit resets. SCAN uses the same
allowance. Turn the readout off, or switch to °F, in Options.

## Warnings and CWAs

**⚠ Warnings** draws tornado, severe thunderstorm, flash flood and marine warnings,
tornado and severe watches, special weather statements, and flood warnings,
advisories and watches. They follow the time on screen. Tap inside one for its
details; storm-based warnings and statements also offer the full text. Data comes
from the Iowa Environmental Mesonet and is not a substitute for official NWS alerts.

**Options → CWA boundaries** turns the county warning area outlines on or off.
**Options → Counties** and **CWA boundaries** each have a line color and thickness control.
The CWA color marks the office whose area holds the radar on screen; the other offices are gray.
On MRMS grids, which belong to no one radar, every office gets the CWA color.
**Options → Bottom-right menu** (on by default) shows or hides the stack of buttons in that corner.
**Options → Radar info** (on by default) puts the VCP, gate and azimuth spacing and the scan's largest value top left.
With the source on **Level 3**, the product menu ends with **VWP**, the radar's VAD wind profile in its own window:
barbs by height for the last 1, 3 or 6 hours, colored by RMS as on the RPG product. Tap a barb for its time,
height, direction and speed. The window follows the radar and time on screen.
From zoom 7 the county and state lines are the Census Bureau's 1:500,000 boundaries
(trimmed to the shoreline), loaded as you pan; zoomed out, or if that service fails, the
bundled lines show.

**Roads and streets** appear in stages: interstates and U.S. highways first, the Census
Bureau's sharper lines from zoom 9, state highways from zoom 10, and local streets from
zoom 12. Highway names show from zoom 11 and street names from zoom 13. Options has a
switch and a color each for **Federal highways**, **State highways** and **Streets**. The
Census roads load as you pan (TIGERweb, U.S. only). Town and road names stay put while
you pan.

The window's second tab draws a hodograph for one of those times, with bulk
shear and mean wind for 0–500 m, 0–1, 0–3 and 0–6 km, storm-relative helicity,
Bunkers right and left movers, 0–1 km storm-relative inflow, critical angle and
the strongest wind below 3 km. It uses the radar's full wind table, plus the
nearest METAR wind (within 50 km) for the surface, which the radar cannot see.
A layer the data does not reach, or with a gap over 1.5 km, shows no number and
says why. Storm motion can also be the one set for SRV.

**Options → Cities** labels towns, more of them the further you zoom in. The larger ones come with the app
(GeoNames); from zoom 7 every incorporated town and census designated place in view is added from the
Census Bureau's TIGERweb service, with its 2020 population. Communities the Census does not list are not shown.

**Options → Melting layer** draws the four rings of the radar's Level III ML product for the tilt on screen,
dotted for the beam edges and solid for the beam center, in a color and thickness you choose.
The boundaries are the NWS November 2020 set, so a recent change may be missing.

In the SCAN window, **CWA Filter** keeps only storms inside the radar office's
area (or the one picked in Options), and **Unwarned** colors the ID of storms that
meet your criteria and have no warning: magenta for tornado, yellow for severe.
The starting thresholds are this viewer's own, not an office's AWIPS settings.

## SCAN tables

**SCAN** opens the storm CELL and MESO tables in a window over the map (drag its title bar to move it, its corner to resize it, and scroll
inside it), laid out like AWIPS SCAN: the same
columns, coloring thresholds, sorting and trend graphs.

- The menu bar follows AWIPS: **File** (save or restore your settings), **Configurations**,
  **Rank**, **Attributes** (choose columns), **Tables** (MESO), **Link to Frame**, **Tips** and the
  volume time. Items this viewer does not have are grayed out.
- Tap a column header to sort (again to reverse). **Rank → Default** is the radar's own order.
- Tap a storm ID to center on it. Tap a number for its trend over the last hour.
- Right click or long press an ID for the trend set (dbz, vil, cgRate; meso: llVr, llgtg, maxVr).
- Storm IDs are drawn on the map; tap one to select its row.

Where the values come from:

- Storm and meso attributes: the radar's own NCR and NMD products.
- cape, sreh: HRRR/GFS via Open-Meteo at the cell (sreh is computed, 0-3 km, Bunkers right mover).
  Blended between hourly values; cells within about 11 km share a model point.
- polh, svrwx, hvyPr: from digital VIL resampled to 4 km. East of 85°W polh and svrwx use the AWIPS
  regression. West of it they use AWIPS's VIL-only values, marked `*`, because the western
  regression as published gives nonsense with metric freezing levels.
- cgRate: NLDN 5 minute density within 10 km (CONUS). pPos shows N/A: no public polarity data.
- TVS is flagged in the CELL table, but there are no TVS or DMD detail tables.

`tests/live_scan.html?site=KPAH` shows the tables alone, without the map.

## Gust estimate (experimental)

The **Gust** product is Stewart's (1991) downdraft estimate, `w² = 20.63 × VIL − 3.125×10⁻⁶ × ET²` (m/s; VIL in kg/m², echo top ET in m),
worked out from every Level II tilt on a 1° × 1 km grid, plus a third of the model's mean wind in the lowest 5000 ft at the radar (HRRR). It is
shown in knots from 25 kt up. It estimates what a storm could produce; it does not measure wind. It was built for single "pulse" storms,
not squall lines or supercells. Where echo reaches the highest beam (near the radar) the top is unknown and nothing is drawn. On one test
volume its VIL ran about 12% under the radar's own VIL in strong cores.

## Storm overlays (experimental)

Turn on **Options → Experimental** to show the Inflow, Updraft and Collapse buttons, which add storm-by-storm analysis. Storm positions, IDs and motion come from the radar's own storm table (NCR); everything else
from Level II. Neither overlay has been verified against a set of past events, and neither is a tornado or severe-weather forecast.

**Inflow** draws an arrow from the centre of the heavy rain (high KDP, green dot) to the centre of the big drops (high ZDR, pink dot) on
the lowest tilt, with a dashed white arrow for storm motion. The number is the angle of the arrow clockwise from the motion: near +90°
means the big drops sit to the right of the storm's track. Loeffler and Kumjian (2018) and Loeffler et al. (2020) found separations
closer to 90° in tornadic supercells than in nontornadic ones, which tended toward parallel. The arrow colour (red within 30° of 90°,
yellow within 60°, grey otherwise) is a display choice of this viewer, **not** a published cutoff. The research covers supercells near the
radar; a dashed arrow marks a storm with no detected rotation, and "?" one whose motion is an average of the other storms. Storms beyond
100 km get no arrow.

**Updraft** tags each storm with the depth of its ZDR column (ZDR of 1 dB or more reaching above the 0 °C level, from the model) and the
change since the scan before, with bars for the last four scans. A growing column is a sign of a strengthening updraft. It is a weak
predictor of tornadoes. "≥" means the column was still there on the highest beam. The **ZDR col** product maps the same depth.

**Collapse** marks storms with a triangle for any of three downburst signs within 8 km:

- **core ▼**: the top of 50 dBZ has dropped 5 kft or more, and VIL 10 kg/m² or more, from the higher of the last two scans.
- **out**: wind spreading apart along the beam near the ground, 39 kt or more over 4 km (only within about 100 km, where the beam is low).
- **MARC**: converging wind along the beam 3 to 7 km up, 49 kt or more.

Those thresholds are this viewer's choices (MARC of about 50 kt is a common forecasting guide). Volume scans are 4 to 6 minutes apart, so a
quick collapse can be missed, and velocity across the beam is not seen at all.

The first use reads up to four volumes (tens of MB), then one for each new scan.

## Radar status

The **Status** button opens a read-only copy of the RPG's screens, filled from
the radar's own Level 2 messages: the Control/Status window (radome with the
elevation being scanned and a bar that closes as the cut finishes, VCP, SAILS,
MRLE, MPDA, AVSET, performance check, CMD and calibration values), VCP and Mode
Control (tap the radome or VCP table), RDA Alarms with device and text filters,
RDA Control and RDA Performance Data. Live, it follows the real-time feed; in
the archive it shows the volume on screen. The radar sends the wording of an
alarm only when the alarm starts or clears, so usually only its group is known.

RDA Alarms also lists the radar's past alarms, with times, from the National
Weather Service radar service (api.weather.gov; live radar only).

Also: Clutter Regions (the radar's clutter filter map), PRF Control (for each
cut, the pulse rate in Hz from the radar's own PRF table, the range it covers,
the PRF number and pulses), Environmental Data (the melting layer and VAD wind
profile, from Level III) and Console Messages (the office's free text outage
notices, from the Iowa Environmental Mesonet).

For the live radar it also reads the RPG's General Status Message and status
log, which give RPG state and operability, load shed, RPG alarms, the automatic
mode switching settings, mode conflict and the model data in use. The RPG Status
button shows the log. NOAA posts both on tgftp.nws.noaa.gov, which does not let
a web page read them, so they pass through a small Cloudflare Worker
(`relay/worker.js`) that serves only those two files. The log arrives in
three-hour batches, so what comes from it can lag by a few hours. Precip status
comes from the Level III one-hour accumulation product. PRF Mode and VAD Update
were not found in any of these and show N/A. Nothing here can control a radar.

## Color tables

**Color tables** accepts GRLevelX `.pal` files (`Color`, `Color4`, `SolidColor`, `RF`,
`Units`, `Step`, `Scale`) and AWIPS `.cmap`/`.xml` colormaps (set min and max).
Each product keeps its own table in your browser.

## Limits

* With Rapid off, Level II volumes appear only once the whole volume is finished, so
  "live" runs several minutes behind.
* Level II files must be message type 31 (2008 onward).
* WSR-88D sites only; no TDWR.
* For situational awareness and study. Use official systems for warning decisions.

## Layout

    js/decode/     bzip2, Level II and Level III parsers
    js/products/   dealiasing, derived products, product list
    js/lightning/  GLM and MRMS decoders and layers
    js/env/        model profile and hail technique
    js/vendor/     jsfive (HDF5 reader, public domain)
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
    node tests/scan.mjs <MetPy staticdata dir>
    node tests/rapid.mjs <directory of real-time chunk files>
    python3 tests/browser_rapid.py <directory of real-time chunk files> <screenshot dir>
    node tests/lightning.mjs <GLM .nc file> [<MRMS .grib2.gz file>]
    python3 tests/browser_lightning.py <MetPy staticdata dir> <GLM .nc file> <screenshot dir>

## Data credits

NEXRAD data: NOAA, distributed on AWS by NSF Unidata. GOES GLM and MRMS: NOAA open data.
Model data: NOAA HRRR through the University of Utah's [hrrrzarr](https://mesowest.utah.edu/html/hrrr/)
archive, and [Open-Meteo](https://open-meteo.com/) (CC BY 4.0). HDF5 reader:
[jsfive](https://github.com/usnistgov/jsfive). Boundaries: US Census via
[us-atlas](https://github.com/topojson/us-atlas). Highways: Natural Earth (public domain).
Cities: [GeoNames](https://www.geonames.org/) (CC BY 4.0).
