// The RPG's two Environmental Data windows: the Editor, with the wind and
// temperature-height graphs, and the Data Entry table behind it. The winds are
// the radar's VAD profile and the temperature heights are read from the HRRR
// model at the radar; the RPG's own table and entries are not in any feed.
import { levelOf } from '../env/profile.js';
import { meltingLayer } from '../decode/l3info.js';

const FT = 3.28084; // feet in a metre
const MS = 0.514444; // metres a second in a knot
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const stamp = (t) => { const s = new Date(t).toISOString(); return `${s.slice(5, 7)}/${s.slice(8, 10)}/${s.slice(2, 4)} - ${s.slice(11, 19)}`; };
const radio = (label, on) => `<span class="radio${on ? ' on' : ''}"><i></i>${label}</span>`;
const button = (label, view) => (view ? `<button class="steel-btn" data-view="${view}">${label}</button>` : `<button class="steel-btn" disabled>${label}</button>`);
const speed = (kt, units) => (units === 'ms' ? (kt * MS).toFixed(1) : String(kt));

/** The four heights (kft above sea level) the RPG keeps, from a model profile; null where the air never warms to it. */
export function temperatureHeights(profile) {
  const kft = (temp, wet) => { const m = levelOf(profile, temp, wet); return m === null ? null : m * FT / 1000; };
  return { m20: kft(-20), t0: kft(0), m25w: kft(-25, true), t0w: kft(0, true) };
}

// name, key, line style
const LINES = [['0C', 't0', 'iso0'], ['0C Tw', 't0w', 'iso0w'], ['-20C', 'm20', 'iso20'], ['-25C Tw', 'm25w', 'iso25w']];

/** A wind barb at (x, y): the staff points where the wind comes from, feathers clockwise of it. */
export function barb(x, y, dir, kt) {
  let left = Math.round(kt / 5) * 5;
  if (!left) return `<circle cx="${x}" cy="${y.toFixed(1)}" r="3" class="barb"/>`;
  const L = 24, parts = [`M0 0V${-L}`];
  let at = -L, flags = '';
  for (; left >= 50; left -= 50, at += 5) flags += `M0 ${at}L9 ${at + 1}L0 ${at + 4}Z`;
  for (; left >= 10; left -= 10, at += 3) parts.push(`M0 ${at}l9 -3`);
  if (left) { if (at === -L) at += 3; parts.push(`M0 ${at}l4.5 -1.5`); } // a lone half feather sits in from the tip
  return `<g transform="translate(${x} ${y.toFixed(1)}) rotate(${dir})"><path d="${parts.join('')}" class="barb"/>${flags ? `<path d="${flags}" class="flag"/>` : ''}</g>`;
}

const TOP = 16, BOTTOM = 472, SPAN = 70; // kft shown above the radar

