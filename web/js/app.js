import init, { Engine } from '../wasm/ubacus.js';
import * as T from './time.js';
import { LAYERS, Pool, demUrl, trimCache } from './tiles.js';
import * as W from './weather.js';
import * as Ch from './charts.js';
import { FlatMap } from './map2d.js';
import { Exporter } from './export.js';

const $ = (id) => document.getElementById(id);
const canvas = $('gl');
const TAGS = 'ABCD';
const S = {
  pins: [{ lat: -37.755, lon: 145.697, eye: 2, name: '' }],
  active: 0, time: Date.now(), tz: 'UTC', tzAuto: true, zoom: 13, layer: 'satellite', names: false, tab: 'day',
  heat: null, play: null, weather: null, mode: 0,
};
let engine, pool, gen = 0, net = null, exporting = false, day = null, dayKey = '', sky = null, years = [], carpetImg = null, yearKey = '';
const app = {
  get engine() { return engine; }, canvas, state: S,
  get exporting() { return exporting; }, set exporting(v) { exporting = v; },
  info: (ms) => dayInfo(0, ms), year: (i) => yearOf(i), place: () => S.pins[0].name || coord(S.pins[0]), credit: () => ['Ubacus', LAYERS[S.layer].credit].filter(Boolean).join(' · '),
  cloud: (ms) => W.monthCloud(S.weather.data, T.parts(ms, S.tz).m - 1), yield1kw: (ms) => pv(0)?.month[T.parts(ms, S.tz).m - 1] ?? NaN,
  shift: () => shift(),
  resume: (t) => { S.time = NaN; dayKey = ''; setTime(t); },
};
const exporter = new Exporter(app);
const coord = (p) => `${Math.abs(p.lat).toFixed(4)}° ${p.lat < 0 ? 'S' : 'N'}, ${Math.abs(p.lon).toFixed(4)}° ${p.lon < 0 ? 'W' : 'E'}`;
const text = (id, s) => { const e = $(id); if (e.textContent !== s) e.textContent = s; };

// --- link in the address bar ------------------------------------------------------------------------------------
// Understands Peakylight links too: lat, lon, time, tz, layer and zoom mean the same thing.
function readUrl() {
  const q = new URLSearchParams(location.search), n = (k) => { const v = parseFloat(q.get(k)); return Number.isFinite(v) ? v : null; };
  const ok = (la, lo) => Math.abs(la) <= 84 && Math.abs(lo) <= 180;
  if (n('lat') !== null && n('lon') !== null && ok(n('lat'), n('lon'))) S.pins = [{ lat: n('lat'), lon: n('lon'), eye: n('h') ?? 2, name: (q.get('name') || '').slice(0, 120) }];
  for (const p of (q.get('pins') || '').split(';').filter(Boolean).slice(0, 3)) {
    const [la, lo, e, ...nm] = p.split(',');
    if (ok(+la, +lo) && la && lo) S.pins.push({ lat: +la, lon: +lo, eye: +e || 2, name: nm.join(',').slice(0, 120) });
  }
  if (n('time') !== null && Math.abs(n('time')) < 8e15) S.time = n('time');
  if (q.get('tz') && T.valid(q.get('tz'))) { S.tz = q.get('tz'); S.tzAuto = false; }
  if (LAYERS[q.get('layer')]) S.layer = q.get('layer');
  if (n('zoom') >= 12 && n('zoom') <= 15) S.zoom = Math.round(n('zoom'));
  return { time: n('time') !== null, tz: !S.tzAuto };
}
let urlT = 0;
function writeUrl() {
  clearTimeout(urlT);
  urlT = setTimeout(() => {
    const p = S.pins[0], q = new URLSearchParams({ lat: p.lat.toFixed(5), lon: p.lon.toFixed(5), time: Math.round(S.time), layer: S.layer, zoom: S.zoom });
    if (p.eye !== 2) q.set('h', p.eye);
    if (p.name) q.set('name', p.name);
    if (!S.tzAuto) q.set('tz', S.tz);
    if (S.pins.length > 1) q.set('pins', S.pins.slice(1).map((o) => [o.lat.toFixed(5), o.lon.toFixed(5), o.eye, o.name.replace(/;/g, ' ')].join(',')).join(';'));
    history.replaceState(null, '', `?${q}`);
  }, 400);
}

// --- messages ---------------------------------------------------------------------------------------------------
let toastT = 0;
function toast(s) { $('toast').textContent = s; $('toast').hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { $('toast').hidden = true; }, 5000); }
function progress(label, f) { $('load').hidden = f >= 1; $('load').firstElementChild.textContent = label; $('load').querySelector('b').style.transform = `scaleX(${f})`; }

// --- going places -----------------------------------------------------------------------------------------------
async function goTo(lat, lon, { name = '', keep = false, snap = true } = {}) {
  const my = ++gen;
  net?.abort();
  net = new AbortController();
  pool.cancel();
  const first = S.pins[0];
  if (!keep) S.pins = [{ lat, lon, eye: first.eye, name }, ...S.pins.slice(1)];
  resetResults();
  const lv = engine.set_anchor(lat, lon, S.zoom);
  // Comparison pins that are now off the map cannot be measured.
  const far = S.pins.filter((p) => !engine.covers(p.lat, p.lon));
  if (far.length) { S.pins = S.pins.filter((p) => !far.includes(p)); toast(`${far.length} comparison pin${far.length > 1 ? 's were' : ' was'} outside the new map and removed.`); }
  S.active = 0;
  pushPins();
  if (S.heat) engine.set_option('heat', 0);
  const cam = engine.camera();
  engine.look_at_pin(snap);
  engine.set_camera(snap ? (lat < 0 ? Math.PI - 0.5 : -0.5) : NaN, snap ? 0.5 : cam[1], { 12: 19000, 13: 11000, 14: 6500, 15: 3800 }[S.zoom] * (innerWidth < 820 ? 1.35 : 1), snap);
  loadImagery();
  renderPlace();
  writeUrl();
  locate(lat, lon, my);

  let got = 0, bad = 0;
  const total = 108;
  progress('Fetching terrain', 0);
  const level = (l) => Promise.all(Array.from({ length: 36 }, async (_, s) => {
    const z = lv[l * 3], x = lv[l * 3 + 1] + s % 6, y = lv[l * 3 + 2] + Math.floor(s / 6), n = 2 ** z;
    if (y < 0 || y >= n) { got++; return; }
    const wx = ((x % n) + n) % n, ring = Math.max(Math.abs(s % 6 - 2.5), Math.abs(Math.floor(s / 6) - 2.5));
    const m = await pool.load({ kind: 'dem', url: demUrl(z, wx, y), z, x: wx, y }, (2 - l) * 10 + ring);
    if (my !== gen || m.aborted) return;
    got++;
    if (m.h) engine.put_heights(l, s, m.h); else bad++;
    progress('Fetching terrain', got / total);
  }));
  const l2 = level(2), l1 = level(1), l0 = level(0);
  await l2; if (my !== gen) return; engine.fill_below(1);
  await l1; if (my !== gen) return; engine.fill_below(0); if (snap) engine.look_at_pin(false);
  await l0; if (my !== gen) return;
  engine.fill_below(1); engine.fill_below(0);
  while (engine.filling()) { await new Promise(requestAnimationFrame); if (my !== gen) return; }
  progress('', 1);
  if (bad > total * 0.6) { text('d-say', 'The elevation service could not be reached, so there is nothing to measure yet.'); toast('Could not load the terrain. Check your connection and try again.'); return; }
  if (bad) toast(`${bad} of ${total} terrain tiles did not load. Results near them use coarser data.`);
  engine.analyse();
  if (S.heat) startHeat();
  trimCache();
}

