// The RDA Performance Data window: a tab for each part of the radar, holding
// what that part last reported. Nothing is filled in that the radar did not send.
import { TABS } from '../decode/perf.js';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const stamp = (ms) => {
  const t = new Date(ms).toISOString();
  return `${t.slice(5, 7)}/${t.slice(8, 10)}/${t.slice(0, 4)} - ${t.slice(11, 19)} UT`;
};
const NA = { text: 'N/A' };
const units = (value, unit) => (!unit ? value : unit === '%' ? `${value}%` : `${value} ${unit}`);
const BUTTONS = ['DAQ off', 'DAQ PED off', 'channel 2 DAQ off', 'channel 2 DAQ PED off'];
const PRFS = ['Surveillance', 'Doppler', 'Staggered PRT'];

/** One item as {text, bad}: what to print, and whether it reports a fault. */
export function shown(item, v, fahrenheit = false) {
  switch (item.type) {
    case 'code': {
      const text = item.spec.names[v];
      if (text === undefined) return { text: `Code ${v}` };
      return { text, bad: item.spec.good !== null && ![item.spec.good].flat().includes(v) && text !== 'N/A' };
    }
    case 'temp':
      // a dead or missing sensor can leave any number here
      return Number.isFinite(v) && Math.abs(v) < 150
        ? { text: `${(fahrenheit ? v * 1.8 + 32 : v).toFixed(1)} ${fahrenheit ? '°F' : '°C'}` } : NA;
    case 'real': return Number.isFinite(v) && Math.abs(v) < 1e7 ? { text: units(v.toFixed(item.digits), item.unit) } : NA;
    case 'uint':
    case 'word':
      if (!Number.isFinite(v)) return NA;
      // whole-degree temperatures follow the same °F / °C choice as the rest
      if (item.unit === '°C' && fahrenheit) return { text: `${(v * 1.8 + 32).toFixed(1)} °F` };
      return { text: units(String(v), item.unit) };
    case 'text': return v ? { text: v } : NA;
    case 'buttons': {
      const off = BUTTONS.filter((_, i) => v & (1 << i));
      return { text: off.length ? off.join(', ') : 'None off', bad: off.length > 0 };
    }
    case 'prfs': {
      const failed = PRFS.filter((_, i) => !(v & (1 << i)));
      return { text: failed.length ? `Fail: ${failed.join(', ')}` : 'OK', bad: failed.length > 0 };
    }
    case 'time': return v ? { text: stamp(v * 1000) } : NA;
    default: return NA;
  }
}

const rows = (items, got, fahrenheit) => items.map((item) => {
  const { text, bad } = shown(item, got[item.hw], fahrenheit);
  return { item, html: `<tr><th>${esc(item.label)}</th><td${bad ? ' class="bad"' : ''}>${esc(text)}</td></tr>`, bad };
});

/** The window's contents with tab `tab` open. */
export function perfHtml(report, { tab = 'tower', fahrenheit, close, live }) {
  const p = report.performance;
  if (!p?.items) {
    const why = p === null && live ? 'The radar has not sent one in the data read so far.' : 'There is none in this data.';
    return `<div class="top">${close}</div><p>No performance message. ${why}</p>`;
  }
  const [open, , groups] = TABS.find(([id]) => id === tab) ?? TABS[0];
  const faults = ([, , g]) => g.some(([, items]) => rows(items, p.items, fahrenheit).some((r) => r.bad));
  const tabs = TABS.map((t) => `<button data-act="tab:${t[0]}" class="${t[0] === open ? 'on' : ''}${faults(t) ? ' bad' : ''}">${t[1]}</button>`).join('');
  return `<div class="top">${close}<button class="steel-btn" data-act="reread">Refresh</button><span class="lock" title="Read only">🔒</span></div>
    <p class="when"><b>Performance data as of:</b> <span class="white">${p.time ? stamp(p.time) : 'N/A'}</span></p>
    <div class="tabs">${tabs}</div>
    <div class="page">${groups.map(([title, items]) => `<fieldset><legend>${title}</legend><table>${rows(items, p.items, fahrenheit).map((r) => r.html).join('')}</table></fieldset>`).join('')}</div>
    <p class="note">Yellow marks a value that is not in its normal state.</p>`;
}
