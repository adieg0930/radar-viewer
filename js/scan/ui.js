// The SCAN window: CELL and MESO tables, trend graph popups and the storm IDs
// drawn on the map.
import { CELL_COLUMNS, MESO_COLUMNS, TREND_SETS, format, cellColor, sortRows } from './tables.js';
import { ScanData } from './data.js';
import { drawTrend, GRAPH_W, GRAPH_H } from './trend.js';

const TABS = { CELL: { columns: CELL_COLUMNS, rows: 'cells' }, MESO: { columns: MESO_COLUMNS, rows: 'mesos' } };
const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};
const stamp = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + 'Z';

/**
 * `onSelect(row)` centers the map on a storm; `onChange()` redraws it.
 * `parent` receives the window, placed under the map.
 */
export function createScan({ parent, onSelect, onChange, data = new ScanData() }) {
  const state = {
    open: false, tab: 'CELL', site: null, result: null, error: '', busy: false, request: '',
    sort: { CELL: null, MESO: null }, selected: { CELL: null, MESO: null }, trend: null,
  };

  const title = el('span', { id: 'scanTitle' });
  const rank = el('button', { id: 'scanRank', title: 'Back to the radar’s own ranking' });
  const size = el('button', { id: 'scanSize', textContent: '⤢', title: 'Taller or shorter' });
  const close = el('button', { textContent: '✕', title: 'Close', id: 'scanClose' });
  const tabs = Object.keys(TABS).map((t) => el('button', { textContent: t, className: 'tab', onclick: () => { state.tab = t; render(); onChange(); } }));
  const note = el('div', { id: 'scanNote' });
  const table = el('table', { id: 'scanTable' });
  const scroll = el('div', { id: 'scanScroll' }, table);
  const root = el('section', { id: 'scan', hidden: true },
    el('header', {}, ...tabs, title, rank, size, close), scroll, note);
  const graphs = el('div', { id: 'trendBody' });
  const graphTitle = el('span');
  const popup = el('section', { id: 'trend', hidden: true },
    el('header', {}, graphTitle, el('button', { textContent: '✕', title: 'Close', id: 'trendClose', onclick: () => closeTrend() })), graphs);
  parent.after(root);
  document.body.append(popup);

  rank.onclick = () => { state.sort[state.tab] = null; render(); };
  size.onclick = () => root.classList.toggle('tall');

  const columns = () => TABS[state.tab].columns;
  const rows = () => state.result?.current?.[TABS[state.tab].rows] ?? [];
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

  function render() {
    if (!state.open) return;
    const { current, loading, problems = [] } = state.result ?? {};
    const sort = state.sort[state.tab];
    tabs.forEach((b) => b.classList.toggle('on', b.textContent === state.tab));
    rank.textContent = `Rank: ${sort ? sort.key : 'Default'}`;
    const site = state.site?.slice(1) ?? '';
    const when = current ? stamp(current.time) : '*** No Date/Time ***';
    title.textContent = `${site} ${state.tab} Table · ${when}${loading || state.busy ? ' · loading…' : ''}`;

    const column = sort && columns().find((c) => c.key === sort.key);
    const list = sortRows(rows(), column, sort?.reverse);
    const head = el('tr', {}, ...columns().map((c) => el('th', {
      textContent: c.key,
      className: sort?.key === c.key ? 'sorted' : '',
      onclick: () => {
        if (!c.sort) return;
        state.sort[state.tab] = { key: c.key, reverse: sort?.key === c.key && !sort.reverse };
        render();
      },
    })));
    const body = list.map((row) => el('tr', { className: state.selected[state.tab] === rowId(row) ? 'selected' : '' },
      ...columns().map((c) => {
        const star = row.vilOnly && (c.key === 'polh' || c.key === 'svrwx') ? '*' : '';
        const td = el('td', { textContent: format(c, row) + star });
        td.dataset.key = c.key;
        td.style.background = cellColor(c, row);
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

    const lines = [];
    if (state.error) lines.push(state.error);
    else if (current && !list.length) {
      lines.push(state.tab === 'CELL' ? 'No storm cells in this volume.'
        : current.mesos ? 'No mesocyclones in this volume.' : 'No mesocyclone product for this volume.');
    } else if (!current && !state.busy) lines.push(state.result ? 'No storm data within 30 minutes of this time.' : '');
    // weak rotation shows in the CELL table but not in the radar's meso product
    if (state.tab === 'MESO' && current) {
      const weak = current.cells.filter((c) => c.mdaSR !== null && c.mdaSR < 5 && !list.some((m) => m.strmID === c.ident));
      if (weak.length) lines.push(`Not in the radar’s meso product (it usually lists rank 5+ only): ${weak.map((c) => `${c.ident} mdaSR ${c.mdaSR}`).join(', ')}`);
    }
    if (state.tab === 'CELL' && list.some((r) => r.vilOnly)) lines.push('* from VIL only (west of 85°W or no model data)');
    lines.push(...problems);
    note.textContent = lines.filter(Boolean).join(' · ');
    if (state.trend) renderTrend();
  }

  /** Show `site` at `time`; repeated calls with the same `request` do nothing. */
  async function refresh(site, time, request) {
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
    if (!open) { closeTrend(); data.cancel(); state.busy = false; state.request = ''; } else render();
    onChange();
  }
  close.onclick = () => setOpen(false);

  /** Storm or circulation IDs on the map; `project(lon, lat)` -> [x, y]. */
  function draw(ctx, rect, project) {
    if (!state.open) return;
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
    if (!state.open) return false;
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

  return { state, refresh, setOpen, closeTrend, draw, pick, isOpen: () => state.open };
}
