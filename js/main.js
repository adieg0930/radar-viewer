import { GLMap } from './render/gl.js';
import { mercX, mercY, invX, invY, inverse, destination, slantRange } from './render/geo.js';
import { splitRecords } from './decode/level2.js';
import { rpcWorker } from './data/rpc.js';
import { StatusPanel } from './rpg/panel.js';
import { listL2, listL3, latest, fetchObject, keyTime } from './data/s3.js';
import { StormMonitor, pulses, collapses, SCANS } from './storms/monitor.js';
import { drawInflow, drawPulse, drawCollapse } from './storms/draw.js';
import { RapidScan } from './data/rapid.js';
import { zFields, zMoment } from './data/ztime.js';
import { L2_PRODUCTS, L3_PRODUCTS, L3_TILTS } from './products/registry.js';
import { heightGrid, surfaceHeight } from './products/isotherm.js';
import { azimuthLookup, beamHeight, isValid, RF } from './products/field.js';
import { parsePal, parseCmap, buildLut, unitFactor, lutPosition } from './color/pal.js';
import { LIGHTNING, loadLightning, drawLightning, describe } from './lightning/layers.js';
import { Hrrr } from './env/hrrr.js';
import { fetchProfile, hasProfile, profileKey, atHeight, levelOf, donavon } from './env/profile.js';
import { DEFAULT_TABLES, HC_LABELS, HC_CODES, FLAG_LABELS, FLAG_CODES } from './color/defaults.js';
import { GROUPS as MRMS_GROUPS, HEIGHTS, product as mrmsProduct, regionFor } from './mrms/catalog.js';
import { keyAt, loadGrid } from './mrms/data.js';
import { gridValue } from './mrms/grid.js';
import { measure, intensityOdds } from './tools/couplet.js';
import { networksFor, latestAt, category } from './obs/metar.js';
import { MetarFeed } from './obs/feed.js';
import { within, bufferedBox } from './obs/buffer.js';
import { FineCounties, FINE_ZOOM } from './borders/counties.js';
import { RoadTier, TIERS } from './roads/census.js';
import { LabelLayout } from './roads/labels.js';
import { drawStations } from './obs/plot.js';
import { createScan } from './scan/ui.js';
import { AlertFeed, GROUPS, covers, shapeIndex, productText, productPage } from './warn/feed.js';
import { drawAlerts, colorOf } from './warn/layer.js';
import { ProbSevereFeed, MAX_AGE as PS_MAX_AGE } from './probsevere/feed.js';
import { drawProbSevere, probColor } from './probsevere/layer.js';
import { MeltingFeed } from './melting/feed.js';
import { CensusTowns } from './towns/census.js';
import { VwpFeed } from './vwp/feed.js';
import { VwpWindow } from './vwp/window.js';
import { drawMelting } from './melting/layer.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { return JSON.parse(localStorage.getItem(`radar.${k}`)) ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(`radar.${k}`, JSON.stringify(v)); } catch { /* storage unavailable */ } },
};

// county, CWA and melting layer line colors and widths (CSS pixels), adjustable under Options
const LINE_DEFAULTS = { countyColor: '#8c806b', countyWidth: 1, cwaColor: '#ff9e26', cwaWidth: 1.5, meltingColor: '#3cf03c', meltingWidth: 2,
  highwayColor: '#bf4d33', stateColor: '#5f93b8', streetColor: '#9e9ea8' };
const DEFAULT_OPTS = { ...LINE_DEFAULTS, legend: true, radarInfo: true, melting: false, smooth: false, counties: true, roads: true, stateRoads: true, streets: true, cities: true, sites: true, rings: false,
  env: true, fahrenheit: false, cwa: true, probsevere: false, metarSize: 130, metarMiles: 200, dealias: true, stormDir: 240, stormSpeed: 30, minDbz: 20, tdsDbz: 35, tdsCC: 0.82, tdsShear: 6, tdsHeight: 3500, experimental: false };

const state = {
  site: store.get('site', 'KPAH'),
  source: store.get('source', 'l2'),
  live: true,
  time: Date.now(),
  count: 5,
  nPanels: store.get('nPanels', 1),
  panels: store.get('products', ['Z', 'V', 'CC', 'ZDR']).map((p) => ({ product: p, field: null, note: '' })),
  active: 0,
  angle: 0.5,
  cut: -1,
  view: store.get('view', null),
  opts: { ...DEFAULT_OPTS, ...store.get('opts', {}) },
  frames: [], // [{time, key}] of the active timeline
  frame: 0,
  playing: false,
  localFile: null,
  rapid: store.get('rapid', true), // live Level 2 tilt by tilt
  ltg: store.get('ltg', []), // loaded lightning layers: [{id, visible}]
  inflow: store.get('inflow', false), // storm overlays
  pulse: store.get('pulse', false),
  collapse: store.get('collapse', false),
  glmMinutes: store.get('glmMinutes', 5),
  metar: store.get('metar', false),
  alerts: { on: true, off: [], ...store.get('alerts', {}) }, // warnings layer: on/off and hidden groups
  homeCwa: store.get('homeCwa', ''), // '' follows the radar
  mrmsHeight: store.get('mrmsHeight', 3), // km MSL, for the 3-D mosaics
};
/** The MRMS product a panel is showing, or null for a radar product. */
const mrmsOf = (id) => (id?.startsWith('mrms:') ? mrmsProduct(id.slice(5)) : null);
for (const p of state.panels) p.radar = mrmsOf(p.product) ? 'Z' : p.product; // what "MRMS off" goes back to
const ltgData = {}; // id -> latest result for the displayed frame

let sites = [];
const stage = $('stage'), overlay = $('overlay'), ctx = overlay.getContext('2d');
let map;
try { map = new GLMap($('gl')); } catch (e) { $('status').textContent = e.message; throw e; }
const engine = rpcWorker(new URL('./worker.js', import.meta.url));
const bzPool = Array.from({ length: Math.min(8, Math.max(2, (navigator.hardwareConcurrency || 4) - 1)) },
  () => rpcWorker(new URL('./decode/bzworker.js', import.meta.url)));
let cities = [];
// small towns are added to the bundled cities as the map is zoomed in
const towns = new CensusTowns({ onChange: () => { cities = towns.list; $('townNote').hidden = !towns.failed; draw(); } });

// ---------------------------------------------------------------- colour tables
const custom = store.get('tables', {});
const compiled = new Map();
function compile(kind, src) {
  const text = src?.text ?? DEFAULT_TABLES[kind];
  const table = /<color\b/i.test(text) ? parseCmap(text, src.min, src.max) : parsePal(text);
  const base = kind === 'SRV' ? 'VEL' : kind;
  return { kind, table, ...buildLut(table), factor: unitFactor(table, base), offset: table.offset, rf: table.rf };
}
function colorsFor(kind) {
  if (kind === 'MTEMP' && state.opts.fahrenheit) kind = 'MTEMPF';
  let c = compiled.get(kind);
  if (!c) {
    try { c = compile(kind, custom[kind]); } catch { delete custom[kind]; c = compile(kind); }
    compiled.set(kind, c);
  }
  return c;
}

// ---------------------------------------------------------------- data loading
function lru(max) {
  const m = new Map();
  return {
    get(k) { const v = m.get(k); if (v !== undefined) { m.delete(k); m.set(k, v); } return v; },
    set(k, v) { m.delete(k); m.set(k, v); while (m.size > max) m.delete(m.keys().next().value); },
    delete(k) { m.delete(k); },
    clear() { m.clear(); },
  };
}
const files = lru(24); // key -> Promise<bytes>
const summaries = lru(64); // key -> volume summary
const fields = lru(96); // request -> field
const loading = new Map();
const once = (k, fn) => {
  if (!loading.has(k)) loading.set(k, fn().finally(() => loading.delete(k)));
  return loading.get(k);
};

function getFile(bucket, key) {
  let p = files.get(key);
  if (!p) {
    p = fetchObject(bucket, key).catch((e) => { files.delete(key); throw e; });
    files.set(key, p);
  }
  return p;
}

