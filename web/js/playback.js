// Playing a day or a year.
import * as T from './time.js';
import { $, R, S } from './state.js';
import { writeUrl } from './url.js';
import { setTime } from './time-control.js';

export function play(k) {
  S.play = k;
  for (const [id, m] of [['p-day', 'day'], ['p-year', 'year']]) { $(id).setAttribute('aria-pressed', k === m); $(id).querySelector('use').setAttribute('href', k === m ? '#i-pause' : '#i-play'); }
  if (!k) writeUrl();
}
export function advance(dt) {
  if (S.play === 'day') {
    const [a, b] = S.day, lo = R.day && !R.day.always && Number.isFinite(R.day.rise) ? Math.max(a, R.day.rise - 27e5) : a, hi = R.day && !R.day.always && Number.isFinite(R.day.set) && R.day.set > R.day.rise ? Math.min(b - 1, R.day.set + 27e5) : b - 1;
    let t = S.time + dt * (hi - lo) / 16;
    if (t > hi || t < lo) t = lo;
    setTime(t, true);
  } else if (S.play === 'year') {
    S.yearPos = (S.yearPos ?? 0) + dt * 18;
    const n = Math.floor(S.yearPos);
    if (n > 0) { S.yearPos -= n; const i = (T.dayOfYear(S.time, S.tz) + n) % (S.starts.length - 1), p = T.parts(S.time, S.tz), q = T.parts(S.starts[i] + 432e5, S.tz); setTime(T.zoned(q.y, q.m, q.d, p.h, p.mi, S.tz), true); }
  }
}