async function locate(lat, lon, my) {
  if (S.tzAuto) W.timezone(lat, lon, net.signal).then((tz) => { if (my === gen && T.valid(tz)) { applyZone(tz, S.hold); S.hold = false; } }).catch(() => {});
  S.weather = W.typical(lat, lon);
  applyClimate();
  W.climate(lat, lon, net.signal).then((c) => { if (my === gen) { S.weather = c; applyClimate(); } }).catch((e) => { if (e.name !== 'AbortError' && my === gen) { S.weather.failed = true; refresh(); } });
  if (!S.pins[0].name) {
    const p = S.pins[0];
    fetch(`https://photon.komoot.io/reverse?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&limit=1`, { signal: net.signal }).then((r) => r.json()).then((j) => {
      const q = j.features?.[0]?.properties;
      if (my !== gen || !q || p.name) return;
      p.near = [...new Set([q.city || q.town || q.village || q.district || q.county || q.name, q.state, q.country].filter(Boolean))].join(', ');
      renderPlace();
    }).catch(() => {});
  }
}
// A sensible opening hour: now if the sun is up there, otherwise mid-morning.
function applyZone(tz, hold = false) {
  const old = S.tz, p = T.parts(S.time, old);
  S.tz = tz;
  $('o-tz').value = tz;
  text('tz', tz.replace(/_/g, ' '));
  if (S.opening) {
    const i = engine.pin_day(0, T.dayStart(S.time, tz), T.dayEnd(S.time, tz));
    if (Number.isFinite(i[1]) && (S.time < i[1] + 9e5 || S.time > i[2] - 9e5)) S.time = i[1] + (i[3] - i[1]) * 0.45;
    S.opening = false;
  } else if (!hold && old !== tz) S.time = T.zoned(p.y, p.m, p.d, p.h, p.mi, tz); // keep the same time on the clock
  const t = S.time;
  S.time = NaN; dayKey = ''; yearKey = '';
  setTime(t);
}
function applyClimate() { engine.set_climate(S.weather.data); pvCache.clear(); applyCover(); refresh(); }
function applyCover() { if (S.weather && Number.isFinite(S.time)) engine.set_option('cover', W.monthCloud(S.weather.data, T.parts(S.time, S.tz).m - 1) / 100); }

function loadImagery() {
  const L = LAYERS[S.layer], my = gen, tag = (S.imgGen = (S.imgGen || 0) + 1);
  pool.cancel((j) => j.kind === 'img');
  const zooms = [...new Set(L.levels.map((d) => Math.min(L.max, S.zoom + d)))];
  const lv = engine.set_imagery(Uint32Array.from(zooms), L.gain);
  zooms.forEach((z, i) => {
    const n = 2 ** z;
    for (let s = 0; s < 36; s++) {
      const x = lv[i * 3 + 1] + s % 6, y = lv[i * 3 + 2] + Math.floor(s / 6);
      if (y < 0 || y >= n) continue;
      const wx = ((x % n) + n) % n, ring = Math.max(Math.abs(s % 6 - 2.5), Math.abs(Math.floor(s / 6) - 2.5));
      pool.load({ kind: 'img', url: L.url(z, wx, y), over: S.names && L.over ? L.over(z, wx, y) : null }, 5 + Math.abs(i - 2) * 8 + ring).then((m) => {
        if (m.bmp) { if (my === gen && tag === S.imgGen) engine.put_image(i, s, m.bmp); m.bmp.close(); }
      });
    }
  });
  text('credit', L.credit);
}

function pushPins() { engine.set_pins(Float64Array.from(S.pins.flatMap((p) => [p.lat, p.lon, p.eye])), S.active); }
function resetResults() { day = null; dayKey = ''; sky = null; years = []; carpetImg = null; pvCache.clear(); }
// Move or add a pin; only reload terrain when the spot is off the edge of what we have.
function movePin(lat, lon, name = '') {
  if (!engine.covers(lat, lon)) return goTo(lat, lon, { name });
  const p = S.pins[S.active];
  S.pins[S.active] = { lat, lon, eye: p.eye, name };
  pinsChanged();
}
function pinsChanged() {
  resetResults();
  pushPins();
  engine.analyse();
  renderPlace();
  writeUrl();
  refresh();
}
function addPin(lat, lon) {
  if (S.pins.length >= 4) return toast('Four pins is the most you can compare. Remove one first.');
  if (!engine.covers(lat, lon)) return toast('That spot is too close to the edge of the loaded map. Choose somewhere nearer the middle, or widen the area in Layers.');
  S.pins.push({ lat, lon, eye: 2, name: '' });
  pinsChanged();
  showTab('cmp');
}

// --- time -------------------------------------------------------------------------------------------------------
const KEYS = ['start', 'rise', 'set', 'noon', 'noonAlt', 'up', 'lit', 'first', 'last', 'always'];
const asDay = (a, o = 0) => Object.fromEntries(KEYS.map((k, i) => [k, a[o + i]]));
function dayInfo(i, ms) {
  const a = engine.pin_day(i, T.dayStart(ms, S.tz), T.dayEnd(ms, S.tz)), d = asDay(a);
  d.windows = Array.from({ length: a[10] }, (_, k) => [a[11 + k * 2], a[12 + k * 2]]);
  return d;
}
function yearOf(i) {
  if (!years[i] && engine.year_ready(i)) { const a = engine.pin_year(i); years[i] = Array.from({ length: a.length / 10 }, (_, k) => asDay(a, k * 10)); }
  return years[i] || null;
}
const pvCache = new Map();
function pv(i, tilt = NaN, az = NaN) {
  const k = `${i}|${tilt}|${az}|${T.parts(S.time, S.tz).y}`;
  if (!pvCache.has(k) && engine.pin_ready(i) && S.weather) {
    const y = T.parts(S.time, S.tz).y, a = engine.solar(i, Float64Array.from({ length: 12 }, (_, m) => T.zoned(y, m + 1, 15, 0, 0, S.tz)), tilt, az);
    pvCache.set(k, { tilt: a[0], az: a[1], month: Array.from(a.slice(2, 14)), open: Array.from(a.slice(14, 26)) });
  }
  return pvCache.get(k);
}

