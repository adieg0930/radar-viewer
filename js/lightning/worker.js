import { glmFlashes } from './glm.js';
import { gunzip, positiveCells } from './grib.js';

self.onmessage = async ({ data: { id, type, args } }) => {
  try {
    let result;
    if (type === 'glm') result = glmFlashes(args.bytes);
    else result = await positiveCells(args.bytes[0] === 0x1f ? await gunzip(args.bytes) : args.bytes);
    self.postMessage({ id, result }, [result.buffer]);
  } catch (e) {
    self.postMessage({ id, error: e.message || String(e) });
  }
};
