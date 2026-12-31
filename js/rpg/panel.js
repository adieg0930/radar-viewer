// The radar status panel: what the radar says about itself. Read only.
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
const row = (name, value, tone = '') => `<tr><th>${name}</th><td class="${tone}">${esc(value)}</td></tr>`;
const table = (title, rows) => `<h3>${title}</h3><table>${rows.join('')}</table>`;

/** Side view of the dish (beam angle drawn 3x steeper to show low tilts) and a compass. */
function antenna(radial) {
  const beam = Math.min(80, radial.elev * 3) * Math.PI / 180;
  const az = radial.az * Math.PI / 180;
  const bx = 56 + 62 * Math.cos(beam), by = 66 - 62 * Math.sin(beam);
  return `<svg viewBox="0 0 250 96" role="img" aria-label="Antenna at ${radial.elev.toFixed(1)} degrees, azimuth ${Math.round(radial.az)}">
    <path d="M24 72 A32 32 0 1 1 88 72 Z" class="dome"/>
    <path d="M40 92 L48 72 H64 L72 92 Z" class="tower"/>
    <line x1="56" y1="66" x2="118" y2="66" class="horizon"/>
    <line x1="56" y1="66" x2="${bx.toFixed(1)}" y2="${by.toFixed(1)}" class="beam"/>
    <circle cx="56" cy="66" r="4" class="hub"/>
    <circle cx="192" cy="48" r="36" class="ring"/>
    <line x1="192" y1="48" x2="${(192 + 33 * Math.sin(az)).toFixed(1)}" y2="${(48 - 33 * Math.cos(az)).toFixed(1)}" class="beam"/>
    <text x="192" y="9">N</text><text x="192" y="96">S</text><text x="236" y="52">E</text><text x="148" y="52">W</text>
  </svg>`;
}

function tiltLadder(vcp, current) {
  return `<div class="cuts">${vcp.cuts.map((c, i) => {
    const n = i + 1;
    const state = n === current ? 'now' : current && n < current ? 'done' : '';
    const extra = c.sails ? ' sails' : c.mrle ? ' mrle' : '';
    return `<span class="${state}${extra}">${c.angle.toFixed(1)}<small>${esc(c.wave)}</small></span>`;
  }).join('')}</div>`;
}

