// Drives the built site in Chromium against the live data services. Run ./build.sh first.
// CHROME=/path/to/chromium overrides the browser. Screenshots and exports land in tests/out.
// Name groups to run only those: node tests/e2e.mjs rjukan shadows map files pdf video context link frame. Each stands alone, so they can
// run side by side, except `frame`, which times the GPU and needs the machine to itself.
// SOFTWARE_GL=1 draws on the CPU, for machines with no graphics card.
// FIXTURES=dir replays service responses from dir, and records any that are missing.
import { chromium } from 'playwright-core';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
const root = path.resolve(import.meta.dirname, '../dist'), out = path.resolve(import.meta.dirname, 'out');
fs.mkdirSync(out, { recursive: true });
const types = { html: 'text/html', js: 'text/javascript', wasm: 'application/wasm', css: 'text/css', svg: 'image/svg+xml', woff2: 'font/woff2' };
const srv = http.createServer((q, r) => { const p = path.join(root, decodeURIComponent(q.url.split('?')[0]).replace(/\/$/, '/index.html')); fs.readFile(p, (e, d) => { r.writeHead(e ? 404 : 200, { 'content-type': types[p.split('.').pop()] || 'application/octet-stream' }); r.end(d); }); });
await new Promise((r) => srv.listen(0, r));
const soft = !!process.env.SOFTWARE_GL;
const browser = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/chromium', args: soft ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] : ['--use-angle=vulkan', '--enable-features=Vulkan', '--ignore-gpu-blocklist'] });
const errors = [], GROUPS = ['rjukan', 'shadows', 'frame', 'map', 'files', 'pdf', 'video', 'context', 'link'], only = process.argv.slice(2);
for (const n of only) assert.ok(GROUPS.includes(n), `unknown group ${n}; choose from ${GROUPS.join(', ')}`);
const store = process.env.FIXTURES && path.resolve(process.env.FIXTURES);
if (store) fs.mkdirSync(store, { recursive: true });
let replayed = 0, recorded = 0;
async function fixture(route) {
  const url = route.request().url(), f = path.join(store, createHash('sha256').update(url).digest('hex').slice(0, 32));
  try {
    if (!fs.existsSync(`${f}.json`)) {
      const r = await route.fetch();
      if (!r.ok()) return await route.fulfill({ response: r });
      // Body first, then the header file, each moved into place whole: groups may record at the same time.
      for (const [ext, d] of [['bin', await r.body()], ['json', JSON.stringify({ url, type: r.headers()['content-type'] })]]) { const t = `${f}.${process.pid}.${ext}`; fs.writeFileSync(t, d); fs.renameSync(t, `${f}.${ext}`); }
      recorded++;
    } else replayed++;
    await route.fulfill({ status: 200, contentType: JSON.parse(fs.readFileSync(`${f}.json`)).type, headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(`${f}.bin`) });
  } catch (e) { await route.abort().catch(() => {}); if (!/closed|disposed|already handled/i.test(String(e))) console.log(`    fixture: ${String(e).split('\n')[0]}`); }
}
async function open(q, viewport = soft ? { width: 480, height: 300 } : { width: 1440, height: 900 }) {
  const p = await browser.newPage({ viewport, acceptDownloads: true });
  if (store) await p.route((u) => u.hostname !== 'localhost' && u.protocol.startsWith('http'), fixture);
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`http://localhost:${srv.address().port}/?${q}${soft ? '&quality=0' : ''}`);
  await p.waitForFunction(() => window.ubacus?.engine.year_ready(0), null, { timeout: soft ? 240000 : 90000 });
  return p;
}
const test = async (group, name, f) => { if (only.length && !only.includes(group)) return; const t = Date.now(); await f(); console.log(`ok  ${name}  (${Date.now() - t} ms)`); };