const gunzip = async (u8) => new Uint8Array(await new Response(new Blob([u8]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());

/** A Level II file or chunk as its header and decompressed records. */
async function decodeL2(bytes) {
  if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await gunzip(bytes);
  const { header, records } = splitRecords(bytes);
  const out = await Promise.all(records.map((r, i) => (r.compressed
    ? bzPool[i % bzPool.length]({ bytes: r.data.slice() })
    : Promise.resolve(r.data.slice()))));
  return { header, records: out };
}

/** Read a volume file and give it to an engine; returns its summary. */
async function addVolume(to, key) {
  const { header, records: out } = await decodeL2(await getFile('l2', key));
  return to({ type: 'addVolume', args: { key, header, records: out } }, out.map((o) => o.buffer));
}

function loadVolume(key) {
  return once(`vol:${key}`, async () => {
    status(`Loading ${key.split('/').pop()}…`);
    const summary = await addVolume(engine, key);
    summaries.set(key, summary);
    status('');
    return summary;
  });
}

// ---------------------------------------------------------------- radar status
/** Which status data goes with what is on screen. */
function statusSource() {
  const local = state.localFile;
  if (local) {
    return { site: (local.level2 && summaries.get(local.key)?.icao) || state.site, live: false,
      id: local.level2 ? local.key : '', bytes: () => files.get(local.key) };
  }
  const site = state.site;
  if (state.live) return { site, live: true };
  const frame = state.frames[state.frame];
  if (state.source === 'l2') return { site, live: false, id: frame?.key ?? '', bytes: () => getFile('l2', frame.key) };
  // Level III frames: the volume file of the same time
  return { site, live: false, id: frame ? `${site}@${frame.time}` : '',
    bytes: async () => {
      const [key] = await latest((t) => listL2(site, t), frame.time, 1);
      if (!key) throw new Error(`No Level 2 volume for ${site} at that time`);
      return getFile('l2', key);
    } };
}
const statusPanel = new StatusPanel({
  el: $('rpg'), body: $('rpgBody'), source: statusSource, fahrenheit: () => state.opts.fahrenheit,
  profile: async (id, time) => {
    const site = sites.find((s) => s.id === id);
    return site ? (await model.at(site.lat, site.lon, time)).profile ?? null : null;
  },
  area: async (id, time, km, wanted) => {
    const site = sites.find((s) => s.id === id);
    return site ? model.area(site.lat, site.lon, time, km, wanted) : null;
  },
  decode: async (bytes) => (await decodeL2(bytes)).records,
});

// ---------------------------------------------------------------- rapid scan
const isRapidKey = (key) => !!key?.startsWith('rapid:');
const summaryOf = (key) => (isRapidKey(key) ? rapid.summary : summaries.get(key));
const rapidActive = () => state.rapid && state.live && state.source === 'l2' && !state.localFile;

const rapid = new RapidScan({
  engine,
  decode: decodeL2,
  onUpdate() {
    if (!rapidActive() || rapid.site !== state.site) { rapid.stop(); return; }
    const atEnd = state.frame >= state.frames.length - 1;
    state.frames = timelineFrames(listing.byProduct.l2 ?? []);
    state.frame = atEnd ? state.frames.length - 1 : Math.min(state.frame, state.frames.length - 1);
    if (!state.playing) show(); // a running loop picks it up on its own
  },
  onError: (message) => status(message, !!message),
});

/** Frames for the loop. With rapid scan the newest one is the live composite. */
function timelineFrames(keys) {
  const frames = keys.map((key) => ({ key, time: keyTime(key) }));
  if (!rapidActive() || rapid.site !== state.site || !rapid.summary) return frames;
  // if the chunk feed has stalled and a whole newer volume is out, show that instead
  if (frames.length && frames[frames.length - 1].time > rapid.summary.time) return frames;
  const older = frames.filter((f) => !rapid.scanTime || f.time < rapid.scanTime - 30000);
  return [...(state.count > 1 ? older.slice(1 - state.count) : []), { key: rapid.key, time: rapid.summary.time }];
}

// every new tilt makes a new field: drop the one it replaces to spare memory
const liveFields = new Map(); // product|tilt|cut -> cache id
function keepNewest(slot, id) {
  const old = liveFields.get(slot);
  if (old && old !== id) {
    const f = fields.get(old);
    if (f) map.forget(f);
    fields.delete(old);
  }
  liveFields.set(slot, id);
}

const tdsOpts = () => ({ minDbz: state.opts.tdsDbz, maxCC: state.opts.tdsCC, minShear: state.opts.tdsShear / 1000, maxHeight: state.opts.tdsHeight });
const computeOpts = () => ({ dealias: state.opts.dealias, stormDir: state.opts.stormDir, stormSpeed: state.opts.stormSpeed, minDbz: state.opts.minDbz, tds: tdsOpts() });

/** Index of the tilt nearest the selected angle that has this product. */
function tiltIndex(summary, product) {
  let best = -1;
  summary.tilts.forEach((t, i) => {
    if (t.cuts[product]?.length && (best < 0 || Math.abs(t.angle - state.angle) < Math.abs(summary.tilts[best].angle - state.angle))) best = i;
  });
  return best;
}

async function level2Field(key, product) {
  const live = isRapidKey(key);
  const summary = live ? rapid.summary : summaries.get(key) || await loadVolume(key);
  if (!summary) return null;
  const made = L2_PRODUCTS.find((x) => x.id === product);
  if (made?.wind) return gustVolumeField(key, summary, made);
  if (made?.volume) return volumeField(key, summary, made);
  const tilt = tiltIndex(summary, product);
  if (tilt < 0) return null;
  const opts = computeOpts();
  const { angle, sig } = summary.tilts[tilt];
  const id = `${key}|${live ? sig : ''}|${tilt}|${product}|${state.cut}|${JSON.stringify(opts)}`;
  let f = fields.get(id);
  if (f) return f;
  return once(id, async () => {
    const ask = () => engine({ type: 'compute', args: { key, tilt, product, cut: state.cut, opts } });
    let r = await ask();
    if (r.evicted && !live) { await loadVolume(key); r = await ask(); }
    if (r.field) {
      r.field.site = summary.icao || state.site;
      fields.set(id, r.field);
      if (live) keepNewest(`${product}|${angle}|${state.cut}`, id);
    }
    return r.field;
  });
}

/** A product made from every tilt and the model's heights of a temperature. */
async function volumeField(key, summary, { id: product, temp }) {
  const live = isRapidKey(key);
  const { site, time } = summary;
  const reading = model.peek(site.lat, site.lon, time).loading;
  if (reading) status('Reading model temperatures…');
  const iso = await heightGrid(site, time, model, fetchProfile, temp);
  if (reading) status('');
  const sig = live ? summary.tilts.map((t) => t.sig).join() : '';
  const id = `${key}|${sig}|${product}|${iso.source}|${iso.valid}`;
  const f = fields.get(id);
  if (f) return f;
  return once(id, async () => {
    const ask = () => engine({ type: 'compute', args: { key, tilt: 0, product, opts: { iso } } });
    let r = await ask();
    if (r.evicted && !live) { await loadVolume(key); r = await ask(); }
    if (r.field) {
      r.field.site = summary.icao || state.site;
      fields.set(id, r.field);
      if (live) keepNewest(product, id);
    }
    return r.field;
  });
}

/** The gust estimate: the whole volume plus the model's low-level wind at the radar. */
async function gustVolumeField(key, summary, { id: product }) {
  const live = isRapidKey(key);
  const { site, time } = summary;
  const wind = await model.lowWind(site.lat, site.lon, time).catch(() => null);
  const sig = live ? summary.tilts.map((t) => t.sig).join() : '';
  const id = `${key}|${sig}|${product}|${wind?.valid}`;
  const f = fields.get(id);
  if (f) return f;
  return once(id, async () => {
    const ask = () => engine({ type: 'compute', args: { key, tilt: 0, product, opts: { wind } } });
    let r = await ask();
    if (r.evicted && !live) { await loadVolume(key); r = await ask(); }
    if (r.field) {
      r.field.site = summary.icao || state.site;
      fields.set(id, r.field);
      if (live) keepNewest(product, id);
    }
    return r.field;
  });
}

async function level3Field(key) {
  let f = fields.get(key);
  if (f) return f;
  return once(key, async () => {
    const bytes = await getFile('l3', key);
    const { field } = await engine({ type: 'level3', args: { bytes } });
    if (field) {
      const [sss, code] = key.split('_');
      const p = L3_PRODUCTS.find((x) => (x.tilts
        ? code.slice(2) === (typeof x.suffix === 'function' ? x.suffix(code.slice(0, 2)) : x.suffix)
        : x.code === code));
      Object.assign(field, { site: sites.find((x) => x.id.slice(1) === sss)?.id ?? sss,
        product: p?.id ?? field.kind, table: p?.table ?? field.kind });
      fields.set(key, field);
    }
    return field;
  });
}

/** Mnemonic for a Level III product on the tilt nearest the selected angle. */
function l3Code(p) {
  if (!p.tilts) return p.code;
  const t = L3_TILTS.filter((x) => p.tilts === true || p.tilts.includes(x.id))
    .reduce((a, b) => (Math.abs(b.angle - state.angle) < Math.abs(a.angle - state.angle) ? b : a));
  return t.id + (typeof p.suffix === 'function' ? p.suffix(t.id) : p.suffix);
}

const productList = () => (state.source === 'l2' ? L2_PRODUCTS : L3_PRODUCTS);
const degrees = (t) => `${t < 0 ? '−' : ''}${Math.abs(t)} °C`;
/** Why a temperature surface has nothing on it. */
const bare = ({ temp, h }) => (h.some(Number.isFinite) ? `No echo at ${degrees(temp)}` : `Colder than ${degrees(temp)} all the way down`);
/** The name in labels. */
const short = (id) => mrmsOf(id)?.short ?? L2_PRODUCTS.find((p) => p.id === id)?.label ?? id;
/** Keep a panel's product valid when switching between Level 2 and Level 3. */
function mapProduct(id) {
  if (mrmsOf(id)) return id;
  const list = productList();
  if (list.some((p) => p.id === id)) return id;
  const alias = { SRV: 'SRM', SRM: 'SRV', HHC: 'CC', HC: 'CC' }[id];
  return list.some((p) => p.id === alias) ? alias : 'Z';
}

// ---------------------------------------------------------------- timeline
let listing = { sig: '', byProduct: {} };
let generation = 0;
const visiblePanels = () => state.panels.slice(0, state.nPanels);
const endTime = () => (state.live ? Date.now() + 600000 : state.time);

async function loadTimeline(keepFrame = false) {
  if (state.localFile) return show();
  const gen = ++generation;
  const site = state.site, end = endTime(), n = state.count;
  try {
    if (!keepFrame) status(`Listing ${site}…`);
    const byProduct = {};
    if (state.source === 'l2') {
      byProduct.l2 = await latest((t) => listL2(site, t), end, n);
    } else {
      // MRMS panels have no radar files; with nothing else up, reflectivity still sets the timeline
      const radar = visiblePanels().filter((panel) => !mrmsOf(panel.product));
      await Promise.all((radar.length ? radar : [{ product: 'Z' }]).map(async (panel) => {
        const p = L3_PRODUCTS.find((x) => x.id === panel.product);
        byProduct[panel.product] = await latest((t) => listL3(site, l3Code(p), t), end, n);
      }));
    }
    if (gen !== generation) return;
    listing = { byProduct };
    const main = byProduct.l2 ?? byProduct[state.panels[state.active].product] ?? Object.values(byProduct)[0] ?? [];
    const atEnd = state.frame >= state.frames.length - 1;
    state.frames = state.source === 'l2' ? timelineFrames(main) : main.map((key) => ({ key, time: keyTime(key) }));
    state.frame = keepFrame && !atEnd ? Math.min(state.frame, state.frames.length - 1) : state.frames.length - 1;
    if (!rapidActive()) rapid.stop();
    status('');
    const none = `No ${state.source === 'l2' ? 'Level 2 volumes' : 'Level 3 products'} found for ${site} at that time`;
    if (!state.frames.length) {
      for (const p of state.panels) { p.field = null; p.note = ''; }
      status(none, true);
      draw();
      if (!visiblePanels().some((p) => mrmsOf(p.product))) return; // MRMS does not need the radar
    }
    await show();
    // after the finished volume is on screen, start following the chunk feed
    if (gen === generation && rapidActive() && byProduct.l2.length) {
      const base = byProduct.l2.at(-1);
      rapid.start(site, base, keyTime(base), loadVolume);
    }
  } catch (e) {
    if (gen === generation) status(e.message, true);
  }
}

/** The moment an MRMS grid should match: now at the live end, else the frame. */
function mrmsMoment(frame) {
  if (state.localFile) return (state.localFile.field ?? summaries.get(state.localFile.key))?.time ?? Date.now();
  if (state.live && !state.playing && state.frame >= state.frames.length - 1) return Date.now();
  return frame?.time ?? (state.live ? Date.now() : state.time);
}
async function mrmsField(p, frame) {
  const key = await keyAt(regionFor(state.site), p, state.mrmsHeight, mrmsMoment(frame));
  // a running loop keeps several grids in memory, so each is kept at half the detail
  return key ? loadGrid(key, p, state.playing ? 3500 : 7000, (f) => map.forget(f)) : null;
}
/** Is there anything on the grid that the colour table would draw? */
function gridEmpty(f) {
  const top = f.levels[f.levels.length - 1].data;
  let most = 0;
  for (const x of top) if (x > most) most = x;
  const v = (f.r + most * f.e) * f.d, c = colorsFor(f.table);
  const at = v <= f.floor ? -1 : lutPosition(c, v * c.factor + c.offset);
  return at < 0 || c.lut[Math.min(2047, Math.floor(at * 2048)) * 4 + 3] === 0;
}

async function fieldFor(panel, frame) {
  const mrms = mrmsOf(panel.product);
  if (mrms) return mrmsField(mrms, frame);
  if (state.localFile) {
    return state.localFile.level2 ? level2Field(state.localFile.key, panel.product) : state.localFile.field;
  }
  if (!frame) return null;
  if (state.source === 'l2') return level2Field(frame.key, panel.product);
  const keys = listing.byProduct[panel.product] ?? [];
  let best = null;
  for (const k of keys) if (!best || Math.abs(keyTime(k) - frame.time) < Math.abs(keyTime(best) - frame.time)) best = k;
  return best ? level3Field(best) : null;
}

let showToken = 0;
async function show() {
  const token = ++showToken;
  const frame = state.frames[state.frame];
  await Promise.all(visiblePanels().map(async (panel) => {
    const mrms = mrmsOf(panel.product);
    try {
      if (mrms && !panel.field) status(`Loading ${mrms.name}…`);
      const f = await fieldFor(panel, frame);
      if (token !== showToken) return;
      if (mrms && $('status').textContent === `Loading ${mrms.name}…`) status('');
      panel.field = f;
      const region = regionFor(state.site);
      panel.note = mrms ? (!f ? `${mrms.short}: no file near this time${region === 'CONUS' ? '' : ` for ${region}`}`
        : gridEmpty(f) ? `${mrms.short}: nothing on the map right now` : '')
        : !f ? `${short(panel.product)}: not available` : panel.product === 'TDS' && !f.gates ? 'No debris signature found'
        : panel.product === 'GUST' && !f.gates ? 'No gust potential of 25 kt or more'
        : f.iso && !f.gates ? (f.kind === 'ZDRC' && f.iso.h.some(Number.isFinite) ? 'No ZDR columns' : bare(f.iso)) : '';
    } catch (e) {
      if (token !== showToken) return;
      panel.field = null; panel.note = `${short(panel.product)}: ${e.message}`;
      status(e.message, true);
    }
    draw();
  }));
  if (token !== showToken) return;
  syncTiltUi();
  draw();
  statusPanel.changed();
  columnCache.id = '';
  queueReadout();
  queueMetar();
  queueScan();
  queueStorms();
  queueAlerts();
  queueProbSevere();
  await updateLightning();
}

// ---------------------------------------------------------------- METARs
const metarFeed = new MetarFeed({ onChange: () => { syncLegend(); draw(); } });
let metarTimer, metarPick = null;
const metarDrawn = []; // per panel: [{x, y, ob}]
const METAR_MIN_ZOOM = 5;

/**
 * On Level 2, stations are limited to the radar's CWA and the chosen miles
 * around it. Null (no limit) otherwise: "Everywhere", Level 3, an MRMS panel, or
 * a radar in no CWA.
 */
function metarArea() {
  const l2 = state.localFile ? state.localFile.level2 : state.source === 'l2';
  return l2 && state.opts.metarMiles && !visiblePanels().some((p) => mrmsOf(p.product)) ? litCwa ?? null : null;
}
const metarKm = () => state.opts.metarMiles * 1.609344;
let metarInside = { area: null, km: 0, seen: new Map() }; // station -> inside, for one area and reach
function inMetarArea(area, ob) {
  const km = metarKm();
  if (metarInside.area !== area || metarInside.km !== km) metarInside = { area, km, seen: new Map() };
  let inside = metarInside.seen.get(ob.station);
  if (inside === undefined) metarInside.seen.set(ob.station, inside = within(area, ob.lon, ob.lat, km));
  return inside;
}

/** Which states and what span of time the screen needs. */
function metarNeed() {
  const rect = panelRects()[0];
  const a = unproject(rect, rect.x, rect.y), b = unproject(rect, rect.x + rect.w, rect.y + rect.h);
  const all = state.localFile ? [lightningTime()] : [...state.frames.map((f) => f.time), lightningTime()];
  // a scan with no time, or one left from days ago, must not stretch the request
  const newest = Math.max(...all.filter(Number.isFinite)), times = all.filter((t) => t > newest - 12 * 3600000);
  let box = [a.lon, b.lat, b.lon, a.lat];
  const pad = 1.5; // degrees, so a small pan needs no new request
  let around = [box[0] - pad, box[1] - pad, box[2] + pad, box[3] + pad];
  const area = metarArea();
  if (area) {
    // only what is both on screen and near the CWA; ask for all of the latter at once
    around = bufferedBox(area, metarKm());
    box = [Math.max(box[0], around[0]), Math.max(box[1], around[1]), Math.min(box[2], around[2]), Math.min(box[3], around[3])];
  }
  return {
    nets: box[0] <= box[2] && box[1] <= box[3] ? networksFor(box) : [], fetchNets: networksFor(around),
    from: Math.min(...times) - 75 * 60000, to: Math.max(...times),
  };
}

function queueMetar(delay = 700) {
  clearTimeout(metarTimer);
  if (state.metar) metarTimer = setTimeout(updateMetar, delay);
}

async function updateMetar() {
  syncLegend();
  if (!state.metar || state.view.zoom < METAR_MIN_ZOOM) return;
  const wait = await metarFeed.update(metarNeed(), state.live);
  // the view may have moved on while the request was out
  const need = metarNeed();
  queueMetar(wait ?? (!need.nets.length || metarFeed.covers(need) ? 60000 : 700));
}

function metarNow() {
  if (state.view.zoom < METAR_MIN_ZOOM) return [];
  const obs = latestAt(metarFeed.obs, lightningTime()), area = metarArea();
  return area ? obs.filter((o) => inMetarArea(area, o)) : obs;
}

// ---------------------------------------------------------------- wind profile window
const vwp = new VwpWindow({
  root: $('vwp'), feed: new VwpFeed(),
  context: () => ({ site: state.site, live: state.live, time: state.live ? Date.now() : lightningTime(),
    info: sites.find((s) => s.id === state.site), srv: { dir: state.opts.stormDir, kt: state.opts.stormSpeed } }),
});

// ---------------------------------------------------------------- warnings and CWAs
let cwas = []; // [{wfo, name, rings, box}]
let shapesPromise = null;
const alertFeed = new AlertFeed({
  shapes: () => {
    shapesPromise ??= Promise.all([loadJson('county_names.json'), loadJson('zones.json')]).then(([c, z]) => shapeIndex(c, z))
      .catch((e) => { shapesPromise = null; throw e; });
    return shapesPromise;
  },
});
let alertData = { alerts: [], failed: [], time: null };
let alertToken = 0, alertTimer;

/** The CWA used by the SCAN filter: the chosen one, else the radar's. */
function homeCwa(siteId = state.site) {
  if (state.homeCwa) return cwas.find((c) => c.wfo === state.homeCwa);
  const s = sites.find((x) => x.id === siteId);
  return s && cwas.find((c) => covers(c, s.lon, s.lat));
}
/** true / false, or null while it cannot be told. */
function inCwa(siteId, lon, lat) {
  const area = homeCwa(siteId);
  return area ? covers(area, lon, lat) : null;
}
function cwaOutlines(data) {
  cwas = data.map(([wfo, name, rings]) => {
    const box = rings.flat().reduce((b, [x, y]) => [Math.min(b[0], x), Math.min(b[1], y), Math.max(b[2], x), Math.max(b[3], y)], [180, 90, -180, -90]);
    return { wfo, name, rings, box };
  });
  $('homeCwa').replaceChildren(new Option('Radar’s office', ''), ...cwas.map((c) => new Option(`${c.wfo} · ${c.name}`, c.wfo)));
  $('homeCwa').value = state.homeCwa;
  litCwa = undefined; // the next draw builds the outlines
}

// The office whose area holds the radar on screen is outlined in the chosen color, the others in gray.
const CWA_OTHER = '#9aa0a8';
let litCwa; // an entry of cwas, or null when the radar is in none; undefined until built
function lightCwa() {
  if (!cwas.length) return;
  const id = (state.localFile && state.panels[0].field?.site) || state.site;
  const s = sites.find((x) => x.id === id);
  const lit = (s && cwas.find((c) => covers(c, s.lon, s.lat))) ?? null;
  if (lit === litCwa) return;
  litCwa = lit;
  map.removeLayer('cwa');
  map.removeLayer('cwaLit');
  map.addLayer('cwa', cwas.filter((c) => c !== lit).flatMap((c) => c.rings), rgba(CWA_OTHER));
  if (lit) map.addLayer('cwaLit', lit.rings, rgba(state.opts.cwaColor)); // added last, so on top
}

/** Volume time of the radar product on screen, if any panel shows one. */
const radarTime = () => visiblePanels().find((p) => p.field && !p.field.grid)?.field.time;

/** Warnings match the frame on screen, or now at the live end. */
function alertMoment() {
  const live = state.live && !state.localFile && !state.playing && state.frame >= state.frames.length - 1;
  if (live) return { time: Date.now(), live };
  return { time: radarTime() ?? state.frames[state.frame]?.time ?? (state.live ? Date.now() : state.time), live };
}
function queueAlerts(delay = 0) {
  clearTimeout(alertTimer);
  if (state.alerts.on) alertTimer = setTimeout(updateAlerts, delay);
}
async function updateAlerts() {
  const token = ++alertToken;
  const { time, live } = alertMoment();
  const result = await alertFeed.at(time, live);
  if (token !== alertToken) return;
  alertData = { ...result, time };
  // a still frame is not asked for again by itself, so try again shortly
  if (result.failed.length) queueAlerts(20000);
  syncLegend();
  draw();
}

// ---------------------------------------------------------------- ProbSevere
const psFeed = new ProbSevereFeed();
let psData = { time: null, storms: [], note: 'loading…' };
let psToken = 0, psTimer;

function queueProbSevere(delay = 0) {
  clearTimeout(psTimer);
  if (state.opts.probsevere) psTimer = setTimeout(updateProbSevere, delay);
}
async function updateProbSevere() {
  const token = ++psToken;
  let next;
  try {
    const found = await psFeed.at(alertMoment().time);
    next = found ? { ...found, note: '' } : { time: null, storms: [], note: 'no file near this time' };
  } catch {
    next = { time: null, storms: [], note: 'unavailable' };
    queueProbSevere(20000);
  }
  if (token !== psToken) return;
  psData = next;
  syncLegend();
  draw();
}
/** The storms to draw: none while the file on hand belongs to another time. */
const psStorms = () => (state.opts.probsevere && psData.time !== null && Math.abs(alertMoment().time - psData.time) <= PS_MAX_AGE ? psData.storms : []);

function psChip() {
  const b = document.createElement('button');
  b.id = 'psChip';
  const hhmm = psData.time === null ? '' : `${new Date(psData.time).toISOString().slice(11, 16)}Z`;
  b.textContent = `◎ ProbSevere ${psData.note || `${hhmm} · ${psData.storms.length ? `${psData.storms.length} storms` : 'no storms'}`}`;
  b.title = 'Tap to turn ProbSevere off';
  b.onclick = () => {
    const box = document.querySelector('[data-opt="probsevere"]');
    box.checked = false;
    box.onchange();
  };
  return b;
}

const hiddenGroups = () => new Set(state.alerts.off);
const shownAlerts = () => (state.alerts.on ? alertData.alerts.filter((a) => !state.alerts.off.includes(a.group)) : []);

function viewBounds(rect) {
  const nw = unproject(rect, rect.x, rect.y), se = unproject(rect, rect.x + rect.w, rect.y + rect.h);
  return [nw.lon, se.lat, se.lon, nw.lat];
}

function alertChip() {
  const b = document.createElement('button');
  b.id = 'alertChip';
  const view = viewBounds(panelRects()[0]);
  const near = shownAlerts().filter((a) => a.box[2] >= view[0] && a.box[0] <= view[2] && a.box[3] >= view[1] && a.box[1] <= view[3]);
  const counts = GROUPS.map((g) => [g.short, near.filter((a) => a.group === g.id).length]).filter(([, n]) => n).reverse();
  const { failed, time } = alertData;
  b.textContent = `⚠ ${time === null ? 'loading…' : counts.length ? counts.map(([s, n]) => `${n} ${s}`).join(' · ') : 'none in view'}${failed.length ? ' · some unavailable' : ''}`;
  b.title = failed.length ? `Could not read: ${failed.join(', ')}. Tap to hide warnings` : 'Tap to hide warnings';
  b.onclick = () => setAlerts(false);
  return b;
}

function saveAlerts() {
  store.set('alerts', state.alerts);
  syncAlertMenu();
  syncLegend();
  draw();
}
function setAlerts(on) {
  state.alerts.on = on;
  $('alertText').hidden = true;
  saveAlerts();
  queueAlerts();
}
function syncAlertMenu() {
  $('alertsOn').checked = state.alerts.on;
  $('btnAlerts').classList.toggle('on', state.alerts.on);
  for (const box of $('alertList').querySelectorAll('input')) box.checked = !state.alerts.off.includes(box.value);
}
function buildAlertMenu() {
  $('alertList').replaceChildren(...[...GROUPS].reverse().map((g) => {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = g.id;
    box.onchange = () => {
      state.alerts.off = state.alerts.off.filter((id) => id !== g.id);
      if (!box.checked) state.alerts.off.push(g.id);
      saveAlerts();
    };
    const swatch = document.createElement('span');
    swatch.className = 'swatch';
    swatch.style.borderColor = g.color;
    label.append(box, ' ', swatch, g.name);
    return label;
  }));
  $('alertsOn').onchange = (e) => setAlerts(e.target.checked);
  syncAlertMenu();
}

const clock = (t) => (Number.isFinite(t) ? `${new Date(t).toISOString().slice(5, 16).replace('T', ' ')}Z (${new Date(t).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })})` : '—');
/** What covers a tapped point. */
function showAlerts(lon, lat) {
  const box = $('alertText');
  const hits = shownAlerts().filter((a) => covers(a, lon, lat)).reverse();
  const cells = psStorms().filter((c) => covers(c, lon, lat)).sort((a, b) => (b.severe ?? 0) - (a.severe ?? 0));
  box.hidden = !hits.length && !cells.length;
  if (box.hidden) return;
  const el = (tag, textContent, props = {}) => Object.assign(document.createElement(tag), { textContent, ...props });
  const pct = (v) => (v === null ? 'N/A' : `${v}%`);
  const storms = cells.flatMap((c) => {
    const head = el('h4', `ProbSevere ${pct(c.severe)}${c.id === null ? '' : ` · storm ${c.id}`}`, { className: 'ps' });
    head.style.borderLeftColor = probColor(c.severe);
    const nodes = [head, el('div', `Hail ${pct(c.hail)} · Wind ${pct(c.wind)} · Tornado ${pct(c.tor)}`), el('div', `Next 60 min, as of ${clock(psData.time)}`)];
    // the first line of each block repeats the probabilities above
    if (c.text.length > 1) nodes.push(el('pre', c.text.slice(1).join('\n')));
    if (c.torText.length > 1) {
      const more = el('button', 'Tornado predictors');
      more.onclick = () => more.replaceWith(el('pre', c.torText.slice(1).join('\n')));
      nodes.push(more);
    }
    return nodes;
  });
  const items = hits.flatMap((a) => {
    const nodes = [el('h4', `${a.label} · ${a.wfo}`), el('div', `Until ${clock(a.expire)}`)];
    nodes[0].style.color = colorOf(a);
    if (a.tags.length) nodes.push(el('div', a.tags.join(' · ')));
    if (a.areas.length) nodes.push(el('div', a.areas.slice(0, 30).join(', ') + (a.areas.length > 30 ? ` +${a.areas.length - 30} more` : '')));
    if (a.productId) {
      const more = el('button', 'Full text');
      more.onclick = async () => {
        more.disabled = true;
        try {
          const text = await productText(a.productId);
          more.replaceWith(el('pre', text.replace(/[\x00-\x08\x0b-\x1f]/g, '').replace(/\n{3,}/g, '\n\n').trim()));
        } catch {
          more.replaceWith(el('a', 'Open the text on IEM ↗', { href: productPage(a.productId), target: '_blank', rel: 'noopener' }));
        }
      };
      nodes.push(more);
    }
    return nodes;
  });
  box.replaceChildren(el('button', '✕', { className: 'close', title: 'Close', onclick: () => { box.hidden = true; } }), ...storms, ...items);
  box.scrollTop = 0;
}

// ---------------------------------------------------------------- storm overlays
let stormEngine = null; // its own worker, so older volumes do not push out the ones on screen
const storms = new StormMonitor({
  list2: listL2,
  list3: listL3,
  bytes3: (key) => fetchObject('l3', key),
  motion: () => ({ dir: state.opts.stormDir, spd: state.opts.stormSpeed }),
  onChange: () => { syncLegend(); draw(); },
  async analyze(key, cells) {
    stormEngine ??= rpcWorker(new URL('./worker.js', import.meta.url));
    const summary = await addVolume(stormEngine, key);
    const iso = await heightGrid(summary.site, summary.time, model, fetchProfile, 0).catch(() => null);
    const r = await stormEngine({ type: 'storms', args: { key, storms: cells, iso } });
    if (r.evicted) throw new Error('volume dropped, trying again');
    return r.result;
  },
});
let stormTimer;
function queueStorms(delay = 600) {
  clearTimeout(stormTimer);
  if (!(state.inflow || state.pulse || state.collapse) || state.playing || state.localFile) return;
  stormTimer = setTimeout(() => {
    const newest = state.live && state.frame >= state.frames.length - 1;
    const time = newest ? Date.now() : state.frames[state.frame]?.time ?? endTime();
    storms.update(state.site, time, state.pulse || state.collapse ? SCANS : 1);
    syncLegend(); draw();
  }, delay);
}
/** The analysis to draw over the frame on screen: none if it is from another time. */
function stormScans() {
  const time = radarTime();
  if (storms.site !== state.site || state.localFile || !time) return [];
  return storms.scans.filter((s) => s.time <= time + 120000 && time - s.time < 1200000);
}
function setStorms(which, on) {
  state[which] = on;
  store.set(which, on);
  syncStormButtons();
  if (which !== 'inflow') storms.request = '';
  syncLegend(); draw(); queueStorms(0);
}
/** The experimental overlays have buttons only while switched on in Options. */
function syncExperimental() {
  const on = state.opts.experimental;
  for (const id of ['btnInflow', 'btnPulse', 'btnCollapse']) $(id).hidden = !on;
  if (!on) {
    for (const which of ['inflow', 'pulse', 'collapse']) { state[which] = false; store.set(which, false); }
    storms.clear(); // stop reading volumes for them
  }
  syncStormButtons();
}
function syncStormButtons() {
  $('btnInflow').classList.toggle('on', state.inflow);
  $('btnPulse').classList.toggle('on', state.pulse);
  $('btnCollapse').classList.toggle('on', state.collapse);
}
function stormChips() {
  const last = stormScans().at(-1);
  const at = last ? `${new Date(last.time).toISOString().slice(11, 16)}Z` : '';
  const trouble = storms.error || (storms.busy ? 'loading…' : last ? '' : 'none for this frame');
  const chip = (which, text) => {
    const b = document.createElement('button');
    b.id = `chip-${which}`;
    b.textContent = text;
    b.title = 'Tap to hide';
    b.onclick = () => setStorms(which, false);
    return b;
  };
  const chips = [];
  if (state.inflow) {
    const n = last ? last.storms.filter((s) => s.inflow).length : 0;
    chips.push(chip('inflow', `Inflow · ${last ? `${n} storm${n === 1 ? '' : 's'} · ${at}` : ''}${trouble ? `${last ? ' · ' : ''}${trouble}` : ''}`));
  }
  if (state.pulse) {
    const n = stormScans().length;
    chips.push(chip('pulse', `Updraft · ${last ? `${at} · ${n} scan${n === 1 ? '' : 's'}` : ''}${trouble ? `${last ? ' · ' : ''}${trouble}` : ''}`));
  }
  if (state.collapse) {
    const n = last ? collapses(stormScans()).filter((c) => c.falling).length : 0;
    chips.push(chip('collapse', `Collapse · ${last ? `${at} · ${n ? `${n} core${n === 1 ? '' : 's'} falling` : 'no falling cores'}` : ''}${trouble ? `${last ? ' · ' : ''}${trouble}` : ''}`));
  }
  return chips;
}
function drawStorms(rect) {
  const scans = stormScans();
  if (!scans.length) return;
  const at = (lon, lat) => project(rect, lon, lat);
  const taken = []; // the two overlays keep their labels off each other
  if (state.collapse) drawCollapse(ctx, rect, collapses(scans), at, taken);
  if (state.inflow) drawInflow(ctx, rect, scans.at(-1).storms, at, taken);
  if (state.pulse) drawPulse(ctx, rect, pulses(scans), at, taken);
}

// SCAN tables follow the frame on screen; live, they take the newest storm data
const scan = createScan({
  warnings: (time, live) => alertFeed.at(live ? Date.now() : time, live),
  inCwa: (site, lon, lat) => inCwa(site, lon, lat),
  onSelect: (row) => {
    state.view.cx = mercX(row.lon); state.view.cy = mercY(row.lat);
    state.view.zoom = Math.max(state.view.zoom, 9);
    viewChanged();
  },
  onChange: () => draw(),
});
let scanTimer;
function queueScan(delay = 500) {
  clearTimeout(scanTimer);
  if (!scan.isOpen() || state.playing || state.localFile) return;
  scanTimer = setTimeout(() => {
    const newest = state.live && state.frame >= state.frames.length - 1;
    const time = newest ? Date.now() : state.frames[state.frame]?.time ?? endTime();
    scan.refresh(state.site, time, `${state.site}:${newest ? 'live:' : ''}${Math.floor(time / 60000)}`);
  }, delay);
}
function setScan(open) {
  scan.setOpen(open);
  $('btnScan').classList.toggle('on', open);
  if (open && state.localFile) status('SCAN tables need site data, not an opened file', true);
  queueScan(0);
}

function drawMetars(rect, index) {
  metarDrawn[index] = state.metar ? drawStations(ctx, rect, metarNow(), (lon, lat) => project(rect, lon, lat),
    state.opts.metarSize / 100, metarPick) : [];
}

/** Why no station is on the map, or '' when there is nothing to explain. */
function metarTrouble() {
  if (metarDrawn[0]?.length) return '';
  if (state.view.zoom < METAR_MIN_ZOOM) return 'zoom in to see stations';
  const { obs, busy, error, detail, have } = metarFeed;
  if (error) {
    const wait = Math.max(0, Math.ceil((metarFeed.notBefore - Date.now()) / 1000));
    return `${error === 'busy' ? 'the service is limiting requests' : detail.replace(/^METAR /, '') || 'request failed'} · ${wait ? `trying again in ${wait} s` : 'trying again'} · tap to try now`;
  }
  if (!have.at) return busy ? 'loading stations…' : 'waiting to ask for stations';
  const area = metarArea();
  const now = latestAt(obs, lightningTime()).length;
  if (!now) return `no reports for this time (${obs.length} loaded)${busy ? ' · loading…' : ' · tap to try again'}`;
  return `none in view (${metarNow().length}${area ? ` within ${state.opts.metarMiles} mi of ${area.wfo}` : ''})${busy ? ' · loading…' : ''}`;
}

/** Raw report of the tapped station, or what keeps stations off the map. */
function syncMetarText() {
  const ob = state.metar && metarPick ? metarNow().find((o) => o.station === metarPick) : null;
  const trouble = state.metar && !ob ? metarTrouble() : '';
  const box = $('metarText');
  box.hidden = !ob && !trouble;
  box.classList.toggle('status', !ob); // lower, clear of the radar's own lines
  if (box.hidden) return;
  const text = ob ? `${category(ob) ?? '—'}  ·  ${ob.raw || `${ob.id} (no raw report)`}` : `METAR: ${trouble}`;
  if (box.textContent !== text) box.textContent = text;
}

/** Pick the station under a tap. Returns true if there was one. */
function pickMetar(x, y, panel, reach) {
  let best = reach, found = null;
  for (const s of metarDrawn[panel] ?? []) {
    const d = Math.hypot(s.x - x, s.y - y);
    if (d < best) { best = d; found = s.ob.station; }
  }
  metarPick = found;
  return !!found;
}

function setMetar(on) {
  state.metar = on;
  if (on) metarFeed.retry(); // turning it on again is a fresh try
  store.set('metar', on);
  $('btnMetar').classList.toggle('on', on);
  metarPick = null;
  syncLegend(); draw(); queueMetar(0);
}

// ---------------------------------------------------------------- lightning
/** Time the lightning should match: the frame on screen, or now at the live end. */
function lightningTime() {
  const atLiveEnd = state.live && !state.localFile && !state.playing && state.frame >= state.frames.length - 1;
  if (atLiveEnd) return Math.floor(Date.now() / 20000) * 20000;
  return radarTime() ?? state.frames[state.frame]?.time ?? (state.live ? Date.now() : state.time);
}

let ltgToken = 0;
const ltgShown = {}; // id -> token of the result on screen
async function updateLightning() {
  const token = ++ltgToken;
  const time = lightningTime();
  const lon = sites.find((s) => s.id === state.site)?.lon ?? -90;
  await Promise.all(state.ltg.filter((l) => l.visible).map(async ({ id }) => {
    let data;
    try { data = await loadLightning(id, { time, lon, glmMinutes: state.glmMinutes }); } catch (e) { data = { error: e.message }; }
    // during a loop an older frame can finish late; never replace newer with older
    if (token < (ltgShown[id] ?? 0)) return;
    ltgShown[id] = token;
    ltgData[id] = data;
    syncLegend();
    draw();
  }));
}

function metarChip() {
  const b = document.createElement('button');
  const { obs, busy, error } = metarFeed;
  const area = metarArea();
  const count = `${metarNow().length} stations${area ? ` · ${area.wfo} +${state.opts.metarMiles} mi` : ''}`;
  const shown = state.view.zoom < METAR_MIN_ZOOM ? 'zoom in' : busy && !obs.length ? 'loading…'
    : error ? `${obs.length ? `${count} · ` : ''}${error === 'busy' ? 'server busy, retrying' : 'unavailable'}` : count;
  b.textContent = `METAR · ${shown}`;
  b.title = 'Tap to hide';
  b.onclick = () => setMetar(false);
  return b;
}

function syncLegend() {
  $('legend').hidden = !state.opts.legend;
  $('legend').classList.toggle('raised', !!state.opts.melting); // clear of the melting layer label
  const chips = state.ltg.map((l) => {
    const layer = LIGHTNING.find((x) => x.id === l.id);
    const b = document.createElement('button');
    b.textContent = `⚡ ${layer.short}${l.visible ? ` · ${describe(ltgData[l.id])}` : ' (off)'}`;
    b.classList.toggle('off', !l.visible);
    b.title = l.visible ? 'Tap to hide' : 'Tap to show';
    b.onclick = () => {
      l.visible = !l.visible;
      store.set('ltg', state.ltg);
      syncLegend(); draw();
      if (l.visible) updateLightning();
    };
    return b;
  });
  $('legend').replaceChildren(...chips, ...stormChips(), ...(state.metar ? [metarChip()] : []), ...(state.alerts.on ? [alertChip()] : []), ...(state.opts.probsevere ? [psChip()] : []));
}

function buildLightningMenu() {
  $('ltgList').replaceChildren(...LIGHTNING.map((layer) => {
    const label = document.createElement('label');
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.value = layer.id;
    box.checked = state.ltg.some((l) => l.id === layer.id);
    box.onchange = () => {
      state.ltg = state.ltg.filter((l) => l.id !== layer.id);
      delete ltgData[layer.id];
      if (box.checked) state.ltg.push({ id: layer.id, visible: true });
      store.set('ltg', state.ltg);
      syncLegend(); draw(); updateLightning();
    };
    label.append(box, ` ${layer.name}`);
    return label;
  }));
  $('glmMinutes').value = state.glmMinutes;
  $('glmMinutes').onchange = (e) => {
    state.glmMinutes = +e.target.value;
    store.set('glmMinutes', state.glmMinutes);
    updateLightning();
  };
}

// ---------------------------------------------------------------- environment readout
let env = { id: '' };          // Open-Meteo profile under the cursor, where HRRR cannot help
// HRRR is read a square at a time and looked up from memory; no request limit
const model = new Hrrr({ onLoad: () => { draw(); queueReadout(); } });

/** Keep the model round the radar in memory, ready for the cursor. */
function preloadModel() {
  const field = state.panels[0]?.field;
  if (state.opts.env && field && !field.grid && !document.hidden) model.preload(field.lat, field.lon, field.time).catch(() => {});
}
const columnCache = { id: '' }; // radar column under the cursor
let readoutTimer;
const envKey = (lat, lon, time) => `${profileKey(lat, lon, time)},${Math.round(time / 3600000)}`;

/** Fetch profile and radar column once the cursor rests for a moment. */
function queueReadout() {
  clearTimeout(readoutTimer);
  if (!state.opts.env || !cursor) return;
  readoutTimer = setTimeout(async () => {
    if (!cursor) return;
    const lat = invY(cursor.wy), lon = invX(cursor.wx);
    const panel = state.panels[cursor.panel] ?? state.panels[0];
    const time = panel.field?.time;
    if (!time || panel.field.grid) return;

    const key = state.localFile ? (state.localFile.level2 ? state.localFile.key : null)
      : state.source === 'l2' ? state.frames[state.frame]?.key : null;
    const colId = `${key}|${lat.toFixed(3)}|${lon.toFixed(3)}`;
    if (key && columnCache.id !== colId) {
      engine({ type: 'column', args: { key, lat, lon } }).then(async (r) => {
        if (r.evicted) { await loadVolume(key); r = await engine({ type: 'column', args: { key, lat, lon } }); }
        Object.assign(columnCache, { id: colId, lat, lon, data: r.column });
        draw();
      }).catch(() => {});
    }

    const envId = envKey(lat, lon, time);
    if (model.peek(lat, lon, time).none && (env.id !== envId || env.error)) {
      // a new place costs a request to a limited service: wait for a longer rest
      if (!hasProfile(lat, lon, time)) {
        const resting = cursor;
        await new Promise((done) => setTimeout(done, 600));
        if (cursor !== resting) return;
      }
      env = { id: envId };
      const mine = env;
      try { mine.profile = await fetchProfile(lat, lon, time); } catch (e) { mine.error = e.message; }
      draw();
    }
  }, 250);
}

const near = (a, b) => Math.abs(a - b) < 0.006;
const kft = (m) => `${((m * 3.28084) / 1000).toFixed(1)} kft`;
const temp = (c) => (state.opts.fahrenheit ? `${Math.round((c * 9) / 5 + 32)}°F` : `${c.toFixed(1)}°C`);

/** Extra readout lines: model values at the beam and the 50 dBZ hail check. */
function environmentLines(field, s, lat, lon) {
  const lines = [];
  const time = field.time;
  const envId = envKey(lat, lon, time);
  const hrrr = model.peek(lat, lon, time);
  const profile = hrrr.profile ?? (hrrr.none && env.id === envId ? env.profile : null);
  if (profile) {
    const at = atHeight(profile, field.alt + s.height);
    lines.push(at ? [`T ${temp(at.t)}  Tw ${temp(at.tw)}  RH ${Math.round(at.rh)}%`, '#9fe8a0'] : ['beam above model profile', '#aaa']);
  } else {
    lines.push([env.id === envId && env.error ? env.error : 'model: loading…', '#aaa']);
  }

  const col = columnCache.id && near(columnCache.lat, lat) && near(columnCache.lon, lon) ? columnCache.data : null;
  const l2 = state.localFile ? state.localFile.level2 : state.source === 'l2';
  // heights above ground where the model gives the terrain, else above the radar
  const agl = profile ? field.alt - profile.elev : 0;
  const ref = profile ? 'AGL' : 'ARL';
  let topFt = null;
  // what is observed over the cursor needs the whole volume: Level 2 only
  if (l2 && !col) lines.push(['50 dBZ: …', '#aaa']);
  else if (l2 && col.top === null) lines.push([col.max === null ? '50 dBZ: no radar coverage' : `no 50 dBZ here (max ${col.max > -99 ? Math.round(col.max) : '—'})`, '#aaa']);
  else if (l2) {
    topFt = (col.top + agl) * 3.28084;
    lines.push([`50 dBZ top ${col.atLeast ? '≥' : ''}${kft(col.top + agl)} ${ref}`, '#ffd54f']);
  }

  if (profile) {
    const z0 = levelOf(profile, 0);
    const need = z0 === null ? null : donavon((z0 - profile.elev) * 3.28084);
    // the Donavon height 50 dBZ has to reach for 1" hail; red once it does
    if (need === null) lines.push(['50 dBZ hail height: melting level off table', '#aaa']);
    else lines.push([`50 dBZ hail height: ${(need / 1000).toFixed(1)} kft`, topFt !== null && topFt >= need ? '#ff6b6b' : '#ccc']);
    lines.push([`${profile.source ?? 'Open-Meteo'} valid ${new Date(profile.valid).toISOString().slice(11, 16)}Z`, '#888']);
  }
  return lines;
}

// ---------------------------------------------------------------- view
const size = () => ({ w: stage.clientWidth, h: stage.clientHeight });
function panelRects() {
  const { w, h } = size(), n = state.nPanels;
  const cols = n === 1 ? 1 : n === 2 ? (w >= h ? 2 : 1) : 2;
  const rows = Math.ceil(n / cols);
  return Array.from({ length: n }, (_, i) => ({
    x: Math.round((i % cols) * w / cols), y: Math.round(Math.floor(i / cols) * h / rows),
    w: Math.floor(w / cols) - (cols > 1 ? 1 : 0), h: Math.floor(h / rows) - (rows > 1 ? 1 : 0),
  }));
}
const worldPx = () => 256 * 2 ** state.view.zoom;
const project = (rect, lon, lat) => [rect.x + rect.w / 2 + (mercX(lon) - state.view.cx) * worldPx(),
  rect.y + rect.h / 2 + (mercY(lat) - state.view.cy) * worldPx()];
const unproject = (rect, x, y) => {
  const wx = state.view.cx + (x - rect.x - rect.w / 2) / worldPx(), wy = state.view.cy + (y - rect.y - rect.h / 2) / worldPx();
  return { lon: invX(wx), lat: invY(wy), wx, wy };
};
const rectAt = (x, y) => panelRects().findIndex((r) => x >= r.x && x < r.x + r.w && y >= r.y && y < r.y + r.h);

function zoomAt(x, y, dz) {
  const i = rectAt(x, y);
  const rect = panelRects()[i < 0 ? 0 : i];
  const before = unproject(rect, x, y);
  state.view.zoom = Math.max(2.5, Math.min(14, state.view.zoom + dz));
  state.view.cx = before.wx - (x - rect.x - rect.w / 2) / worldPx();
  state.view.cy = before.wy - (y - rect.y - rect.h / 2) / worldPx();
  viewChanged();
}
let saveTimer, chipTimer;
function viewChanged() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => store.set('view', state.view), 400);
  if (state.metar) queueMetar();
  clearTimeout(chipTimer);
  if (state.alerts.on) chipTimer = setTimeout(syncLegend, 300); // counts follow the view
  draw();
}

