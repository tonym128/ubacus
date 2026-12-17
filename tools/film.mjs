// Films the about page's videos and gathers its data, using the built app itself.
// Run ./build.sh first, then: node tools/film.mjs [names...]   Needs ffmpeg and Chromium (CHROME=/path).
// Output goes to web/about/. Every frame is rendered at 2560 x 1440 and scaled down.
import { chromium } from 'playwright-core';
import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(import.meta.dirname, '../dist'), out = path.resolve(import.meta.dirname, '../web/about');
const tmp = path.resolve(import.meta.dirname, '../tests/out/film');
fs.mkdirSync(out, { recursive: true }); fs.mkdirSync(tmp, { recursive: true });
const types = { html: 'text/html', js: 'text/javascript', wasm: 'application/wasm', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2' };
const srv = http.createServer((q, r) => { const p = path.join(root, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(p, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': types[p.split('.').pop()] || 'application/octet-stream' }); r.end(d); }); });
await new Promise((r) => srv.listen(0, r));
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/chromium', args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] });
const only = process.argv.slice(2), want = (n) => !only.length || only.includes(n);
const YEAR = 2026, W = 2560, H = 1440, FPS = 30, TAU = Math.PI * 2;

async function visit(lat, lon, { tz, zoom = 13, h = 2, film = true, viewport = { width: 1440, height: 900 }, extra = '', dpr = 1, time = Date.UTC(YEAR, 5, 21, 10) } = {}) {
  const p = await browser.newPage({ viewport, deviceScaleFactor: dpr });
  p.on('pageerror', (e) => console.log('page error', String(e)));
  await p.goto(`http://localhost:${srv.address().port}/?lat=${lat}&lon=${lon}&zoom=${zoom}&h=${h}&quality=2&time=${time}${tz ? `&tz=${tz}` : ''}${extra}`);
  await p.waitForFunction(() => window.ubacus?.engine.year_ready(0), null, { timeout: 90000 });
  await p.waitForLoadState('networkidle', { timeout: 60000 }).catch(() => {});
  await p.waitForTimeout(1500);
  if (film) await p.evaluate(() => {
    const e = ubacus.engine, c = document.getElementById('gl');
    ubacus.exporter.app.exporting = true;
    for (const [k, v] of [['clean', 1], ['shift_x', 0], ['shift_y', 0], ['path', 0]]) e.set_option(k, v);
    window.shot = async (w, h, ms, cam, drift) => {
      if (c.width !== w || c.height !== h) e.resize(w, h);
      if (cam) e.set_camera(cam[0], cam[1], cam[2], true);
      e.set_option('drift', drift);
      e.snapshot(0, 0, w, h, ms);
      const u = new Uint8Array(await (await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.95))).arrayBuffer());
      let s = '';
      for (let i = 0; i < u.length; i += 32768) s += String.fromCharCode(...u.subarray(i, i + 32768));
      return btoa(s);
    };
    window.sunmap = (start, top) => { e.set_option('heat', 0.92); e.start_heat(Float64Array.from([start]), 8, top); for (let n = 0; n < 900; n++) if (e.frame(0.016) & 8) break; };
  });
  return p;
}
const day = (p, n) => p.evaluate((n) => { const s = ubacus.state.starts[n]; return { ...ubacus.dayInfo(0, s + 432e5), start: s }; }, n);

/** Frames go to a near-lossless master, then to AV1 and H.264. frame(i) -> [ms, camera]. */
async function film(p, name, n, frame, { w = 1920, crf = 40, gop = 120, poster = 0.4, x264 = 27 } = {}) {
  const t = Date.now(), master = `${tmp}/${name}.mkv`;
  const ff = spawn('ffmpeg', ['-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-r', FPS, '-i', '-', '-vf', `scale=${w}:-2:flags=lanczos`, '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '10', '-pix_fmt', 'yuv420p', master], { stdio: ['pipe', 'inherit', 'inherit'] });
  const ended = new Promise((r) => ff.on('close', r));
  for (let i = 0; i < n; i++) {
    const [ms, cam] = await frame(i, i / n);
    const b = Buffer.from(await p.evaluate((a) => shot(...a), [W, H, ms, cam, i / FPS * 2]), 'base64');
    if (!ff.stdin.write(b)) await new Promise((r) => ff.stdin.once('drain', r));
  }
  ff.stdin.end(); await ended;
  const color = ['-pix_fmt', 'yuv420p', '-an', '-movflags', '+faststart'];
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', master, '-c:v', 'libsvtav1', '-preset', '4', '-crf', String(crf), '-g', String(gop), '-svtav1-params', 'tune=0', ...color, `${out}/${name}.av1.mp4`], { stdio: ['ignore', 'inherit', 'ignore'] });
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', master, '-vf', `scale=${Math.min(w, 1280)}:-2:flags=lanczos`, '-c:v', 'libx264', '-preset', 'slow', '-crf', String(x264), '-g', String(gop), ...color, `${out}/${name}.mp4`]);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-ss', String(poster * n / FPS), '-i', master, '-frames:v', '1', '-c:v', 'libwebp', '-quality', '72', `${out}/${name}.webp`]);
  const kb = (f) => Math.round(fs.statSync(`${out}/${f}`).size / 1024);
  console.log(name, `${((Date.now() - t) / 1000).toFixed(0)} s, av1 ${kb(`${name}.av1.mp4`)} KB, h264 ${kb(`${name}.mp4`)} KB, poster ${kb(`${name}.webp`)} KB`);
}
const dataFile = `${out}/data.json`, data = fs.existsSync(dataFile) ? JSON.parse(fs.readFileSync(dataFile)) : {};
const keep = () => fs.writeFileSync(dataFile, JSON.stringify(data));
const clip = (d, a, b) => ({ start: d.start, from: a, to: b, rise: d.rise, set: d.set, first: d.first, last: d.last, lit: d.lit, up: d.up });

if (want('hero')) {
  const p = await visit(46.0207, 7.7491, { tz: 'Europe/Zurich' }), d = await day(p, 354), a = d.rise - 5e6, b = d.set + 5e6;
  data.hero = clip(d, a, b);
  await film(p, 'hero', 480, (i, k) => [a + (b - a) * k, [1.88 + 0.09 * Math.sin(k * TAU), 0.395, 8700]], { poster: 0.3, crf: 42, x264: 28 });
  await p.close();
}
if (want('canyon')) {
  const p = await visit(36.0930, -112.1130, { tz: 'America/Phoenix' }), d = await day(p, 290), a = d.rise - 12e5, b = d.set + 12e5;
  data.canyon = clip(d, a, b);
  await film(p, 'canyon', 180, (i, k) => [a + (b - a) * k, [1.97, 0.33, 8200]], { gop: 8, poster: 0.12, crf: 52, x264: 29 });
  await p.close();
}
if (want('rjukan')) {
  const p = await visit(59.8789, 8.5935, { tz: 'Europe/Oslo' });
  const s = await p.evaluate(() => ubacus.state.starts.slice(0, 365));
  data.rjukan = { lit: await p.evaluate(() => ubacus.yearOf(0).map((d) => +(d.lit / 36e5).toFixed(2))), top: 15 };
  await film(p, 'rjukan', 365, async (i, k) => { await p.evaluate(([s, t]) => sunmap(s, t), [s[i], 15]); return [Date.UTC(YEAR, 5, 21, 11), [1.97 + 0.07 * Math.sin(k * TAU), 0.36, 7600]]; }, { poster: 0.12, crf: 42, x264: 28 });
  await p.close();
}
if (want('stand')) {
  const p = await visit(37.7230, -119.6330, { tz: 'America/Los_Angeles', h: 25 }), d = await day(p, 280), a = d.last - 95e5, b = d.last + 12e5;
  data.stand = clip(d, a, b);
  await p.evaluate((d) => { const e = ubacus.engine; e.set_day(d.start, d.start + 864e5); e.set_option('path', 1); e.set_option('clouds', 1); e.set_option('cover', 0.22); e.set_time(d.last); e.frame(0.016); e.stand(true); for (let i = 0; i < 200; i++) e.frame(0.05); }, d);
  await film(p, 'stand', 300, (i, k) => [a + (b - a) * k, null], { poster: 0.45, crf: 40 });
  await p.close();
}
for (const [name, lat, lon, tz, cam, n] of [
  ['yosemite', 37.7230, -119.6330, 'America/Los_Angeles', [1.97, 0.32, 8200], 290],
  ['capetown', -33.9450, 18.4100, 'Africa/Johannesburg', [1.97, 0.30, 8600], 100],
  ['fuji', 35.3606, 138.7274, 'Asia/Tokyo', [1.97, 0.28, 12500], 300],
  ['milford', -44.6414, 167.8974, 'Pacific/Auckland', [3.54, 0.32, 11000], 250],
  ['rio', -22.9519, -43.2105, 'America/Sao_Paulo', [0.4, 0.27, 11500], 170],
  ['machu', -13.1631, -72.5450, 'America/Lima', [3.54, 0.32, 10500], 170]]) {
  if (!want(name)) continue;
  const p = await visit(lat, lon, { tz }), d = await day(p, n), a = d.rise + 6e5, b = d.set - 6e5;
  await film(p, name, 150, (i, k) => { const q = 0.5 - 0.5 * Math.cos(k * TAU); return [a + (b - a) * q, [cam[0] + 0.12 * Math.sin(k * TAU), cam[1], cam[2]]]; }, { w: 960, crf: 42, x264: 28, poster: 0.15 });
  await p.close();
}
if (want('data')) {
  // Year carpets, and everything the skyline explainer needs.
  data.carpets = [];
  for (const [id, name, lat, lon, tz] of [['zermatt', 'Zermatt', 46.0207, 7.7491, 'Europe/Zurich'], ['rjukan', 'Rjukan', 59.8789, 8.5935, 'Europe/Oslo'], ['tromso', 'Tromsø', 69.6492, 18.9553, 'Europe/Oslo'], ['lauterbrunnen', 'Lauterbrunnen', 46.5935, 7.9091, 'Europe/Zurich'], ['queenstown', 'Queenstown', -45.0322, 168.6610, 'Pacific/Auckland'], ['quito', 'Quito', -0.2202, -78.5123, 'America/Guayaquil']]) {
    const p = await visit(lat, lon, { tz });
    const r = await p.evaluate(() => {
      const c = ubacus.engine.carpet(0), y = ubacus.yearOf(0), w = y.length, h = c.length / 4 / w, v = document.createElement('canvas');
      v.width = w; v.height = h;
      v.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(c), w, h), 0, 0);
      return { png: v.toDataURL('image/png').split(',')[1], lit: y.map((d) => +(d.lit / 36e5).toFixed(2)), up: y.map((d) => +(d.up / 36e5).toFixed(2)), rise: y.map((d) => Math.round((d.rise - d.start) / 6e4)), first: y.map((d) => Math.round((d.first - d.start) / 6e4)), sky: Array.from(ubacus.engine.skyline(0)).slice(0, 1440).filter((_, i) => i % 4 === 0).map((a) => +a.toFixed(1)) };
    });
    fs.writeFileSync(`${out}/year-${id}.png`, Buffer.from(r.png, 'base64'));
    const avg = (v) => v.reduce((a, b) => a + (b || 0), 0) / v.length;
    data.carpets.push({ id, name, lat, lon, avg: +avg(r.lit).toFixed(2), up: +avg(r.up).toFixed(2), dark: r.lit.filter((v) => !(v > 0)).length });
    if (id === 'zermatt') data.zermatt = { lat, lit: r.lit, up: r.up, rise: r.rise, first: r.first, sky: r.sky };
    await p.close();
  }
}
keep();
await browser.close();
srv.close();
