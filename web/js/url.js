// The link in the address bar.
import * as T from './time.js';
import { LAYERS } from './tiles.js';
import { $, R, S, TAGS, pin } from './state.js';
import { HEATS, setHeat } from './sunmap.js';
import { home } from './place.js';
import { showTab } from './panel.js';
import { toast } from './ui.js';

const DEG = 180 / Math.PI, FOV = 1.25; // FOV: what engine.stand() starts with
const OVER = { path: 1, contours: 0, clouds: 0 }; // overlays and whether each starts on
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const turn = (d) => ((d + 180) % 360 + 360) % 360 - 180;
const ok = (la, lo) => Math.abs(la) <= 84 && Math.abs(lo) <= 180;

// Understands Peakylight links too: lat, lon, time, tz, layer and zoom mean the same thing.
// Anyone can write a link, so nothing in it is used unchecked. The part that needs the engine is returned for showView.
export function readUrl() {
  const q = new URLSearchParams(location.search), n = (k) => { const v = parseFloat(q.get(k)); return Number.isFinite(v) ? v : null; };
  const list = (k, len) => { const v = (q.get(k) || '').split('_').map(parseFloat); return v.length >= len && v.every(Number.isFinite) ? v : null; };
  if (n('lat') !== null && n('lon') !== null && ok(n('lat'), n('lon'))) S.pins = [{ lat: n('lat'), lon: n('lon'), eye: clamp(n('h') ?? 2, 0, 300), name: (q.get('name') || '').slice(0, 120) }];
  for (const p of (q.get('pins') || '').split(';').filter(Boolean).slice(0, 3)) {
    const [la, lo, e, ...nm] = p.split(',');
    if (ok(+la, +lo) && la && lo) S.pins.push({ lat: +la, lon: +lo, eye: clamp(+e || 2, 0, 300), name: nm.join(',').slice(0, 120) });
  }
  const t = n('time'), timed = t !== null && t > -3e13 && t < 6.4e13; // the years the date box takes, 1000 to 4000
  if (timed) S.time = t;
  if (q.get('tz') && T.valid(q.get('tz'))) { S.tz = q.get('tz'); S.tzAuto = false; }
  if (Object.hasOwn(LAYERS, q.get('layer'))) S.layer = q.get('layer');
  if (n('zoom') >= 12 && n('zoom') <= 15) S.zoom = Math.round(n('zoom'));
  S.names = q.get('names') === '1';
  const i = TAGS.indexOf(q.get('pin') || '-');
  if (S.pins[i]) S.active = i;
  const span = list('sun', 4);
  if (span) S.span = [[1, 12], [1, 12], [0, 23], [1, 24]].map(([a, b], i) => clamp(Math.round(span[i]), a, b));
  const view = { tab: ['year', 'cmp', 'pv'].find((k) => k === q.get('tab')), sun: span ? 'custom' : Object.keys(HEATS).find((k) => k === q.get('sun')), cam: list('cam', 3), look: list('look', 2), over: {} };
  for (const [k, on] of Object.entries(OVER)) view.over[k] = ['0', '1'].includes(q.get(k)) ? q.get(k) === '1' : !!on;
  return { time: timed, tz: !S.tzAuto, view };
}
// Straight after the first goTo, which puts the camera in its usual place.
export function showView(v) {
  const e = R.engine;
  $('o-names').checked = S.names;
  for (const [k, on] of Object.entries(v.over)) { const b = $(`o-${k}`); b.checked = on; b.onchange({ target: b }); }
  if (v.tab) showTab(v.tab);
  if (v.sun) { setHeat(v.sun); e.set_option('heat', 0); e.stop_heat(); } // goTo starts it once the terrain is in
  // The engine limits tilt, distance and field of view to what the mouse can reach.
  if (v.cam) { const [yaw, pitch, dist, la, lo] = v.cam; if (ok(la, lo)) e.look_at(la, lo); e.set_camera(turn(yaw) / DEG, pitch / DEG, dist, true); }
  if (v.look) { $('b-stand').click(); e.look(turn(v.look[0]) / DEG, v.look[1] / DEG); if (v.look[2] > 0) e.zoom(v.look[2] / DEG / FOV, 0.5, 0.5); e.set_camera(NaN, NaN, NaN, true); }
}
let urlT = 0;
export function writeUrl() { clearTimeout(urlT); urlT = setTimeout(putUrl, 400); }
function putUrl() {
  clearTimeout(urlT);
  if (R.exporting) return; // the camera is not the user's; the end of the export writes again
  const p = S.pins[0], q = new URLSearchParams({ lat: p.lat.toFixed(5), lon: p.lon.toFixed(5), time: Math.round(S.time), layer: S.layer, zoom: S.zoom });
  if (p.eye !== 2) q.set('h', p.eye);
  if (p.name) q.set('name', p.name);
  if (!S.tzAuto) q.set('tz', S.tz);
  if (S.pins.length > 1) q.set('pins', S.pins.slice(1).map((o) => [o.lat.toFixed(5), o.lon.toFixed(5), o.eye, o.name.replace(/;/g, ' ')].join(',')).join(';'));
  if (S.active > 0 && S.pins[S.active]) q.set('pin', TAGS[S.active]);
  if (S.tab !== 'day') q.set('tab', S.tab);
  if (S.heat) q.set('sun', S.heat === 'custom' ? S.span.join('_') : S.heat);
  if (S.names) q.set('names', 1);
  for (const [k, on] of Object.entries(OVER)) if ($(`o-${k}`).checked !== !!on) q.set(k, 1 - on);
  // Degrees and metres, then the point looked at unless that is the chosen pin.
  const c = R.engine.camera(), cam = (yaw, pitch, dist) => [+turn(yaw * DEG).toFixed(1), +(pitch * DEG).toFixed(1), Math.round(dist)].join('_');
  const on = pin(), at = Math.abs(c[3] - on.lat) < 1e-5 && Math.abs(c[4] - on.lon) < 1e-5 ? '' : `_${c[3].toFixed(5)}_${c[4].toFixed(5)}`, now = cam(c[0], c[1], c[2]) + at;
  if (now !== cam(...home(p.lat))) q.set('cam', now);
  if (c[6]) q.set('look', [c[7], c[8], c[9]].map((a, i) => +(i ? a * DEG : turn(a * DEG)).toFixed(1)).join('_'));
  history.replaceState(null, '', `?${q}`);
}
export async function share() {
  putUrl();
  const url = location.href;
  if (navigator.share && matchMedia('(pointer:coarse)').matches) try { return await navigator.share({ title: document.title, url }); } catch (e) { if (e.name === 'AbortError') return; }
  try { await navigator.clipboard.writeText(url); toast('Link copied. It opens this view.'); } catch { prompt('Copy this link', url); }
}