await test('rjukan', 'Rjukan has no sun from about 28 September to 12 March', async () => {
  const p = await open(`lat=59.8789&lon=8.5935&layer=relief&tz=Europe/Oslo&time=${Date.UTC(2026, 5, 1, 12)}`);
  const lit = await p.evaluate(() => ubacus.yearOf(0).map((d) => d.lit));
  const first = lit.findIndex((v) => v > 0), last = lit.findLastIndex((v) => v > 0);
  assert.ok(Math.abs(first - 70) <= 4, `returns on day ${first}`);
  assert.ok(Math.abs(last - 270) <= 4, `leaves on day ${last}`);
  await p.close();
});
const zermatt = () => open(`lat=46.0207&lon=7.7491&name=Zermatt&tz=Europe/Zurich&time=${Date.UTC(2026, 8, 16, 7, 10)}`);
await test('shadows', 'shadows on screen agree with the measured times', async () => {
  const p = await zermatt();
  const [same, n] = await p.evaluate(() => {
    const e = ubacus.engine, d = ubacus.dayInfo(0, ubacus.state.time), c = document.getElementById('gl');
    let s = 0, k = 0;
    for (let t = d.rise + 3e5; t < d.set - 3e5; t += 3e5) { e.snapshot(0, 0, c.width, c.height, t); k++; if ((e.stats()[3] > 0.02) === d.windows.some((w) => t > w[0] && t < w[1])) s++; }
    return [s, k];
  });
  assert.ok(same >= n - 1, `${same}/${n}`);
  await p.close();
});
await test('frame', 'a frame costs little', async () => {
  const p = await zermatt();
  const ms = await p.evaluate(() => {
    const e = ubacus.engine, c = document.getElementById('gl'), g = c.getContext('webgl2'), b = new Uint8Array(4), a = [];
    for (let i = 0; i < 40; i++) { const t = performance.now(); e.snapshot(0, 0, c.width, c.height, ubacus.state.time + i * 6e4 + 1); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, b); a.push(performance.now() - t); }
    return a.sort((x, y) => x - y)[20];
  });
  console.log(`    ${ms.toFixed(2)} ms with new shadows`);
  if (!process.env.CI) assert.ok(ms < 16);
  await p.close();
});
await test('map', 'sunlight map, tabs and screenshots', async () => {
  const p = await zermatt();
  await p.click('#b-heat'); await p.click('#t-year');
  await p.waitForFunction(() => Number.isFinite(ubacus.engine.heat_at(46.0207, 7.7491)), null, { timeout: 60000 });
  const [map, pin] = await p.evaluate(() => [ubacus.engine.heat_at(46.0207, 7.7491), ubacus.yearOf(0).reduce((s, d) => s + d.lit, 0) / 365 / 36e5]);
  assert.ok(Math.abs(map - pin) < 0.4, `map ${map}, pin ${pin}`);
  await p.screenshot({ path: `${out}/sunmap.png` });
  await p.click('#b-heat');
  for (const t of ['pv', 'cmp', 'day']) await p.click(`#t-${t}`);
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/day.png` });
  await p.close();
});
for (const [group, kinds] of [['files', [['#x-csv', 'Date,', 0], ['#x-png', 'PNG', 1]]], ['pdf', [['#x-pdf', '%PDF', 0]]], ['video', [['#x-mp4', 'ftyp', 4]]]]) await test(group, `exports: ${group}`, async () => {
  const p = await zermatt();
  // Three seconds takes the same path as the lengths on offer, in a fraction of the time.
  await p.evaluate(() => { const l = document.getElementById('x-len'); l.add(new Option('3 seconds', '3')); l.value = '3'; });
  for (const [sel, sig, at] of kinds) {
    const [d] = await Promise.all([p.waitForEvent('download', { timeout: 300000 }), p.evaluate((s) => document.querySelector(s).click(), sel)]);
    const f = `${out}/${d.suggestedFilename()}`;
    await d.saveAs(f);
    assert.equal(fs.readFileSync(f).toString('latin1', at, at + sig.length), sig);
    await p.waitForTimeout(600);
  }
  await p.close();
});
await test('context', 'a lost graphics context comes back as it was', async () => {
  const p = await open(`lat=46.0207&lon=7.7491&name=Zermatt&pins=46.03,7.74,2,B&tz=Europe/Zurich&time=${Date.UTC(2026, 8, 16, 7, 10)}`);
  const cycle = async (ms = 100) => { await p.evaluate(() => { window.gone = document.getElementById('gl').getContext('webgl2').getExtension('WEBGL_lose_context'); gone.loseContext(); }); await p.waitForTimeout(ms); };
  const back = () => p.evaluate(() => gone.restoreContext());
  // A small copy of the canvas: enough to tell blank, unlit or untextured land from the real thing.
  const grab = () => p.evaluate(() => { const c = document.createElement('canvas'); c.width = 96; c.height = 60; const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(document.getElementById('gl'), 0, 0, 96, 60); return Array.from(g.getImageData(0, 0, 96, 60).data); });
  const diff = (a, b) => a.reduce((s, v, i) => s + Math.abs(v - b[i]), 0) / a.length;
  const spread = (a) => Math.max(...a.filter((_, i) => i % 4 === 1)) - Math.min(...a.filter((_, i) => i % 4 === 1));
  const known = () => p.evaluate(() => { const e = ubacus.engine, s = ubacus.state; return { pins: s.pins, time: s.time, layer: s.layer, heat: s.heat, camera: [...e.camera()].map((v) => +v.toFixed(6)), lit: s.pins.map((_, i) => ubacus.dayInfo(i, s.time).lit), year: ubacus.yearOf(0).map((d) => d.lit), map: e.heat_at(46.0207, 7.7491) }; });
  const settled = async () => { let a = await grab(), b; for (let i = 0; i < 40; i++) { await p.waitForTimeout(250); b = a; a = await grab(); if (i > 3 && diff(a, b) === 0) return a; } throw new Error('the picture never settled'); };
  const same = async (pic, was, what) => {
    let d = 99;
    for (let i = 0; i < 80 && d > 1; i++) { await p.waitForTimeout(250); d = diff(await grab(), pic); }
    assert.ok(d <= 1, `${what}: picture differs by ${d}`);
    await p.waitForFunction(() => !ubacus.state.heat || Number.isFinite(ubacus.engine.heat_at(46.0207, 7.7491)));
    assert.deepEqual(await known(), was, what);
    assert.equal(await p.isVisible('#toast'), false, what);
  };
  await p.evaluate(() => { document.getElementById('o-contours').click(); ubacus.engine.set_camera(1.1, 0.6, 9000, true); });
  await p.click('#b-heat');
  await p.waitForFunction(() => Number.isFinite(ubacus.engine.heat_at(46.0207, 7.7491)));
  let pic = await settled(), was = await known();
  assert.ok(spread(pic) > 40, 'something was drawn to begin with');
  await cycle();
  assert.ok(diff(await grab(), pic) > 5, 'the view is gone while the context is lost');
  assert.match(await p.textContent('#toast'), /Restoring the view/);
  await back();
  await same(pic, was, 'first loss');
  // Straight after coming back, and again.
  await cycle(); await back(); await p.waitForTimeout(60); await cycle(); await back();
  await same(pic, was, 'repeated loss');
  await p.click('#b-heat'); await p.click('#b-stand');
  pic = await settled(); was = await known();
  assert.equal(was.camera[6], 1);
  // Too long a wait asks for a reload, but a late return still works. Playback waits with the view.
  await p.click('#p-day'); await cycle(50);
  const held = await p.evaluate(() => ubacus.state.time);
  await p.waitForFunction(() => /Reload the page/.test(document.getElementById('toast').textContent), null, { timeout: 15000 });
  assert.equal(await p.evaluate(() => ubacus.state.time), held);
  await p.click('#p-day');
  await back(); await p.waitForTimeout(100);
  assert.equal(await p.isVisible('#toast'), false);
  // The picture for this time, drawn before the loss, is the one to compare with.
  await p.evaluate((t) => { const d = document.getElementById('r-day'), s = ubacus.state; d.value = Math.round((t - s.day[0]) / (s.day[1] - s.day[0]) * 1440); d.oninput({ target: d }); d.onchange(); }, was.time);
  was.time = await p.evaluate(() => ubacus.state.time);
  await same(pic, was, 'standing');
  // Lost part way through a video: it says so and saves nothing.
  let saved = 0;
  p.on('download', () => { saved++; });
  await p.click('#b-export');
  await p.evaluate(() => document.getElementById('x-mp4').click());
  await p.waitForFunction(() => document.querySelector('#x-prog progress').value > 0);
  await cycle(0); await back();
  await p.waitForFunction(() => document.getElementById('x-prog').hidden);
  assert.match(await p.textContent('#toast'), /Video failed\. The graphics driver reset/);
  await p.evaluate(() => document.getElementById('dlg-export').close());
  await p.waitForTimeout(500);
  assert.equal(saved, 0);
  assert.equal(errors.filter((e) => /graphics driver reset/.test(e)).length, 1);
  errors.splice(0, errors.length, ...errors.filter((e) => !/graphics driver reset/.test(e)));
  await p.evaluate(() => { document.getElementById('toast').hidden = true; });
  await same(pic, was, 'after the video');
  // Lost while the terrain is still arriving.
  await p.evaluate(() => { const z = document.getElementById('o-zoom'); z.onchange({ target: z }); });
  await cycle(300); await back();
  await p.waitForFunction(() => ubacus.engine.year_ready(0) && ubacus.engine.year_ready(1), null, { timeout: 60000 });
  const now = await known();
  assert.deepEqual([now.pins, now.lit, now.year], [was.pins, was.lit, was.year]);
  assert.ok(spread(await settled()) > 40);
  await p.screenshot({ path: `${out}/context.png` });
  await p.close();
});
await test('link', 'a link brings back the view', async () => {
  const base = `lat=59.8789&lon=8.5935&layer=relief&tz=Europe/Oslo&time=${Date.UTC(2026, 5, 1, 12)}`, two = `${base}&pins=59.885,8.6,2,B`;
  const wide = { width: 1440, height: 900 };
  const view = (p) => p.evaluate(() => {
    const e = ubacus.engine, s = ubacus.state, on = (id) => document.getElementById(id).getAttribute('aria-pressed') === 'true';
    return { tab: document.querySelector('#tabs [aria-selected=true]').id, shown: ['day', 'year', 'cmp', 'pv'].filter((k) => !document.getElementById(`v-${k}`).hidden), sun: s.heat, legend: !document.getElementById('legend').hidden, stand: on('b-stand'), active: s.active, names: s.names,
      boxes: ['names', 'path', 'contours', 'clouds'].map((k) => document.getElementById(`o-${k}`).checked), cam: [...e.camera()], pins: s.pins.map((o) => [o.lat, o.lon, o.eye]), time: s.time, zoom: s.zoom };
  });
  const near = (a, b, what) => { const { cam: x, ...r } = a, { cam: y, ...t } = b; assert.deepEqual(r, t, what); x.forEach((v, i) => assert.ok(Math.abs(i % 5 && i !== 7 ? v - y[i] : Math.sin((v - y[i]) / 2) * 2) < (i === 2 ? 1 : i === 3 || i === 4 ? 2e-5 : 2e-3), `${what}: camera ${i}, ${v} not ${y[i]}`)); };
  const query = (p) => new URL(p.url()).search.slice(1), keys = (p) => [...new URL(p.url()).searchParams.keys()].join();
  const share = async (p) => { await p.evaluate(() => { navigator.clipboard.writeText = async (s) => { window.copied = s; }; }); await p.click('#b-share'); assert.match(await p.textContent('#toast'), /Link copied/); return p.evaluate(() => window.copied); };
  const HEAT = () => Number.isFinite(ubacus.engine.heat_at(59.8789, 8.5935));

  // An old link: the usual view, and nothing added to the address.
  let p = await open(two, wide);
  await p.waitForTimeout(600);
  assert.equal(keys(p), 'lat,lon,time,layer,zoom,tz,pins');
  let v = await view(p);
  assert.deepEqual([v.tab, v.sun, v.stand, v.boxes], ['t-day', null, false, [false, true, false, false]]);
  [-0.5, 0.5, 11000, 59.8789, 8.5935].forEach((x, i) => assert.ok(Math.abs(v.cam[i] - x) < 1e-6, `usual camera ${i}`));
  // Turning the view writes the address once, at rest, and draws nothing more.
  await p.evaluate(() => { const r = history.replaceState.bind(history), f = ubacus.engine.frame.bind(ubacus.engine); window.wrote = 0; window.drew = 0; history.replaceState = (...a) => { wrote++; r(...a); }; ubacus.engine.frame = (dt) => { const x = f(dt); if (x & 1) drew++; return x; }; });
  await p.mouse.move(800, 400); await p.mouse.down(); await p.mouse.move(700, 450, { steps: 12 }); await p.mouse.up();
  await p.waitForFunction(() => location.search.includes('cam='));
  await p.waitForTimeout(500);
  assert.equal(await p.evaluate(() => wrote), 1);
  const drew = await p.evaluate(() => window.drew);
  await p.waitForTimeout(700);
  assert.deepEqual(await p.evaluate(() => [window.drew, wrote]), [drew, 1], 'idle again');
  // Set up a view and share it at once: the link must not be the one from before.
  await p.click('#t-pv'); await p.click('#b-heat'); await p.click('#heat-kind [data-k=dec]'); await p.click('#b-layers');
  for (const k of ['path', 'contours', 'clouds']) await p.click(`#o-${k}`);
  await p.click('#b-layers');
  await p.evaluate(() => { ubacus.engine.pan(0.15, 0.1); ubacus.engine.zoom(0.7, 0.5, 0.5); });
  let link = await share(p);
  v = await view(p);
  await p.close();
  p = await open(link.split('?')[1], wide);
  near(await view(p), v, 'exploring');
  await p.waitForFunction(HEAT, null, { timeout: 60000 });
  near(await view(p), v, 'after the terrain and sun map');
  await p.waitForTimeout(500);
  assert.equal(query(p), link.split('?')[1], 'the same link comes out again');
  // Standing, looking somewhere, zoomed in.
  await p.click('#b-stand');
  await p.evaluate(() => { ubacus.engine.orbit(0.4, 0.2); ubacus.engine.zoom(0.6, 0.5, 0.5); });
  link = await share(p);
  await p.waitForTimeout(2500); // the walk down to the pin
  v = await view(p);
  assert.ok(v.stand && v.cam[6] === 1);
  await p.close();
  p = await open(`${link.split('?')[1]}&names=1&pin=B`, wide);
  near(await view(p), { ...v, active: 1, names: true, boxes: [true, ...v.boxes.slice(1)] }, 'standing');
  await p.waitForTimeout(500);
  assert.match(query(p), /&pin=B&.*names=1/);
  await p.close();

  // Nonsense is dropped or held to what the controls allow.
  p = await open(`lat=46.0207&lon=7.7491&name=Zermatt&layer=constructor&time=7e15&tz=No/Where&h=1e9&zoom=99&tab=__proto__&sun=toString&names=yes&path=2&contours=-1&clouds=%00&pin=D&cam=1e300_-1e300_1e300_84_-180&look=-1e300_1e300_1e300&pins=1e999,NaN,1;46.03,7.74,-9,%3Cimg src=x onerror=alert(1)%3E`, wide);
  v = await view(p);
  assert.deepEqual([v.tab, v.sun, v.active, v.names, v.boxes, v.zoom], ['t-day', null, 0, false, [false, true, false, false], 13]);
  assert.equal(await p.evaluate(() => ubacus.state.layer), 'satellite');
  assert.deepEqual(v.pins, [[46.0207, 7.7491, 300], [46.03, 7.74, 0]]);
  assert.ok(Math.abs(v.time - Date.now()) < 864e5 * 2, 'an impossible time means today');
  await p.waitForTimeout(700);
  v = await view(p);
  assert.ok(v.cam.every(Number.isFinite), String(v.cam));
  assert.ok(v.cam[1] >= 0.04 && v.cam[2] <= 60000 && Math.abs(v.cam[3] - 46.0207) < 1 && v.cam[8] <= 1.45 && v.cam[9] <= 1.75, String(v.cam));
  await p.close();
  p = await open(`${base}&cam=_&look=1&cam=5&tab=&sun=&pin=`, { width: 375, height: 667 });
  await p.waitForTimeout(600);
  assert.equal(keys(p), 'lat,lon,time,layer,zoom,tz');
  // On a phone the tools stay on screen and clear of the clock, and a refused clipboard still gives the link.
  await p.click('#b-heat');
  for (const height of [667, 560]) {
    await p.setViewportSize({ width: 375, height });
    const [t, c, l] = await p.evaluate(() => ['tools', 'time', 'legend'].map((k) => { const r = document.getElementById(k).getBoundingClientRect(); return [r.left, r.right, r.top, r.bottom]; }));
    assert.ok(t[0] >= 0 && t[1] <= 375 && t[3] <= c[2] && (l[1] <= t[0] || l[2] >= t[3]), `${height}: tools ${t}, clock ${c}, legend ${l}`);
  }
  await p.screenshot({ path: `${out}/phone.png` });
  let asked = '';
  p.on('dialog', (d) => { asked = d.defaultValue(); d.dismiss(); });
  await p.evaluate(() => { navigator.clipboard.writeText = async () => { throw new Error('refused'); }; });
  await p.click('#b-share');
  assert.equal(asked, p.url());
  await p.close();
});
if (store) console.log(`    fixtures: ${replayed} replayed, ${recorded} recorded`);
assert.deepEqual(errors, []);
await browser.close();
srv.close();
