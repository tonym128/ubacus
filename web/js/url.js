// The link in the address bar.
import * as T from './time.js';
import { LAYERS } from './tiles.js';
import { S } from './state.js';

// Understands Peakylight links too: lat, lon, time, tz, layer and zoom mean the same thing.
export function readUrl() {
  const q = new URLSearchParams(location.search), n = (k) => { const v = parseFloat(q.get(k)); return Number.isFinite(v) ? v : null; };
  const ok = (la, lo) => Math.abs(la) <= 84 && Math.abs(lo) <= 180;
  if (n('lat') !== null && n('lon') !== null && ok(n('lat'), n('lon'))) S.pins = [{ lat: n('lat'), lon: n('lon'), eye: n('h') ?? 2, name: (q.get('name') || '').slice(0, 120) }];
  for (const p of (q.get('pins') || '').split(';').filter(Boolean).slice(0, 3)) {
    const [la, lo, e, ...nm] = p.split(',');
    if (ok(+la, +lo) && la && lo) S.pins.push({ lat: +la, lon: +lo, eye: +e || 2, name: nm.join(',').slice(0, 120) });
  }
  if (n('time') !== null && Math.abs(n('time')) < 8e15) S.time = n('time');
  if (q.get('tz') && T.valid(q.get('tz'))) { S.tz = q.get('tz'); S.tzAuto = false; }
  if (LAYERS[q.get('layer')]) S.layer = q.get('layer');
  if (n('zoom') >= 12 && n('zoom') <= 15) S.zoom = Math.round(n('zoom'));
  return { time: n('time') !== null, tz: !S.tzAuto };
}
let urlT = 0;
export function writeUrl() {
  clearTimeout(urlT);
  urlT = setTimeout(() => {
    const p = S.pins[0], q = new URLSearchParams({ lat: p.lat.toFixed(5), lon: p.lon.toFixed(5), time: Math.round(S.time), layer: S.layer, zoom: S.zoom });
    if (p.eye !== 2) q.set('h', p.eye);
    if (p.name) q.set('name', p.name);
    if (!S.tzAuto) q.set('tz', S.tz);
    if (S.pins.length > 1) q.set('pins', S.pins.slice(1).map((o) => [o.lat.toFixed(5), o.lon.toFixed(5), o.eye, o.name.replace(/;/g, ' ')].join(',')).join(';'));
    history.replaceState(null, '', `?${q}`);
  }, 400);
}