function setTime(ms, fromPlay = false) {
  if (!Number.isFinite(ms) || ms === S.time) return;
  const before = S.time;
  S.time = ms;
  engine.set_time(ms);
  const a = T.dayStart(ms, S.tz), key = `${a}${S.tz}`;
  if (key !== dayKey) {
    dayKey = key;
    S.day = [a, T.dayEnd(ms, S.tz)];
    engine.set_day(...S.day);
    const y = T.parts(ms, S.tz).y, yk = `${y}${S.tz}`;
    if (yk !== yearKey) { yearKey = yk; years = []; carpetImg = null; S.starts = T.yearStarts(y, S.tz); engine.set_year(S.starts); $('r-year').max = S.starts.length - 2; }
    if (!Number.isFinite(before) || T.parts(before, S.tz).m !== T.parts(ms, S.tz).m) applyCover();
    if (S.heat === 'day' && !fromPlay) queueHeat();
    refresh();
  }
  tick();
  if (!fromPlay) writeUrl();
}
// Same clock time on another day, through clock changes.
function setDay(i) { const p = T.parts(S.time, S.tz), q = T.parts(S.starts[i] + 432e5, S.tz); setTime(T.zoned(q.y, q.m, q.d, p.h, p.mi, S.tz)); }
const shiftDay = (n) => { const p = T.parts(S.time, S.tz); setTime(T.zoned(p.y, p.m, p.d + n, p.h, p.mi, S.tz)); };

// Cheap updates, every time the clock moves.
function tick() {
  const [a, b] = S.day, f = (S.time - a) / (b - a), doy = T.dayOfYear(S.time, S.tz), n = S.starts.length - 1;
  text('clock', T.clock(S.time, S.tz));
  const pos = (el, v) => { el.style.transform = `translateX(${v * el.parentElement.clientWidth}px)`; };
  pos($('h-day'), f); pos($('h-year'), (doy + 0.5) / n);
  if (document.activeElement !== $('r-day') || !S.drag) $('r-day').value = Math.round(f * 1440);
  $('r-day').setAttribute('aria-valuetext', T.clock(S.time, S.tz));
  $('r-year').value = doy;
  $('r-year').setAttribute('aria-valuetext', T.dateStr(S.time, S.tz));
  const d = T.iso(S.time, S.tz);
  if ($('date').value !== d && document.activeElement !== $('date')) $('date').value = d;
  S.chartDirty = true;
}

// --- results panel ----------------------------------------------------------------------------------------------
let refreshQ = false;
function refresh() { if (!refreshQ) { refreshQ = true; requestAnimationFrame(() => { refreshQ = false; if (!exporting) render(); }); } }
function renderPlace() {
  const p = S.pins[0];
  text('p-name', p.name || p.near || 'Selected place');
  text('p-sub', coord(p));
  document.title = `${p.name || p.near || coord(p)} · Ubacus`;
}
const lossText = (ms) => (!Number.isFinite(ms) ? '–' : ms < 45e3 ? 'none' : T.dur(ms));

