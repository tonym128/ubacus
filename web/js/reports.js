// Reports and exports.
import * as T from './time.js';
import { LAYERS } from './tiles.js';
import * as W from './weather.js';
import { Exporter } from './export.js';
import { $, R, S, canvas, coord, pin, pinTag, text } from './state.js';
import { avg, lossText, toast } from './ui.js';
import { dayInfo, pv, setTime, yearOf } from './time-control.js';
import { renderYear } from './panel.js';
import { play } from './playback.js';
import { shift } from './loop.js';

const app = {
  get engine() { return R.engine; }, canvas, state: S,
  get exporting() { return R.exporting; }, set exporting(v) { R.exporting = v; },
  get lost() { return R.lost || canvas.getContext('webgl2').isContextLost(); }, get resets() { return R.resets; },
  info: (ms) => dayInfo(S.active, ms), year: () => yearOf(S.active), place: () => pin().name || coord(pin()), credit: () => ['Ubacus', LAYERS[S.layer].credit].filter(Boolean).join(' · '),
  cloud: (ms) => W.monthCloud(S.weather.data, T.parts(ms, S.tz).m - 1), yield1kw: (ms) => pv(S.active)?.month[T.parts(ms, S.tz).m - 1] ?? NaN,
  shift: () => shift(),
  resume: (t) => { S.time = NaN; R.dayKey = ''; setTime(t); },
};
export const exporter = new Exporter(app);
function reportRows() {
  const y = yearOf(S.active), kw = pv(S.active), yr = T.parts(S.time, S.tz).y;
  if (!y) return null;
  const row = (i, label) => { const d = y[i], m = T.parts(d.noon, S.tz).m - 1; return { ...d, label, i, iso: T.iso(d.noon, S.tz), cloud: W.monthCloud(S.weather.data, m), kwh: kw?.month[m] ?? NaN }; };
  const north = pin().lat >= 0, [jun, dec] = T.solstices(S.starts), list = [row(jun, `${north ? 'Longest' : 'Shortest'} day, 21 Jun`), row(dec, `${north ? 'Shortest' : 'Longest'} day, 21 Dec`)];
  for (let m = 0; m < 12; m++) list.push(row(T.dayOfYear(T.zoned(yr, m + 1, 1, 12, 0, S.tz), S.tz), `1 ${new Date(Date.UTC(2000, m, 1)).toLocaleString('en', { month: 'long', timeZone: 'UTC' })}`));
  const lit = avg(y, (d) => d.lit);
  return { list, all: () => y.map((_, i) => row(i, '')), year: { lit, lost: avg(y, (d) => d.up) - lit } };
}
export function openReport() {
  const r = reportRows();
  if (!r) return;
  const tz = S.tz, t = (v) => (Number.isFinite(v) ? `<button data-t="${v}">${T.clock(v, tz)}</button>` : '–');
  text('r-title', `Sunlight report, ${T.parts(S.time, tz).y}${pinTag() && `, pin ${pinTag()}`}`);
  $('r-table').innerHTML = `<thead><tr>${['Date', 'Sunrise', 'First sun', 'Lost', 'Last sun', 'Sunset', 'Lost', 'Day', 'Direct sun', 'Total lost', 'Cloud', '1 kW solar'].map((h) => `<th scope="col">${h}</th>`).join('')}</tr></thead><tbody>${r.list.map((d, i) => `<tr class="${i < 2 ? 'mark' : ''}"><td>${d.label}</td><td>${t(d.rise)}</td><td class="here">${t(d.first)}</td><td>${lossText(d.first - d.rise)}</td><td class="here">${t(d.last)}</td><td>${t(d.set)}</td><td>${lossText(d.set - d.last)}</td><td>${T.dur(d.up)}</td><td class="here">${T.dur(d.lit)}</td><td>${lossText(d.up - d.lit)}</td><td>${Math.round(d.cloud)}%</td><td>${Number.isFinite(d.kwh) ? d.kwh.toFixed(1) : '–'} kWh</td></tr>`).join('')}</tbody>`;
  $('dlg-report').showModal();
}
export async function runExport(label, fn) {
  if (R.exporting) return;
  if (!R.engine.pin_ready(S.active) || !yearOf(S.active)) return toast('Still measuring this place. Try again in a moment.');
  play(null);
  R.stop = false;
  if (!$('dlg-export').open) $('dlg-export').showModal();
  const bar = $('x-prog').querySelector('progress');
  $('x-prog').hidden = false; bar.value = 0;
  try {
    const r = await fn((f) => { bar.value = f; return !R.stop; });
    if (!R.stop && r !== null) toast(`${label} saved to your downloads.`);
  } catch (e) { console.error(e); toast(`${label} failed. ${e.message || e}`); }
  $('x-prog').hidden = true;
}
export const makePdf = () => runExport('Report', (p) => exporter.pdf(reportRows(), (renderYear(), R.carpetImg), p));
export const makeCsv = () => { const r = reportRows(); if (r) exporter.csv(r.all()); else toast('Still measuring this place. Try again in a moment.'); };
export function makeIcs() {
  const y = yearOf(S.active), every = $('x-cal').value === 'every';
  if (!y) return toast('Still measuring this place. Try again in a moment.');
  if (!exporter.ics(every ? y.map((d) => dayInfo(S.active, d.start)) : y, every)) toast('No direct sun reaches the pin this year, so there is nothing to put in a calendar.');
}
