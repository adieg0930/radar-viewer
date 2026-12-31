// GOES Geostationary Lightning Mapper L2 files (netCDF4/HDF5): flash centroids.
import * as hdf5 from '../vendor/jsfive.js';

/** Returns Float32Array [lon, lat, ...]. */
export function glmFlashes(u8) {
  const file = new hdf5.File(u8.buffer.slice(u8.byteOffset, u8.byteOffset + u8.byteLength), 'glm');
  const read = (name) => {
    const d = file.get(name);
    return d?.shape?.[0] ? d.value : [];
  };
  const lat = read('flash_lat'), lon = read('flash_lon');
  const out = new Float32Array(lat.length * 2);
  for (let i = 0; i < lat.length; i++) { out[2 * i] = lon[i]; out[2 * i + 1] = lat[i]; }
  return out;
}