/** Direction, barbs and speed against height, with the temperature heights across both graphs. */
function graphs(levels, base, heights, units) {
  const y = (kft) => BOTTOM - (kft - base) / SPAN * (BOTTOM - TOP);
  const shown = levels.filter((l) => l.ft / 1000 >= base - 0.5 && l.ft / 1000 <= base + SPAN);
  const max = units === 'ms' ? 128 : 249;
  const plots = [
    { x: 34, w: 92, max: 360, unit: 'deg', cls: 'dir', value: (l) => l.dir, ticks: [0, 90, 180, 270, 360] },
    { x: 214, w: 92, max, unit: units === 'ms' ? 'm/s' : 'kts', cls: 'spd', value: (l) => (units === 'ms' ? l.kt * MS : l.kt), ticks: [0, 1, 2, 3, 4].map((i) => Math.floor(i * max / 4)) },
  ];
  const across = Array.from({ length: 8 }, (_, i) => base + 10 * i);
  const plot = (p) => {
    const x = (v) => p.x + Math.min(v, p.max) / p.max * p.w;
    // a direction passing through north is broken rather than drawn back across
    let d = '', was = null;
    for (const l of shown) {
      const v = p.value(l);
      d += `${was === null || (p.unit === 'deg' && Math.abs(v - was) > 180) ? 'M' : 'L'}${x(v).toFixed(1)} ${y(l.ft / 1000).toFixed(1)}`;
      was = v;
    }
    return `<rect x="${p.x}" y="${TOP}" width="${p.w}" height="${BOTTOM - TOP}" class="plot"/>
      <path d="${across.map((h) => `M${p.x} ${y(h).toFixed(1)}h${p.w}`).join('')}${p.ticks.slice(1, -1).map((v) => `M${x(v).toFixed(1)} ${TOP}V${BOTTOM}`).join('')}" class="grid"/>
      ${LINES.filter(([, key]) => heights?.[key] != null && heights[key] >= base && heights[key] <= base + SPAN)
    .map(([, key, cls]) => `<path d="M${p.x} ${y(heights[key]).toFixed(1)}h${p.w}" class="${cls}"/>`).join('')}
      ${d ? `<path d="${d}" class="${p.cls}"/>` : ''}
      ${p.ticks.map((v) => `<text x="${x(v).toFixed(1)}" y="${BOTTOM + 12}" class="mid">${v}</text>`).join('')}
      <text x="${p.x + p.w / 2}" y="${BOTTOM + 24}" class="mid">${p.unit}</text>`;
  };
  // heights that nearly coincide (0 and wet-bulb 0) have their labels moved apart
  let under = -Infinity;
  const labels = LINES.filter(([, key]) => heights?.[key] != null && heights[key] >= base && heights[key] <= base + SPAN)
    .map(([name, key]) => [name, y(heights[key]) + 3]).sort((a, b) => a[1] - b[1])
    .map(([name, at]) => `<text x="308" y="${(under = Math.max(at, under + 10)).toFixed(1)}">${name}</text>`).join('');
  return `<svg viewBox="0 0 346 500" class="winds" role="img" aria-label="Wind direction, barbs and speed by height">
    ${across.map((h) => `<text x="31" y="${(y(h) + 3).toFixed(1)}" class="end">${h.toFixed(1)}</text>`).join('')}
    ${plots.map(plot).join('')}
    <path d="M170 ${TOP}V${BOTTOM}" class="barb"/>${shown.map((l) => barb(170, y(l.ft / 1000), l.dir, l.kt)).join('')}
    ${labels}<text x="4" y="10">kft MSL</text></svg>`;
}

/** What the two windows share: the VAD levels and the model's heights, with what to say when either is missing. */
function read({ extra, model }) {
  const vad = extra?.vad;
  const profile = model?.profile;
  return {
    vad: vad?.data?.levels.length ? vad.data : null,
    windNote: !extra ? 'Reading the wind profile…' : vad.error ? vad.error : vad.data?.levels.length ? '' : 'No wind profile in the last two hours.',
    profile,
    heights: profile ? temperatureHeights(profile) : null,
    tempNote: profile ? '' : !model || model.loading ? 'Reading HRRR temperatures…' : model.error ?? 'No HRRR analysis for this place and time.',
  };
}

const note = (t) => (t ? `<p class="note">${esc(t)}</p>` : '');

