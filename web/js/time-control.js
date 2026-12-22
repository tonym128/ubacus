// The clock, and per-day and per-year results.
import * as T from './time.js';
import { $, R, S, text } from './state.js';
import { writeUrl } from './url.js';
import { applyCover } from './place.js';
import { refresh } from './panel.js';
import { queueHeat } from './sunmap.js';

const KEYS = ['start', 'rise', 'set', 'noon', 'noonAlt', 'up', 'lit', 'first', 'last', 'always'];
const asDay = (a, o = 0) => Object.fromEntries(KEYS.map((k, i) => [k, a[o + i]]));
export function dayInfo(i, ms) {
  const a = R.engine.pin_day(i, T.dayStart(ms, S.tz), T.dayEnd(ms, S.tz)), d = asDay(a);
  d.windows = Array.from({ length: a[10] }, (_, k) => [a[11 + k * 2], a[12 + k * 2]]);
  return d;
}
export function yearOf(i) {
  if (!R.years[i] && R.engine.year_ready(i)) { const a = R.engine.pin_year(i); R.years[i] = Array.from({ length: a.length / 10 }, (_, k) => asDay(a, k * 10)); }
  return R.years[i] || null;
}
export const pvCache = new Map();
export function pv(i, tilt = NaN, az = NaN) {
  const k = `${i}|${tilt}|${az}|${T.parts(S.time, S.tz).y}`;
  if (!pvCache.has(k) && R.engine.pin_ready(i) && S.weather) {
    const y = T.parts(S.time, S.tz).y, a = R.engine.solar(i, Float64Array.from({ length: 12 }, (_, m) => T.zoned(y, m + 1, 15, 0, 0, S.tz)), tilt, az);
    pvCache.set(k, { tilt: a[0], az: a[1], month: Array.from(a.slice(2, 14)), open: Array.from(a.slice(14, 26)) });
  }
  return pvCache.get(k);
}
export function setTime(ms, fromPlay = false) {
  if (!Number.isFinite(ms) || ms === S.time) return;
  const before = S.time;
  S.time = ms;
  R.engine.set_time(ms);
  const a = T.dayStart(ms, S.tz), key = `${a}${S.tz}`;
  if (key !== R.dayKey) {
    R.dayKey = key;
    S.day = [a, T.dayEnd(ms, S.tz)];
    R.engine.set_day(...S.day);
    const y = T.parts(ms, S.tz).y, yk = `${y}${S.tz}`;
    if (yk !== R.yearKey && S.heat === 'custom') queueHeat();
    if (yk !== R.yearKey) { R.yearKey = yk; R.years = []; R.carpetImg = null; S.starts = T.yearStarts(y, S.tz); R.engine.set_year(S.starts); $('r-year').max = S.starts.length - 2; for (const id of ['x-csv', 'r-csv']) text(id, `Save ${S.starts.length - 1} days as CSV`); }
    if (!Number.isFinite(before) || T.parts(before, S.tz).m !== T.parts(ms, S.tz).m) applyCover();
    if (S.heat === 'day' && !fromPlay) queueHeat();
    refresh();
  }
  tick();
  if (!fromPlay) writeUrl();
}
// Same clock time on another day, through clock changes.
export function setDay(i) { const p = T.parts(S.time, S.tz), q = T.parts(S.starts[i] + 432e5, S.tz); setTime(T.zoned(q.y, q.m, q.d, p.h, p.mi, S.tz)); }
export const shiftDay = (n) => { const p = T.parts(S.time, S.tz); setTime(T.zoned(p.y, p.m, p.d + n, p.h, p.mi, S.tz)); };
// Cheap updates, every time the clock moves.
export function tick() {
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
