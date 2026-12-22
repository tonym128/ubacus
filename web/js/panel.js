// The results panel.
import * as T from './time.js';
import * as W from './weather.js';
import * as Ch from './charts.js';
import { $, R, S, TAGS, coord, pin, pinTag, text } from './state.js';
import { writeUrl } from './url.js';
import { pinsChanged, selectPin } from './place.js';
import { dayInfo, pv, yearOf } from './time-control.js';
import { avg, compass, lossText, num } from './ui.js';

let refreshQ = false;
export function refresh() { if (!refreshQ) { refreshQ = true; requestAnimationFrame(() => { refreshQ = false; if (!R.exporting) render(); }); } }
export function renderPlace() {
  const p = pin(), tag = $('p-pin'), eye = $('o-eye');
  tag.hidden = !pinTag(); tag.textContent = pinTag(); tag.title = `Pin ${pinTag()}`; tag.style.background = Ch.C.pins[S.active];
  if (document.activeElement !== eye) eye.value = p.eye;
  text('p-name', p.name || p.near || 'Selected place');
  text('p-sub', coord(p));
  document.title = `${p.name || p.near || coord(p)} · Ubacus`;
}
function render() {
  const ready = R.engine.pin_ready(S.active);
  if (ready && !R.sky) { R.sky = R.engine.skyline(S.active); const p = pin(), e = R.engine.elevation(p.lat, p.lon); text('p-sub', `${coord(p)} · ${Math.round(e)} m`); }
  if (Number.isFinite(S.time)) R.day = dayInfo(S.active, S.time);
  if (!R.day) return;
  renderStrips(ready);
  if (S.tab === 'day') renderDay(ready);
  if (S.tab === 'year') renderYear();
  if (S.tab === 'cmp') renderCompare();
  if (S.tab === 'pv') renderSolar();
}
function renderStrips(ready) {
  const d = ready ? R.day : { ...R.day, windows: [] }, [a, b] = S.day, hours = [];
  for (let t = a; t < b; t += 36e5) { const h = T.parts(t, S.tz).h; if (h) hours.push({ t, h }); }
  let tw = R.engine.crossing(a, b, -6);
  tw = [tw[0], tw[1]];
  Ch.dayStrip($('c-day'), { start: a, end: b, info: d, tw, hours });
  const y = yearOf(S.active);
  Ch.yearStrip($('c-year'), y ? { v: y.map((q) => q.lit / 36e5), up: y.map((q) => q.up / 36e5) } : {});
}
function renderDay(ready) {
  const d = R.day, tz = S.tz, lost = Math.max(0, d.up - d.lit);
  const jump = (k, v) => document.querySelectorAll(`[data-jump=${k}]`).forEach((e) => { e.dataset.t = v; e.disabled = !Number.isFinite(v); if (k !== 'noon') e.textContent = v === null ? '–' : Number.isFinite(v) ? T.clock(v, tz) : 'never'; });
  jump('rise', d.rise); jump('set', d.set); jump('noon', d.noon);
  text('d-noon', `${T.clock(d.noon, tz)}, ${d.noonAlt.toFixed(0)}° high`);
  text('d-up', T.dur(d.up));
  text('d-gold', ready ? T.golden(d, S.day, R.engine.crossing(...S.day, 6), tz) : '–');
  text('d-moonup', ready ? T.moonUp(R.engine.pin_moon(S.active, ...S.day), S.day, tz) : '–');
  const m = T.parts(S.time, tz).m - 1, y = pv(S.active);
  text('d-cloud', `${Math.round(W.monthCloud(S.weather.data, m))}%${S.weather.measured ? '' : ' (estimate)'}`);
  const sun = ready ? W.sunny(d, S.forecast) : null;
  $('d-sunny').parentElement.hidden = sun === null;
  if (sun !== null) text('d-sunny', sun < 45e4 ? 'little or no sun' : `about ${T.dur(Math.min(d.lit, Math.round(sun / 9e5) * 9e5))} of ${T.dur(d.lit)}`);
  text('d-kwh', y ? `${y.month[m].toFixed(1)} kWh a day` : '–');
  if (!ready) {
    text('d-lit', '–'); text('d-say', 'Reading the terrain…'); text('d-l1', '–'); text('d-l2', '–'); text('d-lit2', '–'); text('d-lost', '–');
    jump('first', null); jump('last', null);
    const c = $('c-sky'); Ch.prep(c, 170);
    return;
  }
  jump('first', d.first); jump('last', d.last);
  text('d-l1', lossText(d.first - d.rise)); text('d-l2', lossText(d.set - d.last)); text('d-lit', d.lit > 0 ? T.dur(d.lit) : 'None'); text('d-lit2', T.dur(d.lit)); text('d-lost', lossText(lost));
  const pct = Math.round(lost / Math.max(d.up, 1) * 100), gaps = d.windows.length - 1;
  text('d-say', d.up === 0 ? 'The sun does not rise here today.'
    : d.lit === 0 ? `The sun is up for ${T.dur(d.up)}, but it never clears the mountains.`
      : lost < 6e4 ? 'Nothing stands in the way: you get the full day.'
        : `Terrain takes ${T.dur(lost)} of a ${T.dur(d.up)} day, or ${pct}%.${gaps > 0 ? ` The sun also slips behind a peak ${gaps === 1 ? 'once' : `${gaps} times`} along the way.` : ''}`);
  drawSky();
}
export function drawSky() {
  if (!R.sky || S.tab !== 'day') return;
  const n = R.engine.sky_now(S.time), st = S.starts, [jun, dec] = T.solstices(st), path = (a, b) => R.engine.sun_path(a, b, 288);
  const key = `${S.day[0]}|${R.yearKey}|${pin().lat}|${pin().lon}`;
  if (S.pathKey !== key) {
    S.pathKey = key;
    S.paths = [{ pts: path(st[jun], st[jun + 1]), label: 'June solstice' }, { pts: path(st[dec], st[dec + 1]), label: 'December solstice' }, { pts: path(...S.day), main: true }];
  }
  $('c-sky').hit = Ch.skyline($('c-sky'), { sky: R.sky, paths: S.paths, now: { az: n[0], alt: n[1], lit: n[2] }, south: pin().lat < 0 });
  const km = n[6] < 950 ? `${Math.round(n[6] / 10) * 10} m` : `${(n[6] / 1000).toFixed(1)} km`;
  text('d-now', n[2] ? 'Sun is on the pin' : n[1] > -0.3 ? `Sun is behind a ridge ${km} away` : n[1] > -6 ? 'Twilight' : 'Night');
  text('d-moon', `${Math.round(n[5] * 100)}% lit, ${n[4] > 0 ? `${n[4].toFixed(0)}° up` : 'below the horizon'}`);
}
function byMonth(y) { const o = Array.from({ length: 12 }, () => []); for (const d of y) o[T.parts(d.noon, S.tz).m - 1].push(d); return o; }
export function renderYear() {
  const y = yearOf(S.active);
  if (y && !R.carpetImg) { const c = document.createElement('canvas'); c.width = y.length; c.height = 288; R.carpetImg = { data: R.engine.carpet(S.active), w: y.length, c }; c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(R.carpetImg.data), y.length, 288), 0, 0); }
  const p = T.parts(S.time, S.tz);
  $('c-carpet').hit = Ch.carpet($('c-carpet'), { img: R.carpetImg?.c, days: S.starts.length - 1, day: T.dayOfYear(S.time, S.tz), minute: p.h * 60 + p.mi });
  $('b-report').disabled = !y;
  if (!y) { text('y-avg', '–'); text('y-say', ''); return; }
  const lit = avg(y, (d) => d.lit), up = avg(y, (d) => d.up), best = y.reduce((a, b) => (b.lit > a.lit ? b : a)), worst = y.reduce((a, b) => (b.lit < a.lit ? b : a)), none = y.filter((d) => d.lit < 6e4).length;
  const f = (d) => T.dateStr(d.noon, S.tz, { day: 'numeric', month: 'long' });
  text('y-avg', T.dur(lit));
  text('y-say', `Terrain takes ${Math.round((1 - lit / up) * 100)}% of the year's daylight. The best day is ${f(best)} with ${T.dur(best.lit)}. ${none ? `On ${none} days no direct sun reaches the pin at all.` : `The leanest is ${f(worst)} with ${T.dur(worst.lit)}.`}`);
  const mo = byMonth(y);
  S.mo = { got: mo.map((a) => avg(a, (d) => d.lit / 36e5)), lost: mo.map((a) => Math.max(0, avg(a, (d) => (d.up - d.lit) / 36e5))) };
  $('c-months').hit = Ch.months($('c-months'), { ...S.mo, unit: 'hours a day' });
}
function renderCompare() {
  const box = $('pins'), sig = S.pins.map((p) => `${p.lat},${p.lon}`).join('|');
  if (box.dataset.sig !== sig) {
    box.dataset.sig = sig;
    box.replaceChildren(...S.pins.map((p, i) => {
      const e = document.createElement('div');
      e.className = 'pin';
      e.innerHTML = `<header><button class="tag" style="background:${Ch.C.pins[i]}" aria-label="Show pin ${TAGS[i]}">${TAGS[i]}</button><input maxlength="60" aria-label="Name of pin ${TAGS[i]}"><button class="rm">Remove</button></header><dl><div><dt>This day</dt><dd>–</dd></div><div><dt>June 21</dt><dd>–</dd></div><div><dt>Dec 21</dt><dd>–</dd></div><div><dt>Average</dt><dd>–</dd></div></dl>`;
      const inp = e.querySelector('input');
      inp.value = p.name; inp.placeholder = p.near || coord(p);
      inp.onchange = () => { p.name = inp.value.trim(); renderPlace(); writeUrl(); };
      const b = e.querySelector('.rm');
      b.hidden = S.pins.length < 2;
      b.onclick = () => { S.pins.splice(i, 1); S.active = i === S.active ? 0 : S.active - (i < S.active); pinsChanged(); };
      e.onclick = (ev) => { if (ev.target !== inp && ev.target !== b) selectPin(i); };
      return e;
    }));
  }
  const many = S.pins.length > 1;
  $('cmp-pick').hidden = !many;
  S.pins.forEach((p, i) => {
    box.children[i].classList.toggle('on', many && i === S.active);
    const tag = box.children[i].querySelector('.tag');
    tag.disabled = !many; tag.setAttribute('aria-pressed', i === S.active);
    const dd = box.children[i].querySelectorAll('dd'), h = (v) => (Number.isFinite(v) ? T.dur(v) : '–'), y = yearOf(i);
    if (R.engine.pin_ready(i)) [S.time, ...T.solstices(S.starts).map((d) => S.starts[d] + 432e5)].forEach((t, k) => { dd[k].textContent = h(dayInfo(i, t).lit); });
    dd[3].textContent = y ? h(avg(y, (d) => d.lit)) : '…';
  });
  $('b-add').disabled = S.pins.length >= 4;
  const all = S.pins.map((_, i) => yearOf(i)), show = many && all.every(Boolean);
  $('cmp-chart').hidden = !show;
  if (show) {
    S.lines = all.map((y, i) => ({ color: Ch.C.pins[i], v: y.map((d) => d.lit / 36e5) }));
    $('c-lines').hit = Ch.lines($('c-lines'), { series: S.lines });
    $('cmp-key').replaceChildren(...S.pins.flatMap((p, i) => { const k = document.createElement('i'); k.style.background = Ch.C.pins[i]; return [k, `${TAGS[i]}  ${p.name || ''}`]; }));
  }
}
function renderSolar() {
  const tilt = num('s-tilt'), az = num('s-az'), best = pv(S.active);
  if (!best) return;
  const y = Number.isNaN(tilt) && Number.isNaN(az) ? best : pv(S.active, Number.isNaN(tilt) ? best.tilt : tilt, Number.isNaN(az) ? best.az : az);
  const a = avg(y.month, (v) => v), o = avg(y.open, (v) => v), lost = y.open.map((v, i) => Math.max(0, v - y.month[i])), w = y.month.indexOf(Math.min(...y.month));
  text('s-avg', a.toFixed(1));
  text('s-say', `Terrain costs ${Math.round((1 - a / o) * 100)}% of what open ground would give. ${y === best ? 'Best fixed angle' : 'Your angle'}: ${Math.round(y.tilt)}° tilt${y.tilt > 2 ? `, facing ${compass(y.az)} (${Math.round(y.az)}°)` : ''}.`);
  S.pv = { got: y.month, lost };
  $('c-pv').hit = Ch.months($('c-pv'), { ...S.pv, unit: 'kWh a day per kW', height: 150 });
  const use = num('s-use'), off = num('s-off'), psh = num('s-psh'), per = psh > 0 ? psh * 0.8 : y.month[w], full = T.MONTHS[w];
  const body = $('s-tiers');
  if (!(use > 0) || !(off > 0 && off <= 100)) { body.innerHTML = '<tr><td colspan="3">Enter your daily use and a share between 1 and 100%.</td></tr>'; return; }
  const need = use * off / 100;
  text('s-h', psh > 0 ? `A system for ${psh} peak sun hours` : `A system for ${new Date(Date.UTC(2000, w, 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' })}, the leanest month`);
  // Original Peakylight margins: 1.25, 1.5 and 2 times the load, with 2, 2.5 and 3.5 days stored.
  body.innerHTML = [['Lean', 'Covers average weather', 1.25, 2], ['Balanced', 'Rides out a dull spell', 1.5, 2.5], ['Resilient', 'Copes with a bad week', 2, 3.5]].map(([n, s, m, d]) => `<tr><th scope="row">${n}<small>${s}</small></th><td>${per > 0.05 ? `${(need * m / per).toFixed(1)} kW` : 'Not practical'}</td><td>${(need * d).toFixed(0)} kWh<small>${d} days</small></td></tr>`).join('');
  text('s-note', `Sized to supply ${need.toFixed(1)} kWh a day from ${per.toFixed(2)} kWh per kW${psh > 0 ? '' : ` in ${full}`}. ${S.weather.measured ? `Radiation from ERA5, ${S.weather.years}.` : S.weather.failed ? 'The weather service could not be reached, so this uses typical cloud for the latitude.' : 'Using typical cloud for the latitude until climate data arrives.'}`);
}
export function showTab(t) {
  S.tab = t;
  for (const k of ['day', 'year', 'cmp', 'pv']) { const on = k === t; $(`t-${k}`).setAttribute('aria-selected', on); $(`t-${k}`).tabIndex = on ? 0 : -1; $(`v-${k}`).hidden = !on; }
  refresh();
  writeUrl();
}
