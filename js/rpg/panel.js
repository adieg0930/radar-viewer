// The radar status window, laid out like the RPG's Control/Status screen, from
// what the radar says about itself. Read only; RPG-side items are greyed out.
import { LiveStatus, fileStatus } from './status.js';

const POLL_MS = 4000;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const hms = (t) => `${new Date(t).toISOString().slice(11, 19)}Z`;
const day = (t) => new Date(t).toISOString().slice(0, 10);
const age = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
const COMPASS = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
const row = (name, value) => `<tr><th>${name}</th><td>${esc(value)}</td></tr>`;
const table = (rows) => `<table>${rows.join('')}</table>`;

function tiltLadder(vcp, current) {
  return `<div class="cuts">${vcp.cuts.map((c, i) => {
    const n = i + 1;
    const state = n === current ? 'now' : current && n < current ? 'done' : '';
    const extra = c.sails ? ' sails' : c.mrle ? ' mrle' : '';
    return `<span class="${state}${extra}">${c.angle.toFixed(1)}<small>${esc(c.wave)}</small></span>`;
  }).join('')}</div>`;
}

const stamp = (t) => `${new Date(t).toUTCString().slice(0, 16).replace(',', '')}  ${new Date(t).toISOString().slice(11, 19)} UT`;
const OPER = ['On-line', 'Maint Reqd', 'Maint Mand', 'Inoperable'];
const GROUPS = { 'Tower/utilities': 'UTL', Pedestal: 'PED', Transmitter: 'XMT', Receiver: 'RCV', 'RDA control': 'CTR', Communication: 'COM', 'Signal processor': 'SIG' };
const alarmTone = (a) => (a.cleared ? 'ok' : a.severity === 'MaintenanceRequired' || a.severity === 'Secondary' ? 'warn' : 'bad');

// ------------------------------------------------------------ the drawing
const text = (x, y, value, cls = '') => `<text x="${x}" y="${y}" class="${cls}">${esc(value)}</text>`;
const rect = (x, y, w, h, cls) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" class="${cls}"/>`;
/** A raised block: its shadowed sides, then the face. */
const block = (x, y, w, h, cls) => `<path d="M${x} ${y}l9 -9h${w}v${h}l-9 9z" class="side"/>${rect(x, y, w, h, cls)}`;
const button = (x, y, w, label, view, cls = 'blue') => `<g ${view ? `data-view="${view}" class="press"` : 'class="off"'}>
  ${block(x, y, w, 26, view ? cls : 'grey')}${text(x + w / 2, y + 18, label, 'mid white')}</g>`;
/** A labelled status cell, coloured by how it is doing. */
const cell = (x, y, label, value, tone = 'ok', w = 190, split = 100) => `${rect(x, y, w, 21, 'label')}${rect(x + split, y, w - split, 21, `lamp-${tone}`)}
  ${text(x + 5, y + 15, label)}${text(x + split + (w - split) / 2, y + 15, value, 'mid')}`;

const RING = 2 * Math.PI * 46; // length of the bar round the radome
const bar = (swept) => `${(swept / 360 * RING).toFixed(1)} ${RING.toFixed(1)}`;
const turn = (start) => `rotate(${(start - 90).toFixed(1)} 150 140)`; // a circle's path starts at 3 o'clock

/** The radome: elevation in the middle, a dark bar that closes as the cut is scanned. */
function radome(sweep) {
  return `<circle cx="150" cy="140" r="54" class="dome"/>${sweep
    ? `<circle cx="150" cy="140" r="46" class="sweep" transform="${turn(sweep.start)}" stroke-dasharray="${bar(sweep.swept)}"/>` : ''}
    <text x="150" y="148" class="mid big elev">${sweep ? sweep.elev.toFixed(1) : '--'}</text>`;
}

const FILL = 20; // degrees per second, about the antenna's own pace

/**
 * What the radome shows. Data arrives a chunk at a time, so the bar is eased
 * up to the last reported position, and a finished cut closes its circle
 * before the next one starts.
 */
export class Sweep {
  constructor() { this.now = null; this.next = null; this.hold = 0; }

  set(radial) {
    this.next = { cut: radial.cut, elev: radial.elev, start: radial.start, swept: radial.swept };
    this.now ??= { ...this.next };
  }

