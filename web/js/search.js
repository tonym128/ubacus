// Place search.
import { $, R, coord } from './state.js';
import { toast } from './ui.js';
import { goTo } from './place.js';

let qNet = null;
export function parseCoord(s) {
  const m = s.trim().match(/^(-?\d+(?:\.\d+)?)\s*°?\s*([NSns])?[\s,;/]+(-?\d+(?:\.\d+)?)\s*°?\s*([EWew])?$/);
  if (!m) return null;
  const la = +m[1] * (/s/i.test(m[2] || '') ? -1 : 1), lo = +m[3] * (/w/i.test(m[4] || '') ? -1 : 1);
  return Math.abs(la) <= 84 && Math.abs(lo) <= 180 ? [la, lo] : null;
}
export function showHits() {
  const ul = $('hits');
  ul.hidden = !R.hits.length;
  $('q').setAttribute('aria-expanded', !!R.hits.length);
  ul.replaceChildren(...R.hits.map((h, i) => { const li = document.createElement('li'); li.role = 'option'; li.id = `hit${i}`; li.setAttribute('aria-selected', i === R.sel); li.textContent = h.name; if (h.sub) { const s = document.createElement('small'); s.textContent = h.sub; li.append(s); } li.onpointerdown = (e) => { e.preventDefault(); pickHit(i); }; return li; }));
  if (R.sel >= 0) $('q').setAttribute('aria-activedescendant', `hit${R.sel}`); else $('q').removeAttribute('aria-activedescendant');
}
export function pickHit(i) { const h = R.hits[i]; if (!h) return; R.hits = []; R.sel = -1; showHits(); $('q').value = ''; $('q').blur(); goTo(h.lat, h.lon, { name: h.go ? '' : h.name }); }
export async function search(q) {
  const c = parseCoord(q);
  if (c) { R.hits = [{ name: `Go to ${coord({ lat: c[0], lon: c[1] })}`, lat: c[0], lon: c[1], go: true }]; R.sel = 0; return showHits(); }
  if (q.trim().length < 3) { R.hits = []; return showHits(); }
  qNet?.abort(); qNet = new AbortController();
  try {
    const r = await fetch(`https://photon.komoot.io/api/?limit=6&q=${encodeURIComponent(q.trim())}`, { signal: qNet.signal });
    if (!r.ok) throw new Error(r.status);
    R.hits = (await r.json()).features.map((f) => { const p = f.properties, [lon, lat] = f.geometry.coordinates, name = p.name || [p.housenumber, p.street].filter(Boolean).join(' '); return { name, lat, lon, sub: [...new Set([p.name && p.street, p.city, p.county, p.state, p.country].filter((v) => v && v !== name))].join(', ') }; }).filter((h) => h.name && Math.abs(h.lat) <= 84);
    if (!R.hits.length) toast(`Nothing found for “${q.trim()}”.`);
    R.sel = R.hits.length ? 0 : -1;
    showHits();
  } catch (e) { if (e.name !== 'AbortError') toast('Search is unavailable right now. You can paste coordinates or use the map.'); }
}
