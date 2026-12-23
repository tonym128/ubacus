// Pointer, keyboard, buttons and chart tooltips.
import * as T from './time.js';
import { LAYERS } from './tiles.js';
import * as Ch from './charts.js';
import { FlatMap } from './map2d.js';
import { $, R, S, TAGS, canvas, coord, pin, pinTag } from './state.js';
import { exporter, makeCsv, makeIcs, makePdf, openReport, runExport } from './reports.js';
import { share, writeUrl } from './url.js';
import { compass, placing, progress, tip, toast } from './ui.js';
import { addPin, applyZone, goTo, loadImagery, movePin, pinsChanged, selectPin } from './place.js';
import { setDay, setTime, shiftDay, yearOf } from './time-control.js';
import { refresh, showTab } from './panel.js';
import { HEATS, queueHeat, setHeat, startHeat } from './sunmap.js';
import { clearBest, findBest } from './sunniest.js';
import { parseCoord, pickHit, search, showHits } from './search.js';
import { play } from './playback.js';
import { pinAt, resize } from './loop.js';

export function wire() {
  const ptr = new Map();
  let moved = 0, pinch = null, hover = 0;
  const uv = (e) => [e.clientX / innerWidth, e.clientY / innerHeight];
  canvas.addEventListener('pointerdown', (e) => { canvas.setPointerCapture(e.pointerId); ptr.set(e.pointerId, { x: e.clientX, y: e.clientY, pan: e.button === 2 || e.button === 1 || e.shiftKey || e.ctrlKey }); if (ptr.size === 1) moved = 0; pinch = null; $('spot').hidden = true; $('pop-layers').hidden = true; $('b-layers').setAttribute('aria-expanded', false); });
  canvas.addEventListener('pointermove', (e) => {
    const p = ptr.get(e.pointerId);
    if (!p) {
      if (S.heat && e.pointerType === 'mouse' && e.timeStamp - hover > 40) {
        hover = e.timeStamp;
        const q = R.engine.pick(...uv(e)), h = q.length ? R.engine.heat_at(q[0], q[1]) : NaN;
        if (Number.isFinite(h)) tip(`${h.toFixed(1)} h of sun\n${Math.round(q[2])} m`, e.clientX, e.clientY); else $('tip').hidden = true;
      }
      return;
    }
    const dx = e.clientX - p.x, dy = e.clientY - p.y;
    p.x = e.clientX; p.y = e.clientY;
    moved += Math.abs(dx) + Math.abs(dy);
    if (ptr.size === 1) { if (p.pan) R.engine.pan(dx / innerHeight, dy / innerHeight); else R.engine.orbit(dx / innerHeight, dy / innerHeight); } else if (ptr.size === 2) {
      const [a, b] = [...ptr.values()], c = { d: Math.hypot(a.x - b.x, a.y - b.y), t: Math.atan2(b.y - a.y, b.x - a.x), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      if (pinch) {
        R.engine.zoom(Math.max(0.5, Math.min(2, pinch.d / Math.max(c.d, 1))), c.x / innerWidth, c.y / innerHeight);
        let r = c.t - pinch.t; if (r > Math.PI) r -= 2 * Math.PI; if (r < -Math.PI) r += 2 * Math.PI;
        R.engine.orbit(-r / 3.2, 0);
        R.engine.pan((c.x - pinch.x) / innerHeight, (c.y - pinch.y) / innerHeight);
      }
      pinch = c;
    }
  });
  const up = (e) => {
    const had = ptr.delete(e.pointerId);
    pinch = null;
    if (!had || ptr.size || moved > 6 || e.type !== 'pointerup' || e.button > 0) return;
    const on = S.mode ? undefined : pinAt(e.clientX, e.clientY);
    if (on !== undefined) return selectPin(on);
    const q = R.engine.pick(...uv(e));
    if (!q.length) return;
    if (S.mode) { const m = S.mode; placing(0); if (m === 'add') addPin(q[0], q[1]); else movePin(q[0], q[1]); return; }
    const s = $('spot'), h = R.engine.heat_at(q[0], q[1]);
    s.firstElementChild.textContent = `${coord({ lat: q[0], lon: q[1] })}\n${Math.round(q[2])} m${Number.isFinite(h) ? ` · ${h.toFixed(1)} h of sun` : ''}`;
    s.querySelector('[data-do=move]').textContent = `Move pin ${pinTag() && `${pinTag()} `}here`;
    s.hidden = false;
    s.style.left = `${Math.min(e.clientX + 12, innerWidth - 205)}px`; s.style.top = `${Math.min(e.clientY + 12, innerHeight - 170)}px`;
    s.onclick = (ev) => { const d = ev.target.dataset.do; if (!d) return; s.hidden = true; if (d === 'add') addPin(q[0], q[1]); else movePin(q[0], q[1]); };
  };
  canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up);
  canvas.addEventListener('pointerleave', () => { $('tip').hidden = true; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  canvas.addEventListener('wheel', (e) => { e.preventDefault(); R.engine.zoom(Math.exp(Math.max(-0.5, Math.min(0.5, e.deltaY * (e.deltaMode ? 0.04 : 0.0013) * (e.ctrlKey ? 5 : 1)))), ...uv(e)); $('spot').hidden = true; }, { passive: false });
  // The engine keeps everything but the pictures in ordinary memory, so only those are rebuilt.
  const RESET = 'The graphics driver reset. Restoring the view.', RELOAD = 'The graphics driver reset and the view did not come back. Reload the page to continue.';
  // An export can notice the loss first, and what it said must stay up.
  let resetT = 0;
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); R.lost = true; R.resets++; if ($('toast').hidden || !$('toast').textContent.includes('graphics driver')) toast(RESET, 1e9); clearTimeout(resetT); resetT = setTimeout(() => toast(RELOAD, 1e9), 1e4); });
  canvas.addEventListener('webglcontextrestored', () => {
    try { R.engine.restore(); } catch (e) { console.error(e); return; } // the message to reload is still on its way
    R.lost = false; R.carpetImg = null;
    clearTimeout(resetT);
    if ([RESET, RELOAD].includes($('toast').textContent)) $('toast').hidden = true;
    loadImagery();
    if (S.heat) startHeat();
    refresh();
  });
  addEventListener('keydown', (e) => {
    if (e.target.matches('input,select,textarea') || document.querySelector('dialog[open]') || e.metaKey || e.ctrlKey || e.altKey) return;
    const k = e.key, st = 0.04;
    if (k === 'Escape') { placing(0); $('spot').hidden = true; $('pop-layers').hidden = true; $('b-layers').setAttribute('aria-expanded', false); } else if (e.target === canvas && k.startsWith('Arrow')) { R.engine[e.shiftKey ? 'pan' : 'orbit'](k === 'ArrowLeft' ? st : k === 'ArrowRight' ? -st : 0, k === 'ArrowUp' ? st : k === 'ArrowDown' ? -st : 0); e.preventDefault(); } else if (k === '+' || k === '=') R.engine.zoom(0.85, 0.5, 0.5); else if (k === '-') R.engine.zoom(1.18, 0.5, 0.5); else if (k === '/') { $('q').focus(); e.preventDefault(); } else if (k === ' ' && !e.target.matches('button')) { play(S.play ? null : 'day'); e.preventDefault(); } else if (k === ',') shiftDay(-1); else if (k === '.') shiftDay(1);
  });

  // search
  const q = $('q');
  q.addEventListener('input', () => { clearTimeout(R.qT); R.qT = setTimeout(() => search(q.value), parseCoord(q.value) ? 0 : 320); });
  q.addEventListener('keydown', (e) => { if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { if (R.hits.length) { R.sel = (R.sel + (e.key === 'ArrowDown' ? 1 : -1) + R.hits.length) % R.hits.length; showHits(); } e.preventDefault(); } else if (e.key === 'Enter') { if (R.hits.length) pickHit(Math.max(R.sel, 0)); else search(q.value); } else if (e.key === 'Escape') { R.hits = []; showHits(); } });
  q.addEventListener('blur', () => { R.hits = []; showHits(); });
  $('b-me').onclick = () => { if (!navigator.geolocation) return toast('This browser cannot share a location.'); progress('Finding you', 0.3); navigator.geolocation.getCurrentPosition((p) => { progress('', 1); goTo(p.coords.latitude, p.coords.longitude); }, () => { progress('', 1); toast('Your location was not available. You can search or use the map instead.'); }, { timeout: 15000 }); };
  let flat;
  $('b-map').onclick = () => { $('dlg-map').showModal(); flat ||= new FlatMap($('flat'), (la, lo) => { $('dlg-map').close(); if (Math.abs(la) > 84) return toast('That is too close to the pole for this map.'); goTo(la, lo); }); flat.show(S.pins[0].lat, S.pins[0].lon, S.pins.map((p, i) => ({ ...p, color: Ch.C.pins[i], tag: TAGS[i] }))); };

  // time
  $('r-day').oninput = (e) => { play(null); S.drag = true; setTime(S.day[0] + +e.target.value / 1440 * (S.day[1] - S.day[0]) - (+e.target.value >= 1440 ? 1 : 0)); };
  $('r-day').onchange = () => { S.drag = false; };
  $('r-year').oninput = (e) => { play(null); setDay(+e.target.value); };
  $('date').onchange = (e) => { const [y, m, d] = e.target.value.split('-').map(Number); if (y > 1000 && y < 4000) { const p = T.parts(S.time, S.tz); setTime(T.zoned(y, m, d, p.h, p.mi, S.tz)); } };
  $('b-prev').onclick = () => shiftDay(-1); $('b-next').onclick = () => shiftDay(1); $('b-now').onclick = () => { play(null); setTime(Date.now()); };
  $('p-day').onclick = () => play(S.play === 'day' ? null : 'day'); $('p-year').onclick = () => play(S.play === 'year' ? null : 'year');
  document.querySelectorAll('[data-jump]').forEach((b) => { b.onclick = () => { play(null); setTime(+b.dataset.t); }; });

  // panel
  const tabs = ['day', 'year', 'cmp', 'pv'];
  tabs.forEach((t, i) => { $(`t-${t}`).onclick = () => { showTab(t); panel(true); }; $(`t-${t}`).onkeydown = (e) => { const d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (d) { const n = tabs[(i + d + 4) % 4]; showTab(n); $(`t-${n}`).focus(); } }; });
  const panel = (on) => { $('panel').classList.toggle('down', !on); $('grip').setAttribute('aria-expanded', on); };
  $('grip').onclick = () => panel($('panel').classList.contains('down'));
  $('panel').querySelector('.place').onclick = () => { if (innerWidth <= 820) panel($('panel').classList.contains('down')); };
  if (innerWidth <= 820) panel(false);
  $('b-add').onclick = () => placing('add');
  for (const id of ['s-use', 's-off', 's-tilt', 's-az']) $(id).oninput = refresh;
  $('b-report').onclick = openReport;
  $('r-table').onclick = (e) => { const t = e.target.dataset?.t; if (t) { setTime(+t); $('dlg-report').close(); } };

  // tools
  $('b-north').onclick = () => { const c = R.engine.camera(); if (c[6]) R.engine.look(0, c[8]); else R.engine.set_camera(0, NaN, NaN, false); };
  $('b-heat').onclick = () => setHeat(S.heat ? null : 'year');
  $('heat-kind').replaceChildren(...Object.entries(HEATS).map(([k, s]) => { const b = document.createElement('button'); b.dataset.k = k; b.textContent = s; b.onclick = () => setHeat(k); return b; }));
  const hours = (a) => Array.from({ length: 24 }, (_, i) => [`${String(i + a).padStart(2, '0')}:00`, i + a]), months = T.MONTHS.map((m, i) => [m, i + 1]);
  $('period').querySelectorAll('select').forEach((s, i) => { for (const o of [months, months, hours(0), hours(1)][i]) s.add(new Option(...o)); s.value = S.span[i]; s.onchange = () => { S.span[i] = +s.value; queueHeat(); writeUrl(); }; });
  $('b-best').onclick = () => { if ($('best-say').textContent) clearBest(true); else findBest(); };
  $('best-slope').onchange = $('best-dist').onchange = () => { if ($('best-say').textContent) findBest(); };
  $('b-stand').onclick = () => { const on = $('b-stand').getAttribute('aria-pressed') !== 'true'; $('b-stand').setAttribute('aria-pressed', on); R.engine.stand(on); if (!on) R.engine.look_at_pin(false); };
  $('b-layers').onclick = () => { const p = $('pop-layers'); p.hidden = !p.hidden; $('b-layers').setAttribute('aria-expanded', !p.hidden); };
  $('b-share').onclick = share;
  $('b-export').onclick = () => $('dlg-export').showModal();
  $('layer').replaceChildren(...Object.entries(LAYERS).map(([k, l]) => { const b = document.createElement('button'); b.dataset.k = k; b.textContent = l.name; b.onclick = () => { S.layer = k; marks(); loadImagery(); writeUrl(); }; return b; }));
  const marks = () => { for (const b of $('layer').children) b.setAttribute('aria-pressed', b.dataset.k === S.layer); $('o-names').disabled = S.layer !== 'satellite'; };
  marks();
  $('o-names').onchange = (e) => { S.names = e.target.checked; loadImagery(); };
  $('o-path').onchange = (e) => R.engine.set_option('path', +e.target.checked);
  $('o-contours').onchange = (e) => R.engine.set_option('contours', e.target.checked ? { 12: 100, 13: 50, 14: 20, 15: 10 }[S.zoom] : 0);
  $('o-clouds').onchange = (e) => R.engine.set_option('clouds', +e.target.checked);
  for (const id of ['o-names', 'o-path', 'o-contours', 'o-clouds']) $(id).addEventListener('change', writeUrl);
  $('o-zoom').value = S.zoom;
  $('o-zoom').onchange = (e) => { S.zoom = +e.target.value; $('o-contours').onchange({ target: $('o-contours') }); goTo(S.pins[0].lat, S.pins[0].lon, { keep: true }); };
  $('o-eye').onchange = (e) => { const v = Math.max(0, Math.min(300, +e.target.value || 0)); e.target.value = pin().eye = v; pinsChanged(); };
  const zones = Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [];
  for (const z of new Set(['UTC', ...zones, S.tz])) $('o-tz').add(new Option(z.replace(/_/g, ' '), z));
  $('o-tz').onchange = (e) => { S.tzAuto = false; applyZone(e.target.value, true); writeUrl(); };

  // export
  $('x-png').onclick = () => runExport('Picture', () => exporter.image());
  $('x-mp4').onclick = () => runExport('Video', (p) => exporter.video({ kind: $('x-kind').value, seconds: +$('x-len').value, spin: $('x-spin').checked }, p));
  $('x-pdf').onclick = makePdf; $('r-pdf').onclick = () => { $('dlg-report').close(); makePdf(); };
  $('x-csv').onclick = makeCsv; $('r-csv').onclick = makeCsv; $('x-ics').onclick = makeIcs;
  $('x-stop').onclick = () => { R.stop = true; };
  $('dlg-export').addEventListener('close', () => { R.stop = true; });

  // chart tooltips
  const tips = {
    'c-sky': (h) => `${compass(h.az)} ${h.az.toFixed(0)}°\nSkyline ${h.alt.toFixed(1)}° high, ${h.dist < 950 ? `${h.dist.toFixed(0)} m` : `${(h.dist / 1000).toFixed(1)} km`} away`,
    'c-carpet': (h) => { const y = yearOf(S.active); if (!y) return null; const d = y[h.day]; return `${T.dateStr(d.noon, S.tz, { day: 'numeric', month: 'long' })}, ${T.clock(d.start + h.minute * 6e4, S.tz)}\n${T.dur(d.lit)} of direct sun`; },
    'c-months': (i) => `${T.MONTHS[i]}: ${S.mo.got[i].toFixed(1)} h of sun\n${S.mo.lost[i].toFixed(1)} h lost to terrain`,
    'c-pv': (i) => `${T.MONTHS[i]}: ${S.pv.got[i].toFixed(2)} kWh a day\n${S.pv.lost[i].toFixed(2)} kWh lost to terrain`,
    'c-lines': (i) => `${T.dateStr(S.starts[i] + 432e5, S.tz, { day: 'numeric', month: 'long' })}\n${S.lines.map((l, k) => `${S.pins[k].name || TAGS[k]}: ${(l.v[i] ?? 0).toFixed(1)} h`).join('\n')}`,
  };
  for (const [id, f] of Object.entries(tips)) {
    $(id).addEventListener('pointermove', (e) => { const h = $(id).hit?.(e.offsetX, e.offsetY), s = h === null || h === undefined ? null : f(h); if (s) tip(s, e.clientX, e.clientY); else $('tip').hidden = true; });
    $(id).addEventListener('pointerleave', () => { $('tip').hidden = true; });
  }
  $('c-carpet').addEventListener('click', (e) => { const h = $('c-carpet').hit?.(e.offsetX, e.offsetY); if (h) { play(null); const p = T.parts(S.starts[h.day] + 432e5, S.tz); setTime(T.zoned(p.y, p.m, p.d, 0, h.minute, S.tz)); } });
  const strip = (id, f) => { $(id).addEventListener('pointermove', (e) => tip(f(Math.max(0, Math.min(1, e.offsetX / e.target.clientWidth))), e.clientX, e.clientY - 62)); $(id).addEventListener('pointerleave', () => { $('tip').hidden = true; }); };
  strip('r-day', (f) => { const t = S.day[0] + f * (S.day[1] - S.day[0]), on = R.engine.pin_ready(S.active) && R.day?.windows.some(([a, b]) => t >= a && t <= b); return `${T.clock(t, S.tz)}\n${on ? 'Direct sun' : R.day && (R.day.always || (t > R.day.rise && t < R.day.set)) ? (R.engine.pin_ready(S.active) ? 'Behind terrain' : 'Daylight') : 'No sun'}`; });
  strip('r-year', (f) => { const y = yearOf(S.active), i = Math.min(S.starts.length - 2, Math.floor(f * (S.starts.length - 1))); return `${T.dateStr(S.starts[i] + 432e5, S.tz, { day: 'numeric', month: 'long' })}${y ? `\n${T.dur(y[i].lit)} of direct sun` : ''}`; });
  addEventListener('resize', resize);
}