// ---------------------------------------------------------------- drawing
let pending = false;
let fineCounties = null; // set up with the other map layers
// layers arrive in any order; this is the order they are drawn in, bottom first
function orderLayers() {
  const names = ['counties', 'countiesFine', 'census-local-local', 'census-secondary-state', 'census-primary-state',
    'roads', 'census-secondary-federal', 'interstates', 'census-primary-federal', 'states', 'statesFine', 'cwa', 'cwaLit'];
  map.layers = Object.fromEntries(names.filter((n) => map.layers[n]).map((n) => [n, map.layers[n]]));
}
// Census roads: interstates, then highways, then streets, as the map is zoomed in
const ROAD_GROUPS = { // which switch and color each kind of road follows
  federal: { on: 'roads', color: 'highwayColor' },
  state: { on: 'stateRoads', color: 'stateColor' },
  local: { on: 'streets', color: 'streetColor' },
};
const ROADS = {
  primary: { width: 2, alpha: 0.85, groups: ['federal', 'state'], coarse: 'interstates' },
  secondary: { width: 1.5, alpha: 0.75, groups: ['federal', 'state'], coarse: 'roads' },
  local: { width: 1, alpha: 0.55, groups: ['local'] },
};
for (const [name, r] of Object.entries(ROADS)) {
  r.data = new RoadTier(TIERS[name], { onChange: () => {
    for (const group of r.groups) {
      map.removeLayer(`census-${name}-${group}`);
      map.addLayer(`census-${name}-${group}`, r.data.lines[group], [1, 1, 1, r.alpha]);
    }
    orderLayers();
    draw();
  } });
}
function draw() {
  if (pending || !state.view) return;
  pending = true;
  requestAnimationFrame(render);
}