  /** Move on by `dt` seconds. Returns what to draw. */
  step(dt) {
    const { now, next } = this;
    if (!now) return null;
    if (now.cut === next.cut && next.swept >= now.swept - 5) {
      const gap = next.swept - now.swept;
      this.now = { ...next, swept: now.swept + Math.min(Math.max(gap, 0), Math.max(FILL, gap / 3) * dt) };
      this.hold = 0;
    } else if (now.swept < 360) { // the radar has moved on: close the old circle first
      now.swept = Math.min(360, now.swept + Math.max(120, (360 - now.swept) * 1.5) * dt);
    } else if ((this.hold += dt) >= 0.8) {
      this.now = { ...next, swept: 0 };
      this.hold = 0;
    }
    return this.now;
  }
}

/** One line per elevation in the VCP, the one being scanned picked out. */
function fan(vcp, radial) {
  if (!vcp) return '';
  const now = radial ? vcp.cuts[radial.cut - 1]?.angle.toFixed(1) : null;
  const angles = [...new Set(vcp.cuts.map((c) => c.angle.toFixed(1)))].sort((a, b) => (a === now) - (b === now));
  return angles.map((a) => {
    const t = a * 1.8 * Math.PI / 180;
    return `<line x1="${(150 + 54 * Math.cos(t)).toFixed(1)}" y1="${(140 - 54 * Math.sin(t)).toFixed(1)}" x2="${(150 + 200 * Math.cos(t)).toFixed(1)}" y2="${(140 - 200 * Math.sin(t)).toFixed(1)}" class="${a === now ? 'ray now' : 'ray'}"/>`;
  }).join('');
}

