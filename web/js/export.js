// Stills, video, PDF, CSV and calendar. Video frames are rendered one by one and encoded with WebCodecs,
// so the result is exact and never depends on how fast this machine can play it back.
import { Mp4, Pdf } from '../wasm/ubacus.js';
import { pin, pinTag } from './state.js';
import { calendar } from './ics.js';
import { clock, dateStr, dur, MONTHS } from './time.js';

export function save(blob, name) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2e4);
}
const FONT = '"Barlow Semi Condensed",system-ui,sans-serif';

// A caption plate in the corner of an exported frame.
function plate(g, x, y, title, rows) {
  const w = 370, lh = 30, h = 60 + rows.length * lh;
  g.fillStyle = 'rgba(14,18,28,.78)'; g.beginPath(); g.roundRect(x, y, w, h, 8); g.fill();
  g.textAlign = 'left'; g.fillStyle = '#ffc861'; g.font = `600 25px ${FONT}`; g.fillText(title, x + 20, y + 38);
  rows.forEach(([a, b], i) => {
    const yy = y + 72 + i * lh;
    g.font = `400 21px ${FONT}`; g.fillStyle = '#b4b9cf'; g.textAlign = 'left'; g.fillText(a, x + 20, yy);
    g.font = `500 21px ${FONT}`; g.fillStyle = '#f2f0f8'; g.textAlign = 'right'; g.fillText(b, x + w - 20, yy);
  });
}
function credit(g, w, h, s) { g.font = `500 ${Math.round(h / 60)}px ${FONT}`; g.textAlign = 'right'; g.fillStyle = 'rgba(0,0,0,.6)'; g.fillText(s, w - 15, h - 13); g.fillStyle = 'rgba(255,255,255,.8)'; g.fillText(s, w - 16, h - 14); }

export class Exporter {
  // app: { engine, canvas, state, lost, resets, info(day), credit(), place(), resume() }
  constructor(app) { this.app = app; }

  async session(w, h, fn) {
    const { engine, canvas } = this.app;
    const resets = this.app.resets;
    // After a graphics reset the canvas is blank or out of date, even if it has since come back.
    this.check = () => { if (this.app.lost || this.app.resets !== resets) throw new Error('The graphics driver reset. Try again in a moment.'); };
    this.check();
    const cam = engine.camera(), t = this.app.state.time, size = [canvas.width, canvas.height];
    this.app.exporting = true;
    engine.set_option('clean', 1);
    engine.set_option('shift_x', 0); engine.set_option('shift_y', 0);
    engine.resize(w, h);
    try { const r = await fn(cam); this.check(); return r; } finally {
      engine.set_option('clean', 0);
      engine.resize(...size);
      this.app.shift();
      if (!cam[6]) engine.set_camera(cam[0], cam[1], cam[2], true);
      this.app.exporting = false;
      this.app.resume(t);
    }
  }
  compose(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return [c, c.getContext('2d')]; }

  async image() {
    const { engine, canvas, state } = this.app, [w, h] = [2560, 1440], tz = state.tz;
    const blob = await this.session(w, h, async () => {
      engine.snapshot(0, 0, w, h, state.time);
      const [c, g] = this.compose(w, h), d = this.app.info(state.time);
      g.drawImage(canvas, 0, 0);
      plate(g, 32, 32, this.app.place(), [['Date', dateStr(state.time, tz)], ['Time', clock(state.time, tz)], ['Sunrise', clock(d.rise, tz)], ['First sun here', clock(d.first, tz)], ['Last sun here', clock(d.last, tz)], ['Sunset', clock(d.set, tz)], ['Direct sun', dur(d.lit)]]);
      credit(g, w, h, this.app.credit());
      return new Promise((r) => c.toBlob(r, 'image/png'));
    });
    save(blob, `ubacus-${pin().lat.toFixed(3)}_${pin().lon.toFixed(3)}.png`);
  }

  async codec(w, h, fps) {
    if (!globalThis.VideoEncoder) throw new Error('This browser has no video encoder (WebCodecs). Chrome, Edge, Safari 16.4+ and desktop Firefox 130+ do.');
    for (const codec of ['avc1.640028', 'avc1.4d0028', 'avc1.42e028', 'vp09.00.40.08']) {
      const cfg = { codec, width: w, height: h, framerate: fps, bitrate: 14e6, ...(codec.startsWith('avc') ? { avc: { format: 'avc' } } : {}) };
      try { if ((await VideoEncoder.isConfigSupported(cfg)).supported) return cfg; } catch { /* try the next */ }
    }
    throw new Error('No supported video codec was found on this device.');
  }

