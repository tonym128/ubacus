// Start here: load the engine, then go to the first place.
import init, { Engine } from '../wasm/ubacus.js';
import { Pool } from './tiles.js';
import * as W from './weather.js';
import { R, S, canvas, text } from './state.js';
import { exporter } from './reports.js';
import { readUrl, showView } from './url.js';
import { applyZone, goTo } from './place.js';
import { dayInfo, setTime, yearOf } from './time-control.js';
import { frame, resize } from './loop.js';
import { wire } from './input.js';

(async () => {
  try {
    const url = new URL('../wasm/ubacus_bg.wasm', import.meta.url);
    const mod = await WebAssembly.compileStreaming(fetch(url)).catch(async () => WebAssembly.compile(await (await fetch(url)).arrayBuffer()));
    await init({ module_or_path: mod });
    const small = matchMedia('(pointer:coarse)').matches, q = +(new URLSearchParams(location.search).get('quality') ?? (small ? 1 : 2));
    R.engine = new Engine(canvas, q);
    R.pool = new Pool(mod);
  } catch (e) {
    console.error(e);
    text('p-name', 'This browser cannot run Ubacus');
    text('d-say', `${e.message || e}. Try a current version of Chrome, Edge, Firefox or Safari with hardware acceleration turned on.`);
    return;
  }
  const had = readUrl();
  if (!had.tz) S.tz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  S.opening = !had.time; S.hold = had.time;
  wire();
  resize();
  const t = S.time;
  S.time = NaN;
  S.weather = W.typical(S.pins[0].lat, S.pins[0].lon);
  // Set the clock before the first frame so nothing flashes; the place follows immediately.
  goTo(S.pins[0].lat, S.pins[0].lon, { keep: true, name: S.pins[0].name });
  setTime(t);
  if (S.opening) { const h = S.tz; applyZone(h, true); S.opening = true; }
  showView(had.view);
  requestAnimationFrame((n) => { R.last = n; frame(n); });
  if ('serviceWorker' in navigator && location.hostname !== 'localhost' && !R.exporting) navigator.serviceWorker.register('sw.js').catch(() => {});
  window.ubacus = { engine: R.engine, state: S, exporter, yearOf, dayInfo };
})();
