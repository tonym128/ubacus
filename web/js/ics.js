// Calendar files (RFC 5545). Pure: no page, no engine.
import { clock, dateStr, dur, iso } from './time.js';

// Anyone can write a link with a place name in it, so control characters go too.
const esc = (s) => s.replace(/[\\,;]/g, '\\$&').replace(/\r\n|\r|\n/g, '\\n').replace(/[\x00-\x1f\x7f]/g, '');
const size = (c) => { const p = c.codePointAt(0); return p < 0x80 ? 1 : p < 0x800 ? 2 : p < 0x10000 ? 3 : 4; };
// No line may pass 75 bytes. The rest goes on the next, after a space, and no character is cut in two.
function fold(line) {
  let out = '', n = 0;
  for (const c of line) { const b = size(c); if (n + b > 75) { out += '\r\n '; n = 1; } out += c; n += b; }
  return `${out}\r\n`;
}
// Tells pins apart in event ids without giving the place away.
const hash = (s) => { let h = 0x811c9dc5; for (const c of s) h = Math.imul(h ^ c.charCodeAt(0), 0x01000193); return (h >>> 0).toString(16).padStart(8, '0'); };
const utc = (ms) => new Date(ms).toISOString().replace(/[-:]|\.\d+/g, '');
const DARK = 6e4; // under a minute of sun counts as none, as in the Year tab
const count = (n) => `${n} day${n > 1 ? 's' : ''}`;

// days: a whole year as yearOf gives it, with `windows` (see dayInfo) if `every`. Notable dates are all-day events; `every`
// gives each day's sun from first to last. `now` stamps the file. Returns '' when no day has direct sun.
export function calendar({ days, every, lat, lon, place, tz, now }) {
  if (days.every((d) => d.lit < DARK)) return '';
  const date = (d, n = 0) => iso(d.start + 432e5 + n * 864e5, tz).replaceAll('-', ''), key = hash(`${lat.toFixed(5)},${lon.toFixed(5)}`), list = [];
  const add = (id, when, title, about) => list.push('BEGIN:VEVENT', `UID:${id}-${key}@ubacus`, `DTSTAMP:${utc(now)}`, ...when, `SUMMARY:${esc(`${title}, ${place}`)}`, ...(about ? [`DESCRIPTION:${esc(about)}`] : []), `LOCATION:${esc(place)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT');
  if (every) {
    const minute = (ms) => utc(Math.round(ms / 6e4) * 6e4);
    for (const d of days) {
      if (d.lit < DARK) continue;
      const gaps = d.windows.slice(1).map((w, i) => [d.windows[i][1], w[0]]).filter(([a, b]) => b - a >= 6e4).map(([a, b]) => `${clock(a, tz)} to ${clock(b, tz)}`);
      add(date(d), [`DTSTART:${minute(d.first)}`, `DTEND:${minute(d.last)}`], `${dur(d.lit)} of direct sun`, gaps.length && `The sun is behind the skyline ${gaps.join(', ')} (${tz}).`);
    }
  } else {
    const y = date(days[0]).slice(0, 4), n = days.length, at = (i) => days[(i + n) % n], dark = (i) => at(i).lit < DARK;
    const allDay = (id, d, title, about) => add(`${y}-${id}`, [`DTSTART;VALUE=DATE:${date(d)}`, `DTEND;VALUE=DATE:${date(d, 1)}`], title, about);
    // The year is read as a ring, so a spell that spans the new year is one spell. The year next door differs by a day or so.
    for (let i = 0, k = 1; i < n; i++) {
      if (!dark(i) || dark(i - 1)) continue;
      let len = 1;
      while (dark(i + len)) len++;
      const back = at(i + len), about = i === 0 || i + len >= n ? 'about ' : '';
      allDay(`leaves-${k}`, at(i - 1), 'Last day of direct sun', `Then none for ${about}${count(len)}. It returns ${about}${dateStr(back.start + 432e5, tz, { day: 'numeric', month: 'long' })}.`);
      allDay(`returns-${k++}`, back, 'Direct sun returns', `The first after ${about}${count(len)} without.`);
    }
    const extreme = (id, title, word, better) => {
      const d = days.reduce((a, b) => (better(b.lit, a.lit) ? b : a)), same = days.filter((q) => q.lit === d.lit).length;
      allDay(id, d, title, `${dur(d.lit)} of direct sun.${same > 1 ? ` The first of ${count(same)} with as ${word}.` : ''}`);
    };
    extreme('most', 'Most direct sun of the year', 'much', (a, b) => a > b);
    if (!days.some((d) => d.lit < DARK)) extreme('least', 'Least direct sun of the year', 'little', (a, b) => a < b);
  }
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ubacus//Sunlight//EN', ...list, 'END:VCALENDAR'].map(fold).join('');
}