function drawing(report, { site, live, sweep }) {
  const { status: s, performance: p, vcp } = report;
  const radial = live ? report.radial : null;
  const oper = `${s.state}/${OPER[s.level]}`;
  const route = p && p.route !== 'Not installed' && p.route !== '—' ? p.route : '';
  const data = (y, name, on) => `${rect(186, y, 92, 13, on ? 'lamp-ok' : 'grey')}${text(190, y + 11, name, 'small')}`;
  return `<svg viewBox="0 0 540 590" role="img" aria-label="${esc(site)} radar status diagram">
    ${rect(96, 6, 330, 23, 'label')}${text(261, 23, `${site}: ${stamp(radial?.time ?? s.time)}`, 'mid')}
    ${s.summary.map((g, i) => `<g data-view="alarms" class="press">${rect(8, 40 + i * 24, 42, 20, 'lamp-bad')}${text(29, 55 + i * 24, GROUPS[g] ?? g, 'mid white')}</g>`).join('')}
    ${fan(vcp, radial)}
    <path d="M118 195L190 195L190 372L118 372ZM118 195L190 254L118 313L190 372M190 195L118 254L190 313L118 372M118 254H190M118 313H190M154 195V372" class="steel"/>
    ${radome(radial && (sweep ?? radial))}
    <g data-view="alarms" class="press">${rect(62, 62, 176, 22, `lamp-${['ok', 'warn', 'orange', 'bad'][s.level]}`)}${text(150, 78, oper, 'mid')}</g>
    ${button(240, 46, 92, `VCP ${s.vcpLocal ? 'L' : 'R'}${s.vcp}`, vcp ? 'vcp' : '')}
    ${cell(374, 42, 'SAILS:', vcp?.sails ? `×${vcp.sails}` : 'OFF', vcp?.sails ? 'ok' : 'na', 160, 92)}
    ${cell(374, 63, 'AVSET:', s.avset === 'Enabled' ? 'ON' : 'OFF', s.avset === 'Enabled' ? 'ok' : 'warn', 160, 92)}
    ${cell(374, 84, 'Super Res:', s.superRes === 'Enabled' ? 'ON' : 'OFF', s.superRes === 'Enabled' ? 'ok' : 'warn', 160, 92)}
    ${report.volumeStart ? text(240, 172, `Volume start: ${stamp(report.volumeStart)}`, 'small') : ''}
    <g data-view="performance" class="press">${block(10, 392, 76, 92, s.onGenerator ? 'red' : 'blue')}
      <path d="M22 450V408M70 440V402M18 418L76 404M18 432L76 418" class="wire"/>
      ${text(48, 476, s.generatorOn || s.onGenerator ? 'Gen On' : 'Gen Off', 'mid white')}</g>
    <path d="M86 420L118 372" class="steel"/>
    ${block(108, 372, 78, 150, 'green')}${text(147, 392, 'RDA', 'mid white')}
    ${button(115, 404, 64, 'Control', 'control')}
    ${button(115, 448, 64, 'Alarms', 'alarms', s.summary.length ? 'red' : 'blue')}
    ${data(440, 'R', s.moments.r)}${data(455, 'V', s.moments.v)}${data(470, 'W', s.moments.w)}
    <path d="M190 345H285" class="wire"/>${route ? `${rect(194, 320, 88, 20, route === 'Normal' ? 'lamp-ok' : 'lamp-warn')}${text(238, 335, route === 'Normal' ? 'Route: OK' : route === 'Down' ? 'Route: DOWN' : 'Backup link', 'mid small')}` : ''}
    ${cell(256, 250, 'RDA State:', s.state.toUpperCase(), s.state === 'Operate' ? 'ok' : 'warn', 208, 84)}
    ${cell(256, 271, 'Mode:', s.mode.toUpperCase(), s.mode === 'Operational' ? 'ok' : 'warn', 208, 84)}
    ${block(280, 316, 82, 182, 'green')}${text(321, 336, 'RPG', 'mid white')}
    ${button(287, 350, 68, 'Control')}${button(287, 394, 68, 'Products')}${button(287, 438, 68, 'Status')}
    ${rect(364, 424, 82, 14, 'grey')}
    ${block(448, 316, 82, 140, 'green')}${text(489, 336, 'USERS', 'mid white')}
    ${button(455, 350, 68, 'Comms')}${button(455, 394, 68, 'Products')}
    ${text(405, 516, 'RPG and users: not public', 'mid small')}
    ${cell(8, 535, 'Control:', s.control.startsWith('RPG') ? 'RPG' : s.control.startsWith('Local o') ? 'LOCAL' : 'EITHER', 'ok', 170, 100)}
    ${cell(8, 562, 'Power:', s.onGenerator ? 'GENERATOR' : 'UTILITY', s.onGenerator ? 'bad' : 'ok', 170, 76)}
    ${cell(186, 535, 'Clutter Det:', s.cmd ? 'ON' : 'OFF', s.cmd ? 'ok' : 'warn', 166, 104)}
    ${cell(186, 562, 'Transmitter:', (p?.transmitter ?? '--').toUpperCase(), !p ? 'na' : p.transmitter === 'Ready' ? 'ok' : 'warn', 170, 101)}
    ${cell(360, 535, 'Calib H:', `${s.calibH.toFixed(2)}`, 'na', 174, 104)}
    ${cell(360, 562, 'ZDR offset:', p ? p.zdrOffset.toFixed(2) : '--', 'na', 174, 104)}
  </svg>`;
}

/** The two message lines along the bottom of the window. */
function messages(report, { live, since }) {
  const s = report.status, radial = live ? report.radial : null;
  const cut = radial && report.vcp ? ` of ${report.vcp.cuts.length}` : '';
  const state = radial
    ? `[${hms(radial.time)}] Cut ${radial.cut}${cut} · ${radial.elev.toFixed(1)}° · az ${Math.round(radial.az)}° ${COMPASS[Math.round(radial.az / 22.5) % 16]} (${age(radial.time)})`
    : `[${day(s.time)} ${hms(s.time)}] ${live ? 'Waiting for radials' : 'Archive volume'}`;
  const last = report.alarms[0];
  const alarm = last ? `[${hms(last.time)}] ${last.cleared ? 'RDA ALARM CLEARED' : 'RDA ALARM ACTIVATED'}: ${last.text}`
    : s.summary.length ? `RDA alarm groups active: ${s.summary.join(', ').toUpperCase()}`
      : `No RDA alarms active${live ? ` (watching since ${hms(since)})` : ''}`;
  const tone = last ? alarmTone(last) : s.summary.length ? 'warn' : 'na';
  return `<div class="line"><b>Status:</b><span class="lamp-na">${esc(state)}</span></div>
    <div class="line" data-view="alarms"><b>Alarms:</b><span class="lamp-${tone}">${esc(alarm)}</span></div>`;
}

