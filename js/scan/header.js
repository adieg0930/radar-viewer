// The controls along the top of the SCAN window, in the AWIPS order: File,
// Configurations, Rank, Attributes, Tables, the checkboxes and the volume time.
// Items AWIPS has and this viewer does not are shown grayed out.
import { CELL_COLUMNS, MESO_COLUMNS } from './tables.js';

const COLUMNS = { CELL: CELL_COLUMNS, MESO: MESO_COLUMNS };
const KEY = 'scanConfig';
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const COLOR = {
  file: 'rgb(0,0,0)', config: 'rgb(102,102,52)', rank: 'rgb(154,80,76)', attributes: 'rgb(40,76,114)',
  tables: 'rgb(153,153,153)', link: 'rgb(86,68,0)', cwa: 'rgb(64,112,108)', vert: 'rgb(78,106,140)', tips: 'rgb(86,68,0)',
};
const defaults = () => ({ link: true, tips: true, ids: true, hidden: { CELL: [], MESO: [] } });

/** Volume time as AWIPS writes it, in UTC: "Thu Dec 31 15:08 2026". */
export function awipsTime(t) {
  if (t === null || t === undefined) return '*** No Date/Time ***';
  const d = new Date(t), two = (n) => String(n).padStart(2, '0');
  return `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${two(d.getUTCDate())} ${two(d.getUTCHours())}:${two(d.getUTCMinutes())} ${d.getUTCFullYear()}`;
}

function saved() {
  try {
    const s = JSON.parse(localStorage.getItem(KEY));
    return s ? { ...defaults(), ...s, hidden: { ...defaults().hidden, ...s.hidden } } : defaults();
  } catch { return defaults(); }
}

const el = (tag, props = {}, ...children) => {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
};

/**
 * `state` is the window's {tab, sort}; `render` redraws the table, `reload`
 * fetches it again and `onChange` redraws the map.
 */
export function createHeader({ state, render, reload, onChange }) {
  const settings = saved();
  let menu = null, owner = null;

  function closeMenu() {
    menu?.remove();
    menu = owner = null;
  }
  document.addEventListener('pointerdown', (e) => { if (menu && !menu.contains(e.target) && !owner.contains(e.target)) closeMenu(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeMenu(); });

  const item = (text, run) => el('button', {
    textContent: text, disabled: !run, onclick: () => { closeMenu(); run(); },
  });
  const check = (text, on, set) => el('label', {},
    el('input', { type: 'checkbox', checked: on, onchange: (e) => set(e.target.checked) }), text);

  function open(button, items) {
    const again = owner === button;
    closeMenu();
    if (again) return;
    owner = button;
    menu = el('div', { id: 'scanMenu' }, ...items);
    document.body.append(menu);
    const at = button.getBoundingClientRect();
    menu.style.left = `${Math.max(2, Math.min(at.left, window.innerWidth - menu.offsetWidth - 2))}px`;
    const below = window.innerHeight - at.bottom;
    if (menu.offsetHeight > below && at.top > below) menu.style.bottom = `${window.innerHeight - at.top}px`;
    else menu.style.top = `${at.bottom}px`;
    menu.style.maxHeight = `${Math.max(below, at.top) - 4}px`;
  }

  const button = (id, text, color, items) => {
    const b = el('button', { id, textContent: text });
    b.style.background = color;
    b.onclick = () => open(b, items());
    return b;
  };
  const box = (id, text, color, key, changed) => {
    const input = el('input', { type: 'checkbox', checked: key ? settings[key] : false, disabled: !key });
    const label = el('label', { id, className: key ? '' : 'off' }, input, text);
    label.style.background = color;
    if (key) input.onchange = () => { settings[key] = input.checked; changed(); };
    else label.title = 'Not available in this viewer';
    return { label, input, key };
  };

  const file = button('scanFile', 'File', COLOR.file, () => [
    item(`Retrieve Default ${state.tab} Configuration`, () => {
      try { localStorage.removeItem(KEY); } catch { /* storage blocked */ }
      const linked = settings.link;
      Object.assign(settings, defaults());
      state.sort[state.tab] = null;
      boxes.forEach((b) => { if (b.key) b.input.checked = settings[b.key]; });
      render();
      onChange();
      if (!linked) reload();
    }),
    item(`Save ${state.tab} Configuration`, () => {
      try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* storage blocked */ }
    }),
  ]);
  const config = button('scanConfig', 'Configurations', COLOR.config, () => [
    check('D2D Display: storm IDs on map', settings.ids, (on) => { settings.ids = on; onChange(); }),
    item('Alarm Thresholds…'),
    item('Trend Sets'),
    item('Alarm Time Setup…'),
    item('Box Colors…'),
  ]);
  const rank = button('scanRank', 'Rank: Default', COLOR.rank, () => [
    item('Default', () => { state.sort[state.tab] = null; render(); }),
    ...COLUMNS[state.tab].filter((c) => c.sort).map((c) => item(c.key, () => { state.sort[state.tab] = { key: c.key, reverse: false }; render(); })),
  ]);
  const attributes = button('scanAttributes', 'Attributes', COLOR.attributes, () => {
    const hidden = settings.hidden[state.tab];
    return COLUMNS[state.tab].slice(1).map((c) => check(c.key, !hidden.includes(c.key), (on) => {
      if (on) hidden.splice(hidden.indexOf(c.key), 1); else hidden.push(c.key);
      render();
    }));
  });
  const tables = button('scanTables', 'Tables', COLOR.tables, () => [
    item('MESO Table', () => { state.tab = 'MESO'; render(); onChange(); }),
    item('TVS Table'),
  ]);

  const boxes = [
    box('scanLink', 'Link to Frame', COLOR.link, 'link', () => reload()),
    box('scanCwa', 'CWA Filter', COLOR.cwa),
    box('scanUnwarned', 'Unwarned', COLOR.attributes),
    box('scanVert', 'Vert', COLOR.vert),
    box('scanTips', 'Tips', COLOR.tips, 'tips', () => render()),
  ];
  const [link, cwa, unwarned, vert, tips] = boxes.map((b) => b.label);
  const time = el('span', { id: 'scanTime' });
  const bar = el('div', { id: 'scanTools' }, file, config, rank, attributes, tables, link, cwa, unwarned, vert, tips, time);

  /** Match the controls to the table shown; `volume` is its time or null. */
  function update(volume) {
    const sort = state.sort[state.tab];
    rank.textContent = `Rank: ${sort ? sort.key : 'Default'}`;
    time.textContent = awipsTime(volume);
    const cell = state.tab === 'CELL'; // the MESO window has fewer controls
    for (const node of [tables, link, cwa, unwarned]) node.style.display = cell ? '' : 'none';
  }

  return { bar, settings, update, closeMenu };
}
