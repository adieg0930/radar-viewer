// The SCAN window: CELL and MESO tables, trend graph popups and the storm IDs
// drawn on the map.
import { CELL_COLUMNS, MESO_COLUMNS, TREND_SETS, format, cellColor, sortRows } from './tables.js';
import { ScanData } from './data.js';
import { drawTrend, GRAPH_W, GRAPH_H } from './trend.js';
import { createHeader } from './header.js';
import { floating } from './window.js';
import { unwarnedType, UNWARNED_COLORS } from './unwarned.js';
import { covers } from '../warn/feed.js';

const TABS = { CELL: { columns: CELL_COLUMNS, rows: 'cells' }, MESO: { columns: MESO_COLUMNS, rows: 'mesos' } };
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
// column descriptions, shown on hover while Tips is checked
const TIPS = {
  ident: 'Storm cell ID', strmID: 'Storm cell ID', azm: 'Azimuth from the radar (degrees)', rng: 'Range from the radar (nmi)',
  tvs: 'Tornado vortex signature', mdaSR: 'Mesocyclone strength rank', posh: 'Probability of severe hail (%)',
  poh: 'Probability of hail (%)', hSize: 'Maximum expected hail size (in)', vil: 'Vertically integrated liquid (kg/m²)',
  dbz: 'Maximum reflectivity (dBZ)', dbzHt: 'Height of maximum reflectivity (kft)', top: 'Storm top (kft)',
  dir: 'Direction the storm is coming from (degrees)', spd: 'Storm speed (kts)', polh: 'Probability of large hail (%)',
  svrwx: 'Probability of severe weather (%)', hvyPr: 'Probability of heavy precipitation (%)',
  pPos: 'Share of positive cloud-to-ground strikes (%)', cgRate: 'Cloud-to-ground strikes per minute',
  cape: 'CAPE from the model (J/kg)', sreh: '0-3 km storm relative helicity (m²/s²)', county: 'County under the storm',
  llVr: 'Low-level rotational velocity (kts)', llgtg: 'Low-level gate-to-gate velocity difference (kts)',
  base: 'Circulation base (kft)', depth: 'Circulation depth (kft)', relDep: 'Depth relative to storm depth (%)',
  maxVr: 'Maximum rotational velocity (kts)', htMxVr: 'Height of maximum rotational velocity (kft)',
  msi: 'Mesocyclone strength index',
};

/**
 * `onSelect(row)` centers the map on a storm; `onChange()` redraws it.
 * The window floats over the map.
 */
