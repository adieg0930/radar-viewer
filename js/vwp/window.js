// The VAD wind profile window: barbs by time (newest on the right) and height.
// Tap a barb for its numbers. The second tab is the hodograph and wind numbers
// for one of those times.
import { floating } from '../scan/window.js';
import { barb } from '../rpg/envdata.js';
import { buildProfile, analyze, LOW_ENOUGH } from './wind.js';
import { SurfaceWind } from './surface.js';
import { hodoSvg, statsHtml } from './hodo.js';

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
  constructor({ root, feed, context, surface = new SurfaceWind() }) {
    Object.assign(this, { root, feed, context, surface, data: null, picked: null, note: '', asked: '', busy: false, drawn: null,
      tab: 'barbs', at: null, one: null, wanted: '' });
    const $ = (id) => root.querySelector(`#${id}`);
    this.el = { title: $('vwpTitle'), hours: $('vwpHours'), top: $('vwpTop'), read: $('vwpRead'), body: $('vwpBody'), axis: $('vwpAxis'), plot: $('vwpPlot'),
      tabs: [$('vwpTabBarbs'), $('vwpTabHodo')], hodo: $('vwpHodo'), stamp: $('vwpStamp'), prev: $('vwpPrev'), next: $('vwpNext'),
      motion: $('vwpMotion'), sfc: $('vwpSfc'), chart: $('vwpChart'), stats: $('vwpStats'), legend: $('vwpLegend') };
    this.window = floating(root, root.querySelector('header'), $('vwpGrip'), 'vwpBox', 0.55);
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem('vwpView')) ?? {}; } catch { /* nothing saved */ }
    this.el.hours.value = saved.hours ?? '1';
    this.el.top.value = saved.top ?? '20';
    this.tab = saved.tab === 'hodo' ? 'hodo' : 'barbs';
    this.el.motion.value = saved.motion ?? 'right';
    this.el.sfc.checked = saved.sfc ?? true;
    const keep = () => {
      try {
        localStorage.setItem('vwpView', JSON.stringify({ hours: this.el.hours.value, top: this.el.top.value,
          tab: this.tab, motion: this.el.motion.value, sfc: this.el.sfc.checked }));
      } catch { /* not allowed */ }
    };
    this.el.hours.onchange = () => { keep(); this.follow(); };
    this.el.top.onchange = () => { keep(); this.paint(); };
    $('vwpClose').onclick = () => { root.hidden = true; };
    this.el.tabs.forEach((button, i) => {
      button.onclick = () => {
        this.tab = i ? 'hodo' : 'barbs';
        if (i && this.picked) this.at = this.picked.time; // the time tapped
        keep();
        this.paint();
      };
    });
    const step = (by) => {
      const times = this.data?.columns.map((c) => c.time) ?? [];
      const now = times.indexOf(this.one?.time);
      const to = Math.max(0, Math.min(times.length - 1, (now < 0 ? times.length - 1 : now) + by));
      this.at = to === times.length - 1 ? null : times[to]; // the newest is followed
      this.paint();
    };
    this.el.prev.onclick = () => step(-1);
    this.el.next.onclick = () => step(1);
    this.el.motion.onchange = () => { keep(); this.paint(); };
    this.el.sfc.onchange = () => { keep(); this.wanted = ''; this.paint(); };
    this.el.plot.addEventListener('click', (e) => this.tap(e));
    const resized = new ResizeObserver(() => { if (!root.hidden) this.paint(); });
    resized.observe(this.el.body);
    resized.observe(this.el.hodo);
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
    if (site !== this.site) { this.data = null; this.picked = null; this.at = null; this.one = null; this.wanted = ''; this.note = 'Reading the wind profile…'; }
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
    const hodo = this.tab === 'hodo';
    el.tabs.forEach((b, i) => b.setAttribute('aria-pressed', String(i === (hodo ? 1 : 0))));
    el.hodo.hidden = !hodo;
    for (const part of [el.body, el.read, el.legend, el.top]) part.hidden = hodo;
    if (hodo) { this.paintHodo(); return; }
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

  /** Reads the chosen time's full wind table and surface wind, then draws them. */
  async paintHodo() {
    const { el, data } = this;
    const column = data && (data.columns.find((c) => c.time === this.at) ?? data.columns.at(-1));
    if (!column) {
      el.stamp.textContent = '';
      el.chart.innerHTML = '';
      el.stats.innerHTML = `<p>${this.note.replace(/[<&]/g, ' ')}</p>`;
      return;
    }
    el.stamp.textContent = zulu(column.time);
    el.prev.disabled = column === data.columns[0];
    el.next.disabled = column === data.columns.at(-1);
    const wantSfc = el.sfc.checked;
    const site = this.site, info = this.context().info;
    const want = `${site} ${column.time} ${wantSfc} ${data.columns.length} ${Math.floor(Date.now() / 300000)}`;
    if (want !== this.wanted) {
      this.wanted = want;
      if (this.one?.time !== column.time) { el.chart.innerHTML = ''; el.stats.innerHTML = '<p>Reading…</p>'; }
      const one = { time: column.time, levels: column.levels, coarse: true, sfc: null, sfcNote: '' };
      try {
        const file = await this.feed.volume(site, column.time);
        if (file?.table.length) Object.assign(one, { levels: file.table, coarse: false });
      } catch { /* the barbs' own levels stand in */ }
      if (wantSfc) {
        try {
          one.sfc = info ? await this.surface.get(info, column.time) : null;
          if (!one.sfc) one.sfcNote = 'No METAR wind within 50 km of the radar for this time.';
        } catch (e) { one.sfcNote = `Surface wind unavailable: ${e.message}.`; this.wanted = ''; }
      }
      if (want !== this.wanted && this.wanted) return; // a newer choice is being read
      this.one = one;
    }
    this.drawHodo();
  }

  drawHodo() {
    const { el, one, data } = this;
    const showing = data && (data.columns.find((c) => c.time === this.at) ?? data.columns.at(-1));
    // nothing until the read for the time on the stamp has landed
    if (!one || !showing || one.time !== showing.time || this.tab !== 'hodo') return;
    const srv = this.context().srv;
    el.motion.options[2].textContent = `SRV setting ${srv.dir}° ${srv.kt} kt`;
    const motion = el.motion.value === 'srv' ? srv : el.motion.value;
    const profile = buildProfile(one.levels, data.alt, one.sfc);
    const a = analyze(profile, motion);
    // as big as fits above the fold, so the whole picture shows at once
    const size = Math.max(240, Math.min(el.hodo.clientWidth - 4, el.hodo.clientHeight - el.chart.offsetTop + el.hodo.offsetTop - 6, 520));
    el.chart.innerHTML = profile.points.length > 1 ? hodoSvg(profile, a, motion, size) : '';
    const measured = profile.points.slice(one.sfc ? 1 : 0);
    const feet = (m) => (Math.round(m / 0.3048 / 100) * 100).toLocaleString('en-US');
    const notes = [
      one.sfc ? `Surface: ${one.sfc.id} METAR ${zulu(one.sfc.time)}, ${Math.round(one.sfc.km)} km from the radar: `
        + `${one.sfc.kt ? `${String(one.sfc.dir).padStart(3, '0')}° ${one.sfc.kt} kt` : 'calm'}.`
        : `${one.sfcNote || 'Surface wind not used.'}${measured.length && measured[0].m <= LOW_ENOUGH
          ? ` Layers start at the lowest radar level, ${feet(measured[0].m)} ft up.` : ''}`,
      measured.length ? `Radar winds ${feet(measured[0].m)} to ${feet(measured.at(-1).m)} ft AGL (${measured.length} levels`
        + `${one.coarse ? ', 1,000 ft steps only: this time’s full table was not found' : ''}).` : 'The radar reported no winds this time.',
    ];
    el.stats.innerHTML = statsHtml(profile, a, notes);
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