function render() {
  pending = false;
  const dpr = window.devicePixelRatio || 1;
  const { w, h } = size();
  for (const c of [map.gl.canvas, overlay]) {
    const cw = Math.round(w * dpr), ch = Math.round(h * dpr);
    if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
  }
  const z = state.view.zoom, o = state.opts;
  lightCwa();
  const L = map.layers;
  // the detailed county and state lines take over once all of the view's blocks are in
  let fine = false;
  if (z >= FINE_ZOOM && fineCounties) {
    const bounds = viewBounds(panelRects()[0]);
    fineCounties.want(bounds);
    fine = !!L.countiesFine && fineCounties.covers(bounds);
  }
  if (L.counties) L.counties.visible = o.counties && z >= 5 && !fine;
  if (L.countiesFine) L.countiesFine.visible = o.counties && fine;
  if (L.states) L.states.visible = !(fine && L.statesFine);
  if (L.statesFine) L.statesFine.visible = fine;
  if (L.roads) L.roads.visible = o.roads && z >= 6.5;
  if (L.interstates) L.interstates.visible = o.roads && z >= 5;
  if (L.roads) L.roads.color = tint(o.highwayColor, 0.6);
  if (L.interstates) L.interstates.color = tint(o.highwayColor, 0.85);
  for (const [name, r] of Object.entries(ROADS)) {
    const shown = r.groups.filter((g) => o[ROAD_GROUPS[g].on]);
    const on = shown.length > 0 && z >= r.data.tier.zoom;
    if (on) r.data.want(viewBounds(panelRects()[0]));
    for (const group of r.groups) {
      const layer = L[`census-${name}-${group}`];
      if (!layer) continue;
      layer.visible = on && shown.includes(group);
      layer.width = r.width * dpr;
      layer.color = tint(o[ROAD_GROUPS[group].color], r.alpha);
    }
    // the coarse bundled line (all federal) gives way once the sharp one covers the view
    if (on && r.coarse && L[r.coarse] && r.data.covers(viewBounds(panelRects()[0]))) L[r.coarse].visible = false;
  }
  if (L.cwa) L.cwa.visible = o.cwa;
  if (L.cwaLit) L.cwaLit.visible = o.cwa;
  // outline colors are set panel by panel below
  for (const [layer, width] of [[L.counties, o.countyWidth], [L.countiesFine, o.countyWidth], [L.cwa, o.cwaWidth], [L.cwaLit, o.cwaWidth]]) {
    if (layer) layer.width = width * dpr;
  }
  for (const layer of [L.counties, L.countiesFine]) if (layer) layer.color = rgba(o.countyColor);
  map.clear();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);
  panelRects().forEach((rect, i) => {
    const panel = state.panels[i];
    const colors = panel.field ? colorsFor(panel.field.table) : null;
    // a national MRMS grid belongs to no one radar, so every office gets the chosen color
    const national = !!mrmsOf(panel.product);
    if (L.cwaLit) L.cwaLit.color = rgba(o.cwaColor);
    // with no office to single out, every outline keeps the chosen color
    if (L.cwa) L.cwa.color = rgba(L.cwaLit && !national ? CWA_OTHER : o.cwaColor);
    map.drawPanel({ x: Math.round(rect.x * dpr), y: Math.round(rect.y * dpr), w: Math.round(rect.w * dpr), h: Math.round(rect.h * dpr) },
      { cx: state.view.cx, cy: state.view.cy, scale: worldPx() * dpr }, panel.field, colors, o.smooth);
    ctx.save();
    ctx.beginPath(); ctx.rect(rect.x, rect.y, rect.w, rect.h); ctx.clip();
    for (const l of state.ltg) {
      if (l.visible) drawLightning(ctx, rect, ltgData[l.id], (lon, lat) => project(rect, lon, lat), state.view.zoom);
    }
    if (state.alerts.on) drawAlerts(ctx, alertData.alerts, hiddenGroups(), viewBounds(rect), (lon, lat) => project(rect, lon, lat));
    drawProbSevere(ctx, psStorms(), viewBounds(rect), (lon, lat) => project(rect, lon, lat));
    drawNames(rect);
    drawMetars(rect, i);
    if (o.rings) drawRings(rect, panel);
    const melting = o.melting ? drawMeltingLayer(rect, panel) : null;
    if (o.sites) drawSites(rect);
    scan.draw(ctx, rect, (lon, lat) => project(rect, lon, lat));
    drawStorms(rect);
    drawCouplet(rect, i);
    drawLegend(rect, panel, colors);
    if (o.radarInfo) drawInfo(rect, panel, colors);
    if (melting) meltingLabel(rect, melting);
    drawCursor(rect, panel, colors, i);
    ctx.restore();
    if (state.nPanels > 1) {
      ctx.strokeStyle = i === state.active ? '#6cc0f5' : '#555';
      ctx.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.w - 1, rect.h - 1);
    }
  });
  syncCouplet();
  vwp.follow();
  syncMetarText();
}