const APPS = [
  ['Base Data Display', 'close', 'BASE'], ['Clutter Regions', '', 'CLTR'], ['Bypass Map Display', '', 'BYP'],
  ['PRF Selection', '', 'PRF'], ['RDA Performance Data', 'performance', 'PERF'], ['VCP and Cuts', 'vcp', 'VCP'],
  ['Console Messages', '', 'MSG'], ['Environmental Data', '', 'ENV'],
];
const apps = () => `<div class="apps"><h4>Applications</h4>${APPS.map(([name, view, icon]) => `<button ${view ? `data-view="${view}"` : 'disabled title="Not in the public data"'}><i>${icon}</i>${name}</button>`).join('')}</div>`;

// ------------------------------------------------------------ the sub-windows
const VIEWS = {
  alarms(report, { live, since }) {
    const s = report.status;
    return `<h4>RDA Alarms</h4>${s.summary.length
      ? `<p>${s.summary.map((a) => `<span class="lamp-bad">${esc(a)}</span>`).join(' ')}</p>` : '<p>No alarm groups active.</p>'}
      ${report.alarms.length
    ? `<ul>${report.alarms.map((a) => `<li><span class="lamp-${alarmTone(a)}">${hms(a.time)}</span> ${a.cleared ? 'Cleared: ' : ''}${esc(a.text)} <small>#${a.code}</small></li>`).join('')}</ul>`
    : `<p class="note">The radar sends an alarm's wording only when it starts or clears. None received ${live ? `since ${hms(since)}` : 'in this volume'}.</p>`}`;
  },
  control(report) {
    const s = report.status;
    return `<h4>RDA Control (read only)</h4>${table([
      row('State', s.state), row('Operability', s.operability), row('Control', s.control), row('Mode', s.mode),
      row('VCP chosen', s.vcpLocal ? 'At the radar (local)' : 'From the RPG (remote)'),
      row('AVSET', s.avset), row('Super resolution', s.superRes), row('Clutter decision', s.cmd ? 'Enabled' : 'Disabled'),
      ...(s.perfCheck ? [row('Performance check', s.perfCheck)] : []), row('RDA build', s.build),
    ])}`;
  },
  performance(report, { fahrenheit }) {
    const { status: s, performance: p } = report;
    if (!p) return '<h4>RDA Performance Data</h4><p>No performance message in this data.</p>';
    const temp = (c) => (Number.isFinite(c) && Math.abs(c) < 90
      ? `${(fahrenheit ? c * 1.8 + 32 : c).toFixed(1)} °${fahrenheit ? 'F' : 'C'}` : '—');
    const num = (v, unit, digits = 0) => (Number.isFinite(v) ? `${v.toFixed(digits)} ${unit}` : '—');
    return `<h4>Transmitter and receiver</h4>${table([
      row('Transmitter', p.transmitter), row('Peak power', num(p.peakPower, 'kW')), row('Average power', num(s.txPower, 'W')),
      row('Noise temp H / V', `${num(p.noiseH, 'K')} / ${num(p.noiseV, 'K')}`),
      row('Calibration H / V', `${num(s.calibH, 'dB', 2)} / ${num(s.calibV, 'dB', 2)}`), row('ZDR offset', num(p.zdrOffset, 'dB', 2)),
    ])}<h4>Site</h4>${table([
      row('Shelter', temp(p.shelterTemp)), row('Outside', temp(p.outsideTemp)), row('Radome', temp(p.radomeTemp)),
      row('Transmitter air', temp(p.transmitterTemp)), row('Generator shelter', temp(p.generatorTemp)),
      row('Generator fuel', `${p.fuel}%`), row('Generator switch', p.generatorAuto ? 'Auto' : 'Manual'),
      row('Radome hatch', p.radomeHatchOpen ? 'Open' : 'Closed'), row('Route to RPG', p.route),
    ])}`;
  },
  vcp(report, { live }) {
    const { vcp, radial } = report;
    if (!vcp) return '<h4>VCP</h4><p>No VCP message in this data.</p>';
    return `<h4>VCP ${vcp.number}${vcp.sails ? ` · SAILS ×${vcp.sails}` : ''}${vcp.mrle ? ` · MRLE ×${vcp.mrle}` : ''}</h4>
      ${tiltLadder(vcp, live ? radial?.cut : 0)}<p class="note">CS surveillance, CD Doppler. Purple outline: a repeated SAILS or MRLE cut.</p>`;
  },
};

