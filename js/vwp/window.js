// The VAD wind profile window: barbs by time (newest on the right) and height.
// Tap a barb for its numbers.
import { floating } from '../scan/window.js';
import { barb } from '../rpg/envdata.js';

export const RMS = ['0–4', '4–8', '8–12', '12–16', '16+'];
const COL = 34, AXIS = 30, EDGE = 30;

const zulu = (t) => `${new Date(t).toISOString().slice(11, 16)}Z`;
const feet = (ft) => Math.round(ft).toLocaleString('en-US');

/** The readout for one barb. */
export function describeBarb(time, level, alt) {
  const rms = level.rmsKt != null ? `${level.rmsKt} kt` : level.rms >= 1 && level.rms <= 5 ? `${RMS[level.rms - 1]} kt` : 'N/A';
  const agl = alt == null ? '' : ` (${feet(level.ft - alt)} AGL)`;
  return `${zulu(time)} · ${feet(level.ft)} ft MSL${agl} · ${String(level.dir).padStart(3, '0')}° at ${level.kt} kt · RMS ${rms}`;
}

/** The two drawings, sized for a plot of `room` {w, h} pixels. */
export function profileSvg(data, topKft, room, picked) {
  const height = Math.max(room.h, topKft * 13 + 44);
  const width = Math.max(room.w, data.columns.length * COL + EDGE);
  const base = 0, y = (kft) => height - 22 - (kft - base) / (topKft - base) * (height - 44);
  const step = topKft > 30 ? 5 : 2;
  const lines = Array.from({ length: Math.floor(topKft / step) + 1 }, (_, i) => i * step);
  const axis = lines.map((k) => `<text x="${AXIS - 4}" y="${(y(k) + 4).toFixed(1)}" class="end">${k}</text>`).join('');
  const grid = `<path d="${lines.map((k) => `M0 ${y(k).toFixed(1)}h${width}`).join('')}" class="grid"/>`;
  // columns sit against the right edge, where the newest belongs
  const x = (i) => width - EDGE - (data.columns.length - 1 - i) * COL + 8;
  const every = data.columns.length > 12 ? 2 : 1;
  const columns = data.columns.map((c, i) => {
    const shown = c.levels.filter((l) => l.ft <= topKft * 1000);
    const marks = shown.map((l) => {
      const on = picked && picked.time === c.time && picked.ft === l.ft;
      const at = y(l.ft / 1000);
      return `<g class="rms${l.rms}" data-c="${i}" data-ft="${l.ft}">${on ? `<circle cx="${x(i)}" cy="${at.toFixed(1)}" r="8" class="picked"/>` : ''}`
        + `${barb(x(i), at, l.dir, l.kt)}<circle cx="${x(i)}" cy="${at.toFixed(1)}" r="1.8" class="dot"/></g>`;
    }).join('');
    const label = (data.columns.length - 1 - i) % every ? '' : `<text x="${x(i)}" y="${height - 6}" class="mid">${zulu(c.time).slice(0, 5).replace(':', '')}</text>`;
    return marks + label;
  }).join('');
  return {
    height, width, x, y,
    axis: `<svg width="${AXIS}" height="${height}" class="vwpaxis"><text x="2" y="11">kft</text>${axis}</svg>`,
    plot: `<svg width="${width}" height="${height}" role="img" aria-label="Wind barbs by time and height">${grid}${columns}</svg>`,
  };
}

