// The solstice days are the 21st in ordinary and leap years, in any time zone. Needs no browser or build.
import assert from 'node:assert/strict';
import { iso, solstices, yearStarts } from '../web/js/time.js';
for (const y of [2026, 2028, 2100]) for (const tz of ['UTC', 'Europe/Oslo', 'Australia/Melbourne', 'Pacific/Kiritimati']) {
  const st = yearStarts(y, tz);
  assert.deepEqual(solstices(st).map((d) => iso(st[d] + 432e5, tz)), [`${y}-06-21`, `${y}-12-21`], tz);
}
console.log('ok  solstice days');