function render() {
  const ready = engine.pin_ready(0);
  if (ready && !sky) { sky = engine.skyline(0); const e = engine.elevation(S.pins[0].lat, S.pins[0].lon); text('p-sub', `${coord(S.pins[0])} · ${Math.round(e)} m`); }
  if (Number.isFinite(S.time)) day = dayInfo(0, S.time);
  if (!day) return;
  renderStrips(ready);
  if (S.tab === 'day') renderDay(ready);
  if (S.tab === 'year') renderYear();
  if (S.tab === 'cmp') renderCompare();
  if (S.tab === 'pv') renderSolar();
}
function renderStrips(ready) {
  const d = ready ? day : { ...day, windows: [] }, [a, b] = S.day, hours = [];
  for (let t = a; t < b; t += 36e5) { const h = T.parts(t, S.tz).h; if (h) hours.push({ t, h }); }
  let tw = engine.crossing(a, b, -6);
  tw = [tw[0], tw[1]];
  Ch.dayStrip($('c-day'), { start: a, end: b, info: d, tw, hours });
  const y = yearOf(0);
  Ch.yearStrip($('c-year'), y ? { v: y.map((q) => q.lit / 36e5), up: y.map((q) => q.up / 36e5) } : {});
}
function renderDay(ready) {
  const d = day, tz = S.tz, lost = Math.max(0, d.up - d.lit);
  const jump = (k, v) => document.querySelectorAll(`[data-jump=${k}]`).forEach((e) => { e.dataset.t = v; e.disabled = !Number.isFinite(v); if (k !== 'noon') e.textContent = v === null ? '–' : Number.isFinite(v) ? T.clock(v, tz) : 'never'; });
  jump('rise', d.rise); jump('set', d.set); jump('noon', d.noon);
  text('d-noon', `${T.clock(d.noon, tz)}, ${d.noonAlt.toFixed(0)}° high`);
  text('d-up', T.dur(d.up));
  const g = engine.crossing(...S.day, 6);
  text('d-gold', [Number.isFinite(d.rise) && Number.isFinite(g[0]) ? `${T.clock(d.rise, tz)}–${T.clock(g[0], tz)}` : '', Number.isFinite(d.set) && Number.isFinite(g[1]) ? `${T.clock(g[1], tz)}–${T.clock(d.set, tz)}` : ''].filter(Boolean).join(' and ') || 'none today');
  const m = T.parts(S.time, tz).m - 1, y = pv(0);
  text('d-cloud', `${Math.round(W.monthCloud(S.weather.data, m))}%${S.weather.measured ? '' : ' (estimate)'}`);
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
function drawSky() {
  if (!sky || S.tab !== 'day') return;
  const n = engine.sky_now(S.time), st = S.starts, path = (a, b) => engine.sun_path(a, b, 288);
  const key = `${S.day[0]}|${yearKey}|${S.pins[0].lat}|${S.pins[0].lon}`;
  if (S.pathKey !== key) {
    S.pathKey = key;
    S.paths = [{ pts: path(st[171], st[172]), label: 'June solstice' }, { pts: path(st[354], st[355]), label: 'December solstice' }, { pts: path(...S.day), main: true }];
  }
  $('c-sky').hit = Ch.skyline($('c-sky'), { sky, paths: S.paths, now: { az: n[0], alt: n[1], lit: n[2] }, south: S.pins[0].lat < 0 });
  const km = n[6] < 950 ? `${Math.round(n[6] / 10) * 10} m` : `${(n[6] / 1000).toFixed(1)} km`;
  text('d-now', n[2] ? 'Sun is on the pin' : n[1] > -0.3 ? `Sun is behind a ridge ${km} away` : n[1] > -6 ? 'Twilight' : 'Night');
  text('d-moon', `${Math.round(n[5] * 100)}% lit, ${n[4] > 0 ? `${n[4].toFixed(0)}° up` : 'below the horizon'}`);
}
const avg = (a, f) => a.reduce((s, x) => s + f(x), 0) / a.length;
function byMonth(y) { const o = Array.from({ length: 12 }, () => []); for (const d of y) o[T.parts(d.noon, S.tz).m - 1].push(d); return o; }
function renderYear() {
  const y = yearOf(0);
  if (y && !carpetImg) { const c = document.createElement('canvas'); c.width = y.length; c.height = 288; carpetImg = { data: engine.carpet(0), w: y.length, c }; c.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(carpetImg.data), y.length, 288), 0, 0); }
  const p = T.parts(S.time, S.tz);
  $('c-carpet').hit = Ch.carpet($('c-carpet'), { img: carpetImg?.c, days: S.starts.length - 1, day: T.dayOfYear(S.time, S.tz), minute: p.h * 60 + p.mi });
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
      e.innerHTML = `<header><b style="background:${Ch.C.pins[i]}">${TAGS[i]}</b><input maxlength="60" aria-label="Name of pin ${TAGS[i]}"><button>Remove</button></header><dl><div><dt>This day</dt><dd>–</dd></div><div><dt>June 21</dt><dd>–</dd></div><div><dt>Dec 21</dt><dd>–</dd></div><div><dt>Average</dt><dd>–</dd></div></dl>`;
      const inp = e.querySelector('input');
      inp.value = p.name; inp.placeholder = p.near || coord(p);
      inp.onchange = () => { p.name = inp.value.trim(); renderPlace(); writeUrl(); };
      const b = e.querySelector('button');
      b.hidden = S.pins.length < 2;
      b.onclick = () => { S.pins.splice(i, 1); S.active = 0; pinsChanged(); };
      return e;
    }));
  }
  S.pins.forEach((p, i) => {
    const dd = box.children[i].querySelectorAll('dd'), h = (v) => (Number.isFinite(v) ? T.dur(v) : '–'), y = yearOf(i);
    if (engine.pin_ready(i)) [S.time, S.starts[171] + 432e5, S.starts[354] + 432e5].forEach((t, k) => { dd[k].textContent = h(dayInfo(i, t).lit); });
    dd[3].textContent = y ? h(avg(y, (d) => d.lit)) : '…';
  });
  $('b-add').disabled = S.pins.length >= 4;
  const all = S.pins.map((_, i) => yearOf(i)), show = S.pins.length > 1 && all.every(Boolean);
  $('cmp-chart').hidden = !show;
  if (show) {
    S.lines = all.map((y, i) => ({ color: Ch.C.pins[i], v: y.map((d) => d.lit / 36e5) }));
    $('c-lines').hit = Ch.lines($('c-lines'), { series: S.lines });
    $('cmp-key').replaceChildren(...S.pins.flatMap((p, i) => { const k = document.createElement('i'); k.style.background = Ch.C.pins[i]; return [k, `${TAGS[i]}  ${p.name || ''}`]; }));
  }
}
const num = (id) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : NaN; };
const compass = (a) => ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'][Math.round(a / 45) % 8];
function renderSolar() {
  const tilt = num('s-tilt'), az = num('s-az'), best = pv(0);
  if (!best) return;
  const y = Number.isNaN(tilt) && Number.isNaN(az) ? best : pv(0, Number.isNaN(tilt) ? best.tilt : tilt, Number.isNaN(az) ? best.az : az);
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
function showTab(t) {
  S.tab = t;
  for (const k of ['day', 'year', 'cmp', 'pv']) { const on = k === t; $(`t-${k}`).setAttribute('aria-selected', on); $(`t-${k}`).tabIndex = on ? 0 : -1; $(`v-${k}`).hidden = !on; }
  refresh();
}

// --- sunlight map -----------------------------------------------------------------------------------------------
const HEATS = { day: 'This day', year: 'Year', jun: 'June 21', dec: 'Dec 21' };
let heatT = 0;
function queueHeat() { clearTimeout(heatT); heatT = setTimeout(() => S.heat && startHeat(), 250); }
function startHeat() {
  const st = S.starts, k = S.heat, mid = (i) => st[Math.min(i, st.length - 2)];
  const days = k === 'year' ? Array.from({ length: 12 }, (_, m) => mid(Math.round(m * 30.44 + 15))) : [k === 'day' ? S.day[0] : mid(k === 'jun' ? 171 : 354)];
  const longest = Math.max(...days.map((d) => engine.pin_day(0, d, d + 864e5)[5])) / 36e5, mean = days.reduce((s, d) => s + engine.pin_day(0, d, d + 864e5)[5], 0) / days.length / 36e5;
  S.heatMax = Math.max(1, Math.ceil(k === 'year' ? mean : longest));
  engine.start_heat(Float64Array.from(days), k === 'year' ? 20 : 10, S.heatMax);
  engine.set_option('heat', 0.92);
  heatScale();
}
function heatScale() { text('heat-mid', `${+(S.heatMax / 2).toFixed(1)} h`); text('heat-max', `${S.heatMax} h${S.heat === 'year' ? ' a day' : ''} or more`); }
function setHeat(k) {
  S.heat = k;
  $('b-heat').setAttribute('aria-pressed', !!k);
  $('legend').hidden = !k;
  for (const b of $('heat-kind').children) b.setAttribute('aria-pressed', b.dataset.k === k);
  if (k) startHeat(); else { engine.set_option('heat', 0); engine.stop_heat(); }
}

// --- search -----------------------------------------------------------------------------------------------------
let hits = [], sel = -1, qT = 0, qNet = null;
function parseCoord(s) {
  const m = s.trim().match(/^(-?\d+(?:\.\d+)?)\s*°?\s*([NSns])?[\s,;/]+(-?\d+(?:\.\d+)?)\s*°?\s*([EWew])?$/);
  if (!m) return null;
  const la = +m[1] * (/s/i.test(m[2] || '') ? -1 : 1), lo = +m[3] * (/w/i.test(m[4] || '') ? -1 : 1);
  return Math.abs(la) <= 84 && Math.abs(lo) <= 180 ? [la, lo] : null;
}
function showHits() {
  const ul = $('hits');
  ul.hidden = !hits.length;
  $('q').setAttribute('aria-expanded', !!hits.length);
  ul.replaceChildren(...hits.map((h, i) => { const li = document.createElement('li'); li.role = 'option'; li.id = `hit${i}`; li.setAttribute('aria-selected', i === sel); li.textContent = h.name; if (h.sub) { const s = document.createElement('small'); s.textContent = h.sub; li.append(s); } li.onpointerdown = (e) => { e.preventDefault(); pickHit(i); }; return li; }));
  if (sel >= 0) $('q').setAttribute('aria-activedescendant', `hit${sel}`); else $('q').removeAttribute('aria-activedescendant');
}
function pickHit(i) { const h = hits[i]; if (!h) return; hits = []; sel = -1; showHits(); $('q').value = ''; $('q').blur(); goTo(h.lat, h.lon, { name: h.go ? '' : h.name }); }
async function search(q) {
  const c = parseCoord(q);
  if (c) { hits = [{ name: `Go to ${coord({ lat: c[0], lon: c[1] })}`, lat: c[0], lon: c[1], go: true }]; sel = 0; return showHits(); }
  if (q.trim().length < 3) { hits = []; return showHits(); }
  qNet?.abort(); qNet = new AbortController();
  try {
    const r = await fetch(`https://photon.komoot.io/api/?limit=6&q=${encodeURIComponent(q.trim())}`, { signal: qNet.signal });
    if (!r.ok) throw new Error(r.status);
    hits = (await r.json()).features.map((f) => { const p = f.properties, [lon, lat] = f.geometry.coordinates, name = p.name || [p.housenumber, p.street].filter(Boolean).join(' '); return { name, lat, lon, sub: [...new Set([p.name && p.street, p.city, p.county, p.state, p.country].filter((v) => v && v !== name))].join(', ') }; }).filter((h) => h.name && Math.abs(h.lat) <= 84);
    if (!hits.length) toast(`Nothing found for “${q.trim()}”.`);
    sel = hits.length ? 0 : -1;
    showHits();
  } catch (e) { if (e.name !== 'AbortError') toast('Search is unavailable right now. You can paste coordinates or use the map.'); }
}

// --- reports ----------------------------------------------------------------------------------------------------
function reportRows() {
  const y = yearOf(0), kw = pv(0), yr = T.parts(S.time, S.tz).y;
  if (!y) return null;
  const row = (i, label) => { const d = y[i], m = T.parts(d.noon, S.tz).m - 1; return { ...d, label, i, iso: T.iso(d.noon, S.tz), cloud: W.monthCloud(S.weather.data, m), kwh: kw?.month[m] ?? NaN }; };
  const north = S.pins[0].lat >= 0, list = [row(171, `${north ? 'Longest' : 'Shortest'} day, 21 Jun`), row(354, `${north ? 'Shortest' : 'Longest'} day, 21 Dec`)];
  for (let m = 0; m < 12; m++) list.push(row(T.dayOfYear(T.zoned(yr, m + 1, 1, 12, 0, S.tz), S.tz), `1 ${new Date(Date.UTC(2000, m, 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' })}`));
  const lit = avg(y, (d) => d.lit);
  return { list, all: () => y.map((_, i) => row(i, '')), year: { lit, lost: avg(y, (d) => d.up) - lit } };
}
function openReport() {
  const r = reportRows();
  if (!r) return;
  const tz = S.tz, t = (v) => (Number.isFinite(v) ? `<button data-t="${v}">${T.clock(v, tz)}</button>` : '–');
  text('r-title', `Sunlight report, ${T.parts(S.time, tz).y}`);
  $('r-table').innerHTML = `<thead><tr>${['Date', 'Sunrise', 'First sun', 'Lost', 'Last sun', 'Sunset', 'Lost', 'Day', 'Direct sun', 'Total lost', 'Cloud', '1 kW solar'].map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${r.list.map((d, i) => `<tr class="${i < 2 ? 'mark' : ''}"><td>${d.label}</td><td>${t(d.rise)}</td><td class="here">${t(d.first)}</td><td>${lossText(d.first - d.rise)}</td><td class="here">${t(d.last)}</td><td>${t(d.set)}</td><td>${lossText(d.set - d.last)}</td><td>${T.dur(d.up)}</td><td class="here">${T.dur(d.lit)}</td><td>${lossText(d.up - d.lit)}</td><td>${Math.round(d.cloud)}%</td><td>${Number.isFinite(d.kwh) ? d.kwh.toFixed(1) : '–'} kWh</td></tr>`).join('')}</tbody>`;
  $('dlg-report').showModal();
}
let stop = false;
async function runExport(label, fn) {
  if (exporting) return;
  if (!engine.pin_ready(0) || !yearOf(0)) return toast('Still measuring this place. Try again in a moment.');
  play(null);
  stop = false;
  if (!$('dlg-export').open) $('dlg-export').showModal();
  const bar = $('x-prog').querySelector('progress');
  $('x-prog').hidden = false; bar.value = 0;
  try {
    const r = await fn((f) => { bar.value = f; return !stop; });
    if (!stop && r !== null) toast(`${label} saved to your downloads.`);
  } catch (e) { console.error(e); toast(`${label} failed. ${e.message || e}`); }
  $('x-prog').hidden = true;
}
const makePdf = () => runExport('Report', (p) => exporter.pdf(reportRows(), (renderYear(), carpetImg), p));
const makeCsv = () => { const r = reportRows(); if (r) exporter.csv(r.all()); else toast('Still measuring this place. Try again in a moment.'); };

// --- playback ---------------------------------------------------------------------------------------------------
function play(k) {
  S.play = k;
  for (const [id, m] of [['p-day', 'day'], ['p-year', 'year']]) { $(id).setAttribute('aria-pressed', k === m); $(id).querySelector('use').setAttribute('href', k === m ? '#i-pause' : '#i-play'); }
  if (!k) writeUrl();
}
function advance(dt) {
  if (S.play === 'day') {
    const [a, b] = S.day, lo = day && !day.always && Number.isFinite(day.rise) ? Math.max(a, day.rise - 27e5) : a, hi = day && !day.always && Number.isFinite(day.set) && day.set > day.rise ? Math.min(b - 1, day.set + 27e5) : b - 1;
    let t = S.time + dt * (hi - lo) / 16;
    if (t > hi || t < lo) t = lo;
    setTime(t, true);
  } else if (S.play === 'year') {
    S.yearPos = (S.yearPos ?? 0) + dt * 18;
    const n = Math.floor(S.yearPos);
    if (n > 0) { S.yearPos -= n; const i = (T.dayOfYear(S.time, S.tz) + n) % (S.starts.length - 1), p = T.parts(S.time, S.tz), q = T.parts(S.starts[i] + 432e5, S.tz); setTime(T.zoned(q.y, q.m, q.d, p.h, p.mi, S.tz), true); }
  }
}

// --- main loop --------------------------------------------------------------------------------------------------
let last = 0;
const pool2 = [];
function labels() {
  const a = engine.labels(innerWidth / innerHeight), box = $('labels'), n = a.length / 4;
  while (pool2.length < n) { const b = document.createElement('b'); box.append(b); pool2.push(b); }
  for (let i = 0; i < pool2.length; i++) {
    const b = pool2[i];
    if (i >= n) { if (!b.hidden) b.hidden = true; continue; }
    const [k, j, x, y] = a.subarray(i * 4, i * 4 + 4);
    const s = k === 0 ? (S.pins.length > 1 ? (S.pins[j].name || TAGS[j]) : '') : k === 1 ? `${String(S.day && T.parts(S.day[0] + j * 36e5, S.tz).h).padStart(2, '0')}` : 'NESW'[j];
    if (b.textContent !== s) b.textContent = s;
    b.className = `k${k}`;
    b.hidden = false;
    b.style.transform = `translate(${x * innerWidth}px,${y * innerHeight}px) translate(-50%,${k === 2 ? '-50%' : '-155%'})`;
  }
}
function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - last) / 1000, 0.25);
  last = now;
  if (exporting || document.hidden) return;
  if (S.play) advance(dt);
  let f;
  try { f = engine.frame(dt); } catch (e) { console.error(e); return; }
  if (f & 2) refresh();
  if (f & 4) refresh();
  if (f & 8) { S.heatMax = Math.max(1, Math.ceil(engine.heat_top() * 2) / 2); engine.set_option('heat_max', S.heatMax); heatScale(); }
  if (f & 1) {
    labels();
    $('needle').style.transform = `rotate(${-engine.camera()[5]}rad)`;
    if (f & 16) $('spot').hidden = true;
  }
  if (S.chartDirty) { S.chartDirty = false; if (S.tab === 'day') drawSky(); else if (S.tab === 'year') renderYear(); }
}
function resize() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  if (exporting) return;
  engine.resize(Math.round(innerWidth * dpr), Math.round(innerHeight * dpr));
  shift();
  refresh();
  if (S.day) tick();
}
function shift() {
  const wide = innerWidth > 820;
  engine.set_option('shift_x', wide ? 392 / innerWidth * 0.8 : 0);
  engine.set_option('shift_y', wide ? 130 / innerHeight * 0.6 : 0.2);
}

