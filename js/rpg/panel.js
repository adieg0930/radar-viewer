// The radar status window, laid out like the RPG's Control/Status screen and
// its application windows, from what the radar says about itself and the
// public products around it. Read only; what no feed gives shows as N/A.
import { LiveStatus, fileStatus } from './status.js';
import { readExtras, readReflectivity } from './extras.js';
import { clutterHtml, paintClutter, tapPlace } from './clutter.js';
import { ENV_VIEWS } from './envdata.js';
import { MISC_VIEWS, HALF, groundLevel, wanted, paint, probeAt } from './misc.js';

const POLL_MS = 4000;
const EXTRAS_MS = 5 * 60000; // how often the notices and products are read again
const RETRY_MS = 3 * 60000; // when a model profile that could not be had is asked for again
const NOTICE_MS = 48 * 3600000; // a notice this recent goes on the Feedback line
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const age = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  return s < 90 ? `${s} s ago` : s < 5400 ? `${Math.round(s / 60)} min ago` : `${Math.round(s / 3600)} h ago`;
};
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

const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const iso = (t) => new Date(t).toISOString();
const clock = (t) => iso(t).slice(11, 19);
const usDate = (t) => `${iso(t).slice(5, 7)}/${iso(t).slice(8, 10)}/${iso(t).slice(2, 4)}`;
const shortDate = (t) => `${MONTHS[new Date(t).getUTCMonth()].slice(0, 3)} ${new Date(t).getUTCDate()},${iso(t).slice(2, 4)}`;
const longStamp = (t) => { const d = new Date(t); return `${DAYS[d.getUTCDay()]} ${MONTHS[d.getUTCMonth()]} ${d.getUTCDate()}, ${d.getUTCFullYear()}  ${clock(t)} UT`; };
const OPER = ['ONLINE', 'MAINT REQD', 'MAINT MAND', 'INOPERABLE'];
const OPER_TONE = ['ok', 'warn', 'orange', 'bad'];
const GROUPS = { 'Tower/utilities': 'UTL', Pedestal: 'PED', Transmitter: 'XMT', Receiver: 'RCV', 'RDA control': 'CTR', Communication: 'COM', 'Signal processor': 'SIG' };
const DEVICES = { TowerUtilities: 'UTL', Pedestal: 'PED', Transmitter: 'XMT', Receiver: 'RCV', Control: 'CTR', Communications: 'COM', SignalProcessor: 'SIG' };
const LEVELS = { Secondary: ['SEC', 'na'], MaintenanceRequired: ['MR', 'warn'], MaintenanceMandatory: ['MM', 'orange'], Inoperative: ['INOP', 'bad'] };
const alarmTone = (a) => (a.cleared ? 'ok' : (LEVELS[a.severity]?.[1] ?? 'bad'));
const CLEAR_AIR = [31, 32, 35];
// how the weather service's alarm history names each entry's level
const PAST = { cleared: 'ok', secondary: 'na', required: 'warn', mandatory: 'orange', inoperative: 'bad' };

// ------------------------------------------------------------ the main screen
const text = (x, y, value, cls = '') => `<text x="${x}" y="${y}" class="${cls}">${esc(value)}</text>`;
const rect = (x, y, w, h, cls) => `<rect x="${x}" y="${y}" width="${w}" height="${h}" class="${cls}"/>`;
/** A raised block: its shadowed sides, then the face. */
const block = (x, y, w, h, cls) => `<path d="M${x} ${y}l9 -9h${w}v${h}l-9 9z" class="side"/>${rect(x, y, w, h, cls)}`;
const button = (x, y, w, h, label, view, cls = 'blue') => `<g ${view ? `data-view="${view}" class="press"` : 'class="off"'}>
  ${block(x, y, w, h, view ? cls : 'grey')}${text(x + w / 2, y + h / 2 + 5, label, 'mid white')}</g>`;
/** A two-column table of status cells: [label, value, tone]. No value: N/A. */
const cells = (x, y, w, split, rows, view = '') => `<g ${view ? `data-view="${view}" class="press"` : ''}>${rows.map(([label, value, tone], i) => {
  const top = y + 20 * i, known = value !== null && value !== undefined;
  return `${rect(x, top, split, 20, 'label')}${rect(x + split, top, w - split, 20, `lamp-${known ? tone : 'none'}`)}
    ${text(x + 4, top + 15, label)}${text(x + split + (w - split) / 2, top + 15, known ? value : 'N/A', known ? 'mid' : 'mid dim')}`;
}).join('')}</g>`;

const [CX, CY, R_DOME, R_BAR] = [155, 148, 58, 50];
const RING = 2 * Math.PI * R_BAR; // length of the bar round the radome
const bar = (swept) => `${(swept / 360 * RING).toFixed(1)} ${RING.toFixed(1)}`;
const turn = (start) => `rotate(${(start - 90).toFixed(1)} ${CX} ${CY})`; // a circle's path starts at 3 o'clock

const ordinal = (n) => ['1st', '2nd', '3rd'][n - 1] ?? `${n}th`;

/**
 * What the radome says: which SAILS rescan this is, or under the elevation
 * that it is an MRLE rescan or the volume's last elevation.
 */
export function cutTag(vcp, cut, last) {
  if (vcp?.cuts[cut - 1]?.sails) {
    // a rescan is a run of SAILS cuts, each opening with its surveillance turn
    const n = vcp.cuts.slice(0, cut).filter((c, i) => c.sails && (c.wave === 'CS' || !vcp.cuts[i - 1]?.sails)).length;
    return [ordinal(n), 'SAILS'];
  }
  if (vcp?.cuts[cut - 1]?.mrle) return ['MRLE'];
  return last?.cut === cut || cut === vcp?.cuts.length ? ['LAST'] : [];
}

// by number of lines: type size and each line's height above or below the middle
const DOME_LINES = [[28, [10]], [26, [-4, 24]], [19, [-16, 5, 26]]];

function domeText(elev, tag = []) {
  // the RPG leaves the angle off a SAILS rescan
  const lines = tag[1] === 'SAILS' ? tag : [elev, ...tag], [size, at] = DOME_LINES[lines.length - 1];
  return lines.map((s, i) => `<text x="${CX}" y="${CY + at[i]}" class="mid" style="font-size:${size}px">${s}</text>`).join('');
}

