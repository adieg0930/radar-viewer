// What the status window shows beyond the Level II messages: the office's
// outage notices (IEM's copy of the FTM text product) and two Level III
// products about the radar's surroundings, the VAD wind profile and the
// melting layer.
import { listL3, latest, fetchObject } from '../data/s3.js';
import { parseVad, parseMelting } from '../decode/l3info.js';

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

/** The newest product of one kind at or before `time`, if within two hours of it. */
async function product(site, code, time, parse) {
  const [key] = await latest((t) => listL3(site, code, t), time, 1);
  if (!key) return null;
  const got = parse(await fetchObject('l3', key));
  return time - got.time < 2 * 3600000 ? got : null;
}

/**
 * Each part is { data } or { error }. Outage notices are only read for the
 * live radar: the copy read here holds the newest few.
 */
export async function readExtras(site, { live, time }) {
  const at = live ? Date.now() : time;
  const parts = await Promise.allSettled([
    live ? notices(site) : Promise.resolve(null),
    product(site, 'NVW', at, parseVad),
    product(site, 'N0M', at, parseMelting),
  ]);
  const [list, vad, melting] = parts.map((p) => (p.status === 'fulfilled' ? { data: p.value } : { error: p.reason.message }));
  return { notices: list, vad, melting };
}
