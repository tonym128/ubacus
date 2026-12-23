// The days and hours behind a custom sun map. Needs no browser: node tests/period.mjs
import assert from 'node:assert/strict';
import { iso, parts, samples } from '../web/js/time.js';
const days = (span, tz = 'UTC', y = 2026) => samples(y, span, tz).spans.map(([a]) => iso(a, tz));

// Every day of the period is nearest to one sample, and each sample speaks for the same number of days, give or take one.
for (const y of [2026, 2028]) for (const [m0, m1, n] of [[1, 12, y === 2028 ? 366 : 365], [4, 9, 183], [2, 2, y === 2028 ? 29 : 28], [12, 3, 121]]) {
  const first = Date.UTC(y, m0 - 1, 1), at = days([m0, m1, 0, 24], 'UTC', y).map((d) => (Date.parse(d) - first) / 864e5);
  assert.equal(at.length, 12);
  at.forEach((d, i) => assert.ok(Math.abs(d + 0.5 - (i + 0.5) * n / 12) <= 0.5, `${y} ${m0}-${m1}: ${at}`));
}
const w = days([12, 3, 0, 24], 'Europe/Oslo');
assert.deepEqual([w[0], w[11]], ['2026-12-06', '2027-03-26'], 'across the new year');

// Clock times hold on both sides of a clock change, and a day that is an hour short or long counts as it is.
const utc = (span, day, tz) => samples(2026, span, tz).spans.find(([a]) => iso(a, tz) === day).map((t) => new Date(t).toISOString().slice(0, 16));
for (const [a, b] of samples(2026, [1, 12, 16, 20], 'Europe/Oslo').spans) assert.deepEqual([parts(a, 'Europe/Oslo').h, parts(b, 'Europe/Oslo').h, b - a], [16, 20, 4 * 36e5]);
assert.deepEqual(utc([10, 10, 0, 24], '2026-10-25', 'Europe/Oslo'), ['2026-10-24T22:00', '2026-10-25T23:00']);
assert.deepEqual(utc([10, 10, 16, 24], '2026-10-25', 'Europe/Oslo'), ['2026-10-25T15:00', '2026-10-25T23:00']);
assert.deepEqual(utc([10, 10, 16, 24], '2026-10-22', 'Europe/Oslo'), ['2026-10-22T14:00', '2026-10-22T22:00']);

// Hours can run past midnight, and the same hour twice is a whole day.
for (const [h0, h1, long, step] of [[0, 24, 24, 20], [16, 24, 8, 40 / 3], [22, 2, 4, 20 / 3], [23, 24, 1, 5], [16, 16, 24, 20]]) {
  const s = samples(2026, [6, 6, h0, h1], 'UTC');
  assert.ok(s.spans.every(([a, b]) => b - a === long * 36e5), `${h0} to ${h1}`);
  assert.ok(Math.abs(s.step - step) < 1e-9);
}
console.log('ok  custom period');