export class VwpWindow {
  constructor({ root, feed, context }) {
    Object.assign(this, { root, feed, context, data: null, picked: null, note: '', asked: '', busy: false, drawn: null });
    const $ = (id) => root.querySelector(`#${id}`);
    this.el = { title: $('vwpTitle'), hours: $('vwpHours'), top: $('vwpTop'), read: $('vwpRead'), body: $('vwpBody'), axis: $('vwpAxis'), plot: $('vwpPlot') };
    this.window = floating(root, root.querySelector('header'), $('vwpGrip'), 'vwpBox', 0.55);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('vwpView')) ?? {}; } catch { /* nothing saved */ }
    this.el.hours.value = saved.hours ?? '1';
    this.el.top.value = saved.top ?? '20';
    const keep = () => { try { localStorage.setItem('vwpView', JSON.stringify({ hours: this.el.hours.value, top: this.el.top.value })); } catch { /* not allowed */ } };
    this.el.hours.onchange = () => { keep(); this.follow(); };
    this.el.top.onchange = () => { keep(); this.paint(); };
    $('vwpClose').onclick = () => { root.hidden = true; };
    this.el.plot.addEventListener('click', (e) => this.tap(e));
    new ResizeObserver(() => { if (!root.hidden) this.paint(); }).observe(this.el.body);
    setInterval(() => { if (!root.hidden && !document.hidden) this.follow(); }, 15000);
  }

  open() {
    this.root.hidden = false;
    this.window.place();
    this.follow();
    this.paint();
  }

  /** Loads again when the radar, the time on screen or the span has changed. */
  async follow() {
    if (this.root.hidden) return;
    const { site, time, live } = this.context();
    const hours = Number(this.el.hours.value);
    const step = live ? 120000 : 60000;
    const want = `${site} ${hours} ${Math.floor(time / step)}`;
    if (want === this.asked || this.busy) return;
    if (site !== this.site) { this.data = null; this.picked = null; this.note = 'Reading the wind profile…'; }
    this.asked = want;
    this.site = site;
    this.busy = true;
    this.paint();
    try {
      const data = await this.feed.load(site, time, hours);
      this.data = data.columns.length ? data : null;
      this.note = data.columns.length ? '' : `No wind profile from ${site} in the ${hours} h before ${zulu(time)}.`;
    } catch (e) {
      // what is on screen stays, marked as not refreshed
      this.note = `Could not read the wind profile: ${e.message}`;
      this.asked = '';
    }
    this.busy = false;
    this.paint();
    if (this.asked) this.follow(); // the radar or time may have changed meanwhile
  }

  paint() {
    if (this.root.hidden) return;
    const { el, data } = this;
    el.title.textContent = `VWP · ${this.site ?? ''}`;
    if (!data) {
      el.axis.innerHTML = '';
      el.plot.innerHTML = `<p>${this.note.replace(/[<&]/g, ' ')}</p>`;
      el.read.textContent = '';
      this.drawn = null;
      return;
    }
    const room = { w: el.body.clientWidth - AXIS, h: el.body.clientHeight - 2 };
    // stay at the newest and lowest unless the view has been scrolled away from them
    const atEnd = !this.drawn || el.plot.scrollLeft + el.plot.clientWidth >= el.plot.scrollWidth - 4;
    const atFoot = !this.drawn || el.body.scrollTop + el.body.clientHeight >= el.body.scrollHeight - 4;
    this.drawn = profileSvg(data, Number(el.top.value), room, this.picked);
    el.axis.innerHTML = this.drawn.axis;
    el.plot.innerHTML = this.drawn.plot;
    if (atEnd) el.plot.scrollLeft = el.plot.scrollWidth;
    if (atFoot) el.body.scrollTop = el.body.scrollHeight;
    const column = this.picked && data.columns.find((c) => c.time === this.picked.time);
    const level = column?.levels.find((l) => l.ft === this.picked.ft);
    el.read.textContent = this.note || (level ? describeBarb(column.time, level, data.alt) : 'Tap a barb for its wind.');
  }

  // the barb nearest the finger, within a finger's width
  tap(e) {
    if (!this.data || !this.drawn) return;
    const box = this.el.plot.querySelector('svg').getBoundingClientRect();
    const px = e.clientX - box.left, py = e.clientY - box.top;
    let best = null, near = 22;
    this.data.columns.forEach((c, i) => {
      for (const l of c.levels) {
        const d = Math.hypot(this.drawn.x(i) - px, this.drawn.y(l.ft / 1000) - py);
        if (d < near) { near = d; best = { time: c.time, ft: l.ft }; }
      }
    });
    this.picked = best;
    this.paint();
  }
}
