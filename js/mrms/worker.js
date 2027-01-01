import { decodeGrid } from './grid.js';

self.onmessage = async ({ data: { id, args } }) => {
  try {
    const result = await decodeGrid(args.bytes, args.widest);
    self.postMessage({ id, result }, result.levels.map((l) => l.data.buffer));
  } catch (e) {
    self.postMessage({ id, error: e.message || String(e) });
  }
};