  // kind: 'day' | 'year'; spin: camera circles once. `onProgress(0..1)` may return false to cancel.
  async video({ kind, seconds, spin }, onProgress) {
    const [w, h, fps] = [1920, 1080, 30], { engine, canvas, state } = this.app, tz = state.tz;
    const cfg = await this.codec(w, h, fps), avc = cfg.codec.startsWith('avc');
    const mux = new Mp4(w, h, fps, avc), total = Math.round(seconds * fps);
    let fail = null, done = false;
    const enc = new VideoEncoder({
      output: (chunk, meta) => {
        if (meta?.decoderConfig?.description && avc) mux.config(new Uint8Array(meta.decoderConfig.description.buffer ?? meta.decoderConfig.description));
        const b = new Uint8Array(chunk.byteLength);
        chunk.copyTo(b);
        mux.frame(b, chunk.type === 'key');
      },
      error: (e) => { fail = e; },
    });
    enc.configure(cfg);
    await this.session(w, h, async (cam) => {
      const [c, g] = this.compose(w, h), standing = !!cam[6];
      const day = this.app.info(state.time), year = kind === 'year' ? this.app.year() : null;
      const half = 36e5, a = day.always ? day.start : Math.min(day.rise, day.first || Infinity) - half, b = day.always ? day.start + 864e5 : Math.max(day.set, day.last || 0) + half;
      for (let f = 0; f < total; f++) {
        if (fail) throw fail;
        const k = f / Math.max(1, total - 1);
        if (spin && !standing) engine.set_camera(cam[0] + k * Math.PI * 2, cam[1], cam[2], true);
        engine.set_option('drift', f / fps * 4);
        if (kind === 'day') {
          const t = a + (b - a) * k;
          engine.snapshot(0, 0, w, h, t);
          g.drawImage(canvas, 0, 0);
          const s = engine.sky_now(t);
          plate(g, 28, 28, this.app.place(), [['Date', dateStr(t, tz)], ['Time', clock(t, tz)], ['Sun on the pin', s[2] ? 'Yes' : s[1] > -0.3 ? 'Behind the ridge' : 'Below the horizon'], ['Direct sun today', dur(day.lit)], ['Taken by terrain', dur(Math.max(0, day.up - day.lit))]]);
        } else {
          const x = k * (year.length - 1), i = Math.floor(x), fr = x - i, d = year[i], n = year[Math.min(i + 1, year.length - 1)];
          // Glide between days: interpolate the clock time, not the date.
          const at = (key) => { const p = Number.isFinite(d[key]) ? d[key] - d.start : d.noon - d.start, q = Number.isFinite(n[key]) ? n[key] - n.start : p; return d.start + p + (q - p) * fr; };
          const L = at('first') + 3e5, R = at('last') - 3e5, none = !(d.lit > 0);
          engine.set_day(d.start, d.start + 864e5);
          engine.snapshot(0, 0, w / 2, h, L);
          engine.snapshot(w / 2, 0, w / 2, h, R);
          g.drawImage(canvas, 0, 0);
          g.fillStyle = '#10141f'; g.fillRect(w / 2 - 2, 0, 4, h);
          const solar = this.app.yield1kw(d.start), lost = Math.max(0, d.up - d.lit);
          plate(g, 28, 28, 'First sun', [['Date', dateStr(d.noon, tz)], ['Sunrise', clock(d.rise, tz)], ['First sun here', none ? 'None today' : clock(d.first, tz)], ['Later by', none ? '–' : dur(Math.max(0, d.first - d.rise))], ['Direct sun', dur(d.lit)], ['Taken by terrain', dur(lost)]]);
          plate(g, w / 2 + 28, 28, 'Last sun', [['Place', this.app.place()], ['Last sun here', none ? 'None today' : clock(d.last, tz)], ['Sunset', clock(d.set, tz)], ['Earlier by', none ? '–' : dur(Math.max(0, d.set - d.last))], ['Average cloud', `${Math.round(this.app.cloud(d.noon))}%`], ['1 kW of panels', Number.isFinite(solar) ? `${solar.toFixed(1)} kWh` : '–']]);
        }
        this.check();
        credit(g, w, h, this.app.credit());
        const vf = new VideoFrame(c, { timestamp: Math.round(f * 1e6 / fps), duration: Math.round(1e6 / fps) });
        enc.encode(vf, { keyFrame: f % 60 === 0 });
        vf.close();
        if (onProgress((f + 1) / total) === false) { done = true; break; }
        while (enc.encodeQueueSize > 6) await new Promise((r) => setTimeout(r, 2));
        if (f % 2 === 0) await new Promise((r) => requestAnimationFrame(r));
      }
    }).catch((e) => { if (enc.state !== 'closed') enc.close(); mux.free(); throw e; });
    if (done) { enc.close(); mux.free(); return null; }
    await enc.flush();
    enc.close();
    if (fail) throw fail;
    const out = new Blob([mux.finish()], { type: 'video/mp4' });
    mux.free();
    save(out, `ubacus-${kind}.mp4`);
    return out;
  }

