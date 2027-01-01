// Decides when to ask the METAR service for data. The service limits how often one address may
// ask (HTTP 429), so however often the screen redraws, requests are spaced out and failures back off.
import { metarUrl, parseCsv } from './metar.js';

export const MIN_GAP = 5000; // between any two requests
export const REFRESH = 5 * 60000; // live data is asked for again after this
const RETRY = 60000, RETRY_MAX = 10 * 60000;
export const PER_REQUEST = 10; // the service refuses (422) more networks than this in one request
const BETWEEN = 1100; // and it does not like requests back to back
export const TIMEOUT = 30000; // a request that never answers must not block the ones after it

export class MetarFeed {
  constructor({ onChange = () => {}, request = (url) => fetch(url), now = () => Date.now(), timeout = TIMEOUT, between = BETWEEN } = {}) {
    Object.assign(this, { onChange, request, now, timeout, between });
    this.detail = ''; // what the last failure said
    this.obs = [];
    this.have = { nets: [], from: 0, to: 0, at: 0 };
    this.busy = false;
    this.error = null; // 'busy' (rate limited), 'unavailable', or null
    this.failures = 0;
    this.notBefore = 0;
  }

  /** Forget the wait after a failure: the user asked for another try. */
  retry() {
    this.failures = 0;
    this.notBefore = 0;
  }

  // the whole answer, or an error once `timeout` has passed
  async ask(url) {
    let timer;
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('no answer from the service')), this.timeout); });
    try {
      return await Promise.race([late, (async () => {
        const res = await this.request(url);
        if (!res.ok) throw Object.assign(new Error(`METAR service error ${res.status}`), { status: res.status });
        const text = await res.text();
        // a refusal can come as plain words with a good status: keep the start of them
        try { return parseCsv(text); } catch (e) { throw new Error(`${e.message}: “${text.trim().slice(0, 80)}”`); }
      })()]);
    } finally { clearTimeout(timer); }
  }

  // as many requests as the networks need, one after another
  async askAll(nets, from, to) {
    const out = [];
    for (let i = 0; i < nets.length; i += PER_REQUEST) {
      if (i) await new Promise((done) => setTimeout(done, this.between));
      for (const ob of await this.ask(metarUrl(nets.slice(i, i + PER_REQUEST), from, to))) out.push(ob);
    }
    return out;
  }

  covers({ nets, from, to }) {
    return nets.every((n) => this.have.nets.includes(n)) && from >= this.have.from && to <= this.have.to;
  }

  /**
   * need: {nets: states on screen, fetchNets: states to ask for, from, to (ms)}.
   * Returns how long to wait (ms) before calling again, or null if nothing is waiting.
   */
  async update(need, live) {
    if (this.busy || !need.nets.length) return null;
    const stale = live && this.now() - this.have.at >= REFRESH;
    if (this.covers(need) && !stale) { this.error = null; return null; }
    const wait = this.notBefore - this.now();
    if (wait > 0) return wait;

    const req = { nets: need.fetchNets ?? need.nets, from: need.from, to: need.to + 10 * 60000, at: this.now() };
    this.busy = true;
    this.onChange();
    let again = null;
    try {
      this.obs = await this.askAll(req.nets, req.from, req.to);
      this.have = req;
      this.error = null;
      this.detail = '';
      this.failures = 0;
      this.notBefore = this.now() + MIN_GAP;
    } catch (e) {
      // keep the plots already on screen
      // what was asked goes with it, so one screenshot tells what went wrong
      this.detail = `${e.message} (${req.nets.length} states, ${((req.to - req.from) / 3600000).toFixed(1)} h)`;
      this.error = e.status === 429 || e.status === 503 ? 'busy' : 'unavailable';
      again = Math.min(RETRY_MAX, RETRY * 2 ** this.failures++);
      this.notBefore = this.now() + again;
    }
    this.busy = false;
    this.onChange();
    return again;
  }
}
