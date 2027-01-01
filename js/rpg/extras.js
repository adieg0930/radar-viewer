// What the status window shows beyond the Level II messages: the office's
// outage notices (IEM's copy of the FTM text product), three Level III products
// (VAD wind profile, melting layer, hour's rain), the weather service's list of
// past radar alarms, and the RPG's own status
// message and status log. NOAA's server for those two does not let a web page
// read it, so they come through our relay (relay/worker.js).
import { listL3, latest, fetchObject } from '../data/s3.js';
import { parseVad, parseMelting, parseAccum } from '../decode/l3info.js';
import { parseLevel3 } from '../decode/level3.js';
import { parseGsm, parseStatusLog, summarizeLog } from '../decode/rpgstat.js';

const RELAY = 'https://radar-status-relay.adieg0930.workers.dev';
const GSM_STALE_MS = 6 * 3600000; // NOAA keeps the last file of a silent site for years
const LOG_STALE_MS = 8 * 3600000; // the log is posted every three hours

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** The notices in an AFOS text reply, newest first. */
export function parseNotices(text) {
  const out = [];
  for (const block of text.split('\x01')) {
    const m = /Message Date:\s+([A-Z][a-z]{2}) +(\d\d?) (\d{4}) (\d\d):(\d\d):(\d\d)\s*\n([\s\S]*)/.exec(block);
    if (!m) continue;
    const body = m[7].replace(/\x03/g, '').replace(/\r/g, '').trim().replace(/\n(?!\n)/g, ' ');
    if (body) out.push({ time: Date.UTC(+m[3], MONTHS.indexOf(m[1]), +m[2], +m[4], +m[5], +m[6]), text: body });
  }
  return out.sort((a, b) => b.time - a.time);
}

async function notices(site) {
  const url = `https://mesonet.agron.iastate.edu/cgi-bin/afos/retrieve.py?pil=FTM${site.slice(1)}&fmt=text&limit=10`;
  const res = await fetch(url, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Notices: HTTP ${res.status}`);
  return parseNotices(await res.text());
}

async function relayed(kind, site) {
  const res = await fetch(`${RELAY}/${kind}/${site}`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`RPG ${kind === 'gsm' ? 'status message' : 'status log'}: HTTP ${res.status}`);
  return new Uint8Array(await res.arrayBuffer());
}

async function statusMessage(site) {
  const bytes = await relayed('gsm', site);
  const got = bytes && parseGsm(bytes);
  return got && Date.now() - got.time < GSM_STALE_MS ? got : null;
}

async function statusLog(site) {
  const bytes = await relayed('log', site);
  const lines = bytes ? parseStatusLog(bytes) : [];
  const summary = summarizeLog(lines);
  return summary.to && Date.now() - summary.to < LOG_STALE_MS ? { lines, ...summary } : null;
}

/** The weather service's list of one radar's alarms, newest first. */
export function parseAlarmHistory(json) {
  return (json?.['@graph'] ?? [])
    .map((a) => ({ time: Date.parse(a.timestamp), status: String(a.status ?? ''), text: String(a.message ?? '') }))
    .filter((a) => Number.isFinite(a.time) && a.text)
    .sort((a, b) => b.time - a.time);
}

async function alarmHistory(site) {
  const res = await fetch(`https://api.weather.gov/radar/stations/${site}/alarms`, { cache: 'no-store', signal: AbortSignal.timeout(20000) });
  if (res.status === 404) return [];
  if (!res.ok) throw new Error(`Alarm history: HTTP ${res.status}`);
  return parseAlarmHistory(await res.json());
}

/** The newest product of one kind at or before `time`, if within two hours of it. */
async function product(site, code, time, parse) {
  const [key] = await latest((t) => listL3(site, code, t), time, 1);
  if (!key) return null;
  const got = parse(await fetchObject('l3', key));
  return time - got.time < 2 * 3600000 ? got : null;
}

/** The newest 0.5° reflectivity at or before `time`, or null if none within two hours. */
export const readReflectivity = (site, time) => product(site, 'N0B', time, parseLevel3);

/**
 * Each part is { data } or { error }. Notices, the alarm history and the RPG's own files
 * are only read for the live radar: only the newest are kept where they come from.
 */
export async function readExtras(site, { live, time }) {
  const at = live ? Date.now() : time;
  const parts = await Promise.allSettled([
    live ? notices(site) : Promise.resolve(null),
    product(site, 'NVW', at, parseVad),
    product(site, 'N0M', at, parseMelting),
    product(site, 'DAA', at, parseAccum),
    live ? statusMessage(site) : Promise.resolve(null),
    live ? statusLog(site) : Promise.resolve(null),
    live ? alarmHistory(site) : Promise.resolve(null),
  ]);
  const [list, vad, melting, rain, gsm, log, history] = parts.map((p) => (p.status === 'fulfilled' ? { data: p.value } : { error: p.reason.message }));
  return { notices: list, vad, melting, rain, gsm, log, history };
}