  csv(rows) {
    const tz = this.app.state.tz, head = ['Date', 'Sunrise', 'First sun here', 'Morning loss (min)', 'Sunset', 'Last sun here', 'Evening loss (min)', 'Day length (h)', 'Direct sun (h)', 'Lost to terrain (h)', 'Average cloud (%)', '1 kW solar (kWh/day)'];
    const n = (v, d = 2) => (Number.isFinite(v) ? v.toFixed(d) : '');
    const t = (v) => (Number.isFinite(v) ? clock(v, tz) : '');
    const body = rows.map((r) => [r.iso, t(r.rise), t(r.first), n((r.first - r.rise) / 6e4, 0), t(r.set), t(r.last), n((r.set - r.last) / 6e4, 0), n(r.up / 36e5), n(r.lit / 36e5), n((r.up - r.lit) / 36e5), n(r.cloud, 0), n(r.kwh)]);
    save(new Blob([[head, ...body].map((r) => r.join(',')).join('\n')], { type: 'text/csv' }), `ubacus-year${pinTag() && `-${pinTag()}`}.csv`);
  }

  // False when there is nothing to save: no direct sun all year.
  ics(days, every) {
    const s = calendar({ days, every, lat: pin().lat, lon: pin().lon, place: this.app.place(), tz: this.app.state.tz, now: Date.now() });
    if (s) save(new Blob([s], { type: 'text/calendar' }), `ubacus-calendar${pinTag() && `-${pinTag()}`}.ics`);
    return !!s;
  }

