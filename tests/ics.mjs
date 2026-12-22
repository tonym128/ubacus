// Calendar files, without a browser: node tests/ics.mjs
import assert from 'node:assert/strict';
import { calendar } from '../web/js/ics.js';
import { yearStarts } from '../web/js/time.js';
const H = 36e5, tz = 'Europe/Oslo', now = Date.UTC(2026, 0, 2, 3, 4, 5);
// A year from hours of sun by day, centred on local noon.
const year = (f, zone = tz, y = 2026) => Array.from(yearStarts(y, zone).slice(0, -1), (start, i) => { const lit = f(i) * H, first = lit ? start + 12 * H - lit / 2 : NaN, last = first + lit; return { start, lit, first, last, windows: lit ? [[first, last]] : [] }; });
// Reads a file back strictly, checking everything every line must obey.
function read(s) {
  assert.ok(s.endsWith('\r\n') && !/[^\r]\n|\r[^\n]/.test(s), 'CRLF only');
  for (const l of s.split('\r\n')) { const b = Buffer.from(l); assert.ok(b.length <= 75, l); assert.ok(!l.includes('\ufffd') && !/[\x00-\x1f\x7f]/.test(l), l); }
  const all = s.replace(/\r\n /g, '').trimEnd().split('\r\n');
  assert.deepEqual([...all.slice(0, 3), all.at(-1)], ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Ubacus//Sunlight//EN', 'END:VCALENDAR']);
  const list = [];
  for (const l of all.slice(3, -1)) {
    if (l === 'BEGIN:VEVENT') list.push({});
    else if (l !== 'END:VEVENT') { const [, k, v] = l.match(/^([A-Z-]+(?:;VALUE=DATE)?):(.*)$/); assert.ok(!(k in list.at(-1)), k); list.at(-1)[k] = v; }
  }
  assert.equal(new Set(list.map((e) => e.UID)).size, list.length, 'ids differ');
  for (const e of list) assert.equal(e.DTSTAMP, '20260102T030405Z');
  return list;
}
const make = (days, o) => calendar({ days, lat: 59.8789, lon: 8.5935, place: 'Rjukan', tz, now, ...o });
const dates = (days, o) => Object.fromEntries(read(make(days, o)).map((e) => [e.UID.split('-').slice(1, -1).join('-'), [e['DTSTART;VALUE=DATE'], e['DTEND;VALUE=DATE'], e.DESCRIPTION]]));
const hump = (i) => 6 - Math.abs(i - 171) / 100;

// Sunless over the new year: one spell, not two.
assert.deepEqual(dates(year((i) => (i < 70 || i > 272 ? 0 : hump(i)))), {
  'leaves-1': ['20260930', '20261001', 'Then none for about 162 days. It returns about 12 March.'],
  'returns-1': ['20260312', '20260313', 'The first after about 162 days without.'],
  most: ['20260621', '20260622', '6 h 00 m of direct sun.'],
});
// Two spells inside the year, one of a single day. Under a minute is no sun.
assert.deepEqual(dates(year((i) => (i >= 150 && i < 180 ? 0.01 : i === 200 ? 0 : 5 + i / 1000))), {
  'leaves-1': ['20260530', '20260531', 'Then none for 30 days. It returns 30 June.'], 'returns-1': ['20260630', '20260701', 'The first after 30 days without.'],
  'leaves-2': ['20260719', '20260720', 'Then none for 1 day. It returns 21 July.'], 'returns-2': ['20260721', '20260722', 'The first after 1 day without.'],
  most: ['20261231', '20270101', '5 h 22 m of direct sun.'],
});
// A spell that starts on 1 January or ends on 31 December meets the other end of the year.
assert.equal(dates(year((i) => (i < 5 ? 0 : 5)))['leaves-1'][0], '20261231');
assert.equal(dates(year((i) => (i > 360 ? 0 : 5)))['returns-1'][0], '20260101');
// No sunless days, and midnight sun: the days with as much are counted.
assert.deepEqual(dates(year((i) => (i >= 140 && i < 200 ? 24 : 3 + hump(i) / 10))), {
  most: ['20260521', '20260522', '24 h 00 m of direct sun. The first of 60 days with as much.'], least: ['20261231', '20270101', '3 h 24 m of direct sun.'],
});
// No sun all year.
for (const every of [false, true]) assert.equal(make(year(() => 0), { every }), '');
// The date is the local one, far from UTC and across clock changes.
for (const zone of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'America/New_York']) for (const [i, a, b] of [[66, '20260308', '20260309'], [304, '20261101', '20261102']]) assert.deepEqual(dates(year((k) => (k === i ? 9 : 5), zone), { tz: zone }).most.slice(0, 2), [a, b], zone);
assert.equal(dates(year((i) => (i === 59 ? 9 : 5), tz, 2028)).most[0], '20280229');

// Every day, in UTC to the minute. Sunless days are left out and gaps are described.
const days = year((i) => (i < 70 || i > 272 ? 0 : 6));
days[171].windows = [[days[171].first, days[171].start + 11 * H], [days[171].start + 11.5 * H, days[171].start + 13 * H], [days[171].start + 13 * H + 5e4, days[171].last]];
const every = read(make(days, { every: true }));
assert.equal(every.length, 203);
const { UID, ...june } = every.find((e) => e.UID.startsWith('20260621'));
assert.deepEqual(june, { DTSTAMP: '20260102T030405Z', DTSTART: '20260621T070000Z', DTEND: '20260621T130000Z', SUMMARY: '6 h 00 m of direct sun\\, Rjukan', DESCRIPTION: 'The sun is behind the skyline 11:00 to 11:30 (Europe/Oslo).', LOCATION: 'Rjukan', TRANSP: 'TRANSPARENT' });
assert.equal(every[0].DESCRIPTION, undefined);

// Ids stay put when the name, height, results or date of export change, differ between places, and hold no name or coordinates.
const ids = (o, f = hump) => read(make(year(f), o)).map((e) => e.UID);
assert.deepEqual(ids({}), ids({ place: 'Home' }, (i) => hump(i + 9)));
assert.notDeepEqual(ids({}), ids({ lat: 59.8790 }));
for (const u of [UID, ...ids({})]) assert.match(u, /^(\d{8}|2026-(most|least))-[0-9a-f]{8}@ubacus$/);

// Names: escaped, folded between characters, and unable to add lines of their own.
const nasty = `a\\b, c; d\r\nEND:VCALENDAR\ne\rf\u0000\t${'🏔️é山'.repeat(30)}`;
const got = read(make(year(hump), { place: nasty }))[0].LOCATION;
assert.ok(got.startsWith('a\\\\b\\, c\\; d\\nEND:VCALENDAR\\ne\\nf🏔'), got);
assert.equal(got.replace(/\\(.)/g, (_, c) => (c === 'n' ? '\n' : c)), nasty.replace('\r\n', '\n').replace('\r', '\n').replace(/[\0\t]/g, ''));
for (let n = 40; n < 80; n++) read(make(year(hump), { place: `${'x'.repeat(n)}🏔é` }));
console.log('ok  calendar files');
