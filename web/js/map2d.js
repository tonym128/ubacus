// A tiny slippy map for hopping around the world before diving into 3D.
import { to_merc, from_merc } from '../wasm/ubacus.js';
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
export class FlatMap {
  constructor(cv, onPick) {
    Object.assign(this, { cv, onPick, z: 9, x: 0.5, y: 0.5, imgs: new Map(), pins: [] });
    this.url = (z, x, y) => `https://server.arcgisonline.com/ArcGIS/rest/services/World_Topo_Map/MapServer/tile/${z}/${y}/${x}`;
    const ptr = new Map();
    let moved = 0, gap = 0;
    cv.addEventListener('pointerdown', (e) => { cv.setPointerCapture(e.pointerId); ptr.set(e.pointerId, [e.offsetX, e.offsetY]); if (ptr.size === 1) moved = 0; gap = 0; });
    cv.addEventListener('pointermove', (e) => {
      const p = ptr.get(e.pointerId); if (!p) return;
      const s = 256 * 2 ** this.z, dx = e.offsetX - p[0], dy = e.offsetY - p[1];
      ptr.set(e.pointerId, [e.offsetX, e.offsetY]);
      this.x -= dx / s / ptr.size; this.y = clamp(this.y - dy / s / ptr.size, 0, 1);
      moved += Math.abs(dx) + Math.abs(dy);
      if (ptr.size === 2) { const [a, b] = [...ptr.values()], d = Math.hypot(a[0] - b[0], a[1] - b[1]); if (gap) this.zoom(Math.log2(d / gap), (a[0] + b[0]) / 2, (a[1] + b[1]) / 2); gap = d; }
      this.draw();
    });
    const up = (e) => { const had = ptr.delete(e.pointerId); if (had && e.type === 'pointerup' && moved < 6 && !ptr.size) this.onPick(...this.at(e.offsetX, e.offsetY)); };
    cv.addEventListener('pointerup', up); cv.addEventListener('pointercancel', up);
    cv.addEventListener('wheel', (e) => { e.preventDefault(); this.zoom(clamp(-e.deltaY / 240, -1, 1), e.offsetX, e.offsetY); }, { passive: false });
    cv.addEventListener('keydown', (e) => {
      const s = 60 / 256 / 2 ** this.z, k = { ArrowLeft: [-s, 0], ArrowRight: [s, 0], ArrowUp: [0, -s], ArrowDown: [0, s] }[e.key];
      if (k) { this.x += k[0]; this.y = clamp(this.y + k[1], 0, 1); this.draw(); } else if (e.key === '+' || e.key === '=') this.zoom(1); else if (e.key === '-') this.zoom(-1); else if (e.key === 'Enter') this.onPick(...this.at(cv.clientWidth / 2, cv.clientHeight / 2)); else return;
      e.preventDefault();
    });
    new ResizeObserver(() => this.draw()).observe(cv);
  }
  at(px, py) { const s = 256 * 2 ** this.z; return from_merc(this.x + (px - this.cv.clientWidth / 2) / s, this.y + (py - this.cv.clientHeight / 2) / s); }
  zoom(d, px = this.cv.clientWidth / 2, py = this.cv.clientHeight / 2) {
    const ox = px - this.cv.clientWidth / 2, oy = py - this.cv.clientHeight / 2, s0 = 256 * 2 ** this.z;
    this.z = clamp(this.z + d, 2, 16);
    const s1 = 256 * 2 ** this.z;
    this.x += ox / s0 - ox / s1; this.y = clamp(this.y + oy / s0 - oy / s1, 0, 1);
    this.draw();
  }
  show(lat, lon, pins) { [this.x, this.y] = to_merc(lat, lon); this.pins = pins; this.draw(); }
  draw() { if (!this.raf) this.raf = requestAnimationFrame(() => { this.raf = 0; this.paint(); }); }
  paint() {
    const cv = this.cv, w = cv.clientWidth, h = cv.clientHeight, dpr = Math.min(devicePixelRatio || 1, 2);
    if (!w) return;
    if (cv.width !== w * dpr || cv.height !== h * dpr) { cv.width = w * dpr; cv.height = h * dpr; }
    const g = cv.getContext('2d');
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.fillStyle = '#1a2133'; g.fillRect(0, 0, w, h);
    const z = Math.round(this.z), n = 2 ** z, t = 256 * 2 ** (this.z - z), want = new Set();
    const cx = this.x * n, cy = this.y * n;
    for (let j = Math.floor(cy - h / 2 / t); j <= cy + h / 2 / t; j++) for (let i = Math.floor(cx - w / 2 / t); i <= cx + w / 2 / t; i++) {
      if (j < 0 || j >= n) continue;
      const u = this.url(z, ((i % n) + n) % n, j), x = w / 2 + (i - cx) * t, y = h / 2 + (j - cy) * t;
      want.add(u);
      let im = this.imgs.get(u);
      if (!im) { im = new Image(); im.onload = () => this.draw(); im.src = u; this.imgs.set(u, im); }
      if (im.complete && im.naturalWidth) g.drawImage(im, x, y, t + 0.5, t + 0.5);
    }
    if (this.imgs.size > 400) for (const k of this.imgs.keys()) if (!want.has(k)) { this.imgs.delete(k); if (this.imgs.size < 300) break; }
    for (const p of this.pins) {
      const [mx, my] = to_merc(p.lat, p.lon);
      const x = w / 2 + (mx - this.x) * n * t, y = h / 2 + (my - this.y) * n * t;
      g.beginPath(); g.arc(x, y, 11, 0, 7); g.fillStyle = p.color; g.fill(); g.lineWidth = 3; g.strokeStyle = '#10141f'; g.stroke();
      g.fillStyle = '#10141f'; g.font = '600 13px "Barlow Semi Condensed",sans-serif'; g.textAlign = 'center'; g.fillText(p.tag, x, y + 4.5);
    }
  }
}
