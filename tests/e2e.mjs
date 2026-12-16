// Drives the built site in Chromium against the live data services. Run ./build.sh first.
// CHROME=/path/to/chromium overrides the browser. Screenshots and exports land in tests/out.
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
const root = path.resolve(import.meta.dirname, '../dist'), out = path.resolve(import.meta.dirname, 'out');
fs.mkdirSync(out, { recursive: true });
const types = { html: 'text/html', js: 'text/javascript', wasm: 'application/wasm', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2' };
const srv = http.createServer((q, r) => { const p = path.join(root, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(p, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': types[p.split('.').pop()] || 'application/octet-stream' }); r.end(d); }); });
await new Promise((r) => srv.listen(0, r));
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/chromium', args: ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] });
const errors = [];
async function open(q, viewport = { width: 1440, height: 900 }) {
  const p = await browser.newPage({ viewport, acceptDownloads: true });
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`http://localhost:${srv.address().port}/?${q}`);
  await p.waitForFunction(() => window.ubacus?.engine.year_ready(0), null, { timeout: 90000 });
  return p;
}
const test = async (name, f) => { const t = Date.now(); await f(); console.log(`ok  ${name}  (${Date.now() - t} ms)`); };

await test('Rjukan has no sun from about 28 September to 12 March', async () => {
  const p = await open(`lat=59.8789&lon=8.5935&layer=relief&tz=Europe/Oslo&time=${Date.UTC(2026, 5, 1, 12)}`);
  const lit = await p.evaluate(() => ubacus.yearOf(0).map((d) => d.lit));
  const first = lit.findIndex((v) => v > 0), last = lit.findLastIndex((v) => v > 0);
  assert.ok(Math.abs(first - 70) <= 4, `returns on day ${first}`);
  assert.ok(Math.abs(last - 270) <= 4, `leaves on day ${last}`);
  await p.close();
});
const p = await open(`lat=46.0207&lon=7.7491&name=Zermatt&tz=Europe/Zurich&time=${Date.UTC(2026, 8, 16, 7, 10)}`);
await test('shadows on screen agree with the measured times', async () => {
  const [same, n] = await p.evaluate(() => {
    const e = ubacus.engine, d = ubacus.dayInfo(0, ubacus.state.time), c = document.getElementById('gl');
    let s = 0, k = 0;
    for (let t = d.rise + 3e5; t < d.set - 3e5; t += 3e5) { e.snapshot(0, 0, c.width, c.height, t); k++; if ((e.stats()[3] > 0.02) === d.windows.some((w) => t > w[0] && t < w[1])) s++; }
    return [s, k];
  });
  assert.ok(same >= n - 1, `${same}/${n}`);
});
await test('a frame costs little', async () => {
  const ms = await p.evaluate(() => {
    const e = ubacus.engine, c = document.getElementById('gl'), g = c.getContext('webgl2'), b = new Uint8Array(4), a = [];
    for (let i = 0; i < 40; i++) { const t = performance.now(); e.snapshot(0, 0, c.width, c.height, ubacus.state.time + i * 6e4 + 1); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, b); a.push(performance.now() - t); }
    return a.sort((x, y) => x - y)[20];
  });
  console.log(`    ${ms.toFixed(2)} ms with new shadows`);
  if (!process.env.CI) assert.ok(ms < 16);
});
await test('sunlight map, tabs and screenshots', async () => {
  await p.click('#b-heat'); await p.click('#t-year');
  await p.waitForFunction(() => Number.isFinite(ubacus.engine.heat_at(46.0207, 7.7491)), null, { timeout: 60000 });
  const [map, pin] = await p.evaluate(() => [ubacus.engine.heat_at(46.0207, 7.7491), ubacus.yearOf(0).reduce((s, d) => s + d.lit, 0) / 365 / 36e5]);
  assert.ok(Math.abs(map - pin) < 0.4, `map ${map}, pin ${pin}`);
  await p.screenshot({ path: `${out}/sunmap.png` });
  await p.click('#b-heat');
  for (const t of ['pv', 'cmp', 'day']) await p.click(`#t-${t}`);
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/day.png` });
});
await test('exports', async () => {
  await p.evaluate(() => { document.getElementById('x-len').value = '12'; });
  for (const [sel, sig, at] of [['#x-csv', 'Date,', 0], ['#x-png', 'PNG', 1], ['#x-pdf', '%PDF', 0], ['#x-mp4', 'ftyp', 4]]) {
    const [d] = await Promise.all([p.waitForEvent('download', { timeout: 300000 }), p.evaluate((s) => document.querySelector(s).click(), sel)]);
    const f = `${out}/${d.suggestedFilename()}`;
    await d.saveAs(f);
    assert.equal(fs.readFileSync(f).toString('latin1', at, at + sig.length), sig);
    await p.waitForTimeout(600);
  }
});
assert.deepEqual(errors, []);
await browser.close();
srv.close();
