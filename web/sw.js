// Offline shell. Map tiles live in their own cache, managed by the tile workers.
const V = 'ubacus-__BUILD__';
const SHELL = ['./', 'index.html', 'app.css', 'icon.svg', 'manifest.webmanifest', 'js/app.js', 'js/state.js', 'js/url.js', 'js/ui.js', 'js/place.js', 'js/time-control.js', 'js/panel.js', 'js/sunmap.js', 'js/sunniest.js', 'js/search.js', 'js/reports.js', 'js/playback.js', 'js/loop.js', 'js/input.js', 'js/time.js', 'js/tiles.js', 'js/worker.js', 'js/weather.js', 'js/charts.js', 'js/map2d.js', 'js/export.js', 'js/ics.js', 'about.html', 'about.css', 'js/about.js', 'about/data.json', 'fonts/barlow-condensed-latin-700-normal.woff2', 'wasm/ubacus.js', 'wasm/ubacus_bg.wasm', ...[400, 500, 600].map((w) => `fonts/barlow-semi-condensed-latin-${w}-normal.woff2`)];
addEventListener('install', (e) => e.waitUntil(caches.open(V).then((c) => c.addAll(SHELL.map((u) => new Request(u, { cache: 'reload' })))).then(() => skipWaiting())));
addEventListener('activate', (e) => e.waitUntil((async () => {
  for (const k of await caches.keys()) if (k.startsWith('ubacus-') && k !== V && !k.startsWith('ubacus-tiles')) await caches.delete(k);
  await clients.claim();
})()));
addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin) return;
  e.respondWith(caches.open(V).then((c) => c.match(e.request, { ignoreSearch: true })).then((r) => r || fetch(e.request)));
});
