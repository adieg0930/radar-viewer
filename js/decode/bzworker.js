import { bunzip2 } from './bzip2.js';
self.onmessage = ({ data: { id, bytes } }) => {
  try {
    const out = bunzip2(bytes);
    self.postMessage({ id, result: out }, [out.buffer]);
  } catch (e) {
    self.postMessage({ id, error: e.message });
  }
};