const meltingFeed = new MeltingFeed({ onChange: () => draw() });

/** Draws the rings for this panel's tilt; returns the line saying whose they are. */
function drawMeltingLayer(rect, panel) {
  const f = panel.field;
  if (!f || f.grid) return;
  const site = f.site || state.site;
  const { data, note } = meltingFeed.want(site, f.elev, f.time);
  if (data) drawMelting(ctx, data, (lon, lat) => project(rect, lon, lat), state.opts.meltingColor, state.opts.meltingWidth);
  return data
    ? `${site} ${data.elev.toFixed(1)}° Melting Layer  ${new Date(data.time).toISOString().slice(11, 16)}Z`
    : `Melting layer: ${note}`;
}

/** Above the product label, in the rings' color. */
function meltingLabel(rect, label) {
  ctx.font = 'bold 12px ui-monospace, monospace';
  const x = rect.x + rect.w - 6, y = rect.y + rect.h - 38, w = ctx.measureText(label).width + 12;
  ctx.fillStyle = '#000b'; ctx.fillRect(x + 6 - w, y - 12, w, 16);
  text(label, x, y, state.opts.meltingColor, 'right');
}

const extremes = new WeakMap(); // field -> [lowest, highest] stored value
function fieldRange(f) {
  let r = extremes.get(f);
  if (!r) {
    r = [Infinity, -Infinity];
    for (const v of f.data) {
      if (v === RF || !isValid(v)) continue;
      if (v < r[0]) r[0] = v;
      if (v > r[1]) r[1] = v;
    }
    extremes.set(f, r);
  }
  return r;
}

/** Top left: volume coverage pattern, gate and azimuth spacing, and the largest value in the scan. */
function drawInfo(rect, panel, colors) {
  const f = panel.field;
  if (!f || f.grid || !colors) return;
  const lines = [];
  if (f.vcp) lines.push(`VCP ${f.vcp}`);
  if (f.gateSize && f.azWidth) lines.push(`${+(f.gateSize / 1000).toFixed(2)} km, ${+f.azWidth.toFixed(1)}dAz`);
  if (!['HC', 'TDS'].includes(colors.kind)) {
    const [lo, hi] = fieldRange(f);
    if (hi >= lo) {
      const show = (v) => {
        const digits = ['RHO', 'ZDR', 'KDP', 'NROT', 'PRECIP'].includes(colors.kind) ? 2 : 0;
        return `${(v * colors.factor + colors.offset).toFixed(digits)} ${unitLabel(colors)}`.trim();
      };
      // signed products matter at both ends: strongest inbound as well as outbound
      const both = ['VEL', 'SRV', 'ROT', 'NROT', 'DIV'].includes(colors.kind) && lo < 0;
      lines.push(`MX: ${show(hi)}${both ? `, ${show(lo)}` : ''}`);
    }
  }
  ctx.font = 'bold 12px ui-monospace, monospace';
  lines.forEach((line, i) => text(line, rect.x + 6, rect.y + 46 + i * 15, '#fff'));
}

function text(str, x, y, color = '#fff', align = 'left') {
  ctx.textAlign = align;
  ctx.lineWidth = 3; ctx.strokeStyle = '#000c'; ctx.strokeText(str, x, y);
  ctx.fillStyle = color; ctx.fillText(str, x, y);
}

const labels = new LabelLayout(), textWidths = new Map();
const mercator = (lon, lat) => [mercX(lon), mercY(lat)];
function textWidth(name) {
  let w = textWidths.get(name);
  if (w === undefined) textWidths.set(name, w = ctx.measureText(name).width);
  return w;
}

/** Town names, and road names where there is room left. */
function drawNames(rect) {
  const o = state.opts, z = state.view.zoom;
  const minPop = z < 5 ? 1e6 : z < 6 ? 250000 : z < 7 ? 50000 : z < 8 ? 10000 : z < 9 ? 1500 : 0;
  if (o.cities && z >= 7) towns.want(viewBounds(rect));
  ctx.font = '11px system-ui, sans-serif';
  labels.at(z, [o.cities, o.roads, o.stateRoads, o.streets].join());
  // names are settled for a screen's width around the view, before they scroll on
  const around = viewBounds({ x: rect.x - rect.w, y: rect.y - rect.h, w: rect.w * 3, h: rect.h * 3 });
  const inRect = (x, y) => x >= rect.x && x <= rect.x + rect.w && y >= rect.y && y <= rect.y + rect.h;
  const townsHere = [];
  if (o.cities) {
    for (const town of cities) { // largest first
      const [name, lon, lat, pop] = town;
      if (pop < minPop) break;
      if (lon < around[0] || lon > around[2] || lat < around[1] || lat > around[3]) continue;
      if (labels.town(town, mercX(lon), mercY(lat), textWidth(name))) townsHere.push(town);
    }
  }
  for (const r of Object.values(ROADS)) {
    if (z < r.data.tier.names) continue;
    for (const road of r.data.named) {
      const [w, s, e, n] = road.box;
      if (o[ROAD_GROUPS[road.group].on] && e >= around[0] && w <= around[2] && n >= around[1] && s <= around[3]) {
        labels.road(road, mercator, textWidth, road.group);
      }
    }
  }
  for (const [name, lon, lat] of townsHere) {
    const [x, y] = project(rect, lon, lat);
    if (!inRect(x, y)) continue;
    ctx.fillStyle = '#ddd'; ctx.fillRect(x - 1.5, y - 1.5, 3, 3);
    text(name, x + 4, y + 4, '#ddd');
  }
  if (z < 11) return;
  for (const road of labels.roads) {
    const x = rect.x + rect.w / 2 + (road.mx - state.view.cx) * worldPx(), y = rect.y + rect.h / 2 + (road.my - state.view.cy) * worldPx();
    if (!inRect(x, y)) continue;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(road.angle);
    text(road.name, 0, 4, '#cfcfd6', 'center');
    ctx.restore();
  }
}

function drawSites(rect) {
  ctx.font = 'bold 11px system-ui, sans-serif';
  for (const s of sites) {
    const [x, y] = project(rect, s.lon, s.lat);
    if (x < rect.x - 20 || x > rect.x + rect.w + 20 || y < rect.y - 20 || y > rect.y + rect.h + 20) continue;
    const on = s.id === state.site && !state.localFile;
    ctx.fillStyle = on ? '#ffe14d' : '#39c6ff';
    ctx.strokeStyle = '#000';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.arc(x, y, on ? 5 : 4, 0, 7); ctx.stroke(); ctx.fill();
    if (state.view.zoom >= 5.3 || on) text(s.id, x, y - 8, on ? '#ffe14d' : '#9fe0ff', 'center');
  }
}

function drawRings(rect, panel) {
  if (mrmsOf(panel.product)) return; // range rings are distances from a radar
  const c = panel.field ?? sites.find((s) => s.id === state.site);
  if (!c) return;
  ctx.font = '10px system-ui, sans-serif';
  const path = (pts) => {
    ctx.lineWidth = 1; ctx.strokeStyle = '#ffffff55'; // the range labels change both
    ctx.beginPath();
    pts.forEach(([lat, lon], i) => { const [x, y] = project(rect, lon, lat); if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y); });
    ctx.stroke();
  };
  for (let nm = 30; nm <= 120; nm += 30) {
    path(Array.from({ length: 121 }, (_, i) => destination(c.lat, c.lon, i * 3, nm * 1852)));
    const [lat, lon] = destination(c.lat, c.lon, 0, nm * 1852);
    const [x, y] = project(rect, lon, lat);
    text(`${nm}`, x, y - 2, '#ccc', 'center');
  }
  for (let az = 0; az < 360; az += 30) path([[c.lat, c.lon], destination(c.lat, c.lon, az, 120 * 1852)]);
}

const UNIT = { REF: 'dBZ', VEL: 'kt', SRV: 'kt', SW: 'kt', ZDR: 'dB', RHO: '', PHI: '°', KDP: '°/km', ROT: '×10⁻³/s', NROT: '', DIV: '×10⁻³/s', TDS: 'CC', ZDRC: 'kft', GUST: 'kt', HC: '', EET: 'kft', VIL: 'kg/m²', PRECIP: 'in' };
const unitLabel = (c) => (['RHO', 'TDS', 'HC', 'MFLAG', 'MID', 'MQI'].includes(c.kind) ? '' : c.table.units || UNIT[c.kind] || '');

/** The legend of a table with even steps: labels on the step edges, on two rows when they are close. */
function evenScale(colors, x0, y0, bw) {
  ctx.font = '10px system-ui, sans-serif';
  const unit = unitLabel(colors);
  const room = unit ? ctx.measureText(unit).width + 8 : 0;
  const { breaks, blocks } = colors, cw = (bw - room) / blocks;
  const labels = breaks.map((v, i) => {
    const s = v >= 1000 ? `${v / 1000}k` : String(v), w = ctx.measureText(s).width;
    // centred on its edge, kept inside the scale
    return { s, w, x: Math.max(x0, Math.min(x0 + bw - room - w, x0 + i * cw - w / 2)) };
  });
  const tall = labels.some((l, i) => i && l.x < labels[i - 1].x + labels[i - 1].w + 3);
  return {
    tall,
    draw(lut) {
      for (let i = 0; i < bw - room; i++) {
        const k = Math.min(2047, Math.floor((i / (bw - room)) * 2048)) * 4;
        ctx.fillStyle = `rgba(${lut[k]},${lut[k + 1]},${lut[k + 2]},${lut[k + 3] / 255})`;
        ctx.fillRect(x0 + i, y0, 1.5, 9);
      }
      labels.forEach((l, i) => text(l.s, l.x, y0 + (tall && i % 2 ? 29 : 19), '#fff', 'left'));
      if (unit) text(unit, x0 + bw, y0 + 19, '#aaa', 'right');
    },
  };
}