// --- input ------------------------------------------------------------------------------------------------------
function wire() {
  const ptr = new Map();
  let moved = 0, pinch = null, hover = 0;
  const uv = (e) => [e.clientX / innerWidth, e.clientY / innerHeight];
  canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.button === 1 || e.shiftKey || e.ctrlKey }); if (ptr.size === 1) moved = 0; pinch = null; $('spot').hidden = true; $('pop-layers').hidden = true; $('b-layers').setAttribute('aria-expanded', false); });
  canvas.addEventListener('pointermove', (e) => {
    const p = ptr.get(e.pointerId);
    if (!p) {
      if (S.heat && e.pointerType === 'mouse' && e.timeStamp - hover > 40) {
        hover = e.timeStamp;
        const q = engine.pick(...uv(e)), h = q.length ? engine.heat_at(q[0], q[1]) : NaN;
        if (Number.isFinite(h)) tip(`${h.toFixed(1)} h of sun\n${Math.round(q[2])} m`, e.clientX, e.clientY); else $('tip').hidden = true;
      }
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    if (ptr.size === 1) { if (p.pan) engine.pan(dx / innerHeight, dy / innerHeight); else engine.orbit(dx / innerHeight, dy / innerHeight); } else if (ptr.size === 2) {
      const [a, b] = [...ptr.values()], c = { d: Math.hypot(a.x - b.x, a.y - b.y), t: Math.atan2(b.y - a.y, b.x - a.x), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (pinch) {
        engine.zoom(Math.max(0.5, Math.min(2, pinch.d / Math.max(c.d, 1))), c.x / innerWidth, c.y / innerHeight);
        let r = c.t - pinch.t; if (r > Math.PI) r -= 2 * Math.PI; if (r < -Math.PI) r += 2 * Math.PI;
        engine.orbit(-r / 3.2, 0);
        engine.pan((c.x - pinch.x) / innerHeight, (c.y - pinch.y) / innerHeight);
      }
      pinch = c;
    }
  });
  const up = (e) => {
    const had = ptr.delete(e.pointerId);
    pinch = null;
    if (!had || ptr.size || moved > 6 || e.type !== 'pointerup' || e.button > 0) return;
    const q = engine.pick(...uv(e));
    if (!q.length) return;
    if (S.mode) { const m = S.mode; placing(0); if (m === 'add') addPin(q[0], q[1]); else movePin(q[0], q[1]); return; }
    const s = $('spot'), h = engine.heat_at(q[0], q[1]);
    s.firstElementChild.textContent = `${coord({ lat: q[0], lon: q[1] })}\n${Math.round(q[2])} m${Number.isFinite(h) ? ` · ${h.toFixed(1)} h of sun` : ''}`;
    s.hidden = false;
    s.style.left = `${Math.min(e.clientX + 12, innerWidth - 205)}px`; s.style.top = `${Math.min(e.clientY + 12, innerHeight - 170)}px`;
    s.onclick = (ev) => { const d = ev.target.dataset.do; if (!d) return; s.hidden = true; if (d === 'add') addPin(q[0], q[1]); else { S.active = 0; movePin(q[0], q[1]); } };
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { $('tip').hidden = true; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); engine.zoom(Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * (e.deltaMode ? 0.04 : 0.0013) * (e.ctrlKey ? 5 : 1)))), ...uv(e)); $('spot').hidden = true; }, { passive: false });
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); toast('The graphics driver reset. Reload the page to continue.'); });
  addEventListener('keydown', (e) => {
    if (e.target.matches('input,select,textarea') || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key, st = 0.04;
    if (k === 'Escape') { placing(0); $('spot').hidden = true; $('pop-layers').hidden = true; $('b-layers').setAttribute('aria-expanded', false); } else if (e.target === canvas && k.startsWith('Arrow')) { engine[e.shiftKey ? 'pan' : 'orbit'](k === 'ArrowLeft' ? st : k === 'ArrowRight' ? -st : 0, k === 'ArrowUp' ? st : k === 'ArrowDown' ? -st : 0); e.preventDefault(); } else if (k === '+' || k === '=') engine.zoom(0.85, 0.5, 0.5); else if (k === '-') engine.zoom(1.18, 0.5, 0.5); else if (k === '/') { $('q').focus(); e.preventDefault(); } else if (k === ' ' && !e.target.matches('button')) { play(S.play ? null : 'day'); e.preventDefault(); } else if (k === ',') shiftDay(-1); else if (k === '.') shiftDay(1);
  });

  // search
  const q = $('q');
  q.addEventListener('input', () => { clearTimeout(qT); qT = setTimeout(() => search(q.value), parseCoord(q.value) ? 0 : 320); });
  q.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (hits.length) { sel = (sel + (e.key === 'ArrowDown' ? 1 : -1) + hits.length) % hits.length; showHits(); } e.preventDefault(); } else if (e.key === 'Enter') { if (hits.length) pickHit(Math.max(sel, 0)); else search(q.value); } else if (e.key === 'Escape') { hits = []; showHits(); } });
  q.addEventListener('blur', () => { hits = []; showHits(); });
  $('b-me').onclick = () => { if (!navigator.geolocation) return toast('This browser cannot share a location.'); progress('Finding you', 0.3); navigator.geolocation.getCurrentPosition((p) => { progress('', 1); goTo(p.coords.latitude, p.coords.longitude); }, () => { progress('', 1); toast('Your location was not available. You can search or use the map instead.'); }, { timeout: 15000 }); };
  let flat;
  $('b-map').onclick = () => { $('dlg-map').showModal(); flat ||= new FlatMap($('flat'), (la, lo) => { $('dlg-map').close(); if (Math.abs(la) > 84) return toast('That is too close to the pole for this map.'); goTo(la, lo); }); flat.show(S.pins[0].lat, S.pins[0].lon, S.pins.map((p, i) => ({ ...p, color: Ch.C.pins[i], tag: TAGS[i] }))); };

  // time
  $('r-day').oninput = (e) => { play(null); S.drag = true; setTime(S.day[0] + +e.target.value / 1440 * (S.day[1] - S.day[0]) - (+e.target.value >= 1440 ? 1 : 0)); };
  $('r-day').onchange = () => { S.drag = false; };
  $('r-year').oninput = (e) => { play(null); setDay(+e.target.value); };
  $('date').onchange = (e) => { const [y, m, d] = e.target.value.split('-').map(Number); if (y > 1000 && y < 4000) { const p = T.parts(S.time, S.tz); setTime(T.zoned(y, m, d, p.h, p.mi, S.tz)); } };
  $('b-prev').onclick = () => shiftDay(-1); $('b-next').onclick = () => shiftDay(1); $('b-now').onclick = () => { play(null); setTime(Date.now()); };
  $('p-day').onclick = () => play(S.play === 'day' ? null : 'day'); $('p-year').onclick = () => play(S.play === 'year' ? null : 'year');
  document.querySelectorAll('[data-jump]').forEach((b) => { b.onclick = () => { play(null); setTime(+b.dataset.t); }; });

  // panel
  const tabs = ['day', 'year', 'cmp', 'pv'];
  tabs.forEach((t, i) => { $(`t-${t}`).onclick = () => { showTab(t); panel(true); }; $(`t-${t}`).onkeydown = (e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { const n = tabs[(i + d + 4) % 4]; showTab(n); $(`t-${n}`).focus(); } }; });
  const panel = (on) => { $('panel').classList.toggle('down', !on); $('grip').setAttribute('aria-expanded', on); };
  $('grip').onclick = () => panel($('panel').classList.contains('down'));
  $('panel').querySelector('.place').onclick = () => { if (innerWidth <= 820) panel($('panel').classList.contains('down')); };
  if (innerWidth <= 820) panel(false);
  $('b-add').onclick = () => placing('add');
  for (const id of ['s-use', 's-off', 's-tilt', 's-az', 's-psh']) $(id).oninput = refresh;
  $('b-report').onclick = openReport;
  $('r-table').onclick = (e) => { const t = e.target.dataset?.t; if (t) { setTime(+t); $('dlg-report').close(); } };

  // tools
  $('b-north').onclick = () => { const c = engine.camera(); if (c[6]) engine.look(0, c[8]); else engine.set_camera(0, NaN, NaN, false); };
  $('b-heat').onclick = () => setHeat(S.heat ? null : 'year');
  $('heat-kind').replaceChildren(...Object.entries(HEATS).map(([k, s]) => { const b = document.createElement('button'); b.dataset.k = k; b.textContent = s; b.onclick = () => setHeat(k); return b; }));
  $('b-stand').onclick = () => { const on = $('b-stand').getAttribute('aria-pressed') !== 'true'; $('b-stand').setAttribute('aria-pressed', on); engine.stand(on); if (!on) engine.look_at_pin(false); };
  $('b-layers').onclick = () => { const p = $('pop-layers'); p.hidden = !p.hidden; $('b-layers').setAttribute('aria-expanded', !p.hidden); };
  $('b-export').onclick = () => $('dlg-export').showModal(); $('b-about').onclick = () => $('dlg-about').showModal();
  $('layer').replaceChildren(...Object.entries(LAYERS).map(([k, l]) => { const b = document.createElement('button'); b.dataset.k = k; b.textContent = l.name; b.onclick = () => { S.layer = k; marks(); loadImagery(); writeUrl(); }; return b; }));
  const marks = () => { for (const b of $('layer').children) b.setAttribute('aria-pressed', b.dataset.k === S.layer); $('o-names').disabled = S.layer !== 'satellite'; };
  marks();
  $('o-names').onchange = (e) => { S.names = e.target.checked; loadImagery(); };
  $('o-path').onchange = (e) => engine.set_option('path', +e.target.checked);
  $('o-contours').onchange = (e) => engine.set_option('contours', e.target.checked ? { 12: 100, 13: 50, 14: 20, 15: 10 }[S.zoom] : 0);
  $('o-clouds').onchange = (e) => engine.set_option('clouds', +e.target.checked);
  $('o-zoom').value = S.zoom;
  $('o-zoom').onchange = (e) => { S.zoom = +e.target.value; $('o-contours').onchange({ target: $('o-contours') }); goTo(S.pins[0].lat, S.pins[0].lon, { keep: true }); };
  $('o-eye').value = S.pins[0].eye;
  $('o-eye').onchange = (e) => { const v = Math.max(0, Math.min(300, +e.target.value || 0)); S.pins[0].eye = v; pinsChanged(); };
  const zones = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
  for (const z of new Set(['UTC', ...zones, S.tz])) $('o-tz').add(new Option(z.replace(/_/g, ' '), z));
  $('o-tz').onchange = (e) => { S.tzAuto = false; applyZone(e.target.value, true); writeUrl(); };

  // export
  $('x-png').onclick = () => runExport('Picture', () => exporter.image());
  $('x-mp4').onclick = () => runExport('Video', (p) => exporter.video({ kind: $('x-kind').value, seconds: +$('x-len').value, spin: $('x-spin').checked }, p));
  $('x-pdf').onclick = makePdf; $('r-pdf').onclick = () => { $('dlg-report').close(); makePdf(); };
  $('x-csv').onclick = makeCsv; $('r-csv').onclick = makeCsv;
  $('x-stop').onclick = () => { stop = true; };
  $('dlg-export').addEventListener('close', () => { stop = true; });

  // chart tooltips
  const tips = {
    'c-sky': (h) => `${compass(h.az)} ${h.az.toFixed(0)}°\nSkyline ${h.alt.toFixed(1)}° high, ${h.dist < 950 ? `${h.dist.toFixed(0)} m` : `${(h.dist / 1000).toFixed(1)} km`} away`,
    'c-carpet': (h) => { const y = yearOf(0); if (!y) return null; const d = y[h.day]; return `${T.dateStr(d.noon, S.tz, { day: 'numeric', month: 'long' })}, ${T.clock(d.start + h.minute * 6e4, S.tz)}\n${T.dur(d.lit)} of direct sun`; },
    'c-months': (i) => `${T.MONTHS[i]}: ${S.mo.got[i].toFixed(1)} h of sun\n${S.mo.lost[i].toFixed(1)} h lost to terrain`,
    'c-pv': (i) => `${T.MONTHS[i]}: ${S.pv.got[i].toFixed(2)} kWh a day\n${S.pv.lost[i].toFixed(2)} kWh lost to terrain`,
    'c-lines': (i) => `${T.dateStr(S.starts[i] + 432e5, S.tz, { day: 'numeric', month: 'long' })}\n${S.lines.map((l, k) => `${S.pins[k].name || TAGS[k]}: ${(l.v[i] ?? 0).toFixed(1)} h`).join('\n')}`,
  };
  for (const [id, f] of Object.entries(tips)) {
    $(id).addEventListener('pointermove', (e) => { const h = $(id).hit?.(e.offsetX, e.offsetY), s = h === null || h === undefined ? null : f(h); if (s) tip(s, e.clientX, e.clientY); else $('tip').hidden = true; });
    $(id).addEventListener('pointerleave', () => { $('tip').hidden = true; });
  }
  $('c-carpet').addEventListener('click', (e) => { const h = $('c-carpet').hit?.(e.offsetX, e.offsetY); if (h) { play(null); const p = T.parts(S.starts[h.day] + 432e5, S.tz); setTime(T.zoned(p.y, p.m, p.d, 0, h.minute, S.tz)); } });
  const strip = (id, f) => { $(id).addEventListener('pointermove', (e) => tip(f(Math.max(0, Math.min(1, e.offsetX / e.target.clientWidth))), e.clientX, e.clientY - 62)); $(id).addEventListener('pointerleave', () => { $('tip').hidden = true; }); };
  strip('r-day', (f) => { const t = S.day[0] + f * (S.day[1] - S.day[0]), on = engine.pin_ready(0) && day?.windows.some(([a, b]) => t >= a && t <= b); return `${T.clock(t, S.tz)}\n${on ? 'Direct sun' : day && (day.always || (t > day.rise && t < day.set)) ? (engine.pin_ready(0) ? 'Behind terrain' : 'Daylight') : 'No sun'}`; });
  strip('r-year', (f) => { const y = yearOf(0), i = Math.min(S.starts.length - 2, Math.floor(f * (S.starts.length - 1))); return `${T.dateStr(S.starts[i] + 432e5, S.tz, { day: 'numeric', month: 'long' })}${y ? `\n${T.dur(y[i].lit)} of direct sun` : ''}`; });
  addEventListener('resize', resize);
}
function tip(s, x, y) { const t = $('tip'); t.textContent = s; t.hidden = false; const w = t.offsetWidth, h = t.offsetHeight; t.style.left = `${Math.min(innerWidth - w - 8, x + 14)}px`; t.style.top = `${Math.max(8, Math.min(innerHeight - h - 8, y + 14))}px`; }
function placing(m) { S.mode = m; canvas.classList.toggle('placing', !!m); if (m) toast('Click the land where the new pin should go. Press Escape to cancel.'); else $('toast').hidden = true; }

