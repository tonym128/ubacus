// The golden hour and moon lines in the panel, without a browser: node tests/golden.mjs
import assert from 'node:assert/strict';
import { golden, moonUp } from '../web/js/time.js';
const at = (h, m = 0, s = 0) => Date.UTC(2026, 0, 1, h, m, s), day = [at(0), at(24)], six = [at(7), at(17)], no = [NaN, NaN];
const is = (want, windows, cross = six, d = {}) => assert.equal(golden({ up: 12 * 36e5, noonAlt: 40, windows, ...d }, day, cross, 'UTC'), want);

is('06:00–07:00 and 17:00–18:00', [[at(6), at(18)]]);
is('17:00–17:40', [[at(9), at(17, 40)]]); // a ridge takes the morning
is('06:10–06:20, 06:40–07:00 and 17:00–17:30', [[at(6, 10), at(6, 20)], [at(6, 40), at(12)], [at(13), at(17, 30)]]);
is('blocked by terrain', [[at(9), at(15)]]);
is('blocked by terrain', []);
is('17:00–17:01', [[at(6, 59, 1), at(17, 1)]]); // 59 seconds is dropped, a minute is kept
// The sun stays under 6 degrees.
is('10:00–11:00 and 12:00–14:00', [[at(10), at(11)], [at(12), at(14)]], no, { noonAlt: 4 });
is('blocked by terrain', [], no, { noonAlt: 4 });
is('none today', [], no, { noonAlt: -3, up: 0 });
// The sun never sets.
is('00:00–07:00 and 17:00–00:00', [day]);
is('all day', [day], no, { noonAlt: 4, up: 864e5 });
is('none today', [day], no, { noonAlt: 20, up: 864e5 });
// Only one crossing falls inside the day, or the evening one comes first.
is('06:00–07:00', [[at(6), at(24)]], [at(7), NaN]);
is('17:00–18:00', [[at(0), at(18)]], [NaN, at(17)]);
is('02:00–03:00 and 20:00–21:00', [[at(0), at(3)], [at(20), at(24)]], [at(21), at(2)]);
console.log('ok  golden hour');

const moon = (want, ...m) => assert.equal(moonUp(m, day, 'UTC'), want);
moon('13:19–21:29', 1, at(13, 19), at(21, 29));
moon('until 03:47 and from 21:59', 1, at(0), at(3, 47), at(21, 59), at(24));
moon('until 03:47', 1, at(0), at(3, 47)); // no rise today
moon('from 21:59', 1, at(21, 59), at(24)); // no set today
moon('until 01:00, 02:00–03:00 and 04:00–05:00', 1, at(0), at(1), at(2), at(3), at(4), at(5));
moon('all day', 1, ...day);
moon('never clears the terrain', 1);
moon('never clears the terrain', 1, at(5), at(5, 0, 59));
moon('not up today', 0);
console.log('ok  moon above skyline');