  async pdf(rows, carpet, onProgress) {
    const { engine, canvas, state } = this.app, tz = state.tz, p = new Pdf(), [iw, ih] = [1280, 720];
    const INK = 0x1b2030, MUTE = 0x666c82, GOLD = 0xb87a10, RULE = 0xd8dae4;
    const year = dateStr(state.time, tz, { year: 'numeric' }), name = this.app.place();
    const foot = (n) => { p.text(105, 288, `Ubacus · ${pin().lat.toFixed(4)}, ${pin().lon.toFixed(4)} · page ${n}`, 8, false, MUTE, 1); };
    p.page();
    p.text(15, 22, `Sunlight report, ${year}`, 22, true, INK, 0);
    p.text(15, 30, name, 12, false, MUTE, 0);
    const sum = rows.year;
    p.text(15, 42, `Average direct sun ${dur(sum.lit)} a day. Terrain takes ${dur(sum.lost)} (${Math.round(sum.lost / (sum.lit + sum.lost) * 100)}%).`, 11, false, INK, 0);
    const cols = [15, 62, 78, 94, 110, 126, 142, 160, 178, 195], heads = ['', 'Sunrise', 'First sun', 'Last sun', 'Sunset', 'Day', 'Sun', 'Lost', 'Cloud', '1 kW kWh'];
    heads.forEach((s, i) => p.text(cols[i], 54, s, 8.5, true, MUTE, i ? 2 : 0));
    p.rect(15, 56, 180, 0.3, RULE);
    const hm = (v) => { const m = Math.round(v / 6e4); return `${Math.floor(m / 60)}:${String(m % 60).padStart(2, '0')}`; };
    rows.list.forEach((r, i) => {
      const y = 62 + i * 6.4;
      if (i % 2) p.rect(13, y - 4.4, 184, 6.4, 0xf4f4f8);
      [r.label, clock(r.rise, tz), clock(r.first, tz), clock(r.last, tz), clock(r.set, tz), hm(r.up), hm(r.lit), hm(Math.max(0, r.up - r.lit)), `${Math.round(r.cloud)}%`, Number.isFinite(r.kwh) ? r.kwh.toFixed(1) : '–'].forEach((s, k) => p.text(cols[k], y, s, 9.5, k === 0 || k === 6, k === 6 ? GOLD : INK, k ? 2 : 0));
    });
    if (carpet) {
      p.text(15, 166, 'Every day of the year, midnight to midnight', 11, true, INK, 0);
      p.rgba(carpet.data, carpet.w, 288, 22, 171, 173, 92);
      [0, 6, 12, 18, 24].forEach((h) => p.text(20, 264 - h / 24 * 92, `${String(h).padStart(2, '0')}:00`, 7.5, false, MUTE, 2));
      MONTHS.forEach((m, i) => p.text(22 + (i + 0.5) / 12 * 173, 268, m, 8, false, MUTE, 1));
      [['Direct sun', 0xf7be54], ['Sun up, blocked by terrain', 0x74709e], ['Twilight', 0x343a62], ['Night', 0x0d1120]].forEach(([s, c], i) => { p.rect(22 + i * 46, 273, 4, 3, c); p.text(28 + i * 46, 275.6, s, 8.5, false, INK, 0); });
    }
    foot(1);
    const whole = await this.session(iw, ih, async () => {
      const shot = async (t) => {
        engine.snapshot(0, 0, iw, ih, t);
        const b = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.88));
        this.check();
        return new Uint8Array(await b.arrayBuffer());
      };
      for (const [i, r] of rows.list.entries()) {
        p.page();
        p.text(15, 20, r.label, 18, true, INK, 0);
        const L = [['Sunrise', clock(r.rise, tz)], ['First sun here', clock(r.first, tz)], ['Morning loss', dur(Math.max(0, r.first - r.rise))], ['Sunset', clock(r.set, tz)], ['Last sun here', clock(r.last, tz)], ['Evening loss', dur(Math.max(0, r.set - r.last))]];
        const R = [['Day length', dur(r.up)], ['Direct sun', dur(r.lit)], ['Lost to terrain', dur(Math.max(0, r.up - r.lit))], ['Average cloud', `${Math.round(r.cloud)}%`], ['1 kW of panels', Number.isFinite(r.kwh) ? `${r.kwh.toFixed(1)} kWh a day` : '–'], ['Noon sun', `${r.noonAlt.toFixed(0)}° high`]];
        [L, R].forEach((c, k) => c.forEach(([a, b], j) => { const x = 15 + k * 95, y = 31 + j * 7; p.text(x, y, a, 10.5, false, MUTE, 0); p.text(x + 85, y, b, 10.5, true, INK, 2); p.rect(x, y + 2, 85, 0.2, RULE); }));
        engine.set_day(r.start, r.start + 864e5);
        const none = !(r.lit > 0);
        for (const [k, t, s] of [[0, none ? r.noon : r.first + 3e5, none ? 'Midday: the sun stays behind the skyline' : 'First sun'], [1, none ? r.set : r.last - 3e5, none ? 'Sunset' : 'Last sun']]) {
          const y = 80 + k * 103;
          p.text(15, y, `${s}${none && k === 0 ? '' : `, ${clock(k ? (none ? r.set : r.last) : r.first, tz)}`}`, 11, true, GOLD, 0);
          if (Number.isFinite(t)) p.jpeg(await shot(t), iw, ih, 21, y + 2.5, 168, 94.5);
        }
        foot(i + 2);
        if (onProgress((i + 1) / rows.list.length) === false) return false;
      }
      return true;
    });
    if (!whole) { p.free(); return null; }
    const bytes = p.finish();
    p.free();
    save(new Blob([bytes], { type: 'application/pdf' }), `ubacus-report-${year}.pdf`);
    return bytes;
  }
}
