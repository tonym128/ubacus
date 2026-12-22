// The main loop, labels and layout.
import * as T from './time.js';
import { $, R, S, TAGS } from './state.js';
import { tick } from './time-control.js';
import { drawSky, refresh, renderYear } from './panel.js';
import { heatScale } from './sunmap.js';
import { clearBest } from './sunniest.js';
import { advance } from './playback.js';
import { writeUrl } from './url.js';

const pool2 = [];
let moving = false;
function labels() {
  const a = R.engine.labels(innerWidth / innerHeight), box = $('labels'), n = a.length / 4;
  while (pool2.length < n) { const b = document.createElement('b'); box.append(b); pool2.push(b); }
  for (let i = 0; i < pool2.length; i++) {
    const b = pool2[i];
    if (i >= n) { if (!b.hidden) b.hidden = true; continue; }
    const [k, j, x, y] = a.subarray(i * 4, i * 4 + 4);
    const s = k === 0 ? (S.pins.length > 1 ? (S.pins[j].name || TAGS[j]) : '') : k === 1 ? `${String(S.day && T.parts(S.day[0] + j * 36e5, S.tz).h).padStart(2, '0')}` : 'NESW'[j];
    if (b.textContent !== s) b.textContent = s;
    b.className = `k${k}`; b.pin = j;
    b.hidden = false;
    b.style.transform = `translate(${x * innerWidth}px,${y * innerHeight}px) translate(-50%,${k === 2 ? '-50%' : '-155%'})`;
  }
}
// The pin whose marker or label is at this point of the screen, passing over the one already shown.
export const pinAt = (x, y) => pool2.find((b) => {
  if (b.hidden || b.className !== 'k0' || b.pin === S.active) return false;
  const r = b.getBoundingClientRect();
  return Math.abs(x - (r.left + r.right) / 2) < Math.max(14, r.width / 2) && y > r.top && y < r.bottom + 25; // the marker sits just under its label
})?.pin;
export function frame(now) {
  requestAnimationFrame(frame);
  const dt = Math.min((now - R.last) / 1000, 0.25);
  R.last = now;
  if (R.exporting || R.lost || document.hidden) return;
  if (S.play) advance(dt);
  let f;
  try { f = R.engine.frame(dt); } catch (e) { console.error(e); return; }
  // The link follows the camera once it comes to rest.
  if (f & 16) moving = true; else if (moving) { moving = false; writeUrl(); }
  if (f & 2) refresh();
  if (f & 4) refresh();
  if (f & 8) { S.heatMax = Math.max(1, Math.ceil(R.engine.heat_top() * 2) / 2); R.engine.set_option('heat_max', S.heatMax); heatScale(); clearBest(true); }
  if (f & 1) {
    labels();
    $('needle').style.transform = `rotate(${-R.engine.camera()[5]}rad)`;
    if (f & 16) $('spot').hidden = true;
  }
  if (S.chartDirty) { S.chartDirty = false; if (S.tab === 'day') drawSky(); else if (S.tab === 'year') renderYear(); }
}
export function resize() {
  const dpr = Math.min(devicePixelRatio || 1, 2);
  if (R.exporting) return;
  R.engine.resize(Math.round(innerWidth * dpr), Math.round(innerHeight * dpr));
  shift();
  refresh();
  if (S.day) tick();
}
export function shift() {
  const wide = innerWidth > 820;
  R.engine.set_option('shift_x', wide ? 392 / innerWidth * 0.8 : 0);
  R.engine.set_option('shift_y', wide ? 130 / innerHeight * 0.6 : 0.2);
}
