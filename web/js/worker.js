// Fetches tiles off the main thread, keeps them in Cache Storage, and decodes them.
// Elevation PNGs are decoded in WebAssembly rather than through a canvas: browsers that add
// anti-fingerprinting noise to canvas reads would otherwise corrupt the heights.
import init, { decode_terrarium } from '../wasm/ubacus.js';
let ready;
const TILES = 'ubacus-tiles-v1';
const store = self.caches ? caches.open(TILES).catch(() => null) : Promise.resolve(null);
const live = new Map();

async function get(url, signal) {
  const c = await store;
  const hit = c && await c.match(url);
  if (hit) return hit;
  for (let i = 0; ; i++) {
    try {
      const r = await fetch(url, { signal, mode: 'cors' });
      if (r.ok) { if (c) c.put(url, r.clone()).catch(() => {}); return r; }
      if (r.status < 500 && r.status !== 429) throw Object.assign(new Error(`HTTP ${r.status}`), { final: true });
      throw new Error(`HTTP ${r.status}`);
    } catch (e) {
      if (e.name === 'AbortError' || e.final || i >= 2) throw e;
      await new Promise((r) => setTimeout(r, 400 * 3 ** i));
    }
  }
}
onmessage = async ({ data: m }) => {
  if (m.init) { ready = init({ module_or_path: m.init }); return; }
  if (m.abort) { live.get(m.abort)?.abort(); return; }
  const ac = new AbortController();
  live.set(m.id, ac);
  try {
    if (m.kind === 'dem') {
      await ready;
      const b = new Uint8Array(await (await get(m.url, ac.signal)).arrayBuffer());
      const h = decode_terrarium(b, m.z, m.x, m.y);
      postMessage({ id: m.id, h }, [h.buffer]);
    } else {
      const opt = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
      let bmp = await createImageBitmap(await (await get(m.url, ac.signal)).blob(), opt);
      if (m.over?.length) {
        const cv = new OffscreenCanvas(256, 256), g = cv.getContext('2d');
        g.drawImage(bmp, 0, 0, 256, 256);
        for (const u of m.over) {
          try { g.drawImage(await createImageBitmap(await (await get(u, ac.signal)).blob()), 0, 0, 256, 256); } catch (e) { if (e.name === 'AbortError') throw e; }
        }
        bmp = cv.transferToImageBitmap();
      } else if (bmp.width !== 256) bmp = await createImageBitmap(bmp, { resizeWidth: 256, resizeHeight: 256 });
      postMessage({ id: m.id, bmp }, [bmp]);
    }
  } catch (e) {
    postMessage({ id: m.id, err: String(e?.message || e), aborted: e?.name === 'AbortError' });
  }
  live.delete(m.id);
};