export function render(report, { site, live, since, fahrenheit }) {
  const { status: s, performance: p, vcp, radial } = report;
  if (!s) return '<p class="hint">No status message in this data.</p>';
  const temp = (c) => (Number.isFinite(c) && Math.abs(c) < 90
    ? `${(fahrenheit ? c * 1.8 + 32 : c).toFixed(1)} °${fahrenheit ? 'F' : 'C'}` : '—');
  const num = (v, unit, digits = 0) => (Number.isFinite(v) ? `${v.toFixed(digits)} ${unit}` : '—');
  const tone = ['ok', 'warn', 'bad', 'bad'][s.level];
  const out = [];

  out.push(`<div class="banner ${tone}">${esc(site)} · ${esc(s.state)} · ${esc(s.operability)}</div>`);
  out.push(`<p class="hint">${live ? `Status sent ${hms(s.time)} (${age(s.time)})` : `Archive: ${day(s.time)} ${hms(s.time)}`}</p>`);

  if (live && radial) {
    const cut = vcp?.cuts.length ? ` of ${vcp.cuts.length}` : '';
    out.push('<h3>Antenna</h3>', antenna(radial),
      `<p class="now">Cut ${radial.cut}${cut} · <b>${radial.elev.toFixed(1)}°</b> · az ${Math.round(radial.az)}° ${COMPASS[Math.round(radial.az / 22.5) % 16]}</p>`,
      `<p class="hint">As of ${hms(radial.time)} (${age(radial.time)}), the newest data received.</p>`);
  }
  if (vcp) {
    out.push(`<h3>VCP ${vcp.number}${vcp.sails ? ` · SAILS ×${vcp.sails}` : ''}${vcp.mrle ? ` · MRLE ×${vcp.mrle}` : ''}</h3>`,
      tiltLadder(vcp, live ? radial?.cut : 0));
  }

  out.push('<h3>Alarms</h3>');
  out.push(s.summary.length
    ? `<p>${s.summary.map((a) => `<span class="badge">${esc(a)}</span>`).join(' ')}</p>`
    : '<p class="ok">No alarms active.</p>');
  if (report.alarms.length) {
    out.push(`<ul>${report.alarms.map((a) => `<li class="${a.cleared ? 'ok' : a.severity.startsWith('Maintenance') && a.severity.endsWith('Required') ? 'warn' : 'bad'}">${hms(a.time)} ${a.cleared ? 'Cleared: ' : ''}${esc(a.text)} <small>#${a.code}</small></li>`).join('')}</ul>`);
  } else if (s.summary.length) {
    out.push(`<p class="hint">The radar sends an alarm's wording only when it starts or clears. None ${live ? `since ${hms(since)}` : 'in this volume'}.</p>`);
  }

  out.push(table('System', [
    row('Control', s.control),
    row('Mode', s.mode, s.mode === 'Operational' ? '' : 'warn'),
    row('Power', s.onGenerator ? 'Generator' : 'Utility', s.onGenerator ? 'bad' : ''),
    row('VCP chosen', s.vcpLocal ? 'At the radar (local)' : 'From the RPG (remote)'),
    row('AVSET', s.avset),
    row('Super resolution', s.superRes),
    row('Clutter decision', s.cmd ? 'Enabled' : 'Disabled'),
    ...(s.perfCheck ? [row('Performance check', s.perfCheck)] : []),
    row('RDA build', s.build),
  ]));

  if (p) {
    out.push(table('Transmitter and receiver', [
      row('Transmitter', p.transmitter, p.transmitter === 'Ready' ? 'ok' : 'warn'),
      row('Peak power', num(p.peakPower, 'kW')),
      row('Average power', num(s.txPower, 'W')),
      row('Noise temp H / V', `${num(p.noiseH, 'K')} / ${num(p.noiseV, 'K')}`),
      row('Calibration H / V', `${num(s.calibH, 'dB', 2)} / ${num(s.calibV, 'dB', 2)}`),
      row('ZDR offset', num(p.zdrOffset, 'dB', 2)),
    ]), table('Site', [
      row('Shelter', temp(p.shelterTemp)),
      row('Outside', temp(p.outsideTemp)),
      row('Radome', temp(p.radomeTemp)),
      row('Transmitter air', temp(p.transmitterTemp)),
      row('Generator shelter', temp(p.generatorTemp)),
      row('Generator fuel', `${p.fuel}%`, p.fuel < 40 ? 'warn' : ''),
      row('Generator switch', p.generatorAuto ? 'Auto' : 'Manual', p.generatorAuto ? '' : 'warn'),
      row('Radome hatch', p.radomeHatchOpen ? 'Open' : 'Closed', p.radomeHatchOpen ? 'warn' : ''),
      ...(p.route === 'Normal' || p.route === 'Backup in use' || p.route === 'Down'
        ? [row('Route to RPG', p.route, p.route === 'Normal' ? '' : 'warn')] : []),
    ]));
  }
  out.push('<p class="hint">Read from the radar\'s own Level 2 messages; nothing here can control the radar. Office-side items (console messages, load shedding) are not public.</p>');
  return out.join('');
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
          this._show('<p class="hint">Reading the radar feed…</p>');
        }
        await this.feed.poll();
        if (this.open && this._key() === asked) {
          this._show(render(this.feed.report, { site: want.site, live: true, since: this.feed.since, fahrenheit: this.fahrenheit() }));
        }
      } else {
        this.feed = null;
        if (!want.id) this._show('<p class="hint">No Level 2 data loaded.</p>');
        else {
          if (this.file?.id !== want.id) {
            this._show('<p class="hint">Reading the volume…</p>');
            this.file = { id: want.id, report: await fileStatus(await want.bytes(), this.decode) };
          }
          if (this.open && this._key() === asked) {
            this._show(render(this.file.report, { site: want.site, live: false, fahrenheit: this.fahrenheit() }));
          }
        }
      }
    } catch (e) {
      this._show(`<p class="error">${esc(e.message)}</p>`);
      again = want.live ? 20000 : 0;
    }
    this.busy = false;
    if (this._key() !== asked) this.refresh(0);
    else if (again) this.refresh(again);
  }
}