function drawLegend(rect, panel, colors) {
  const f = panel.field;
  if (colors) {
    const bw = Math.min(360, rect.w - 20), x0 = rect.x + (rect.w - bw) / 2, y0 = rect.y + 4;
    const lut = colors.lut;
    const even = colors.blocks ? evenScale(colors, x0, y0, bw) : null;
    ctx.fillStyle = '#000'; ctx.fillRect(x0 - 2, y0 - 2, bw + 4, even?.tall ? 34 : 24);
    // MRMS scales with uneven steps get one equal block a step
    const blocks = colors.kind.startsWith('M') && colors.table.stops.every((s) => s.solid);
    for (let i = 0; i < (colors.kind === 'HC' || blocks || even ? 0 : bw); i++) {
      const k = Math.min(2047, Math.floor((i / bw) * 2048)) * 4;
      ctx.fillStyle = `rgba(${lut[k]},${lut[k + 1]},${lut[k + 2]},${lut[k + 3] / 255})`;
      ctx.fillRect(x0 + i, y0, 1.5, 9);
    }
    ctx.font = '10px system-ui, sans-serif';
    if (even) {
      even.draw(lut);
    } else if (colors.kind === 'HC') {
      const classes = Object.entries(HC_CODES);
      classes.forEach(([value, abbr], i) => {
        const k = Math.max(0, Math.min(2047, Math.floor(((+value + 0.5 - colors.min) / (colors.max - colors.min)) * 2048))) * 4;
        const cw = bw / classes.length;
        ctx.fillStyle = `rgb(${lut[k]},${lut[k + 1]},${lut[k + 2]})`;
        ctx.fillRect(x0 + i * cw, y0, cw - 1, 9);
        text(abbr, x0 + (i + 0.5) * cw, y0 + 19, '#fff', 'center');
      });
    } else if (blocks) {
      const { stops } = colors.table;
      const room = unitLabel(colors) ? ctx.measureText(unitLabel(colors)).width + 6 : 0;
      const cw = (bw - room) / stops.length;
      stops.forEach(({ v, c1 }, i) => {
        ctx.fillStyle = `rgb(${c1[0]},${c1[1]},${c1[2]})`;
        ctx.fillRect(x0 + i * cw, y0, cw - 1, 9);
        const label = colors.kind === 'MFLAG' ? FLAG_CODES[v] ?? v : v >= 1000 ? `${v / 1000}k` : v;
        text(String(label), x0 + i * cw + (colors.kind === 'MFLAG' ? cw / 2 : 1), y0 + 19, '#fff', colors.kind === 'MFLAG' ? 'center' : 'left');
      });
      text(unitLabel(colors), x0 + bw, y0 + 19, '#aaa', 'right');
    } else {
      const span = colors.max - colors.min;
      const room = unitLabel(colors) ? ctx.measureText(unitLabel(colors)).width + 14 : 8;
      const step = colors.table.step || [0.1, 0.25, 0.5, 1, 2, 5, 10, 20, 50, 100].find((s) => span / s <= 9) || 100;
      let lastX = -1e9;
      for (let v = Math.ceil(colors.min / step) * step; v <= colors.max + 1e-6; v += step) {
        const x = x0 + ((v - colors.min) / span) * bw;
        if (x - lastX < 24 || x > x0 + bw - room) continue;
        lastX = x;
        text(String(+v.toFixed(2)), x, y0 + 19, '#fff', 'center');
      }
      text(unitLabel(colors), x0 + bw, y0 + 19, '#aaa', 'right');
    }
  }
  ctx.font = 'bold 12px ui-monospace, monospace';
  const mrms = mrmsOf(panel.product);
  const name = mrms ? `${mrms.name}${mrms.levels ? ` · ${state.mrmsHeight} km MSL` : ''}`
    : productList().find((p) => p.id === panel.product)?.name ?? panel.product;
  const x = rect.x + rect.w - 6, y = rect.y + rect.h - 8;
  if (f) {
    const t = new Date(f.time).toISOString();
    const el = f.elev ? `${f.elev.toFixed(1)}° ` : '';
    const tag = Math.min(rect.w, 320);
    ctx.fillStyle = '#000b'; ctx.fillRect(x + 6 - tag, y - 28, tag, 36);
    const where = f.grid ? `MRMS${regionFor(state.site) === 'CONUS' ? '' : ` ${regionFor(state.site)}`}` : f.site || state.site;
    text(`${where} ${el}${short(panel.product)}  ${t.slice(0, 10)} ${t.slice(11, 19)}Z`, x, y, '#fff', 'right');
    const age = state.live && !state.localFile ? Math.round((Date.now() - f.time) / 60000) : 0;
    const sm = f.motion ? ` (storm ${state.opts.stormDir}° ${state.opts.stormSpeed} kt)` : f.storm ? ` (storm ${f.storm.dirFrom.toFixed(0)}° ${f.storm.speedKt.toFixed(0)} kt)` : '';
    const frames = state.frames.length > 1 && !state.localFile ? `  [${state.frame + 1}/${state.frames.length}]` : '';
    const fast = !f.grid && isRapidKey(state.frames[state.frame]?.key) && !state.localFile ? '  · rapid' : '';
    const from = f.iso ? ` (${f.iso.source} ${new Date(f.iso.valid).toISOString().slice(11, 16)}Z)`
      : f.kind !== 'GUST' ? ''
        : f.wind ? ` (+${Math.round((f.wind.speed / 3) * 1.943844)} kt for HRRR wind)` : ' (no model wind added)';
    const old = age > (mrms ? mrms.every + 15 : 15); // hourly grids are meant to be older
    text(`${name}${from}${sm}${fast}${old ? `  ⚠ ${age} min old` : ''}${frames}`, x, y - 15, old ? '#ffb74d' : '#ccc', 'right');
  }
  if (panel.note) text(panel.note, rect.x + rect.w / 2, rect.y + 46, '#ffd54f', 'center');
}

// ---------------------------------------------------------------- cursor sampling
let cursor = null; // {wx, wy, panel} in mercator world units
const azCache = new WeakMap();
function sample(field, lat, lon) {
  const { s, az } = inverse(field.lat, field.lon, lat, lon);
  const r = slantRange(s, field.elev);
  const g = Math.round((r - field.firstGate) / field.gateSize);
  let lut = azCache.get(field);
  if (!lut) azCache.set(field, (lut = azimuthLookup(field)));
  const ray = lut[Math.floor(az * 10) % 3600];
  const value = g >= 0 && g < field.ngates && ray >= 0 ? field.data[ray * field.ngates + g] : null;
  // on a temperature surface the height is the surface's, not a beam's
  const level = field.iso ? surfaceHeight(field.iso, az, s) : NaN;
  // a column product is read at the ground
  return { value, az, ground: s, height: field.surface ? 0 : Number.isFinite(level) ? level : beamHeight(r, field.elev) };
}

function drawCursor(rect, panel, colors, index) {
  if (!cursor) return;
  const x = rect.x + rect.w / 2 + (cursor.wx - state.view.cx) * worldPx();
  const y = rect.y + rect.h / 2 + (cursor.wy - state.view.cy) * worldPx();
  ctx.strokeStyle = '#fff'; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(x - 7, y); ctx.lineTo(x + 7, y); ctx.moveTo(x, y - 7); ctx.lineTo(x, y + 7); ctx.stroke();
  if (!panel.field || !colors) return;
  if (!$('couplet').hidden && markerAt(x, y, 60)) return; // the couplet box has this spot
  const lat = invY(cursor.wy), lon = invX(cursor.wx);
  if (panel.field.grid) {
    drawReadout(rect, x, y, gridLines(panel, colors, lat, lon));
    return;
  }
  const s = sample(panel.field, lat, lon);
  let v = 'no data';
  if (s.value === RF) v = 'RF';
  else if (s.value !== null && isValid(s.value)) {
    const x2 = s.value * colors.factor + colors.offset;
    v = colors.kind === 'HC' ? HC_LABELS[s.value] ?? String(s.value)
      : `${x2.toFixed(['RHO', 'TDS', 'ZDR', 'KDP', 'PRECIP', 'NROT'].includes(colors.kind) ? 2 : 1)} ${unitLabel(colors)}`;
  }
  const lines = [[`${short(panel.product)} ${v}`, '#fff'],
    [`${s.az.toFixed(0)}° ${(s.ground / 1852).toFixed(1)} nm  ${Math.round((s.height * 3.28084) / 100) * 100} ft ARL`, '#ccc']];
  // the long environment block only goes in the panel being pointed at
  if (state.opts.env && index === cursor.panel) lines.push(...environmentLines(panel.field, s, lat, lon));
  drawReadout(rect, x, y, lines);
}

/** Readout of a grid: its value and where that is from the radar. */
function gridLines(panel, colors, lat, lon) {
  const f = panel.field, p = mrmsOf(panel.product);
  const raw = gridValue(f, lat, lon);
  let v = 'no data';
  if (raw !== null && raw > f.floor) {
    if (f.table === 'MFLAG') v = FLAG_LABELS[Math.round(raw)] ?? `type ${Math.round(raw)}`;
    else if (f.table === 'MID') v = `method ${Math.round(raw)}`;
    else if (f.table === 'MTEMP') v = temp(raw);
    else v = `${(raw * colors.factor + colors.offset).toFixed(p?.digits ?? 1)} ${unitLabel(colors)}`;
  }
  // a national grid has no radar to measure from, so only the position is given
  return [[`${short(panel.product)} ${v}`, '#fff'], [`${lat.toFixed(2)}, ${lon.toFixed(2)}`, '#ccc']];
}

function drawReadout(rect, x, y, lines) {
  ctx.font = `bold ${rect.w < 500 ? 11 : 12}px ui-monospace, monospace`;
  const lh = 15;
  const bw = Math.max(...lines.map(([t]) => ctx.measureText(t).width)) + 10;
  const bh = lines.length * lh + 6;
  let bx = x + 14, by = y + 10;
  if (bx + bw > rect.x + rect.w - 2) bx = x - 14 - bw;
  if (by + bh > rect.y + rect.h - 2) by = y - 10 - bh;
  bx = Math.max(rect.x + 2, bx); by = Math.max(rect.y + 2, by);
  ctx.fillStyle = '#000c'; ctx.fillRect(bx, by, bw, bh);
  lines.forEach(([t, color], i) => text(t, bx + 5, by + 14 + i * lh, color));
}

// ---------------------------------------------------------------- couplet readout
// SRV only. Right click (long press on touch) sets point A, then point B; a third starts over.
const couplet = { a: null, b: null, panel: 0 };
let coupletHtml = '';

function clearCouplet() {
  couplet.a = couplet.b = null;
  draw();
}

const isSrv = (i) => state.panels[i]?.field?.table === 'SRV'; // Level III SRM uses this table too
/** The points stay set while another product is up, but only show on SRV. */
const coupletShown = () => !!couplet.a && couplet.panel < state.nPanels && isSrv(couplet.panel);

function placeCouplet(x, y) {
  const i = rectAt(x, y);
  if (!isSrv(i)) return;
  const { lat, lon } = unproject(panelRects()[i], x, y);
  if (!couplet.a || couplet.b || couplet.panel !== i) Object.assign(couplet, { a: { lat, lon }, b: null, panel: i });
  else couplet.b = { lat, lon };
  if (i !== state.active) { state.active = i; syncProductUi(); syncTiltUi(); }
  draw();
}

/** Which marker (if any) is under the pointer, so it can be dragged. */
function markerAt(x, y, reach) {
  const i = rectAt(x, y);
  if (!coupletShown() || !isSrv(i)) return null;
  const rect = panelRects()[i];
  let hit = null, best = reach;
  for (const name of ['a', 'b']) {
    if (!couplet[name]) continue;
    const [px, py] = project(rect, couplet[name].lon, couplet[name].lat);
    const d = Math.hypot(px - x, py - y);
    if (d < best) { best = d; hit = name; }
  }
  return hit;
}

function drawCouplet(rect, i) {
  if (!coupletShown() || !isSrv(i)) return;
  ctx.font = 'bold 13px ui-monospace, monospace';
  for (const [name, color] of [['a', '#35d0e8'], ['b', '#ff8a3d']]) {
    if (!couplet[name]) continue;
    const [x, y] = project(rect, couplet[name].lon, couplet[name].lat);
    ctx.lineWidth = 3; ctx.strokeStyle = '#fff'; ctx.fillStyle = color;
    ctx.beginPath(); ctx.arc(x, y, 6, 0, 7); ctx.fill(); ctx.stroke();
    text(name.toUpperCase(), x + 9, y + 5);
  }
}

function coupletBody(field) {
  if (!couplet.b) return '<p>A set. Right-click (long-press) again for B.</p>';
  const points = [couplet.a, couplet.b].map((p) => ({ ...p, ...sample(field, p.lat, p.lon) }));
  if (points.some((p) => p.value === null || !isValid(p.value))) {
    return `<p>No velocity at point ${points[0].value === null || !isValid(points[0].value) ? 'A' : 'B'}. Drag it onto data.</p>`;
  }
  const m = measure(field, field.elev, ...points);
  const odds = intensityOdds(m.vrot);
  const kt = (v) => `${v.toFixed(1)} kt`;
  const cell = (label, value) => `<div><span>${label}</span> ${value}</div>`;
  const pct = (v) => `${v > 0 && v < 1 ? '<1' : Math.round(v)}%`;
  return `${cell('A/B Vel', `${m.va.toFixed(1)} / ${kt(m.vb)}${field.nyquist ? ` (Nyq ${kt(field.nyquist * 1.943844)})` : ''}`)}
    ${cell('Beam', `${Math.round(m.height * 3.28084).toLocaleString('en-US')} ft ARL`)}
    <div class="grid">${cell('Inbound', kt(m.inbound))}${cell('Outbound', kt(m.outbound))}
    ${cell('\u0394V', kt(m.dv))}${cell('Diameter', `${m.diameter.toFixed(2)} nm`)}
    ${cell('Shear', m.shear === null ? '\u2014' : `${m.shear.toFixed(1)} \u00d710\u207b\u00b3s\u207b\u00b9`)}${cell('Vrot', kt(m.vrot))}</div>
    <div class="odds"><div><b>EF2+</b>${odds ? pct(odds.ef2) : '\u2014'}</div><div><b>EF4+</b>${odds ? pct(odds.ef4) : '\u2014'}</div></div>
    <p>Only if a tornado is occurring. ${odds ? `SPC data, Vrot ${odds.bin} kt.` : 'Vrot is above the SPC table.'}</p>
    ${m.warnings.length ? `<p class="warn">\u26a0 ${m.warnings.join('; ')}</p>` : ''}`;
}

