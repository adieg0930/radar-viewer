// Holds decoded Level II volumes and computes products off the UI thread.
import { Level2Volume, composeVolume } from './decode/level2.js';
import { parseLevel3 } from './decode/level3.js';
import { computeL2, cutsFor, echoTop, analyzeStorms, L2_PRODUCTS } from './products/registry.js';
import { isValid } from './products/field.js';

const volumes = new Map(); // key -> volume (small LRU)
const MAX_VOLUMES = 4;
let live = { key: '', parts: [], volume: null, sig: '' }; // rapid scan
const isLive = (key) => key.startsWith('rapid:');
const lookup = (key) => (isLive(key) ? (key === live.key ? live.volume : null) : volumes.get(key));

const summary = (vol) => ({
  icao: vol.icao, time: vol.time, vcp: vol.vcp, site: vol.site,
  tilts: vol.tilts.map((t) => ({
    angle: t.angle,
    cuts: Object.fromEntries(L2_PRODUCTS.map((p) => [p.id, cutsFor(t, p.id).map((s) => s.time)])),
    sig: t.sweeps.map((s) => s.time).join(), // changes when the tilt gets new data
  })),
});

const handlers = {
  addVolume({ key, header, records }) {
    const vol = new Level2Volume(header);
    for (const r of records) vol.addRecord(r);
    vol.finish();
    if (!vol.site || !vol.tilts.length) throw new Error('No usable radials (only message type 31 volumes, 2008 onward, are supported)');
    volumes.set(key, vol);
    while (volumes.size > MAX_VOLUMES) volumes.delete(volumes.keys().next().value);
    return summary(vol);
  },
  compute({ key, tilt, product, cut, opts }) {
    const vol = lookup(key);
    if (!vol) return { evicted: true };
    if (!isLive(key)) { volumes.delete(key); volumes.set(key, vol); }
    return { field: computeL2(vol, tilt, product, cut, opts) };
  },
  storms({ key, storms, iso }) {
    const vol = lookup(key);
    return vol ? { result: analyzeStorms(vol, storms, iso) } : { evicted: true };
  },
  column({ key, lat, lon }) {
    const vol = lookup(key);
    return vol ? { column: echoTop(vol, lat, lon) } : { evicted: true };
  },
  liveStart({ key, baseKey }) {
    const base = volumes.get(baseKey);
    live = { key, parts: base ? [{ id: baseKey, vol: base }] : [], volume: null, sig: '' };
    return { hasBase: !!base };
  },
  // Returns a new summary when a tilt has been added or replaced, else null.
  liveAdd({ key, part, header, records }) {
    if (key !== live.key) return null;
    let p = live.parts.find((x) => x.id === part);
    if (!p) live.parts.push(p = { id: part, vol: new Level2Volume(header) });
    for (const r of records) p.vol.addRecord(r);
    const { volume, used } = composeVolume(live.parts.map((x) => x.vol));
    live.parts = live.parts.filter((x) => x === p || used.includes(x.vol));
    const sig = volume.sweeps.map((s) => s.time).join();
    if (sig === live.sig || !volume.site || !volume.tilts.length) return null;
    Object.assign(live, { volume, sig });
    return summary(volume);
  },
  level3({ bytes }) {
    const field = parseLevel3(bytes);
    // legacy (16 level) velocity products are coded in knots
    if (field && (field.code === 56 || field.code === 27)) {
      for (let i = 0; i < field.data.length; i++) if (isValid(field.data[i])) field.data[i] *= 0.514444;
    }
    return { field };
  },
};

self.onmessage = ({ data: { id, type, args } }) => {
  try {
    self.postMessage({ id, result: handlers[type](args) });
  } catch (e) {
    self.postMessage({ id, error: e.message || String(e) });
  }
};