export function render(report, view, info) {
  if (!report.status) return '<p class="note">No status message in this data.</p>';
  const inner = VIEWS[view]
    ? `<div class="sub"><button data-view="main">‹ Back</button>${VIEWS[view](report, info)}</div>`
    : drawing(report, info);
  return `<div class="hci"><div class="main">${inner}</div>${apps()}</div>${messages(report, info)}`;
}

export class StatusPanel {
  /**
   * decode(bytes) -> decompressed records.
   * source() -> { site, live, id, bytes: async () } for what is on screen; `id`
   * and `bytes` are only used for archive data.
   */
  constructor({ el, body, decode, source, fahrenheit }) {
    Object.assign(this, { el, body, decode, source, fahrenheit });
    this.feed = null;
    this.file = null; // { id, report }
    this.timer = 0;
    this.busy = false;
    this.shown = '';
    this.view = 'main';
    this.last = null; // { report, info } on screen
    this.sweep = new Sweep();
    this.frame = 0;
    body.addEventListener('click', (e) => {
      const view = e.target.closest('[data-view]')?.getAttribute('data-view');
      if (!view) return;
      if (view === 'close') { this.onClose?.(); return; }
      this.view = view;
      this._draw();
    });
  }

  _draw() {
    if (!this.last) return;
    const { report, info } = this.last;
    this._show(render(report, this.view, { ...info, sweep: this.sweep.now }));
  }

  /** Fill the bar between reads of the feed. */
  _animate() {
    if (this.frame) return;
    let then = performance.now();
    const tick = (at) => {
      if (!this.open || !this.last?.info.live) { this.frame = 0; return; }
      const s = this.sweep.step(Math.min(0.5, Math.max(0, (at - then) / 1000)));
      then = at;
      const ring = this.body.querySelector('.sweep');
      if (s && ring) {
        ring.setAttribute('transform', turn(s.start));
        ring.setAttribute('stroke-dasharray', bar(s.swept));
        this.body.querySelector('.elev').textContent = s.elev.toFixed(1);
      }
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  _report(report, info) {
    this.last = { report, info: { ...info, fahrenheit: this.fahrenheit() } };
    if (info.live && report.radial) this.sweep.set(report.radial);
    this._draw();
    if (info.live) this._animate();
  }

  get open() { return !this.el.hidden; }

  _key() { const w = this.source(); return `${w.site}|${w.live}|${w.id}`; }

  /** The frame on screen changed: read again only if that means other status data. */
  changed() {
    if (this.open && this._key() !== this.asked) this.refresh(0);
  }

  /** Read again now (the panel was opened, or the radar or time changed). */
  refresh(delay = 0) {
    clearTimeout(this.timer);
    if (!this.open) { this.feed = null; return; }
    this.timer = setTimeout(() => this._tick(), delay);
  }

  _show(html) {
    if (html !== this.shown) this.body.innerHTML = this.shown = html;
  }

  async _tick() {
    if (!this.open) return;
    if (this.busy || document.hidden) { this.refresh(1000); return; }
    this.busy = true;
    let again = 0;
    const want = this.source();
    const asked = this.asked = this._key();
    try {
      if (want.live) {
        again = POLL_MS;
        if (this.feed?.site !== want.site) {
          this.feed = new LiveStatus(want.site, this.decode);
          this.sweep = new Sweep();
          this.last = null;
          this._show('<p class="hint">Reading the radar feed…</p>');
        }
        await this.feed.poll();
        if (this.open && this._key() === asked) {
          this._report(this.feed.report, { site: want.site, live: true, since: this.feed.since });
        }
      } else {
        this.feed = null;
        if (!want.id) this._show('<p class="hint">No Level 2 data loaded.</p>');
        else {
          if (this.file?.id !== want.id) {
            this.last = null;
            this._show('<p class="hint">Reading the volume…</p>');
            this.file = { id: want.id, report: await fileStatus(await want.bytes(), this.decode) };
          }
          if (this.open && this._key() === asked) {
            this._report(this.file.report, { site: want.site, live: false });
          }
        }
      }
    } catch (e) {
      this.last = null;
      this._show(`<p class="error">${esc(e.message)}</p>`);
      again = want.live ? 20000 : 0;
    }
    this.busy = false;
    if (this._key() !== asked) this.refresh(0);
    else if (again) this.refresh(again);
  }
}