/** Keep the readout box in step with the frame and view on screen. */
function syncCouplet() {
  const box = $('couplet');
  box.hidden = !coupletShown();
  if (box.hidden) return;
  const field = state.panels[couplet.panel].field;
  const html = coupletBody(field);
  if (html !== coupletHtml) $('coupletBody').innerHTML = coupletHtml = html;
  // beside the points when there is room, otherwise on the far half of the map
  const rect = panelRects()[couplet.panel];
  const pts = [couplet.a, couplet.b].filter(Boolean).map((p) => project(rect, p.lon, p.lat));
  const { w, h } = size(), bw = box.offsetWidth, bh = box.offsetHeight;
  const right = Math.max(...pts.map((p) => p[0])) + 30, left = Math.min(...pts.map((p) => p[0])) - 30 - bw;
  const midY = pts.reduce((n, p) => n + p[1], 0) / pts.length;
  const clamp = (v, max) => Math.max(4, Math.min(v, max - 4));
  let x, y;
  if (right + bw <= w - 4) [x, y] = [right, clamp(midY - 30, h - bh)];
  else if (left >= 4) [x, y] = [left, clamp(midY - 30, h - bh)];
  else [x, y] = [clamp((w - bw) / 2, w - bw), midY > h / 2 ? 34 : clamp(h - bh - 48, h - bh)];
  box.style.left = `${x}px`;
  box.style.top = `${y}px`;
}

// ---------------------------------------------------------------- UI
function status(msg, error = false) {
  $('status').textContent = msg;
  $('status').classList.toggle('error', error);
}

/** The two product menus show what the active panel is on. */
function syncProductUi() {
  const active = state.panels[state.active].product;
  const mrms = mrmsOf(active);
  const radar = $('product');
  radar.replaceChildren(...(mrms ? [new Option('Radar…', '')] : []),
    ...productList().map((p) => new Option(`${p.label ?? p.id} · ${p.name}`, p.id)),
    // Level III also has the wind profile, which opens in its own window
    ...(state.source === 'l3' && !state.localFile ? [new Option('VWP · Wind profile (window)', 'window:vwp')] : []));
  radar.value = mrms ? '' : active;
  radar.classList.toggle('on', !mrms);
  const menu = $('mrms');
  if (!menu.options.length) {
    menu.append(new Option('MRMS / FLASH…', ''), ...MRMS_GROUPS.map((g) => {
      const group = document.createElement('optgroup');
      group.label = g.name;
      group.append(...g.products.map((p) => new Option(p.name, `mrms:${p.id}`)));
      return group;
    }));
  }
  menu.options[0].textContent = mrms ? 'MRMS off (back to radar)' : 'MRMS / FLASH…';
  menu.value = mrms ? active : '';
  menu.classList.toggle('on', !!mrms);
}

/** The tilt menu; on a 3-D mosaic it picks the height instead. */
function syncTiltUi() {
  const mrms = mrmsOf(state.panels[state.active].product);
  for (const id of ['tilt', 'tiltUp', 'tiltDown']) $(id).hidden = !!mrms && !mrms.levels;
  $('tilt').title = mrms?.levels ? 'Height above sea level' : 'Elevation angle';
  if (mrms) {
    $('cut').hidden = true;
    if (!mrms.levels) return;
    $('tilt').replaceChildren(...HEIGHTS.map((km) => new Option(`${km} km · ${Math.round(km * 3.28084)} kft`, km)));
    $('tilt').value = state.mrmsHeight;
    return;
  }
  let options;
  if (state.source === 'l3' && !state.localFile) {
    options = L3_TILTS.map((t) => ({ angle: t.angle, label: t.label }));
  } else {
    const key = state.localFile ? state.localFile.key : state.frames[state.frame]?.key;
    const s = key && summaryOf(key);
    if (!s) return;
    options = s.tilts.map((t) => ({ angle: t.angle, label: `${t.angle.toFixed(1)}°`, cuts: t.cuts }));
  }
  let sel = 0;
  options.forEach((t, i) => { if (Math.abs(t.angle - state.angle) < Math.abs(options[sel].angle - state.angle)) sel = i; });
  $('tilt').replaceChildren(...options.map((t) => new Option(t.label, t.angle)));
  $('tilt').selectedIndex = sel;
  const cuts = options[sel].cuts?.[state.panels[state.active].product] ?? [];
  $('cut').hidden = cuts.length < 2;
  if (cuts.length >= 2) {
    $('cut').replaceChildren(new Option('Newest cut', -1), ...cuts.map((t, i) => new Option(`Cut ${i + 1} · ${new Date(t).toISOString().slice(11, 19)}Z`, i)));
    $('cut').value = state.cut < cuts.length ? state.cut : -1;
  }
}

function setAngle(angle) {
  state.angle = angle; state.cut = -1;
  syncTiltUi();
  if (state.source === 'l3' && !state.localFile) loadTimeline(true); else show();
}
function chooseTilt(value) {
  if (!mrmsOf(state.panels[state.active].product)) return setAngle(value);
  state.mrmsHeight = value;
  store.set('mrmsHeight', value);
  syncTiltUi();
  show();
}
function stepTilt(d) {
  const sel = $('tilt');
  if (sel.hidden) return;
  const i = Math.max(0, Math.min(sel.options.length - 1, sel.selectedIndex + d));
  if (i !== sel.selectedIndex) chooseTilt(+sel.options[i].value);
}

function setProduct(id) {
  const panel = state.panels[state.active];
  panel.product = id;
  if (!mrmsOf(id)) panel.radar = id;
  panel.field = null;
  panel.note = '';
  store.set('products', state.panels.map((p) => p.product));
  syncProductUi();
  syncTiltUi();
  draw();
  if (state.source === 'l3' && !state.localFile) loadTimeline(true); else show();
}

function setSite(id, center = true) {
  const s = sites.find((x) => x.id === id);
  if (!s) return;
  stop();
  rapid.stop();
  couplet.a = couplet.b = null;
  state.site = id; state.localFile = null; state.cut = -1; state.frames = []; state.frame = 0;
  for (const p of state.panels) { p.field = null; p.note = ''; }
  $('site').value = id;
  store.set('site', id);
  if (center) { state.view.cx = mercX(s.lon); state.view.cy = mercY(s.lat); viewChanged(); }
  loadTimeline();
}

function setLive(live) {
  state.live = live;
  $('live').classList.toggle('on', live);
  if (live) $('date').value = $('time').value = '';
}

function showTime(time) {
  const f = zFields(time);
  $('date').value = f.date;
  $('time').value = f.time;
}

function stepFrame(d) {
  if (!state.frames.length) return;
  state.frame = (state.frame + d + state.frames.length) % state.frames.length;
  show();
}

function stop() {
  state.playing = false;
  $('play').textContent = '▶ Loop';
  $('play').classList.remove('on');
  queueStorms();
}
async function play() {
  if (state.playing) return stop();
  if (state.count < 2) { state.count = 5; $('count').value = '5'; await loadTimeline(); }
  state.playing = true;
  $('play').textContent = '⏸ Stop';
  $('play').classList.add('on');
  // load every frame first so the loop runs smoothly
  for (const frame of state.frames) {
    if (!state.playing) return;
    await Promise.all(visiblePanels().map((p) => fieldFor(p, frame).catch(() => null)));
  }
  const tick = async () => {
    if (!state.playing || state.frames.length < 2) return;
    state.frame = (state.frame + 1) % state.frames.length;
    await show();
    setTimeout(tick, state.frame === state.frames.length - 1 ? 1400 : 450);
  };
  tick();
}

/** A picked color at a layer's own see-through level. */
const tint = (hex, alpha) => [...rgba(hex).slice(0, 3), alpha];

/** '#rrggbb' from a color input, as the 0..1 components WebGL wants. */
const rgba = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).concat(1);

function applyOptions() {
  for (const el of document.querySelectorAll('[data-opt]')) {
    if (el.type === 'checkbox') el.checked = state.opts[el.dataset.opt]; else el.value = state.opts[el.dataset.opt];
  }
}

async function openFile(file) {
  stop();
  rapid.stop();
  couplet.a = couplet.b = null;
  for (const p of state.panels) if (mrmsOf(p.product)) p.product = mapProduct(p.radar);
  try {
    status(`Reading ${file.name}…`);
    let bytes = new Uint8Array(await file.arrayBuffer());
    if (bytes[0] === 0x1f && bytes[1] === 0x8b) bytes = await gunzip(bytes);
    const isL2 = String.fromCharCode(...bytes.subarray(0, 4)).startsWith('AR');
    let lat, lon;
    if (isL2) {
      const key = `local/${file.name}/${file.size}`;
      files.set(key, Promise.resolve(bytes));
      state.source = 'l2'; $('source').value = 'l2';
      for (const p of state.panels) p.product = mapProduct(p.product);
      const summary = await loadVolume(key);
      state.localFile = { level2: true, key };
      ({ lat, lon } = summary.site);
    } else {
      const { field } = await engine({ type: 'level3', args: { bytes } });
      if (!field) throw new Error('That product has no data');
      const table = field.code === 56 ? 'SRV' : field.kind === 'PRECIPDIFF' ? 'ZDR' : field.kind;
      Object.assign(field, { table, product: field.kind, site: file.name.slice(0, 24) });
      state.localFile = { level2: false, field };
      ({ lat, lon } = field);
    }
    state.view.cx = mercX(lon); state.view.cy = mercY(lat); viewChanged();
    setLive(false);
    status('');
    syncProductUi();
    await show();
  } catch (e) {
    status(`${file.name}: ${e.message}`, true);
  }
}

async function stormFromRadar() {
  try {
    const keys = await latest((t) => listL3(state.site, 'N0S', t), endTime(), 1);
    if (!keys.length) throw new Error('No N0S product found for this site');
    const f = await level3Field(keys[0]);
    state.opts.stormDir = Math.round(f.storm.dirFrom);
    state.opts.stormSpeed = Math.round(f.storm.speedKt);
    store.set('opts', state.opts);
    applyOptions();
    show();
  } catch (e) { status(e.message, true); }
}

// colour table dialog
function fillColorDialog() {
  const kind = $('ctKind').value;
  const src = custom[kind];
  $('ctText').value = src?.text ?? DEFAULT_TABLES[kind];
  const isXml = /<color\b/i.test($('ctText').value);
  $('ctRange').hidden = !isXml;
  const def = buildLut(parsePal(DEFAULT_TABLES[kind]));
  $('ctMin').value = src?.min ?? +def.min.toFixed(2);
  $('ctMax').value = src?.max ?? +def.max.toFixed(2);
  $('ctError').textContent = '';
}
function applyColorText() {
  const kind = $('ctKind').value;
  const src = { text: $('ctText').value, min: +$('ctMin').value, max: +$('ctMax').value };
  try {
    compiled.set(kind, compile(kind, src));
    custom[kind] = src;
    store.set('tables', custom);
    $('ctError').textContent = '';
    $('ctRange').hidden = !/<color\b/i.test(src.text);
    draw();
  } catch (e) { $('ctError').textContent = e.message; }
}

