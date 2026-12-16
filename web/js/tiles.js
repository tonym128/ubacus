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

// Keep the tile cache from growing without bound: oldest entries go first.
export async function trimCache(max = 4000) {
  try {
    const c = await caches.open('ubacus-tiles-v1'), k = await c.keys();
    for (const r of k.slice(0, Math.max(0, k.length - max))) await c.delete(r);
  } catch { /* storage unavailable */ }
}
