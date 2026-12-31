// The SCAN "Unwarned" check: storm cells that meet the criteria and are not
// inside a warning of that kind. Works the way the AWIPS Unwarned Alarm Control
// does; the starting thresholds are this viewer's own.
export const UNWARNED_DEFAULTS = {
  on: false,
  tor: { on: true, tvs: true, mda: true, mdaVal: 5, dbz: false, dbzVal: 60, vil: false, vilVal: 60 },
  svr: { on: true, tvs: false, mda: true, mdaVal: 5, dbz: true, dbzVal: 60, vil: false, vilVal: 50, hail: true, hailVal: 1 },
};
export const UNWARNED_COLORS = { tor: 'rgb(240,0,255)', svr: 'rgb(255,255,0)' };

/** True if the cell passes any one of the checked criteria. */
export function meets(row, c) {
  return (!!c.tvs && !!row.tvs && row.tvs !== 'NONE')
    || (!!c.mda && row.mdaSR !== null && row.mdaSR >= c.mdaVal)
    || (!!c.dbz && row.dbz !== null && row.dbz >= c.dbzVal)
    || (!!c.vil && row.vil !== null && row.vil >= c.vilVal)
    || (!!c.hail && row.hSize !== null && row.hSize >= c.hailVal);
}

/**
 * 'tor', 'svr' or null for one cell. A cell meeting the tornado criteria needs a
 * tornado warning; a severe one is covered by either kind.
 */
export function unwarnedType(row, config, inTor, inSvr) {
  if (config.tor.on && meets(row, config.tor)) return inTor ? null : 'tor';
  if (config.svr.on && meets(row, config.svr)) return inTor || inSvr ? null : 'svr';
  return null;
}