export const ENV_VIEWS = {
  environ: {
    title: 'Environmental Data Editor',
    html(report, info) {
      const { units = 'kts' } = info;
      const { vad, windNote, profile, heights, tempNote } = read(info);
      // neither update switch is published; the log does say which model hour is in use
      const inUse = info.live && info.extra?.log?.data?.modelValid;
      const base = vad ? vad.alt / 1000 : profile ? profile.elev * FT / 1000 : 0;
      const pick = (id, label) => `<span class="press" data-act="${id}">${radio(label, units === id)}</span>`;
      return `<div class="top">${button('Close', 'main')}${button('Save')}${button('Undo')}${button('Clear')}${button('Data Entry', 'envdata')}</div>
        <div class="editor"><table class="switches"><tbody>
            <tr><th>VAD Update:</th><td>${radio('On', false)}${radio('Off', false)}</td></tr>
            <tr><th>Model Update:</th><td>${radio('On', false)}${radio('Off', false)}</td></tr>
            <tr><th>Display:</th><td>${radio('Current', true)}${radio('Model', false)}</td></tr>
            <tr><th>Units:</th><td>${pick('kts', 'kts')}${pick('ms', 'm/s')}</td></tr></tbody></table>
          <div class="storm">Storm Motion [N/A]</div></div>
        <div class="updated"><span>Winds Updated ${vad ? stamp(vad.time) : 'N/A'}</span><span>Heights Updated ${profile ? stamp(profile.valid) : 'N/A'}</span></div>
        ${note(inUse ? `The RPG log shows ${inUse} model data in use.` : '')}${note(windNote)}${note(tempNote)}
        ${vad || heights ? graphs(vad?.levels ?? [], base, heights, units) : ''}
        <p class="note">Winds are the radar's VAD profile. Heights are from the HRRR model at the radar, not the RPG's own values. The RPG's update switches and default storm motion are not in any public feed.</p>`;
    },
  },
  envdata: {
    title: 'Environmental Data Entry',
    html(report, info) {
      const { units = 'kts' } = info;
      const { vad, windNote, profile, heights, tempNote } = read(info);
      const melting = info.extra?.melting;
      const layer = melting?.data && meltingLayer(melting.data);
      const field = (label, value) => `<div class="field"><span>${label}</span><b class="box">${esc(value ?? 'N/A')}</b></div>`;
      const height = (key) => (!heights ? null : heights[key] === null ? 'None' : heights[key].toFixed(1));
      const kft = (m) => ((melting.data.alt + m * FT) / 1000).toFixed(1);
      return `<div class="top">${button('Close', 'environ')}${button('Save')}${button('Undo')}${button('Clear')}</div>
        <div class="entry"><fieldset><legend>Environmental Winds Data</legend>
          <div class="field"><span>Coded Msg (PPBB):</span><b class="box wide"></b></div>
          <label class="field off"><span><input type="checkbox" disabled> Interpolate Between Levels</span></label>
          ${vad ? `<div class="levels"><table><thead><tr><th>Lvl<br>kft</th><th>Dir<br>deg</th><th>Spd<br>${units === 'ms' ? 'm/s' : 'kts'}</th></tr></thead><tbody>${vad.levels.map((l) => `<tr>
            <th>${(l.ft / 1000).toFixed(1)}</th><td>${l.dir}</td><td>${speed(l.kt, units)}</td></tr>`).join('')}</tbody></table></div>` : ''}
          ${note(windNote)}
        </fieldset><div>
          <fieldset><legend>Temperature Heights</legend>
            <div class="white">Last Update: ${profile ? stamp(profile.valid) : 'N/A'}</div>
            ${field('Height -20 C (0-70 kft MSL)', height('m20'))}${field('Height 0 C (0-70 kft MSL)', height('t0'))}
            <hr>${field('Height -25 C Tw (0-70 kft MSL)', height('m25w'))}${field('Height 0 C Tw (0-70 kft MSL)', height('t0w'))}
            ${note(tempNote || `HRRR model at the radar.${heights && Object.values(heights).includes(null) ? ' None: the air is colder than that all the way down.' : ''}`)}
          </fieldset>
          <fieldset><legend>Default Storm Motion</legend>${field('Direction (0-360 deg)')}${field('Speed (0-99.9 kts)')}</fieldset>
          <fieldset><legend>Melting Layer (radar product)</legend>${field('Top (kft MSL)', layer ? kft(layer.top) : null)}${field('Bottom (kft MSL)', layer ? kft(layer.bottom) : null)}
            ${note(melting?.error ?? (layer ? `From ${stamp(melting.data.time)} UT.` : 'No melting layer product in the last two hours.'))}</fieldset>
        </div></div>`;
    },
  },
};
