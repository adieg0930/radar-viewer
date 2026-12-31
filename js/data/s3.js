// Public NEXRAD buckets on AWS. Direct access first, local proxy (serve.py) as fallback.
const BUCKETS = {
  l2: 'https://unidata-nexrad-level2.s3.amazonaws.com',
  l3: 'https://unidata-nexrad-level3.s3.amazonaws.com',
  chunks: 'https://unidata-nexrad-level2-chunks.s3.amazonaws.com',
  mrms: 'https://noaa-mrms-pds.s3.amazonaws.com',
  glm16: 'https://noaa-goes16.s3.amazonaws.com',
  glm17: 'https://noaa-goes17.s3.amazonaws.com',
  glm18: 'https://noaa-goes18.s3.amazonaws.com',
  glm19: 'https://noaa-goes19.s3.amazonaws.com',
};
const useProxy = new Set();

async function request(bucket, path) {
  if (!useProxy.has(bucket)) {
    try {
      const res = await fetch(`${BUCKETS[bucket]}/${path}`, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`${res.status} from ${bucket} bucket`);
      return res;
    } catch (e) {
      if (!(e instanceof TypeError)) throw e; // TypeError = blocked or offline
    }
  }
  const res = await fetch(`proxy/${bucket}/${path}`, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`Cannot reach the ${bucket} data bucket (${res.status})`);
  useProxy.add(bucket);
  return res;
}

export async function listKeys(bucket, prefix) {
  const keys = [];
  let token = '';
  do {
    const q = `?list-type=2&prefix=${encodeURIComponent(prefix)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ''}`;
    const xml = await (await request(bucket, q)).text();
    for (const m of xml.matchAll(/<Key>([^<]+)<\/Key>/g)) keys.push(m[1]);
    token = /<NextContinuationToken>([^<]+)</.exec(xml)?.[1] ?? '';
  } while (token);
  return keys;
}

/** "Folders" directly under a prefix. */
export async function listDirs(bucket, prefix) {
  const dirs = [];
  let token = '';
  do {
    const q = `?list-type=2&delimiter=%2F&prefix=${encodeURIComponent(prefix)}${token ? `&continuation-token=${encodeURIComponent(token)}` : ''}`;
    const xml = await (await request(bucket, q)).text();
    for (const m of xml.matchAll(/<CommonPrefixes><Prefix>([^<]+)<\/Prefix>/g)) dirs.push(m[1]);
    token = /<NextContinuationToken>([^<]+)</.exec(xml)?.[1] ?? '';
  } while (token);
  return dirs;
}

export async function firstKey(bucket, prefix) {
  const xml = await (await request(bucket, `?list-type=2&max-keys=1&prefix=${encodeURIComponent(prefix)}`)).text();
  return /<Key>([^<]+)<\/Key>/.exec(xml)?.[1] ?? null;
}

export const fetchObject = async (bucket, key) => new Uint8Array(await (await request(bucket, key)).arrayBuffer());

const pad = (n) => String(n).padStart(2, '0');
const parts = (t) => { const d = new Date(t); return [d.getUTCFullYear(), pad(d.getUTCMonth() + 1), pad(d.getUTCDate())]; };

export function keyTime(key) {
  let m = /(\d{4})(\d\d)(\d\d)_(\d\d)(\d\d)(\d\d)/.exec(key); // Level II file name
  if (!m) m = /(\d{4})_(\d\d)_(\d\d)_(\d\d)_(\d\d)_(\d\d)$/.exec(key); // Level III key
  return m ? Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]) : 0;
}

export async function listL2(icao, time) {
  const [y, m, d] = parts(time);
  const keys = await listKeys('l2', `${y}/${m}/${d}/${icao}/`);
  return keys.filter((k) => !k.endsWith('_MDM'));
}

export async function listL3(icao, code, time) {
  return listKeys('l3', `${icao.slice(1)}_${code}_${parts(time).join('_')}`);
}

/** The last `count` keys at or before `time`, looking into the previous day if needed. */
export async function latest(list, time, count) {
  const pick = (keys) => keys.filter((k) => keyTime(k) <= time).sort((a, b) => keyTime(a) - keyTime(b));
  let keys = pick(await list(time));
  if (keys.length < count) keys = [...pick(await list(time - 86400000)), ...keys];
  return keys.slice(-count);
}