/** The radome: elevation in the middle, a dark bar that closes as the cut is scanned. */
function radome(sweep) {
  return `<g data-view="vcp" class="press"><circle cx="${CX}" cy="${CY}" r="${R_DOME}" class="dome"/>${sweep
    ? `<circle cx="${CX}" cy="${CY}" r="${R_BAR}" class="sweep" transform="${turn(sweep.start)}" stroke-dasharray="${bar(sweep.swept)}"/>` : ''}
    <g class="elev">${sweep ? domeText(sweep.elev.toFixed(1), sweep.tag) : domeText('--')}</g></g>`;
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
    this.next = { cut: radial.cut, elev: radial.elev, start: radial.start, swept: radial.swept, tag: radial.tag };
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
  const end = (a, r) => { const t = a * 1.8 * Math.PI / 180; return [(CX + r * Math.cos(t)).toFixed(1), (CY - r * Math.sin(t)).toFixed(1)]; };
  return `<g data-view="vcp" class="press">${angles.map((a) => {
    const [x1, y1] = end(a, R_DOME), [x2, y2] = end(a, 262);
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${a === now ? 'ray now' : 'ray'}"/>`;
  }).join('')}</g>`;
}

/** What the RPG calls "Perf Check In": pending, running, or the time left. */
function perfCheck(s, p) {
  if (s.perfCheck) return [s.perfCheck.toUpperCase(), 'warn'];
  const left = p ? Math.round((p.checkTime - s.time) / 60000) : 0;
  return left > 0 && left < 48 * 60 ? [`${Math.floor(left / 60)}h ${String(left % 60).padStart(2, '0')}m`, 'ok'] : [null];
}

/** The cells the RPG's own files fill: [value, tone], or [null] where they say nothing. */
function rpgCells(extra, live) {
  const gsm = live ? extra?.gsm?.data : null;
  const log = live ? extra?.log?.data : null;
  const rain = extra?.rain?.data;
  const none = [null];
  const oper = gsm && [['Commanded Shutdown', 'SHUTDOWN', 'bad'], ['Maintenance Mandatory', 'MAINT MAND', 'orange'],
    ['Maintenance Required', 'MAINT REQD', 'warn'], ['Online', 'ONLINE', 'ok']].find(([flag]) => gsm.rpgOper.includes(flag));
  const shed = gsm && [...gsm.rpgOper, ...gsm.rpgAlarms, ...gsm.narrowband].some((f) => f.includes('Load Shed'));
  const auto = (value) => (value ? [value.toUpperCase(), value === 'Auto' ? 'ok' : 'warn'] : none);
  return {
    state: gsm?.rpgState ? [gsm.rpgState.toUpperCase(), gsm.rpgState === 'Operate' ? 'ok' : 'warn'] : none,
    oper: oper ? [oper[1], oper[2]] : none,
    shed: gsm ? (shed ? ['ACTIVE', 'warn'] : ['NORMAL', 'ok']) : none,
    conflict: log && log.conflict !== null ? (log.conflict ? ['YES', 'warn'] : ['NO', 'ok']) : none,
    clearSwitch: auto(log?.switching?.clear),
    precipSwitch: auto(log?.switching?.precip),
    model: log?.modelValid ? [`${log.modelValid} DATA`, 'ok'] : none,
    precip: rain ? (rain.accum ? ['ACCUM', 'ok'] : ['NO ACCUM', 'blank']) : none,
  };
}

function drawing(report, { site, live, sweep, extra }) {
  const rpg = rpgCells(extra, live);
  const asOf = (name, t) => (t ? `${name} ${clock(t).slice(0, 5)} UT` : '');
  const { status: s, performance: p, vcp } = report;
  const radial = live ? report.radial : null;
  const moments = report.radial?.moments ?? { ...s.moments, d: false };
  const route = p && !['Not installed', 'Normal', '—'].includes(p.route) ? p.route : '';
  const active = (on, label) => (on ? [label, 'ok'] : ['DISABLED', 'warn']);
  const mpda = vcp?.cuts.some((c) => c.mpda);
  const flow = (y, name, on) => `${rect(208, y, 108, 15, on ? 'lamp-ok' : 'lamp-blank')}${text(212, y + 12, name, 'small')}`;
  return `<svg viewBox="0 0 680 712" role="img" aria-label="${esc(site)} radar status diagram">
    ${rect(4, 4, 336, 22, 'label')}${text(172, 20, longStamp(radial?.time ?? s.time), 'mid')}
    ${s.summary.map((g, i) => `<g data-view="alarms" class="press">${rect(8, 38 + i * 24, 42, 20, 'lamp-bad')}${text(29, 53 + i * 24, GROUPS[g] ?? g, 'mid white')}</g>`).join('')}
    ${fan(vcp, radial)}
    ${cells(76, 42, 158, 54, [['State:', s.state.toUpperCase(), s.state === 'Operate' ? 'ok' : 'warn'], ['Oper:', OPER[s.level], OPER_TONE[s.level]]], 'control')}
    <path d="M112 210H198V420H112ZM112 210L198 280L112 350L198 420M198 210L112 280L198 350L112 420M112 280H198M112 350H198M155 210V420" class="steel"/>
    ${rect(108, 204, 94, 9, 'side')}
    ${radome(radial && (sweep ?? { ...radial, tag: cutTag(vcp, radial.cut, report.last) }))}
    ${report.volumeStart ? text(226, 290, `Volume Start: ${shortDate(report.volumeStart)}  ${clock(report.volumeStart)} UT`, '') : ''}
    ${cells(448, 28, 228, 112, [
    ['VCP:', s.vcp, 'blank'],
    ['AVSET:', ...(s.avset === 'Enabled' ? ['ENABLED', 'ok'] : ['DISABLED', 'warn'])],
    ['SAILS:', ...active(vcp?.sails, `ACTIVE/${vcp?.sails}`)],
    ['MRLE:', ...active(vcp?.mrle, `ACTIVE/${vcp?.mrle}`)],
    ['Add MPDA:', ...active(mpda, 'ENABLED')],
    ['PRF Mode:', null],
    ['Perf Check In:', ...perfCheck(s, p)],
  ], 'vcp')}
    ${cells(456, 184, 212, 134, [['Mode Conflict:', ...rpg.conflict], ['Clear Air Switch:', ...rpg.clearSwitch], ['Precip Switch:', ...rpg.precipSwitch]])}
    <path d="M198 368H326" class="wire thin"/>${text(226, 363, 'RPG', '')}
    ${route ? `${rect(210, 376, 100, 18, 'lamp-warn')}${text(260, 390, route === 'Down' ? 'Route: DOWN' : 'Backup link', 'mid small')}` : ''}
    ${cells(322, 318, 132, 50, [['State:', ...rpg.state], ['Oper:', ...rpg.oper]])}
    <g data-view="performance" class="press">${block(6, 448, 86, 116, s.onGenerator ? 'red' : 'blue')}
      <path d="M60 448V505M49 463H78M16 492V548M7 507H35" class="pole"/>
      <path d="M50 463L9 507M58 463L17 507M67 463L26 507M75 463L34 507" class="line-wire"/>
      ${text(52, 558, s.generatorOn || s.onGenerator ? 'Gen On' : 'Gen Off', 'mid white')}</g>
    <path d="M92 456L114 420" class="wire thin"/>
    ${block(108, 428, 100, 170, 'green')}${text(158, 444, 'RDA', 'mid')}${text(158, 462, site, 'mid')}
    ${button(120, 478, 76, 38, 'Control', 'control')}
    ${button(120, 544, 76, 38, 'Alarms', 'alarms', s.summary.length ? 'red' : 'blue')}
    ${rect(208, 492, 110, 72, 'side')}
    ${flow(494, 'R', moments.r)}${flow(511, 'V', moments.v)}${flow(528, 'W', moments.w)}${flow(545, 'D', moments.d)}
    ${block(326, 370, 106, 222, 'green')}${text(379, 388, 'RPG', 'mid')}
    ${button(340, 418, 78, 40, 'Control')}${button(340, 478, 78, 40, 'Products')}${button(340, 538, 78, 40, 'Status', 'rpglog', 'blue')}
    ${rect(432, 506, 114, 16, 'side')}${rect(432, 510, 114, 10, 'grey')}
    ${block(546, 456, 106, 96, 'green')}${text(599, 474, 'USERS', 'mid')}
    ${button(560, 490, 78, 42, 'Comms')}
    ${cells(450, 562, 226, 128, [
    ['Precip Status:', ...rpg.precip], ['VAD Update:', null], ['Model Update:', ...rpg.model],
    ['CMD:', ...(s.cmd ? ['ENABLED', 'ok'] : ['DISABLED', 'warn'])],
    ['Load Shed:', ...rpg.shed],
    ['H Delta dBZ0:', `${s.calibH.toFixed(2)} dB`, 'ok'],
    ['V Delta dBZ0:', `${s.calibV.toFixed(2)} dB`, 'ok'],
  ])}
    ${text(10, 646, asOf('RPG status message:', live && extra?.gsm?.data?.time), 'small')}${text(10, 662, asOf('RPG log ends:', live && extra?.log?.data?.to), 'small')}
    ${text(10, 682, 'N/A and grey buttons: not in any', 'small')}${text(10, 698, 'public feed.', 'small')}
  </svg>`;
}

/** The message lines along the bottom of the window. */
// how the status log's alarm lines name their level
const LOGGED = [[/INOP/, 'bad'], [/MAM/, 'orange'], [/MAR|MR /, 'warn'], [/SEC/, 'na']];

/**
 * The newest RDA alarm message there is, cleared or not: one heard while
 * watching, one in the RPG's status log, or one in the weather service's history.
 */
export function lastAlarm(report, extra, live) {
  const heard = report.alarms[0];
  const all = heard ? [{ time: heard.time, cleared: heard.cleared, text: heard.text, tone: alarmTone(heard) }] : [];
  if (live) {
    const line = (extra?.log?.data?.lines ?? []).findLast((l) => /^RDA ALARM (ACTIVATED|CLEARED):/.test(l.text));
    if (line) {
      const [, what, words] = /^RDA ALARM (ACTIVATED|CLEARED): *(.*)$/.exec(line.text);
      const cleared = what === 'CLEARED';
      all.push({ time: line.time, cleared, text: words, tone: cleared ? 'ok' : (LOGGED.find(([re]) => re.test(line.type))?.[1] ?? 'warn') });
    }
    const past = extra?.history?.data?.[0];
    if (past) all.push({ time: past.time, cleared: past.status === 'cleared', text: past.text, tone: PAST[past.status] ?? 'warn' });
  }
  return all.sort((a, b) => b.time - a.time)[0] ?? null;
}

function messages(report, { live, extra }) {
  const s = report.status, radial = live ? report.radial : null;
  const at = radial?.time ?? s.time;
  const extras = [report.vcp?.sails ? `SAILSx${report.vcp.sails}` : '', report.vcp?.mrle ? `MRLEx${report.vcp.mrle}` : '', s.avset === 'Enabled' ? 'AVSET' : ''].filter(Boolean).join(' ');
  const where = radial
    ? `Cut: ${radial.cut}${report.vcp ? `/${report.vcp.cuts.length}` : ''} (${radial.elev.toFixed(1)}° az ${Math.round(radial.az)}°) `
    : `${live ? 'Waiting for radials' : 'Archive volume'} `;
  const status = `${shortDate(at)} [${clock(at)}] >> ${where}VCP: ${s.vcp} ${extras}${radial ? ` · ${age(radial.time)}` : ''}`;
  // an alarm the radar still flags outranks an older one that has cleared
  const newest = lastAlarm(report, extra, live);
  const last = newest && !(newest.cleared && s.summary.length) ? newest : null;
  const alarm = last ? `${shortDate(last.time)} [${clock(last.time)}] >> RDA ALARM ${last.cleared ? 'CLEARED' : 'ACTIVATED'}: ${last.text}`
    : s.summary.length ? `${shortDate(s.time)} [${clock(s.time)}] >> RDA ALARM GROUP ACTIVE: ${s.summary.join(', ').toUpperCase()}` : '';
  const tone = last ? last.tone : s.summary.length ? 'warn' : 'blank';
  const gsm = live ? extra?.gsm?.data : null;
  const rpgAlarm = gsm?.rpgAlarms.length
    ? `<div class="line" data-view="rpglog"><b>RPG:</b><span class="lamp-warn">${esc(`${shortDate(gsm.time)} [${clock(gsm.time)}] >> RPG ALARM ACTIVE: ${gsm.rpgAlarms.join(', ').toUpperCase()}`)}</span></div>` : '';
  const note = extra?.notices?.data?.[0];
  const feedback = note && Date.now() - note.time < NOTICE_MS ? `${shortDate(note.time)} [${clock(note.time)}] >> ${note.text}` : '';
  return `<div class="line" data-view="console"><b>Feedback:</b><span class="lamp-blank">${esc(feedback)}</span></div>
    <div class="line"><b>Status:</b><span class="lamp-plain">${esc(status)}</span></div>
    <div class="line" data-view="alarms"><b>Alarms:</b><span class="lamp-${tone}">${esc(alarm)}</span></div>${rpgAlarm}`;
}

// The pictures on the application buttons, drawn after the RPG's, on a 48 tile.
const words = (text, x, y, width, anchor = 'middle') => `<text x="${x}" y="${y}" text-anchor="${anchor}" textLength="${width}" lengthAdjust="spacingAndGlyphs">${text}</text>`;
const crate = (x, y, w, h) => `<path d="M${x} ${y}h${w}v${h}h-${w}ZM${x} ${y}l${w} ${h}M${x + w} ${y}l-${w} ${h}"/>`;
const ICONS = {
  base: `<circle cx="24" cy="13" r="10" class="dome"/>${crate(17, 23, 14, 12)}${words('BASE DATA', 24, 45, 40)}`,
  clutter: `<path d="M24 0V48M0 24H48M31 10L39 5L44 16L34 19ZM5 31L16 27L20 39L13 45Z"/>${words('CLUTTER', 1, 9, 30, 'start')}${words('REGIONS', 47, 31, 28, 'end')}`,
  bypass: `<circle cx="24" cy="15" r="12"/><circle cx="24" cy="15" r="6" stroke-dasharray="3 2"/><path d="M24 1V29M10 15H38"/>${words('BYPASS', 24, 37, 26)}${words('MAP', 24, 45, 15)}`,
  prf: `<circle cx="12" cy="11" r="8" class="solid"/>${crate(7, 20, 10, 10)}<path d="M20 11H24"/><path d="M26 9.5V12.5M30 8.5V13.5M34 7V15M38 5.5V16.5M42 4V18" style="stroke-width:2.6"/>${words('PRF', 24, 38, 14)}${words('CONTROL', 24, 46, 32)}`,
  perf: `<circle cx="24" cy="17" r="16" class="solid"/><g class="ink">${words('RDA', 24, 12, 15)}${words('PERF', 24, 20, 20)}${words('DATA', 24, 28, 20)}</g>${crate(12, 34, 24, 13)}`,
  console: `<path d="M12 3H36V22H12ZM16 8H32M16 12H32M16 16H32M9 25H39V30H9ZM13 27.5H35"/>${words('CONSOLE', 24, 38, 32)}${words('MESSAGES', 24, 46, 40)}`,
  environ: `${words('ENVIRON', 2, 23, 30, 'start')}${words('DATA', 2, 32, 17, 'start')}<path d="M41 3V43M41 3H34V8M41 15L33 12M37 13.5L36 16M41 27L33 23M41 38L34 34"/><circle cx="41" cy="44" r="2"/>`,
  blockage: `<path d="M2 24L12 9L22 24M26 20L35 5L45 20M13 36L25 19L37 36"/><path class="solid" d="M7 16.5L12 9L17 16.5L12 14ZM30 12.5L35 5L40 12.5L35 10ZM19 27.5L25 19L31 27.5L25 24Z"/>${words('BLOCKAGE', 24, 45, 40)}`,
  misc: '<g class="big"><text x="5" y="16">M</text><text x="17" y="26">I</text><text x="24" y="35">S</text><text x="34" y="44">C</text></g>',
};
const APPS = [
  ['Base Data Display', 'close', 'base'], ['Clutter Regions', 'clutter', 'clutter'], ['Bypass Map Display', '', 'bypass'],
  ['PRF Control', 'prf', 'prf'], ['RDA Performance Data', 'performance', 'perf'], ['Console Messages', 'console', 'console'],
  ['Environmental Data', 'environ', 'environ'], ['Blockage Data Display', '', 'blockage'], ['Miscellaneous', 'misc', 'misc'],
];
const apps = () => `<div class="apps">${APPS.map(([name, view, icon]) => `<button ${view ? `data-view="${view}"` : 'disabled title="Not in any feed this app can read"'}>
  <svg viewBox="0 0 48 48" class="icon ${icon}">${ICONS[icon]}</svg>${name}</button>`).join('')}</div>`;

// ------------------------------------------------------------ the other windows
const closeButton = (view = 'main') => `<button class="steel-btn" data-view="${view}">Close</button>`;
const radio = (label, on) => `<span class="radio${on ? ' on' : ''}"><i></i>${label}</span>`;
const drop = (value) => `<span class="drop">${esc(value)} ▾</span>`;
const group = (title, inner) => `<fieldset><legend>${title}</legend>${inner}</fieldset>`;
const dead = (label) => `<button class="steel-btn" disabled>${label}</button>`;

const clearFilter = () => ({ off: new Set(), date: ['', '', ''], time: ['', '', ''], search: '' });

/** Alarms from the log that pass the window's filter. */
export function filterAlarms(alarms, f) {
  const wanted = f.search.trim().toUpperCase();
  return alarms.filter((a) => {
    const t = iso(a.time);
    const parts = [t.slice(5, 7), t.slice(8, 10), t.slice(0, 4), t.slice(11, 13), t.slice(14, 16), t.slice(17, 19)];
    return !f.off.has(DEVICES[a.device])
      && [...f.date, ...f.time].every((v, i) => !v.trim() || Number(v) === Number(parts[i]))
      && (!wanted || `${a.text} ${a.code}`.toUpperCase().includes(wanted));
  });
}

/** Past alarms from the weather service, under the ones the radar itself sent. */
function alarmHistory(got, live, filter) {
  const note = (t) => `<p class="note">${t}</p>`;
  const body = !live ? note('Past alarms are listed for the live radar only.')
    : !got ? note('Reading the alarm history…')
      : got.error ? `<p class="error">${esc(got.error)}</p>`
        : !got.data.length ? note('No past alarms are listed for this radar.') : (() => {
          // the history names no device, so the device boxes leave it alone
          const list = filterAlarms(got.data.map((a) => ({ ...a, code: '' })), filter);
          if (!list.length) return note('No past alarms match the filter.');
          return `<div class="log"><table><thead><tr><th>Date/Time (UT)</th><th>Level</th><th>Description</th></tr></thead><tbody>${list.slice(0, 200).map((a) => `<tr class="lamp-${PAST[a.status] ?? 'blank'}">
            <td>${usDate(a.time)} ${clock(a.time)}</td><td>${esc(a.status.toUpperCase())}</td><td>${esc(a.text)}</td></tr>`).join('')}</tbody></table></div>
            ${note(`Back to ${usDate(got.data[got.data.length - 1].time)}, from the National Weather Service radar service. It names no device or code, so the device boxes do not apply here.`)}`;
        })();
  return `<h4>Alarm history</h4>${body}`;
}

const VIEWS = {
  clutter: {
    title: 'Clutter Regions Editor',
    html: (report, { site, segment = 0, nm = true, background }) => clutterHtml(report.clutter, { site, segment, nm, background }),
  },
  prf: {
    title: 'PRF Control',
    html(report, { live }) {
      const { vcp, radial, prf } = report;
      if (!vcp) return `<div class="top">${closeButton()}</div><p>No VCP message in this data.</p>`;
      // a staggered cut places echoes 1.5 times as far as its listed rate alone would
      const train = (t, wave, stretch = 1) => {
        if (!t.prf) return '—';
        const hz = prf?.[wave]?.[t.prf - 1];
        return hz ? `<b>${Math.round(hz)} Hz</b><br><small>${Math.round(149896.229 / hz * stretch)} km · #${t.prf} ×${t.pulses}</small>`
          : `${t.prf} <small>×${t.pulses}</small>`;
      };
      const surv = (c) => (c.wave === 'SPP' ? train(c.surv, 5, 1.5) : train(c.surv, 1));
      const doppler = (list) => {
        if (list.every((t) => t.prf === list[0].prf && t.pulses === list[0].pulses)) return train(list[0], 2);
        return list.map((t) => train(t, 2)).join('<br>');
      };
      return `<div class="top">${closeButton()}<span class="lock" title="Read only">🔒</span></div>
        <p><b>VCP ${vcp.number}</b>: ${prf ? 'pulse rate, range, then PRF number × pulses per radial' : 'PRF number and pulses per radial for each cut'}</p>
        <div class="log"><table><thead><tr><th>Cut</th><th>Elev</th><th>Wave</th><th>Surv PRF</th><th>Doppler PRF</th><th>°/s</th></tr></thead><tbody>${vcp.cuts.map((c, i) => `<tr class="${live && radial?.cut === i + 1 ? 'lamp-ok' : ''}">
          <td>${i + 1}</td><td>${c.angle.toFixed(1)}</td><td>${esc(c.wave)}</td><td>${surv(c)}</td><td>${doppler(c.doppler)}</td><td>${c.rate.toFixed(1)}</td></tr>`).join('')}</tbody></table></div>
        <p class="note">${prf ? 'Range is how far an echo can be and still be placed correctly. Rates are from the radar\'s own PRF table. ' : ''}Where the three Doppler sectors differ they are listed one under another. Whether the RPG is picking the PRF itself (PRF Mode) is not sent.</p>`;
    },
  },
  console: {
    title: 'Console Messages',
    html(report, { live, extra }) {
      const got = extra?.notices;
      const body = !live ? '<p class="note">Outage notices are shown for the live radar only.</p>'
        : !got ? '<p class="note">Reading the notices…</p>'
          : got.error ? `<p class="error">${esc(got.error)}</p>`
            : got.data.length ? `<div class="log"><table><thead><tr><th>Date/Time (UT)</th><th>Message</th></tr></thead><tbody>${got.data.map((m) => `<tr>
              <td>${usDate(m.time)} ${clock(m.time).slice(0, 5)}</td><td>${esc(m.text)}</td></tr>`).join('')}</tbody></table></div>`
              : '<p class="note">No recent notices for this radar.</p>';
      return `<div class="top">${closeButton()}</div>${body}
        <p class="note">Free text messages (FTM) the office sends about this radar, from the Iowa Environmental Mesonet. The RPG's own log is under the RPG Status button.</p>`;
    },
  },
  rpglog: {
    title: 'RPG Status',
    html(report, { live, extra }) {
      const got = extra?.log;
      const gsm = extra?.gsm?.data;
      const head = live && gsm ? `<table>${row('State', gsm.rpgState ?? '—')}${row('Operability', gsm.rpgOper.join(', ') || '—')}${row('Weather mode', gsm.mode ?? '—')}${row('RPG alarms', gsm.rpgAlarms.join(', ') || 'None')}${row('As of', `${usDate(gsm.time)} ${clock(gsm.time)} UT`)}</table>` : '';
      const body = !live ? '<p class="note">The RPG files are kept for the live radar only.</p>'
        : !got ? '<p class="note">Reading the status log…</p>'
          : got.error ? `<p class="error">${esc(got.error)}</p>`
            : got.data ? `<div class="log"><table><thead><tr><th>Time (UT)</th><th>Status log message</th></tr></thead><tbody>${got.data.lines.slice(-200).reverse().map((l) => `<tr class="${/ALARM ACTIVATED|WARNING/.test(l.type) ? 'lamp-warn' : ''}">
              <td>${clock(l.time)}</td><td>${esc(l.text)}</td></tr>`).join('')}</tbody></table></div>`
              : '<p class="note">NOAA has no recent status log for this radar.</p>';
      return `<div class="top">${closeButton()}</div>${head}${body}
        <p class="note">The RPG's own files, posted by NOAA. The log arrives in three-hour batches, so it can run a few hours behind.</p>`;
    },
  },
  ...ENV_VIEWS,
  ...MISC_VIEWS,
  vcp: {
    title: 'VCP and Mode Control',
    html(report, { live, extra }) {
      const { status: s, vcp } = report;
      const set = live ? extra?.log?.data?.switching : null;
      const clear = CLEAR_AIR.includes(s.vcp);
      const inc = vcp?.velRes;
      return `<div class="top">${closeButton()}<span class="lock" title="Read only">🔒</span></div>
        <div class="cols"><div>
          <p><b>Velocity Increment:</b><br>${radio('0.97 kts', inc === 0.5)}${radio('1.94 kts', inc === 1)}</p>
          ${group('Download VCP from RPG', `<div class="pick"><b>Precipitation Mode:</b>${drop(clear ? '--' : s.vcp)}</div><div class="pick"><b>Clear Air Mode:</b>${drop(clear ? s.vcp : '--')}</div>`)}
          ${group('Current VCP', `<div class="white">VCP ${s.vcp}${report.volumeStart ? ` @ ${usDate(report.volumeStart)} - ${clock(report.volumeStart)} UT` : ''}</div>
            <p class="note">Selected ${s.vcpLocal ? 'at the radar (local)' : 'by the RPG (remote)'}</p>`)}
          ${group('Preset Configurations', `${drop('N/A')} ${dead('View/Edit')}`)}
        </div><div>
          ${group('Control Mode Automation', `<p><b>Clear Air Switching:</b><br>${radio('Auto', set?.clear === 'Auto')}${radio('Manual', set?.clear === 'Manual')}</p>
            <p><b>Precipitation Switching:</b><br>${radio('Auto', set?.precip === 'Auto')}${radio('Manual', set?.precip === 'Manual')}</p>
            ${group('Mode Automation Status', dead('View/Edit'))}`)}
          ${group('Select Defaults', `<div class="pick">Mode: ${drop('--')}</div><div class="pick">VCP Mode A: ${drop(set?.precipVcp ?? '--')}</div><div class="pick">VCP Mode B: ${drop(set?.clearVcp ?? '--')}</div>`)}
          ${group('VCP Control', dead('Restart VCP'))}
        </div></div>
        <div class="foot"><button class="steel-btn" data-view="cuts">View Current VCP</button>${dead('View RPG VCP Definitions')}${dead('VCP Reference')}</div>`;
    },
  },
  cuts: {
    title: 'Current VCP',
    html(report, { live }) {
      const { vcp, radial } = report;
      return `<div class="top">${closeButton('vcp')}</div>${vcp
        ? `<p><b>VCP ${vcp.number}${vcp.sails ? ` · SAILS ×${vcp.sails}` : ''}${vcp.mrle ? ` · MRLE ×${vcp.mrle}` : ''}</b></p>
          ${tiltLadder(vcp, live ? radial?.cut : 0)}<p class="note">CS surveillance, CD Doppler. Purple outline: a repeated SAILS or MRLE cut.</p>`
        : '<p>No VCP message in this data.</p>'}`;
    },
  },
  alarms: {
    title: 'RDA Alarms',
    html(report, { live, since, extra, filter = clearFilter() }) {
      const s = report.status;
      const list = filterAlarms(report.alarms, filter);
      const box = (d) => `<label><input type="checkbox" data-dev="${d}"${filter.off.has(d) ? '' : ' checked'}>${d}</label>`;
      const field = (name, i, v, hint, size) => `<input data-f="${name}${i}" value="${esc(v)}" placeholder="${hint}" size="${size}" inputmode="numeric">`;
      return `<div class="top">${closeButton()}<b>Maximum Displayable Alarms:</b> <span class="drop">40</span></div>
        <div class="filters">
          ${group('Device', `<div class="devs">${['RCV', 'CTR', 'PED', 'SIG', 'UTL', 'XMT', 'COM'].map(box).join('')}<button class="grey-btn" data-act="none">None</button></div>`)}
          ${group('Filter Parameters', `<div>MM/DD/YYYY ${field('date', 0, filter.date[0], 'MM', 2)}/${field('date', 1, filter.date[1], 'DD', 2)}/${field('date', 2, filter.date[2], 'YYYY', 4)}</div>
            <div>HH:MM:SS ${field('time', 0, filter.time[0], 'HH', 2)}:${field('time', 1, filter.time[1], 'MM', 2)}:${field('time', 2, filter.time[2], 'SS', 2)}</div>
            <div>Search: <input data-f="search" value="${esc(filter.search)}" size="12"> <button class="steel-btn" data-act="filter">Filter</button> <button class="steel-btn" data-act="clear">Clear</button></div>`)}
        </div>
        <div class="legend"><b>Alarm Code Color:</b>${Object.values(LEVELS).map(([name, tone]) => `<span class="lamp-${tone}">${name}</span>`).join('')}</div>
        <div class="log"><table><thead><tr><th>RDA Date/Time</th><th>Device</th><th>Type</th><th>Code</th><th>Description</th></tr></thead><tbody>${list.map((a) => `<tr class="lamp-${alarmTone(a)}">
          <td>${usDate(a.time)} ${clock(a.time)}</td><td>${DEVICES[a.device] ?? ''}</td><td>${a.kind}</td><td>${a.code}</td><td>${a.cleared ? 'CLEARED: ' : ''}${esc(a.text)}</td></tr>`).join('')}</tbody></table>
          ${s.summary.length ? `<p class="note">Active alarm groups now: <b>${esc(s.summary.join(', '))}</b></p>` : ''}
          ${list.length ? '' : `<p class="note">${report.alarms.length ? 'No alarms match the filter.'
    : `The radar sends an alarm's wording only when it starts or clears. None received ${live ? `since ${clock(since)} UT` : 'in this volume'}.`}</p>`}
        </div>
        <p class="keyline">Type: E = Edge Detect, O = Occurrence, F = Filtered Occurrence</p>
        ${alarmHistory(extra?.history, live, filter)}`;
    },
  },
  control: {
    title: 'RDA Control',
    html(report) {
      const s = report.status;
      return `<div class="top">${closeButton()}<span class="lock" title="Read only">🔒</span></div>${table([
        row('State', s.state), row('Operability', s.operability), row('Control', s.control), row('Mode', s.mode),
        row('VCP chosen', s.vcpLocal ? 'At the radar (local)' : 'From the RPG (remote)'),
        row('AVSET', s.avset), row('Super resolution', s.superRes), row('Clutter decision', s.cmd ? 'Enabled' : 'Disabled'),
        ...(s.perfCheck ? [row('Performance check', s.perfCheck)] : []), row('RDA build', s.build),
      ])}`;
    },
  },
  performance: {
    title: 'RDA Performance Data',
    html(report, { fahrenheit }) {
      const { status: s, performance: p } = report;
      if (!p) return `<div class="top">${closeButton()}</div><p>No performance message in this data.</p>`;
      const temp = (c) => (Number.isFinite(c) && Math.abs(c) < 90
        ? `${(fahrenheit ? c * 1.8 + 32 : c).toFixed(1)} °${fahrenheit ? 'F' : 'C'}` : '—');
      const num = (v, unit, digits = 0) => (Number.isFinite(v) ? `${v.toFixed(digits)} ${unit}` : '—');
      return `<div class="top">${closeButton()}</div><h4>Transmitter and receiver</h4>${table([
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
  },
};

/** The window for `view`: its title, whether it is a pop-up, and its contents. */
export function render(report, view, info) {
  if (!report.status) return { title: 'RPG Control/Status', sub: true, main: '<p class="note">No status message in this data.</p>', msgs: '' };
  const v = VIEWS[view];
  return v
    ? { title: v.title, sub: true, main: `<div class="sub ${view}">${v.html(report, info)}</div>`, msgs: '' }
    : { title: 'RPG Control/Status', sub: false, main: drawing(report, info), msgs: messages(report, info) };
}

export class StatusPanel {
  /**
   * decode(bytes) -> decompressed records.
   * source() -> { site, live, id, bytes: async () } for what is on screen; `id`
   * and `bytes` are only used for archive data.
   */
  constructor({ el, body, decode, source, fahrenheit, profile, area }) {
    Object.assign(this, { el, body, decode, source, fahrenheit, profile, area });
    this.mdv = { level: null, field: 'T', rings: true, probe: null };
    this.grids = new Map(); // key -> {at, loading, data, error}
    this.model = null; // { key, at, loading, profile, error }
    this.units = 'kts';
    this.feed = null;
    this.file = null; // { id, report }
    this.timer = 0;
    this.busy = false;
    this.shown = { main: '', msgs: '' };
    this.filter = clearFilter();
    this.view = 'main';
    this.last = null; // { report, info } on screen
    this.sweep = new Sweep();
    this.frame = 0;
    this.segment = 0; // clutter map segment shown
    this.nm = true; // clutter region ranges in nautical miles
    this.zoom = { k: 1, x: 0, y: 0 };
    this.background = null; // { key, at, loading, field, error }: reflectivity behind the regions
    this.extra = null; // { key, at, data }
    body.addEventListener('click', (e) => {
      const canvas = e.target.closest('.mdv canvas');
      if (canvas && this.mdv.grid?.data) {
        const r = canvas.getBoundingClientRect();
        this.mdv.probe = probeAt(this.mdv.grid.data, this.mdv.field, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
        this._draw();
        return;
      }
      const picture = e.target.closest('.cre canvas');
      const map = picture && this.last?.report.clutter;
      if (map) {
        const r = picture.getBoundingClientRect();
        const place = tapPlace(picture, map, this.segment, this.zoom, (e.clientX - r.left) / r.width, (e.clientY - r.top) / r.height);
        this.zoom = { k: Math.min(16, this.zoom.k * 2), ...place };
        this._draw();
        return;
      }
      const act = e.target.closest('[data-act]')?.getAttribute('data-act');
      if (act) { this._filter(act); return; }
      const view = e.target.closest('[data-view]')?.getAttribute('data-view');
      if (!view) return;
      if (view === 'close') { this.onClose?.(); return; }
      this.view = view;
      this._draw();
      this.el.scrollTop = 0;
    });
    body.addEventListener('change', (e) => {
      const dev = e.target.getAttribute('data-dev');
      if (!dev) return;
      if (e.target.checked) this.filter.off.delete(dev); else this.filter.off.add(dev);
      this._draw();
    });
    body.addEventListener('keydown', (e) => { if (e.key === 'Enter' && e.target.hasAttribute('data-f')) this._filter('filter'); });
  }

  _filter(act) {
    const read = (name) => this.body.querySelector(`[data-f="${name}"]`)?.value ?? '';
    if (act.startsWith('seg')) this.segment = Number(act.slice(3));
    else if (act === 'kts' || act === 'ms') this.units = act;
    else if (act === 'ukm' || act === 'unm') this.nm = act === 'unm';
    else if (act === 'unzoom') this.zoom = { k: 1, x: 0, y: 0 };
    else if (act === 'rebg') this.background = null;
    else if (act === 'zoomhint') return;
    else if (act.startsWith('lv')) Object.assign(this.mdv, { level: Number(act.slice(2)), probe: null });
    else if (/^f(T|RH|SP)$/.test(act)) Object.assign(this.mdv, { field: act.slice(1), probe: null });
    else if (act.startsWith('grid')) this.mdv.rings = act === 'gridon';
    else if (act === 'clear') this.filter = clearFilter();
    else if (act === 'none') this.filter.off = new Set(Object.values(DEVICES));
    else {
      Object.assign(this.filter, { date: [0, 1, 2].map((i) => read(`date${i}`)), time: [0, 1, 2].map((i) => read(`time${i}`)), search: read('search') });
    }
    this.shown.main = ''; // the typed boxes are rebuilt even if the list is the same
    this._draw();
  }

  _draw() {
    if (!this.last) return;
    const { report, info } = this.last;
    const viewer = this.view === 'modeldata';
    const model = this.view.startsWith('env') || viewer ? this._profile(report, info) : null;
    if (viewer) this._grid(report, info, model);
    const background = this.view === 'clutter' && report.clutter ? this._background(report, info) : null;
    const out = render(report, this.view, { ...info, nm: this.nm, background, sweep: this.sweep.now, filter: this.filter, segment: this.segment, extra: this.extra?.data, model, units: this.units, mdv: this.mdv });
    let hci = this.body.querySelector('.hci');
    if (!hci) {
      this.body.innerHTML = `<div class="hci"><div class="main"></div>${apps()}<div class="msgs"></div></div>`;
      hci = this.body.querySelector('.hci');
      this.shown = { main: '', msgs: '' };
    }
    hci.classList.toggle('popup', out.sub);
    // only what changed is rebuilt, so typing in a filter box is left alone
    for (const part of ['main', 'msgs']) {
      if (out[part] !== this.shown[part]) hci.querySelector(`.${part}`).innerHTML = this.shown[part] = out[part];
    }
    this._title(out.title);
    const picture = this.view === 'clutter' && report.clutter && hci.querySelector('.cre canvas');
    if (picture) paintClutter(picture, report.clutter, { segment: this.segment, zoom: this.zoom, field: background?.field });
    const canvas = viewer && this.mdv.grid?.data && hci.querySelector('.mdv canvas');
    if (canvas) {
      paint(canvas, this.mdv.grid.data, this.mdv.field, this.mdv.rings);
      // the pressure scale is only known once its map has been coloured
      if (this.mdv.field === 'SP' && !this.mdv.scaled) { this.mdv.scaled = true; this._draw(); this.mdv.scaled = false; }
    }
  }

  /** The lowest tilt's reflectivity, read only while the clutter editor is open. */
  _background(report, { site, live }) {
    const time = report.radial?.time ?? report.status.time;
    const key = live ? site : `${site}@${time}`;
    const had = this.background?.key === key ? this.background : null;
    if (had && (had.loading || Date.now() - had.at < EXTRAS_MS)) return had;
    const entry = this.background = { key, at: Date.now(), loading: true, field: had?.field };
    const done = (got) => {
      Object.assign(entry, got, { loading: false, at: Date.now() });
      if (this.background === entry && this.open) this._draw();
    };
    Promise.resolve().then(() => readReflectivity(site, live ? Date.now() : time + 10 * 60000)).then(
      (field) => done({ field }), (e) => done({ error: e.message }),
    );
    return entry;
  }

  /** The viewer's fields for the level on show, read once each. */
  _grid(report, { site }, model) {
    const m = this.mdv;
    // it opens on the level nearest the ground, which the radar's profile gives
    if (m.level === null) {
      if (model.loading) { m.grid = { loading: true }; return; }
      m.level = model.profile ? groundLevel(model.profile.levels[0].p) : 1000;
    }
    const time = report.radial?.time ?? report.status.time;
    const key = `${site}@${Math.round(time / 3600000)}:${m.field === 'SP' ? 'sfc' : m.level}`;
    let entry = this.grids.get(key);
    if (!entry || (!entry.loading && !entry.data && Date.now() - entry.at >= RETRY_MS)) {
      entry = { at: Date.now(), loading: true };
      this.grids.set(key, entry);
      if (this.grids.size > 4) this.grids.delete(this.grids.keys().next().value);
      const done = (got) => {
        Object.assign(entry, got, { loading: false, at: Date.now() });
        if (this.open) this._draw();
      };
      Promise.resolve(this.area?.(site, time, HALF, wanted(m.field, m.level))).then(
        (data) => done({ data }), (e) => done({ error: `HRRR: ${e.message}` }),
      );
    }
    m.grid = entry;
  }

  /** The model's profile at the radar, read only once a window asks for it. */
  _profile(report, { site }) {
    const time = report.radial?.time ?? report.status.time;
    const key = `${site}@${Math.round(time / 3600000)}`;
    const had = this.model?.key === key ? this.model : null;
    if (had && (had.loading || had.profile || Date.now() - had.at < RETRY_MS)) return had;
    const entry = this.model = { key, at: Date.now(), loading: true };
    const done = (got) => {
      Object.assign(entry, got, { loading: false, at: Date.now() });
      if (this.model === entry && this.open) this._draw();
    };
    Promise.resolve(this.profile?.(site, time)).then(
      (profile) => done({ profile }), (e) => done({ error: `HRRR temperatures: ${e.message}` }),
    );
    return entry;
  }

  _title(title) {
    const h = this.el.querySelector('header h3');
    if (h && h.firstChild.textContent !== `${title} `) h.firstChild.textContent = `${title} `;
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
        const words = domeText(s.elev.toFixed(1), s.tag), dome = this.body.querySelector('.elev');
        if (dome.dataset.words !== words) dome.innerHTML = dome.dataset.words = words;
      }
      this.frame = requestAnimationFrame(tick);
    };
    this.frame = requestAnimationFrame(tick);
  }

  _report(report, info) {
    this.last = { report, info: { ...info, fahrenheit: this.fahrenheit() } };
    const { radial } = report;
    if (info.live && radial) this.sweep.set({ ...radial, tag: cutTag(report.vcp, radial.cut, report.last) });
    this._extras(report, info);
    this._draw();
    if (info.live) this._animate();
  }

  /** Notices and products are slower to change: read apart from the radar feed. */
  async _extras(report, { site, live }) {
    const time = report.status?.time;
    if (!time) return;
    const key = live ? site : `${site}@${time}`;
    const had = this.extra?.key === key ? this.extra : null;
    if (had && Date.now() - had.at < EXTRAS_MS) return;
    const entry = this.extra = { key, at: Date.now(), data: had?.data };
    entry.data = await readExtras(site, { live, time: time + 10 * 60000 });
    if (this.extra === entry && this.open) this._draw();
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

  /** A plain note in place of the window. */
  _show(html) {
    this.body.innerHTML = html;
    this.shown = { main: '', msgs: '' };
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
