// Time-zone arithmetic on top of Intl. Instants are always epoch milliseconds.
const fmts = new Map();
const fmt = (tz) => {
  if (!fmts.has(tz)) fmts.set(tz, new Intl.DateTimeFormat('en-CA', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' }));
  return fmts.get(tz);
};
export function parts(ms, tz) {
  const o = {};
  for (const p of fmt(tz).formatToParts(ms)) if (p.type !== 'literal') o[p.type] = +p.value;
  return { y: o.year, m: o.month, d: o.day, h: o.hour % 24, mi: o.minute, s: o.second };
}
export function offset(ms, tz) {
  const p = parts(ms, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(ms / 1000) * 1000;
}
export function zoned(y, m, d, h, mi, tz) {
  const local = Date.UTC(y, m - 1, d, h, mi);
  let t = local - offset(local, tz);
  t = local - offset(t, tz);
  return t;
}
export const dayStart = (ms, tz) => { const p = parts(ms, tz); return zoned(p.y, p.m, p.d, 0, 0, tz); };
export const dayEnd = (ms, tz) => { const p = parts(ms, tz); return zoned(p.y, p.m, p.d + 1, 0, 0, tz); };
export const daysIn = (y) => ((y % 4 === 0 && y % 100 !== 0) || y % 400 === 0 ? 366 : 365);
const years = new Map();
export function yearStarts(y, tz) {
  const k = y + tz;
  if (!years.has(k)) years.set(k, Float64Array.from({ length: daysIn(y) + 1 }, (_, i) => zoned(y, 1, 1 + i, 0, 0, tz)));
  return years.get(k);
}
// Positions of 21 June and 21 December in the result of yearStarts.
export const solstices = (starts) => [171, 354].map((d) => d + (starts.length > 366));
// Where the sun map looks for a custom period: [first month, last month, from hour, to hour], either pair running past the end.
// Twelve days, each in the middle of an equal share of the period, and the hours that count on each. `step` is in minutes:
// 36 looks a day, or one every five minutes if that is fewer, so a map takes about as long as the year's.
export function samples(y, [m0, m1, h0, h1], tz) {
  const n = (Date.UTC(y + (m1 < m0), m1, 1) - Date.UTC(y, m0 - 1, 1)) / 864e5, hours = (h1 - h0 + 24) % 24 || 24;
  const spans = Array.from({ length: 12 }, (_, i) => [h0, h0 + hours].map((h) => zoned(y, m0, 1 + Math.floor((i + 0.5) * n / 12), h, 0, tz)));
  return { spans, step: Math.max(5, Math.min(20, hours * 60 / 36)) };
}
export const dayOfYear = (ms, tz) => { const p = parts(ms, tz); return Math.round((Date.UTC(p.y, p.m - 1, p.d) - Date.UTC(p.y, 0, 1)) / 864e5); };
export const valid = (tz) => { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return true; } catch { return false; } };

const pad = (n) => String(n).padStart(2, '0');
export const clock = (ms, tz) => { if (!Number.isFinite(ms)) return '–'; const p = parts(ms + 30000, tz); return `${pad(p.h)}:${pad(p.mi)}`; };
export const dateStr = (ms, tz, opt = { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, ...opt }).format(ms);
export const iso = (ms, tz) => { const p = parts(ms, tz); return `${p.y}-${pad(p.m)}-${pad(p.d)}`; };
export function dur(ms) {
  if (!Number.isFinite(ms)) return '–';
  const m = Math.round(Math.abs(ms) / 6e4), h = Math.floor(m / 60);
  return h ? `${h} h ${pad(m % 60)} m` : `${m} min`;
}
// When golden light reaches the pin: direct sun (d.windows) while the sun is lower than 6 degrees.
// `day` is [start, end]; `six` is when the sun climbs past 6 degrees and sinks back, NaN where it does not.
export function golden(d, day, six, tz) {
  const [a, b] = day, [up, down] = six, low = [];
  if (up > down) low.push([down, up]);
  else {
    if (Number.isFinite(up)) low.push([a, up]);
    if (Number.isFinite(down)) low.push([down, b]);
    if (!low.length && d.noonAlt < 6) low.push([a, b]);
  }
  const s = low.flatMap(([p, q]) => d.windows.map(([x, y]) => [Math.max(p, x), Math.min(q, y)])).filter(([x, y]) => y - x >= 6e4);
  if (!s.length) return low.length && d.up >= 6e4 ? 'blocked by terrain' : 'none today';
  if (s[0][0] <= a && s[0][1] >= b) return 'all day';
  return s.map(([x, y]) => `${clock(x, tz)}–${clock(y, tz)}`).join(', ').replace(/, ([^,]*)$/, ' and $1');
}
// When the moon stands clear of the skyline. `m` is [1 if up at all over an open horizon, from, to, from, to...]; `day` is [start, end].
export function moonUp(m, [a, b], tz) {
  const s = [];
  for (let i = 1; i < m.length; i += 2) if (m[i + 1] - m[i] >= 6e4) s.push([m[i], m[i + 1]]);
  if (!s.length) return m[0] ? 'never clears the terrain' : 'not up today';
  if (s[0][0] <= a && s[0][1] >= b) return 'all day';
  return s.map(([x, y]) => (x <= a ? `until ${clock(y, tz)}` : y >= b ? `from ${clock(x, tz)}` : `${clock(x, tz)}–${clock(y, tz)}`)).join(', ').replace(/, ([^,]*)$/, ' and $1');
}
export const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
