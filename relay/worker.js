// Read-only relay for two NOAA files that a web page cannot read directly (no CORS header).
// Deployed as the Cloudflare Worker "radar-status-relay". It serves nothing else.
//   /gsm/KXXX  RPG General Status Message
//   /log/KXXX  Radar Status Log
const BASE = 'https://tgftp.nws.noaa.gov/SL.us008001/DF.of/DC.radar/';
const DIRS = { gsm: 'DS.p2gsm', log: 'DS.152rs' };
const ORIGIN = 'https://adieg0930.github.io';

export default {
  async fetch(request) {
    const cors = {
      'Access-Control-Allow-Origin': ORIGIN,
      'Access-Control-Allow-Methods': 'GET, HEAD',
      'Access-Control-Expose-Headers': 'Last-Modified',
    };
    const fail = (status, text) => new Response(text, { status, headers: cors });
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method !== 'GET' && request.method !== 'HEAD') return fail(405, 'read only');

    const m = /^\/(gsm|log)\/([A-Za-z]{4})$/.exec(new URL(request.url).pathname);
    if (!m) return fail(404, 'not found');
    const source = `${BASE}${DIRS[m[1]]}/SI.${m[2].toLowerCase()}/sn.last`;
    const res = await fetch(source, { method: request.method, cf: { cacheEverything: true, cacheTtl: 60 } });
    if (!res.ok) return fail(res.status === 404 ? 404 : 502, `NOAA answered ${res.status}`);

    const headers = new Headers(cors);
    headers.set('Content-Type', 'application/octet-stream');
    headers.set('Cache-Control', 'public, max-age=60');
    const modified = res.headers.get('Last-Modified');
    if (modified) headers.set('Last-Modified', modified);
    return new Response(res.body, { headers });
  },
};
