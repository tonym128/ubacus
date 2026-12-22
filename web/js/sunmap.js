// The sunlight map.
import { parts, samples, solstices } from './time.js';
import { $, R, S, text } from './state.js';
import { clearBest } from './sunniest.js';
import { writeUrl } from './url.js';

export const HEATS = { day: 'This day', year: 'Year', jun: 'June 21', dec: 'Dec 21', custom: 'Custom' };
let heatT = 0;
export function queueHeat() { clearTimeout(heatT); heatT = setTimeout(() => S.heat && R.mapped && startHeat(), 250); }
export function startHeat() {
  if (S.heat === 'custom') startSpan(); else startDays();
  R.engine.set_option('heat', 0.92);
  clearBest(false);
  heatScale();
}
function startSpan() {
  const { spans, step } = samples(parts(S.time, S.tz).y, S.span, S.tz), [from, to] = [0, 1].map((i) => Float64Array.from(spans, (s) => s[i]));
  S.heatMax = Math.max(1, Math.ceil(spans.reduce((s, [a, b]) => s + R.engine.pin_day(0, a, b)[5], 0) / spans.length / 36e5));
  R.engine.start_heat_spans(from, to, step, S.heatMax);
}
function startDays() {
  const st = S.starts, k = S.heat, mid = (i) => st[Math.min(i, st.length - 2)];
  const days = k === 'year' ? Array.from({ length: 12 }, (_, m) => mid(Math.round(m * 30.44 + 15))) : [k === 'day' ? S.day[0] : mid(solstices(st)[k === 'jun' ? 0 : 1])];
  const longest = Math.max(...days.map((d) => R.engine.pin_day(0, d, d + 864e5)[5])) / 36e5, mean = days.reduce((s, d) => s + R.engine.pin_day(0, d, d + 864e5)[5], 0) / days.length / 36e5;
  S.heatMax = Math.max(1, Math.ceil(k === 'year' ? mean : longest));
  R.engine.start_heat(Float64Array.from(days), k === 'year' ? 20 : 10, S.heatMax);
}
export function heatScale() { text('heat-mid', `${+(S.heatMax / 2).toFixed(1)} h`); text('heat-max', `${S.heatMax} h${['year', 'custom'].includes(S.heat) ? ' a day' : ''} or more`); }
export function setHeat(k) {
  S.heat = k;
  $('b-heat').setAttribute('aria-pressed', !!k);
  $('legend').hidden = !k;
  for (const b of $('heat-kind').children) b.setAttribute('aria-pressed', b.dataset.k === k);
  $('period').hidden = k !== 'custom';
  if (k) startHeat(); else { R.engine.set_option('heat', 0); R.engine.stop_heat(); clearBest(false); }
  writeUrl();
}