// --- start ------------------------------------------------------------------------------------------------------
(async () => {
  try {
    const url = new URL('../wasm/ubacus_bg.wasm', import.meta.url);
    const mod = await WebAssembly.compileStreaming(fetch(url)).catch(async () => WebAssembly.compile(await (await fetch(url)).arrayBuffer()));
    await init({ module_or_path: mod });
    const small = matchMedia('(pointer:coarse)').matches, q = +(new URLSearchParams(location.search).get('quality') ?? (small ? 1 : 2));
    engine = new Engine(canvas, q);
    pool = new Pool(mod);
  } catch (e) {
    console.error(e);
    text('p-name', 'This browser cannot run Ubacus');
    text('d-say', `${e.message || e}. Try a current version of Chrome, Edge, Firefox or Safari with hardware acceleration turned on.`);
    return;
  }
  const had = readUrl();
  if (!had.tz) S.tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  S.opening = !had.time; S.hold = had.time;
  wire();
  resize();
  const t = S.time;
  S.time = NaN;
  S.weather = W.typical(S.pins[0].lat, S.pins[0].lon);
  // Set the clock before the first frame so nothing flashes; the place follows immediately.
  goTo(S.pins[0].lat, S.pins[0].lon, { keep: true, name: S.pins[0].name });
  setTime(t);
  if (S.opening) { const h = S.tz; applyZone(h, true); S.opening = true; }
  requestAnimationFrame((n) => { last = n; frame(n); });
  if ('serviceWorker' in navigator && location.hostname !== 'localhost' && !exporting) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.ubacus = { engine, state: S, exporter, yearOf, dayInfo };
})();