export function createScan({ onSelect, onChange, data = new ScanData(), warnings, inCwa }) {
  const state = {
    open: false, tab: 'CELL', site: null, result: null, error: '', busy: false, request: '',
    sort: { CELL: null, MESO: null }, selected: { CELL: null, MESO: null }, trend: null,
  };

  const title = el('span', { id: 'scanTitle' });
  const header = createHeader({
    state,
    render: () => render(),
    onChange: () => onChange(),
    reload: () => { state.request = ''; state.busy = false; if (state.asked) refresh(...state.asked); },
  });
  const size = el('button', { id: 'scanSize', textContent: '⤢', title: 'Bigger or smaller' });
  const close = el('button', { textContent: '✕', title: 'Close', id: 'scanClose' });
  const note = el('div', { id: 'scanNote' });
  const table = el('table', { id: 'scanTable' });
  const scroll = el('div', { id: 'scanScroll' }, table);
  const bar = el('header', { title: 'Drag to move' }, title, size, close);
  const grip = el('div', { id: 'scanGrip', title: 'Drag to resize' });
  const root = el('section', { id: 'scan', hidden: true },
    bar, header.bar, scroll, el('footer', {}, note, grip));
  const graphs = el('div', { id: 'trendBody' });
  const graphTitle = el('span');
  const popup = el('section', { id: 'trend', hidden: true },
    el('header', {}, graphTitle, el('button', { textContent: '✕', title: 'Close', id: 'trendClose', onclick: () => closeTrend() })), graphs);
  document.body.append(root, popup);

  const frame = floating(root, bar, grip, 'scanWindow');
  size.onclick = () => frame.toggleSize();

  // the window is as wide as its columns, drawn closer together on a small screen
  function naturalWidth() {
    table.style.cssText = 'width: max-content; min-width: 0';
    const width = table.offsetWidth;
    table.style.cssText = '';
    return width + scroll.offsetWidth - scroll.clientWidth + 4; // scrollbar and border
  }
  function fitWidth() {
    table.classList.remove('tight');
    let width = naturalWidth();
    if (width > window.innerWidth - 8) { table.classList.add('tight'); width = naturalWidth(); }
    frame.fit(Math.min(width, window.innerWidth - 8));
  }
  window.addEventListener('resize', () => { if (state.open) fitWidth(); });

  const columns = () => TABS[state.tab].columns;
  const allRows = () => state.result?.current?.[TABS[state.tab].rows] ?? [];
  // CWA Filter drops storms outside the forecast area; null means it cannot tell yet
  const rows = () => {
    if (!header.settings.cwa || !inCwa) return allRows();
    return allRows().filter((r) => inCwa(state.site, r.lon, r.lat) !== false);
  };

  // warnings in effect at the time of the volume shown, for the Unwarned check
  let warned = { key: '', alerts: null, failed: false };
  function loadWarnings() {
    const current = state.result?.current;
    if (!warnings || !header.settings.unwarned.on || !current) return;
    const live = !!state.asked?.[2]?.includes(':live:');
    const key = live ? `live:${Math.floor(Date.now() / 60000)}` : String(current.time);
    if (key === warned.key) return;
    warned = { key, alerts: warned.key.startsWith('live:') && live ? warned.alerts : null, failed: false };
    warnings(current.time, live).then(({ alerts, failed }) => {
      if (warned.key !== key) return;
      const lost = failed.includes('warnings');
      warned = { key: lost ? '' : key, alerts: lost ? null : alerts, failed: lost };
      render(false);
    });
  }
  function unwarnedOf(row) {
    if (state.tab !== 'CELL' || !header.settings.unwarned.on || !warned.alerts) return null;
    const inside = (group) => warned.alerts.some((a) => a.group === group && covers(a, row.lon, row.lat));
    return unwarnedType(row, header.settings.unwarned, inside('tor'), inside('svr'));
  }
  const idKey = () => (state.tab === 'CELL' ? 'ident' : 'strmID');
  const rowId = (row) => row.ident;

  function select(id, center) {
    state.selected[state.tab] = id;
    render();
    const row = rows().find((r) => rowId(r) === id);
    if (row && center) onSelect(row);
    onChange();
  }

  function openTrend(id, keys) {
    state.trend = { tab: state.tab, id, keys };
    renderTrend();
  }
  function closeTrend() {
    state.trend = null;
    popup.hidden = true;
  }

  function renderTrend() {
    const t = state.trend;
    popup.hidden = !t;
    if (!t) return;
    const { columns: cols, rows: field } = TABS[t.tab];
    const history = state.result?.history ?? [];
    const current = state.result?.current;
    graphTitle.textContent = `${t.tab} ${t.id} Trend Graph${state.result?.loading ? ' · loading…' : ''}`;
    graphs.replaceChildren(...t.keys.map((key) => {
      const column = cols.find((c) => c.key === key);
      const ratio = window.devicePixelRatio || 1;
      const canvas = el('canvas', { width: GRAPH_W * ratio * 1.25, height: GRAPH_H * ratio * 1.25 });
      canvas.dataset.key = key;
      const ctx = canvas.getContext('2d');
      ctx.scale(ratio * 1.25, ratio * 1.25);
      const points = history.map((v) => ({ time: v.time, value: v[field]?.find((r) => rowId(r) === t.id)?.[key] ?? null }));
      const row = current?.[field]?.find((r) => rowId(r) === t.id);
      drawTrend(ctx, column, points, current?.time ?? Date.now(), row && { vcp: current.vcp, rng: row.rng });
      return canvas;
    }));
  }

  // one handler pair for every cell: left click acts on the column, right click
  // (or a long press on touch screens) on the ID opens the set of graphs
  function cellClick(column, row) {
    if (column.key === idKey() || column.key === 'ident') select(rowId(row), true);
    else if (column.graph) { select(rowId(row), false); openTrend(rowId(row), [column.key]); } else select(rowId(row), false);
  }
  function cellMenu(column, row) {
    if (column.key !== 'ident' && column.key !== idKey()) return;
    select(rowId(row), false);
    openTrend(rowId(row), TREND_SETS[state.tab]);
  }

  let press = null, longPressed = false;
  const endPress = () => clearTimeout(press);

  function render(fetchWarnings = true) {
    if (!state.open) return;
    if (fetchWarnings) loadWarnings();
    const { current, loading, problems = [] } = state.result ?? {};
    const sort = state.sort[state.tab];
    const site = state.site?.slice(1) ?? '';
    title.textContent = `${site} ${state.tab} Table${loading || state.busy ? ' · loading…' : ''}`;
    header.update(current?.time ?? null);

    const column = sort && columns().find((c) => c.key === sort.key);
    const list = sortRows(rows(), column, sort?.reverse);
    const shown = columns().filter((c) => !header.settings.hidden[state.tab].includes(c.key));
    const head = el('tr', {}, ...shown.map((c) => el('th', {
      textContent: c.key,
      title: header.settings.tips ? TIPS[c.key] ?? '' : '',
      className: sort?.key === c.key ? 'sorted' : '',
      onclick: () => {
        if (!c.sort) return;
        state.sort[state.tab] = { key: c.key, reverse: sort?.key === c.key && !sort.reverse };
        render();
      },
    })));
    const body = list.map((row) => el('tr', { className: state.selected[state.tab] === rowId(row) ? 'selected' : '' },
      ...shown.map((c) => {
        const star = row.vilOnly && (c.key === 'polh' || c.key === 'svrwx') ? '*' : '';
        const td = el('td', { textContent: format(c, row) + star });
        td.dataset.key = c.key;
        td.style.background = cellColor(c, row);
        const alarm = c.key === 'ident' ? unwarnedOf(row) : null;
        if (alarm) {
          td.style.background = '#000';
          td.style.color = UNWARNED_COLORS[alarm];
          td.dataset.unwarned = alarm;
          td.title = alarm === 'tor' ? 'Unwarned: meets the tornado criteria' : 'Unwarned: meets the severe criteria';
        }
        td.onclick = () => { if (!longPressed) cellClick(c, row); longPressed = false; };
        td.oncontextmenu = (e) => { e.preventDefault(); if (!longPressed) cellMenu(c, row); };
        td.onpointerdown = (e) => {
          longPressed = false;
          if (e.pointerType !== 'touch') return;
          endPress();
          press = setTimeout(() => { longPressed = true; cellMenu(c, row); }, 500);
        };
        td.onpointerup = td.onpointerleave = td.onpointercancel = endPress;
        return td;
      })));
    table.replaceChildren(el('thead', {}, head), el('tbody', {}, ...body));
    scroll.onscroll = endPress;
    fitWidth();

    const lines = [];
    if (header.settings.unwarned.on && warned.failed) lines.push('Warnings could not be read, so Unwarned is not marking storms.');
    const outside = allRows().length - rows().length;
    if (outside) lines.push(`CWA Filter: ${outside} outside your area hidden`);
    if (state.error) lines.push(state.error);
    else if (current && !list.length && !outside) {
      lines.push(state.tab === 'CELL' ? 'No storm cells in this volume.'
        : current.mesos ? 'No mesocyclones in this volume.' : 'No mesocyclone product for this volume.');
    } else if (!current && !state.busy) lines.push(state.result ? 'No storm data within 30 minutes of this time.' : '');
    // weak rotation shows in the CELL table but not in the radar's meso product
    if (state.tab === 'MESO' && current) {
      const weak = current.cells.filter((c) => c.mdaSR !== null && c.mdaSR < 5 && !list.some((m) => m.strmID === c.ident)
        && !(header.settings.cwa && inCwa?.(state.site, c.lon, c.lat) === false));
      if (weak.length) lines.push(`Not in the radar’s meso product (it usually lists rank 5+ only): ${weak.map((c) => `${c.ident} mdaSR ${c.mdaSR}`).join(', ')}`);
    }
    if (state.tab === 'CELL' && list.some((r) => r.vilOnly)) lines.push('* from VIL only (west of 85°W or no model data)');
    lines.push(...problems);
    note.textContent = lines.filter(Boolean).join(' · ');
    if (state.trend) renderTrend();
  }

  /** Show `site` at `time`; repeated calls with the same `request` do nothing. */
  async function refresh(site, time, request) {
    state.asked = [site, time, request];
    if (!header.settings.link) { // not tied to the frame on screen: newest volume
      time = Date.now();
      request = `${site}:live:${Math.floor(time / 60000)}`;
    }
    if (!state.open || request === state.request) return;
    // let a long first load finish rather than restarting it every minute
    if (state.busy && site === state.site && request.includes(':live:')) return;
    state.request = request;
    if (site !== state.site) {
      state.site = site; state.result = null;
      state.selected = { CELL: null, MESO: null };
      closeTrend();
    }
    state.busy = true; state.error = '';
    render();
    try {
      await data.load(site, time, (result) => {
        if (state.request !== request) return;
        state.result = result;
        render();
        onChange();
      });
    } catch (e) {
      if (state.request !== request) return;
      state.error = `Storm data unavailable: ${e.message}`;
      state.request = ''; // try again on the next refresh
    }
    if (state.request === request || state.request === '') { state.busy = false; render(); }
  }

  function setOpen(open) {
    state.open = open;
    root.hidden = !open;
    if (open) frame.place();
    if (!open) { header.closeMenu(); closeTrend(); data.cancel(); state.busy = false; state.request = ''; } else render();
    onChange();
  }
  // closing the MESO window leaves the CELL table, as in AWIPS
  close.onclick = () => {
    header.closeMenu();
    if (state.tab === 'CELL') { setOpen(false); return; }
    state.tab = 'CELL';
    render();
    onChange();
  };

  /** Storm or circulation IDs on the map; `project(lon, lat)` -> [x, y]. */
  function draw(ctx, rect, project) {
    if (!state.open || !header.settings.ids) return;
    ctx.save();
    ctx.font = 'bold 12px ui-monospace, monospace';
    ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    for (const row of rows()) {
      const [x, y] = project(row.lon, row.lat);
      if (x < rect.x || x > rect.x + rect.w || y < rect.y || y > rect.y + rect.h) continue;
      const picked = state.selected[state.tab] === rowId(row);
      ctx.beginPath();
      ctx.arc(x, y, state.tab === 'CELL' ? (picked ? 10 : 6) : (picked ? 13 : 9), 0, 2 * Math.PI);
      ctx.lineWidth = picked ? 3 : 1.6;
      ctx.strokeStyle = picked ? '#3f8cff' : state.tab === 'CELL' ? '#fff' : '#ffe14d';
      ctx.stroke();
      ctx.lineWidth = 3; ctx.strokeStyle = '#000';
      ctx.strokeText(row.ident, x + 12, y);
      ctx.fillStyle = state.tab === 'CELL' ? '#fff' : '#ffe14d';
      ctx.fillText(row.ident, x + 12, y);
    }
    ctx.restore();
  }

  /** Select the storm whose marker is within `reach` pixels; true if there was one. */
  function pick(x, y, project, reach) {
    if (!state.open || !header.settings.ids) return false;
    let hit = null, best = reach;
    for (const row of rows()) {
      const [sx, sy] = project(row.lon, row.lat);
      const d = Math.hypot(sx - x, sy - y);
      if (d < best) { best = d; hit = row; }
    }
    if (!hit) return false;
    select(rowId(hit), false);
    table.querySelector('tr.selected')?.scrollIntoView({ block: 'nearest' });
    return true;
  }

  return { state, refresh, redraw: () => render(), setOpen, closeTrend, draw, pick, isOpen: () => state.open };
}
