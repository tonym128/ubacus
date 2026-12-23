// Going places: terrain, imagery, climate and pins.
import * as T from './time.js';
import { LAYERS, demUrl, trimCache } from './tiles.js';
import * as W from './weather.js';
import { $, R, S, pin, text } from './state.js';
import { writeUrl } from './url.js';
import { progress, toast } from './ui.js';
import { pvCache, setTime } from './time-control.js';
import { refresh, renderPlace, showTab } from './panel.js';
import { startHeat } from './sunmap.js';
import { checkBest, clearBest } from './sunniest.js';

// Where the camera starts: turn, tilt and distance.
export const home = (lat) => [lat < 0 ? Math.PI - 0.5 : -0.5, 0.5, { 12: 19000, 13: 11000, 14: 6500, 15: 3800 }[S.zoom] * (innerWidth < 820 ? 1.35 : 1)];
export async function goTo(lat, lon, { name = '', keep = false, snap = true } = {}) {
  const my = ++R.gen;
  R.net?.abort();
  R.net = new AbortController();
  R.pool.cancel();
  R.mapped = false;
  const first = S.pins[0];
  if (!keep) S.pins = [{ lat, lon, eye: first.eye, name }, ...S.pins.slice(1)];
  const on = keep ? pin() : S.pins[0]; // a new place is the one to show; reloading the same one keeps the choice
  resetResults();
  const lv = R.engine.set_anchor(lat, lon, S.zoom);
  // Comparison pins that are now off the map cannot be measured.
  const far = S.pins.filter((p) => !R.engine.covers(p.lat, p.lon));
  if (far.length) { S.pins = S.pins.filter((p) => !far.includes(p)); toast(`${far.length} comparison pin${far.length > 1 ? 's were' : ' was'} outside the new map and removed.`); }
  S.active = Math.max(0, S.pins.indexOf(on));
  pushPins();
  if (S.heat) { R.engine.set_option('heat', 0); clearBest(false); }
  const cam = R.engine.camera();
  R.engine.look_at_pin(snap);
  const [yaw, pitch, dist] = home(lat);
  R.engine.set_camera(snap ? yaw : NaN, snap ? pitch : cam[1], dist, snap);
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
    const m = await R.pool.load({ kind: 'dem', url: demUrl(z, wx, y), z, x: wx, y }, (2 - l) * 10 + ring);
    if (my !== R.gen || m.aborted) return;
    got++;
    if (m.h) R.engine.put_heights(l, s, m.h); else bad++;
    progress('Fetching terrain', got / total);
  }));
  const l2 = level(2), l1 = level(1), l0 = level(0);
  await l2; if (my !== R.gen) return; R.engine.fill_below(1);
  await l1; if (my !== R.gen) return; R.engine.fill_below(0);
  await l0; if (my !== R.gen) return;
  R.engine.fill_below(1); R.engine.fill_below(0);
  while (R.engine.filling()) { await new Promise(requestAnimationFrame); if (my !== R.gen) return; }
  progress('', 1);
  if (bad > total * 0.6) { text('d-say', 'The elevation service could not be reached, so there is nothing to measure yet.'); toast('Could not load the terrain. Check your connection and try again.'); return; }
  if (bad) toast(`${bad} of ${total} terrain tiles did not load. Results near them use coarser data.`);
  R.engine.analyse();
  R.mapped = true;
  if (S.heat) startHeat();
  trimCache();
}
async function locate(lat, lon, my) {
  const coming = W.forecast(lat, lon, R.net.signal);
  S.forecast = null;
  coming.then((f) => { if (my === R.gen) { S.forecast = f; refresh(); } }).catch(() => {});
  if (S.tzAuto) W.timezone(lat, lon, coming).then((tz) => { if (my === R.gen && T.valid(tz)) { applyZone(tz, S.hold); S.hold = false; } }).catch(() => {});
  S.weather = W.typical(lat, lon);
  applyClimate();
  W.climate(lat, lon, R.net.signal).then((c) => { if (my === R.gen) { S.weather = c; applyClimate(); } }).catch((e) => { if (e.name !== 'AbortError' && my === R.gen) { S.weather.failed = true; refresh(); } });
  if (!S.pins[0].name) {
    const p = S.pins[0];
    fetch(`https://photon.komoot.io/reverse?lat=${lat.toFixed(4)}&lon=${lon.toFixed(4)}&limit=1`, { signal: R.net.signal }).then((r) => r.json()).then((j) => {
      const q = j.features?.[0]?.properties;
      if (my !== R.gen || !q || p.name) return;
      p.near = [...new Set([q.city || q.town || q.village || q.district || q.county || q.name, q.state, q.country].filter(Boolean))].join(', ');
      renderPlace();
    }).catch(() => {});
  }
}
// A sensible opening hour: now if the sun is up there, otherwise mid-morning.
export function applyZone(tz, hold = false) {
  const old = S.tz, p = T.parts(S.time, old);
  S.tz = tz;
  $('o-tz').value = tz;
  text('tz', tz.replace(/_/g, ' '));
  if (S.opening) {
    const i = R.engine.pin_day(0, T.dayStart(S.time, tz), T.dayEnd(S.time, tz));
    if (Number.isFinite(i[1]) && (S.time < i[1] + 9e5 || S.time > i[2] - 9e5)) S.time = i[1] + (i[3] - i[1]) * 0.45;
    S.opening = false;
  } else if (!hold && old !== tz) S.time = T.zoned(p.y, p.m, p.d, p.h, p.mi, tz); // keep the same time on the clock
  const t = S.time;
  S.time = NaN; R.dayKey = ''; R.yearKey = '';
  setTime(t);
}
function applyClimate() { R.engine.set_climate(S.weather.data); pvCache.clear(); applyCover(); refresh(); }
export function applyCover() { if (S.weather && Number.isFinite(S.time)) R.engine.set_option('cover', W.monthCloud(S.weather.data, T.parts(S.time, S.tz).m - 1) / 100); }
export function loadImagery() {
  const L = LAYERS[S.layer], my = R.gen, tag = (S.imgGen = (S.imgGen || 0) + 1);
  R.pool.cancel((j) => j.kind === 'img');
  const zooms = [...new Set(L.levels.map((d) => Math.min(L.max, S.zoom + d)))];
  const lv = R.engine.set_imagery(Uint32Array.from(zooms), L.gain);
  zooms.forEach((z, i) => {
    const n = 2 ** z;
    for (let s = 0; s < 36; s++) {
      const x = lv[i * 3 + 1] + s % 6, y = lv[i * 3 + 2] + Math.floor(s / 6);
      if (y < 0 || y >= n) continue;
      const wx = ((x % n) + n) % n, ring = Math.max(Math.abs(s % 6 - 2.5), Math.abs(Math.floor(s / 6) - 2.5));
      R.pool.load({ kind: 'img', url: L.url(z, wx, y), over: S.names && L.over ? L.over(z, wx, y) : null }, 5 + Math.abs(i - 2) * 8 + ring).then((m) => {
        if (m.bmp) { if (my === R.gen && tag === S.imgGen) R.engine.put_image(i, s, m.bmp); m.bmp.close(); }
      });
    }
  });
  text('credit', L.credit);
}
function pushPins() { R.engine.set_pins(Float64Array.from(S.pins.flatMap((p) => [p.lat, p.lon, p.eye])), S.active); }
function resetShown() { R.day = null; R.sky = null; R.carpetImg = null; }
function resetResults() { resetShown(); R.dayKey = ''; R.years = []; pvCache.clear(); checkBest(); }
// Describe another pin. Skylines and years are kept per pin, so there is nothing to measure again.
export function selectPin(i) {
  if (i === S.active) return;
  S.active = i;
  resetShown();
  pushPins();
  R.engine.look_at_pin(false);
  renderPlace();
  writeUrl();
  refresh();
}
const EDGE = 'That spot is too close to the edge of the loaded map. Choose somewhere nearer the middle, or widen the area in Layers.';
// Move or add a pin; only reload terrain when the spot is off the edge of what we have.
export function movePin(lat, lon, name = '') {
  if (!R.engine.covers(lat, lon)) return S.active ? toast(EDGE) : goTo(lat, lon, { name });
  S.pins[S.active] = { lat, lon, eye: pin().eye, name };
  pinsChanged();
}
export function pinsChanged() {
  resetResults();
  pushPins();
  R.engine.analyse();
  renderPlace();
  writeUrl();
  refresh();
}
export function addPin(lat, lon) {
  if (S.pins.length >= 4) return toast('Four pins is the most you can compare. Remove one first.');
  if (!R.engine.covers(lat, lon)) return toast(EDGE);
  S.pins.push({ lat, lon, eye: 2, name: '' });
  pinsChanged();
  showTab('cmp');
}