function wireUi() {
  $('site').onchange = (e) => setSite(e.target.value);
  $('source').onchange = (e) => {
    stop(); state.localFile = null; state.source = e.target.value; store.set('source', state.source);
    for (const p of state.panels) { p.product = mapProduct(p.product); p.field = null; p.note = ''; }
    state.cut = -1; syncProductUi(); syncTiltUi(); loadTimeline();
    // which stations show depends on the level, data or no data
    syncLegend(); queueMetar();
  };
  $('live').onclick = () => { stop(); state.localFile = null; setLive(true); loadTimeline(); };
  $('btnRapid').classList.toggle('on', state.rapid);
  $('btnRapid').onclick = () => {
    state.rapid = !state.rapid;
    store.set('rapid', state.rapid);
    $('btnRapid').classList.toggle('on', state.rapid);
    stop(); rapid.stop();
    loadTimeline();
  };
  const goToTime = () => {
    const t = zMoment($('date').value, $('time').value);
    if (t === null) {
      if ($('time').value) status('Type the UTC time as four digits, such as 0337', true);
      return;
    }
    stop(); state.localFile = null; state.time = t; setLive(false); showTime(t); status(''); loadTimeline();
  };
  $('date').onchange = () => { if ($('time').value) goToTime(); else $('time').focus(); };
  $('time').onchange = goToTime;
  $('count').value = String(state.count);
  $('count').onchange = (e) => { stop(); state.count = +e.target.value; loadTimeline(); };
  $('prev').onclick = () => { stop(); stepFrame(-1); };
  $('next').onclick = () => { stop(); stepFrame(1); };
  $('play').onclick = play;
  $('panels').value = state.nPanels;
  $('panels').onchange = (e) => {
    state.nPanels = +e.target.value; state.active = Math.min(state.active, state.nPanels - 1);
    store.set('nPanels', state.nPanels); syncProductUi(); draw();
    if (state.source === 'l3' && !state.localFile) loadTimeline(true); else show();
  };
  $('tilt').onchange = (e) => chooseTilt(+e.target.value);
  $('product').onchange = (e) => {
    if (e.target.value === 'window:vwp') { vwp.open(); syncProductUi(); } else if (e.target.value) setProduct(e.target.value);
    e.target.blur();
  };
  $('mrms').onchange = (e) => {
    const panel = state.panels[state.active];
    setProduct(e.target.value || mapProduct(panel.radar));
    e.target.blur();
  };
  $('tiltUp').onclick = () => stepTilt(1);
  $('tiltDown').onclick = () => stepTilt(-1);
  $('cut').onchange = (e) => { state.cut = +e.target.value; show(); };
  const drawers = ['options', 'lightning', 'alerts', 'rpg'];
  const toggle = (name) => () => {
    for (const id of drawers) $(id).hidden = id === name ? !$(id).hidden : true;
    $('btnStatus').classList.toggle('on', !$('rpg').hidden);
    statusPanel.refresh();
  };
  $('btnStatus').onclick = toggle('rpg');
  statusPanel.onClose = toggle('rpg');
  $('rpgClose').onclick = toggle('rpg');
  $('btnOptions').onclick = toggle('options');
  $('btnLightning').onclick = toggle('lightning');
  $('btnAlerts').onclick = toggle('alerts');
  buildLightningMenu();
  buildAlertMenu();
  $('homeCwa').onchange = (e) => {
    state.homeCwa = e.target.value;
    store.set('homeCwa', state.homeCwa);
    scan.redraw();
    draw();
  };
  syncLegend();
  for (const el of document.querySelectorAll('[data-opt]')) {
    el.onchange = () => {
      const k = el.dataset.opt;
      state.opts[k] = el.type === 'checkbox' ? el.checked : el.type === 'color' ? el.value : Number(el.value);
      store.set('opts', state.opts);
      statusPanel.refresh();
      if (k === 'experimental') { syncExperimental(); syncLegend(); draw(); }
      else if (k === 'probsevere') {
        psData = { time: null, storms: [], note: 'loading…' };
        $('alertText').hidden = true;
        syncLegend(); draw(); queueProbSevere();
      }
      else if (k === 'legend') syncLegend();
      else if (k === 'melting') { syncLegend(); draw(); }
      else if (k === 'radarInfo') draw();
      else if (k === 'metarMiles') { syncLegend(); draw(); queueMetar(0); }
      else if (k in LINE_DEFAULTS) draw();
      else if (['smooth', 'counties', 'roads', 'stateRoads', 'streets', 'cities', 'sites', 'rings', 'env', 'fahrenheit', 'metarSize', 'cwa'].includes(k)) { draw(); queueReadout(); } else show();
    };
    // colors and thickness follow the picker or slider while it is being moved
    if (el.dataset.opt in LINE_DEFAULTS) el.oninput = el.onchange;
  }
  $('resetLines').onclick = () => {
    Object.assign(state.opts, LINE_DEFAULTS);
    store.set('opts', state.opts);
    applyOptions();
    draw();
  };
  $('stormFromRadar').onclick = stormFromRadar;
  $('btnOpen').onclick = () => $('file').click();
  $('file').onchange = (e) => { if (e.target.files[0]) openFile(e.target.files[0]); e.target.value = ''; };
  stage.ondragover = (e) => e.preventDefault();
  stage.ondrop = (e) => { e.preventDefault(); if (e.dataTransfer.files[0]) openFile(e.dataTransfer.files[0]); };

  const tableNames = { REF: 'REF (Z)', RHO: 'CC', MMESH: 'MRMS hail size', MQPE: 'MRMS rainfall', MRATE: 'MRMS rain rate', MPROB: 'MRMS probability',
    MSHI: 'MRMS severe hail index', MTRACK: 'MRMS rotation tracks', MTOP: 'MRMS echo top', MVILD: 'MRMS VIL density', MTHICK: 'MRMS height above 0/−20 °C',
    MHGT: 'MRMS height', MCG: 'MRMS CG density', MJUMP: 'MRMS lightning jump', MFLAG: 'MRMS precip type', MID: 'MRMS rate method',
    MARI: 'MRMS return period', MFFG: 'MRMS QPE-to-FFG ratio', MUNITQ: 'MRMS unit streamflow', MFLOW: 'MRMS streamflow', MSOIL: 'MRMS soil saturation',
    MQI: 'MRMS quality', MTEMP: 'MRMS temperature °C', MTEMPF: 'MRMS temperature °F' };
  $('ctKind').replaceChildren(...Object.keys(DEFAULT_TABLES).map((k) => new Option(tableNames[k] ?? k, k)));
  $('btnColors').onclick = () => {
    $('ctKind').value = state.panels[state.active].field?.table ?? 'REF';
    fillColorDialog(); $('colors').showModal();
  };
  $('ctKind').onchange = fillColorDialog;
  $('ctFile').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    $('ctText').value = await f.text();
    e.target.value = '';
    applyColorText();
  };
  $('ctApply').onclick = applyColorText;
  $('ctReset').onclick = () => { const k = $('ctKind').value; delete custom[k]; compiled.delete(k); store.set('tables', custom); fillColorDialog(); draw(); };
  $('ctSave').onclick = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([$('ctText').value], { type: 'text/plain' }));
    a.download = `${$('ctKind').value}.${/<color\b/i.test($('ctText').value) ? 'cmap' : 'pal'}`;
    a.click(); URL.revokeObjectURL(a.href);
  };
  $('ctClose').onclick = () => $('colors').close();

  window.onkeydown = (e) => {
    if ($('colors').open || /INPUT|SELECT|TEXTAREA/.test(e.target.tagName) || e.metaKey || e.ctrlKey) return;
    const list = productList();
    if (e.key === 'ArrowUp') stepTilt(1);
    else if (e.key === 'ArrowDown') stepTilt(-1);
    else if (e.key === 'ArrowLeft') { stop(); stepFrame(-1); }
    else if (e.key === 'ArrowRight') { stop(); stepFrame(1); }
    else if (e.key === ' ') play();
    else if (e.key === 'Escape') { metarPick = null; scan.closeTrend(); clearCouplet(); }
    else if (e.key.toLowerCase() === 'p') { $('panels').value = { 1: 2, 2: 4, 4: 1 }[state.nPanels]; $('panels').onchange({ target: $('panels') }); }
    else if (e.key >= '1' && e.key <= '9' && list[e.key - 1]) setProduct(list[e.key - 1].id);
    else return;
    e.preventDefault();
  };
  $('coupletClear').onclick = clearCouplet;
  $('btnScan').onclick = () => { setScan(!scan.isOpen()); $('btnScan').blur(); };
  $('btnInflow').onclick = () => { setStorms('inflow', !state.inflow); $('btnInflow').blur(); };
  $('btnPulse').onclick = () => { setStorms('pulse', !state.pulse); $('btnPulse').blur(); };
  $('btnCollapse').onclick = () => { setStorms('collapse', !state.collapse); $('btnCollapse').blur(); };
  syncExperimental();
  $('btnMetar').classList.toggle('on', state.metar);
  $('btnMetar').onclick = () => setMetar(!state.metar);
  $('metarText').onclick = () => {
    // closes a report; on a status line, asks again now
    if (metarPick) metarPick = null;
    else { metarFeed.retry(); metarFeed.have = { nets: [], from: 0, to: 0, at: 0 }; queueMetar(0); }
    draw();
  };
  // keeps the countdown on a status line current
  setInterval(() => { if (state.metar && !metarDrawn[0]?.length && !document.hidden) draw(); }, 5000);
  const metarSize = document.querySelector('[data-opt="metarSize"]');
  metarSize.oninput = () => metarSize.onchange(); // resize while the slider moves
  wirePointer();
  new ResizeObserver(draw).observe(stage);
}

function wirePointer() {
  const pointers = new Map();
  let moved = 0, pinch = 0;
  const local = (e) => { const r = overlay.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top]; };
  const setCursor = (x, y) => {
    const i = rectAt(x, y);
    cursor = i < 0 ? null : { ...unproject(panelRects()[i], x, y), panel: i };
    queueReadout();
  };
  let dragging = null, pressTimer, lastPointer = 'mouse';
  const endPress = () => clearTimeout(pressTimer);
  overlay.oncontextmenu = (e) => {
    e.preventDefault();
    // touch screens use the long press timer below (some also send this event)
    if (lastPointer !== 'touch') placeCouplet(...local(e));
  };
  overlay.onpointerdown = (e) => {
    lastPointer = e.pointerType;
    if (e.button !== 0 || (e.ctrlKey && e.pointerType === 'mouse')) return; // right click
    overlay.setPointerCapture(e.pointerId);
    const at = local(e);
    pointers.set(e.pointerId, at);
    if (pointers.size === 1) moved = 0; else moved = 99;
    pinch = 0;
    endPress();
    dragging = pointers.size === 1 ? markerAt(...at, e.pointerType === 'touch' ? 24 : 10) : null;
    if (e.pointerType === 'touch' && pointers.size === 1) {
      pressTimer = setTimeout(() => {
        if (moved > 8 || pointers.size !== 1 || !isSrv(rectAt(...at))) return;
        dragging = null;
        moved = 99; // so lifting the finger is not also a tap
        placeCouplet(...at);
      }, 500);
    }
    $('options').hidden = true;
    $('lightning').hidden = true;
    $('alerts').hidden = true;
  };
  overlay.onpointermove = (e) => {
    const [x, y] = local(e);
    const prev = pointers.get(e.pointerId);
    if (!prev) { setCursor(x, y); draw(); return; }
    pointers.set(e.pointerId, [x, y]);
    if (pointers.size > 1 || moved > 8) endPress();
    if (pointers.size === 1 && dragging) {
      moved += Math.abs(x - prev[0]) + Math.abs(y - prev[1]);
      // small jitter must not nudge a point, nor cancel a long press
      if (moved <= (e.pointerType === 'touch' ? 8 : 2)) return;
      endPress();
      const { lat, lon } = unproject(panelRects()[couplet.panel], x, y);
      if (rectAt(x, y) === couplet.panel) couplet[dragging] = { lat, lon };
      setCursor(x, y);
      draw();
    } else if (pointers.size === 1) {
      moved += Math.abs(x - prev[0]) + Math.abs(y - prev[1]);
      if (moved > 8) endPress();
      state.view.cx -= (x - prev[0]) / worldPx();
      state.view.cy -= (y - prev[1]) / worldPx();
      setCursor(x, y);
      viewChanged();
    } else if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a[0] - b[0], a[1] - b[1]);
      if (pinch) zoomAt((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.log2(d / pinch));
      pinch = d;
    }
  };
  overlay.onpointerup = overlay.onpointercancel = (e) => {
    const [x, y] = local(e);
    const wasDown = pointers.delete(e.pointerId);
    pinch = 0;
    endPress();
    dragging = null;
    if (!wasDown || e.type !== 'pointerup' || moved > 6 || pointers.size) return;
    const i = rectAt(x, y);
    if (i < 0) return;
    const rect = panelRects()[i];
    // click a radar site to switch to it
    let hit = null, best = e.pointerType === 'touch' ? 22 : 11;
    if (state.opts.sites) {
      for (const s of sites) {
        const [sx, sy] = project(rect, s.lon, s.lat);
        const d = Math.hypot(sx - x, sy - y);
        if (d < best) { best = d; hit = s; }
      }
    }
    if (i !== state.active) { state.active = i; syncProductUi(); syncTiltUi(); }
    const reach = e.pointerType === 'touch' ? 24 : 12;
    let taken = !!hit;
    if (hit || scan.pick(x, y, (lon, lat) => project(rect, lon, lat), reach)) { metarPick = null; taken = true; }
    else taken = pickMetar(x, y, i, reach * Math.max(1, state.opts.metarSize / 100));
    // a tap on open map lists the watches and warnings there; a second one closes the list
    const { lon, lat } = unproject(rect, x, y);
    if (taken || !$('alertText').hidden) $('alertText').hidden = true;
    else showAlerts(lon, lat);
    if (hit && (hit.id !== state.site || state.localFile)) setSite(hit.id, false);
    setCursor(x, y);
    draw();
  };
  overlay.onpointerleave = (e) => { if (!pointers.size && e.pointerType === 'mouse') { cursor = null; draw(); } };
  overlay.addEventListener('wheel', (e) => {
    e.preventDefault();
    const [x, y] = local(e);
    zoomAt(x, y, -e.deltaY * (e.deltaMode === 1 ? 0.06 : 0.002));
  }, { passive: false });
}

async function loadJson(name) {
  const res = await fetch(new URL(`../data/${name}`, import.meta.url));
  if (!res.ok) throw new Error(`Missing data/${name}`);
  return res.json();
}

async function init() {
  sites = await loadJson('sites.json');
  // shareable links: #site=KTLX&time=2013-05-20T20:16Z&product=Z&panels=4&source=l2&zoom=9&lat=35.3&lon=-97.5
  const q = new URLSearchParams(location.hash.slice(1));
  if (q.get('site')) state.site = q.get('site').toUpperCase();
  if (!sites.some((s) => s.id === state.site)) state.site = 'KPAH';
  if (q.get('source') === 'l2' || q.get('source') === 'l3') state.source = q.get('source');
  if (Date.parse(q.get('time'))) { state.time = Date.parse(q.get('time')); setLive(false); showTime(state.time); }
  if (+q.get('panels')) state.nPanels = [1, 2, 4].includes(+q.get('panels')) ? +q.get('panels') : 1;
  const wanted = q.get('product');
  if (wanted) state.panels[0].product = wanted.startsWith('mrms:') ? wanted : wanted.toUpperCase();
  for (const p of state.panels) p.product = mapProduct(p.product);
  const s = sites.find((x) => x.id === state.site);
  if (!state.view || q.get('site')) state.view = { cx: mercX(s.lon), cy: mercY(s.lat), zoom: 7.5 };
  if (q.get('lat') && q.get('lon')) { state.view.cx = mercX(+q.get('lon')); state.view.cy = mercY(+q.get('lat')); }
  if (+q.get('zoom')) state.view.zoom = +q.get('zoom');

  $('site').replaceChildren(...sites.map((x) => new Option(x.id, x.id)));
  $('site').value = state.site;
  $('source').value = state.source;
  applyOptions();
  wireUi();
  syncProductUi();
  draw();

  // map layers arrive independently of radar data
  const layer = (file, add) => loadJson(file).then((d) => { add(d); draw(); }).catch((e) => status(e.message, true));
  const order = orderLayers;
  fineCounties = new FineCounties({ onChange: () => {
    map.removeLayer('countiesFine');
    map.addLayer('countiesFine', fineCounties.lines, [0.55, 0.5, 0.42, 0.55]);
    map.removeLayer('statesFine');
    map.addLayer('statesFine', fineCounties.stateLines, [0.95, 0.95, 0.95, 0.85], true);
    order();
    draw();
  } });
  layer('counties.json', (d) => { map.addLayer('counties', d, [0.55, 0.5, 0.42, 0.55]); order(); });
  layer('states.json', (d) => { map.addLayer('states', d, [0.95, 0.95, 0.95, 0.85], true); order(); });
  layer('roads.json', (d) => {
    map.addLayer('roads', d.filter((r) => !r.i).map((r) => r.p), [0.55, 0.25, 0.2, 0.6]);
    map.addLayer('interstates', d.filter((r) => r.i).map((r) => r.p), [0.75, 0.3, 0.2, 0.8]);
    order();
  });
  layer('cities.json', (d) => { towns.setBase(d); cities = towns.list; draw(); });
  layer('cwa.json', (d) => { cwaOutlines(d); order(); scan.redraw(); });
  syncLegend();

  await loadTimeline();
  // Level 3 tilts are separate files, so rapid mode just looks for them more often
  let tick = 0;
  setInterval(() => {
    const due = ++tick % 3 === 0 || (state.rapid && state.source === 'l3');
    if (due && state.live && !state.playing && !state.localFile && !document.hidden) loadTimeline(true);
  }, 20000);
  setInterval(() => { if (state.live && !state.playing && !document.hidden && state.ltg.some((l) => l.visible)) updateLightning(); }, 20000);
  setInterval(() => { if (state.live && !document.hidden) queueScan(); }, 30000);
  setInterval(() => { if (state.live && !state.playing && !document.hidden) queueStorms(); }, 30000);
  setInterval(preloadModel, 3000); // costs nothing once the squares are in memory
  setInterval(() => { if (state.live && !state.playing && !document.hidden) queueAlerts(); }, 30000);
  setInterval(() => { if (state.live && !state.playing && !document.hidden) queueProbSevere(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { queueMetar(); queueScan(); queueStorms(); queueAlerts(); queueProbSevere(); statusPanel.refresh(); } });
  queueAlerts();
  queueProbSevere();
  queueMetar();
}

window.radarViewer = { state, setSite }; // handy from the browser console
init().catch((e) => status(e.message, true));
