// The real-time Level II feed: each volume scan arrives as a series of small
// "chunk" files, <SITE>/<volume 1-999>/<YYYYMMDD-HHMMSS-NNN-S|I|E>.
import { listDirs, listKeys, firstKey } from './s3.js';

const BUCKET = 'chunks';
export const nextVolume = (id) => (id % 999) + 1;
export const prevVolume = (id) => (id === 1 ? 999 : id - 1);

export function parseChunk(key) {
  const m = /\/(\d+)\/(\d{4})(\d\d)(\d\d)-(\d\d)(\d\d)(\d\d)-(\d{3})-([SIE])$/.exec(key ?? '');
  return m && { key, time: Date.UTC(+m[2], m[3] - 1, +m[4], +m[5], +m[6], +m[7]), num: +m[8], type: m[9] };
}

/** Chunks of the newest scan stored under one volume number, in order. */
export async function volumeChunks(site, id) {
  const all = (await listKeys(BUCKET, `${site}/${id}/`)).map(parseChunk).filter(Boolean);
  const time = all.reduce((t, c) => Math.max(t, c.time), 0);
  return all.filter((c) => c.time === time).sort((a, b) => a.num - b.num);
}

const volumeTime = async (site, id) => parseChunk(await firstKey(BUCKET, `${site}/${id}/`))?.time ?? 0;

/** Find the volume number being written now. Numbers rotate, so search by time. */
export async function newestVolume(site) {
  const ids = (await listDirs(BUCKET, `${site}/`)).map((p) => Number(p.split('/')[1])).filter(Boolean).sort((a, b) => a - b);
  if (!ids.length) return null;
  const step = Math.max(1, Math.ceil(ids.length / 24));
  const samples = [];
  for (let i = 0; i < ids.length; i += step) samples.push(i);
  const times = await Promise.all(samples.map((i) => volumeTime(site, ids[i])));
  const k = times.indexOf(Math.max(...times));
  // times rise from the best sample to the newest volume, then drop to old data
  let lo = samples[k], hi = Math.min(ids.length - 1, lo + step - 1), best = times[k];
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    const t = await volumeTime(site, ids[mid]);
    if (t >= best) { lo = mid; best = t; } else hi = mid - 1;
  }
  return { id: ids[lo], time: best };
}
