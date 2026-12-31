// The free Open-Meteo service allows only so many calls a minute, hour and day
// from one internet address, and counts a request for many variables as several.
// The cursor readout and SCAN share that allowance, so once one is refused both
// wait.
export const limit = { until: 0 };

/** When it is worth asking again, going by the reason the service gives. */
export function retryAt(reason, now) {
  const next = (span) => (Math.floor(now / span) + 1) * span;
  if (/minutely/i.test(reason)) return now + 60000;
  if (/hourly/i.test(reason)) return next(3600000);
  if (/daily/i.test(reason)) return next(86400000);
  return now + 600000;
}

export const refused = (until) => new Error(`model request limit reached, retry after ${new Date(until).toISOString().slice(11, 16)}Z`);

export async function meteoJson(url, request = (u) => fetch(u), gate = limit) {
  if (Date.now() < gate.until) throw refused(gate.until);
  const r = await request(url);
  if (r.status === 429) {
    const reason = (await r.json?.().then((j) => j.reason, () => '')) ?? '';
    gate.until = retryAt(reason, Date.now());
    throw refused(gate.until);
  }
  if (!r.ok) throw new Error(`model service error ${r.status}`);
  return r.json();
}
