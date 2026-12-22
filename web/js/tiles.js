// Tile sources and a prioritised request queue over a small worker pool.
const DEM = ['https://s3.amazonaws.com/elevation-tiles-prod', 'https://elevation-tiles-prod.s3.amazonaws.com'];
const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
export const LAYERS = {
  satellite: {
    name: 'Satellite', gain: 1.35, levels: [4, 2, 0, -2, -4], max: 17,
    url: (z, x, y) => `${ESRI}/World_Imagery/MapServer/tile/${z}/${y}/${x}?blankTile=false`,
    over: (z, x, y) => [`${ESRI}/Reference/World_Transportation/MapServer/tile/${z}/${y}/${x}`, `${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/${z}/${y}/${x}`],
    credit: 'Imagery © Esri, Maxar, Earthstar Geographics and the GIS user community',
  },
  opentopo: {
    name: 'Topographic', gain: 0.75, levels: [2, 0, -2], max: 16,
    url: (z, x, y) => `https://${'abc'[(x + y) % 3]}.tile.opentopomap.org/${z}/${x}/${y}.png`,
    credit: 'Map © OpenStreetMap contributors, SRTM; style © OpenTopoMap (CC-BY-SA)',
  },
  osm: {
    name: 'Streets', gain: 0.75, levels: [3, 1, -1], max: 17,
    url: (z, x, y) => `https://tile.openstreetmap.org/${z}/${x}/${y}.png`,
    credit: 'Map © OpenStreetMap contributors',
  },
  relief: { name: 'Relief', gain: 1, levels: [], max: 0, url: null, credit: '' },
};
export const demUrl = (z, x, y) => `${DEM[(x + y) % 2]}/terrarium/${z}/${x}/${y}.png`;

export class Pool {
  constructor(module) {
    const n = Math.min(4, Math.max(2, (navigator.hardwareConcurrency || 4) >> 1));
    this.workers = Array.from({ length: n }, () => {
      const w = new Worker(new URL('./worker.js', import.meta.url), { type: 'module' });
      w.postMessage({ init: module });
      w.onmessage = (e) => this.done(e.data);
      return w;
    });
    this.queue = { dem: [], img: [] };
    this.busy = { dem: 0, img: 0 };
    this.live = new Map();
    this.id = 0;
    // Elevation answers the question, so imagery never takes its slots.
    this.max = { dem: 12, img: 10 };
  }
  // Lower `pri` goes first.
  load(job, pri) {
    touch([job.url, ...(job.over || [])]);
    return new Promise((ok) => { this.queue[job.kind].push({ job, pri, ok, seq: this.id++ }); this.sorted = false; queueMicrotask(() => this.pump()); });
  }
  pump() {
    for (const kind of ['dem', 'img']) {
      const list = this.queue[kind];
      if (!this.sorted) list.sort((a, b) => b.pri - a.pri || b.seq - a.seq);
      while (this.busy[kind] < this.max[kind] && list.length) {
        const q = list.pop(), id = ++this.id;
        q.w = this.workers[id % this.workers.length];
        this.live.set(id, q);
        this.busy[kind]++;
        q.w.postMessage({ id, ...q.job });
      }
    }
    this.sorted = true;
  }
  done(m) {
    const q = this.live.get(m.id);
    if (!q) { m.bmp?.close?.(); return; }
    this.live.delete(m.id);
    this.busy[q.job.kind]--;
    q.ok(m);
    this.pump();
  }
  // Drop everything queued or in flight that matches.
  cancel(match = () => true) {
    for (const k in this.queue) this.queue[k] = this.queue[k].filter((q) => { if (match(q.job)) { q.ok({ aborted: true }); return false; } return true; });
    for (const [id, q] of this.live) if (match(q.job)) { q.w.postMessage({ abort: id }); this.live.delete(id); this.busy[q.job.kind]--; q.ok({ aborted: true }); }
  }
}

// When each tile was last asked for, by URL. Cache Storage does not say, and refreshing an entry means rewriting it.
async function used(run) {
  const d = await new Promise((ok, no) => {
    const o = indexedDB.open('ubacus-tiles', 1);
    o.onupgradeneeded = () => o.result.createObjectStore('used');
    o.onsuccess = () => ok(o.result);
    o.onerror = () => no(o.error);
  });
  try {
    return await new Promise((ok, no) => {
      const t = d.transaction('used', 'readwrite'), out = run(t.objectStore('used'));
      t.oncomplete = () => ok(out);
      t.onabort = () => no(t.error);
    });
  } finally { d.close(); }
}
// Going somewhere asks for all its tiles at once, so this is one transaction per place, begun before any tile is stored.
let asked = new Set(), saved = Promise.resolve();
function touch(urls) {
  if (!asked.size) saved = saved.then(() => {
    const now = Date.now(), list = asked;
    asked = new Set();
    return used((s) => { for (const u of list) s.put(now, u); });
  }).catch(() => { /* storage unavailable */ });
  for (const u of urls) asked.add(u);
}
// The tiles to drop: least recently used first. Those never recorded go before the rest, in the order given.
export function stale(urls, last, max) {
  const t = (u) => last.get(u) ?? 0;
  return [...urls].sort((a, b) => t(a) - t(b)).slice(0, Math.max(0, urls.length - max));
}
// Keep the tile cache from growing without bound.
export async function trimCache(max = 4000) {
  try {
    const c = await caches.open('ubacus-tiles-v1'), urls = (await c.keys()).map((r) => r.url);
    if (urls.length <= max) return;
    await saved;
    const last = new Map(), have = new Set(urls), old = Date.now() - 864e5;
    await used((s) => {
      s.openCursor().onsuccess = ({ target: { result: q } }) => {
        if (!q) return;
        last.set(q.key, q.value);
        // Forget tiles that are gone, but not ones another tab may still be fetching.
        if (q.value < old && !have.has(q.key)) q.delete();
        q.continue();
      };
    }).catch(() => {});
    for (const u of stale(urls, last, max)) await c.delete(u);
  } catch { /* storage unavailable */ }
}
