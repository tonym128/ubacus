// Drives the built site in Chromium against the live data services. Run ./build.sh first.
// CHROME=/path/to/chromium overrides the browser. Screenshots and exports land in tests/out.
// Name groups to run only those: node tests/e2e.mjs rjukan shadows map pins files pdf video context frame. Each stands alone, so they can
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
const errors = [], GROUPS = ['rjukan', 'shadows', 'frame', 'map', 'pins', 'files', 'pdf', 'video', 'context'], only = process.argv.slice(2);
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
async function open(q, viewport = soft ? { width: 480, height: 300 } : { width: 1440, height: 900 }, setup = () => {}) {
  const p = await browser.newPage({ viewport, acceptDownloads: true });
  if (store) await p.route((u) => u.hostname !== 'localhost' && u.protocol.startsWith('http'), fixture);
  await setup(p);
  p.on('pageerror', (e) => errors.push(String(e)));
  p.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  await p.goto(`http://localhost:${srv.address().port}/?${q}${soft ? '&quality=0' : ''}`);
  await p.waitForFunction(() => window.ubacus?.engine.year_ready(0), null, { timeout: soft ? 240000 : 90000 });
  return p;
}
const test = async (group, name, f) => { if (only.length && !only.includes(group)) return; const t = Date.now(); await f(); console.log(`ok  ${name}  (${Date.now() - t} ms)`); };

await test('rjukan', 'Rjukan has no sun from about 28 September to 12 March', async () => {
  const p = await open(`lat=59.8789&lon=8.5935&layer=relief&tz=Europe/Oslo&time=${Date.UTC(2026, 5, 1, 12)}`, undefined, (p) => p.route('https://api.open-meteo.com/**', (r) => r.fulfill({ headers: { 'access-control-allow-origin': '*' }, json: { timezone: 'Europe/Oslo', hourly: { time: Array.from({ length: 96 }, (_, i) => Date.UTC(2026, 4, 31, 22 + i) / 1000), sunshine_duration: Array(96).fill(1800) } } })));
  const lit = await p.evaluate(() => ubacus.yearOf(0).map((d) => d.lit));
  const first = lit.findIndex((v) => v > 0), last = lit.findLastIndex((v) => v > 0);
  assert.ok(Math.abs(first - 70) <= 4, `returns on day ${first}`);
  assert.ok(Math.abs(last - 270) <= 4, `leaves on day ${last}`);
  // The forecast stands in for 1 to 4 June 2026, with half of every hour sunny.
  const row = () => p.evaluate(() => new Promise((ok) => setTimeout(() => { const e = document.getElementById('d-sunny'), d = ubacus.dayInfo(0, ubacus.state.time); ok([e.parentElement.hidden, e.textContent, d.lit]); }, 300)));
  const [hidden, says, sun] = await row(), [, h, m] = says.match(/^about (\d+) h (\d\d) m of /);
  assert.equal(hidden, false);
  assert.ok(Math.abs((h * 60 + +m) * 6e4 - sun / 2) < 30 * 6e4, says);
  await p.click('#b-prev');
  assert.equal((await row())[0], true, 'no forecast for the day before');
  await p.close();
});
// The camera glides for as long as the machine needs, and a popup closes while it does.
const still = (p) => p.evaluate(async () => { for (let was = '', n = 0; n < 5;) { await new Promise(requestAnimationFrame); const now = ubacus.engine.labels(1).join(); n = now === was ? n + 1 : 0; was = now; } });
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
  // The sunniest spots, from the keyboard.
  const spots = () => p.evaluate(() => { const a = ubacus.engine.sunniest(+document.getElementById('best-slope').value, +document.getElementById('best-dist').value); return Array.from({ length: a.length / 6 }, (_, i) => ({ lat: a[i * 6], lon: a[i * 6 + 1], h: a[i * 6 + 2], map: ubacus.engine.heat_at(a[i * 6], a[i * 6 + 1]), d: a[i * 6 + 4] })); });
  await p.focus('#b-best'); await p.keyboard.press('Enter');
  const near = await spots(), ms = await p.evaluate(() => { const t = performance.now(); ubacus.engine.sunniest(20, 5000); return performance.now() - t; });
  console.log(`    ${ms.toFixed(0)} ms to pick spots`);
  const km = (a, b) => Math.hypot(a.lat - b.lat, (a.lon - b.lon) * Math.cos(a.lat / 57.3)) * 111.2;
  assert.equal(near.length, 5);
  assert.equal(await p.locator('#best li').count(), 5);
  near.forEach((s, i) => { assert.equal(s.h, s.map); assert.ok(s.h > map && s.d <= 5000 && Math.abs(km(s, { lat: 46.0207, lon: 7.7491 }) * 1000 - s.d) < 50); for (const o of near.slice(0, i)) assert.ok(km(s, o) > 1.2 && o.h > s.h - 0.1); });
  await p.selectOption('#best-dist', '1000');
  const close = await spots();
  assert.ok(close.length && close.every((s) => s.d <= 1000));
  assert.equal(await p.locator('#best li').count(), close.length);
  await p.selectOption('#best-dist', '5000');
  await p.focus('#best li button'); await p.keyboard.press('Enter');
  assert.equal(await p.getAttribute('#best li button', 'aria-expanded'), 'true');
  await p.screenshot({ path: `${out}/sunniest.png` });
  await p.keyboard.press('Tab'); await p.keyboard.press('Tab'); await p.keyboard.press('Enter');
  await p.waitForFunction(() => ubacus.engine.year_ready(1), null, { timeout: 60000 });
  const [made, lit] = await p.evaluate(() => [ubacus.state.pins[1], ubacus.yearOf(1).reduce((s, d) => s + d.lit, 0) / 365 / 36e5]);
  assert.deepEqual([made.lat, made.lon], [near[0].lat, near[0].lon]);
  assert.ok(lit > pin + 1, `spot ${near[0].h}, measured ${lit}`);
  assert.equal(await p.locator('#best li').count(), 5, 'comparing keeps the list');
  // Another period means another map, and another list.
  const gone = () => p.evaluate(() => document.getElementById('best').hidden && !document.getElementById('best').children.length && !document.getElementById('best-say').textContent);
  await p.evaluate(() => { document.querySelector('[data-k=dec]').click(); window.shut = document.getElementById('b-best').disabled; });
  assert.ok(await p.evaluate(() => shut) && await gone());
  await p.waitForSelector('#b-best:enabled');
  await p.setViewportSize({ width: 375, height: 667 });
  await p.click('#grip'); // a phone starts with the panel down
  await p.click('#b-best');
  const dec = await spots();
  assert.ok(dec.length && dec[0].h < near[0].h && dec.every((s) => s.h === s.map));
  await p.click('#best li button');
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/sunniest-375.png` });
  assert.ok(await p.evaluate(() => { const r = document.getElementById('legend').getBoundingClientRect(), f = document.getElementById('find').getBoundingClientRect(); return r.left >= 0 && r.right <= 375 && r.top >= f.bottom && document.getElementById('legend').scrollWidth <= r.width; }));
  // The way to switch the map off stays in reach, and the list folds away.
  assert.ok(await p.evaluate(() => { const r = document.getElementById('b-heat').getBoundingClientRect(); return !!document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2).closest('#b-heat'); }));
  await p.click('#b-best'); assert.ok(await gone()); await p.click('#b-best');
  await p.click('#best li button'); await p.click('#best li .row button');
  assert.ok(await gone(), 'moving pin A clears the list');
  assert.deepEqual(await p.evaluate(() => [ubacus.state.pins[0].lat, ubacus.state.pins.length, document.activeElement.id]), [dec[0].lat, 2, 'b-best']);
  await p.setViewportSize({ width: 1440, height: 900 });
  await p.click('#b-best'); await p.click('#b-heat');
  assert.ok(await gone());
  for (const t of ['pv', 'cmp', 'day']) await p.click(`#t-${t}`);
  await p.waitForTimeout(500);
  await p.screenshot({ path: `${out}/day.png` });
  await p.close();
});
await test('pins', 'every tab, the height and the exports follow the chosen pin', async () => {
  const p = await zermatt();
  const txt = (id) => p.textContent(`#${id}`), measured = (n) => p.waitForFunction((n) => ubacus.state.pins.length === n && ubacus.state.pins.every((_, i) => ubacus.engine.year_ready(i)), n, { timeout: 60000 });
  // What the page shows, beside what the engine says about pin i. Tabs draw on the next frame.
  const shown = async (i) => {
    const o = {};
    for (const [t, ids] of [['day', ['p-pin', 'p-name', 'p-sub', 'd-lit2']], ['year', ['y-avg', 'y-say']], ['pv', ['s-avg', 's-say']]]) { await p.click(`#t-${t}`); await p.waitForTimeout(300); for (const id of ids) o[id] = await txt(id); }
    o.eye = +await p.inputValue('#o-eye');
    const want = await p.evaluate(async (i) => { const T = await import('./js/time.js'), W = await import('./js/time-control.js'), y = ubacus.yearOf(i), k = W.pv(i).month, q = ubacus.state.pins[i]; return { lit: T.dur(ubacus.dayInfo(i, ubacus.state.time).lit), avg: T.dur(y.reduce((s, d) => s + d.lit, 0) / y.length), kwh: (k.reduce((s, v) => s + v, 0) / 12).toFixed(1), eye: q.eye, lat: Math.abs(q.lat).toFixed(4), name: q.name || 'Selected place' }; }, i);
    assert.equal(o['d-lit2'], want.lit); assert.equal(o['y-avg'], want.avg); assert.equal(o['s-avg'], want.kwh); assert.equal(o.eye, want.eye); assert.equal(o['p-name'], want.name);
    assert.ok(o['p-sub'].startsWith(want.lat) && o['p-sub'].endsWith(' m'), o['p-sub']);
    return o;
  };
  const csv = async (i) => {
    const [d] = await Promise.all([p.waitForEvent('download'), p.evaluate(() => document.getElementById('x-csv').click())]);
    const lit = fs.readFileSync(await d.path(), 'utf8').split('\n').slice(1).map((r) => r.split(',')[8]);
    assert.deepEqual(lit, await p.evaluate((i) => ubacus.yearOf(i).map((d) => (d.lit / 36e5).toFixed(2)), i));
    return d.suggestedFilename();
  };
  const active = () => p.evaluate(() => ubacus.state.active);
  const height = async (v) => { await p.evaluate((v) => { const e = document.getElementById('o-eye'); e.value = v; e.onchange({ target: e }); }, v); await measured(2); };
  const alone = await shown(0);
  assert.equal(await p.isVisible('#p-pin'), false);
  assert.equal(await csv(0), 'ubacus-year.csv');
  await p.click('#t-cmp'); await p.click('#b-add'); await p.mouse.click(1100, 330);
  await measured(2);
  assert.equal(await active(), 0);
  // Choosing keeps every skyline and year: nothing is measured again.
  await p.click('.pin:nth-child(2) .tag');
  assert.ok(await p.evaluate(() => [0, 1].every((i) => ubacus.engine.pin_ready(i) && ubacus.engine.year_ready(i))));
  assert.equal(await active(), 1);
  await height(40);
  const b = await shown(1);
  assert.deepEqual([b['p-pin'], b.eye], ['B', 40]);
  assert.notEqual(b['y-say'], alone['y-say']); assert.notEqual(b['s-say'], alone['s-say']);
  assert.equal(await csv(1), 'ubacus-year-B.csv');
  await p.click('#t-cmp');
  await p.screenshot({ path: `${out}/pins.png` });
  // Back by clicking the marker, then the whole of A must be as it was.
  await still(p);
  const at = await p.evaluate(() => { const a = ubacus.engine.labels(innerWidth / innerHeight); return [a[2] * innerWidth, a[3] * innerHeight]; });
  await p.mouse.click(...at);
  assert.equal(await active(), 0);
  assert.deepEqual(await shown(0), { ...alone, 'p-pin': 'A' });
  assert.equal(await csv(0), 'ubacus-year-A.csv');
  // Renaming and removing leave the right pin chosen.
  await p.click('#t-cmp'); await p.click('.pin:nth-child(2) dl');
  await p.fill('.pin:nth-child(2) input', 'Far bank'); await p.press('.pin:nth-child(2) input', 'Enter');
  assert.equal(await txt('p-name'), 'Far bank');
  // So does loading the land again. Moving moves the chosen pin only.
  await p.evaluate(() => { const z = document.getElementById('o-zoom'); z.onchange({ target: z }); });
  assert.equal(await p.evaluate(() => ubacus.engine.year_ready(0)), false, 'years from the old terrain are not offered while the new one loads');
  await measured(2);
  assert.equal(await active(), 1);
  const was = await p.evaluate(() => ubacus.state.pins.map((q) => ({ ...q })));
  await still(p);
  await p.mouse.click(1000, 600); await p.click('#spot [data-do=move]');
  const now = await p.evaluate(() => ubacus.state.pins);
  assert.deepEqual([await active(), now[0], now[1].eye], [1, was[0], 40]);
  assert.notEqual(now[1].lat, was[1].lat);
  await measured(2);
  const moved = await shown(1);
  await p.click('#t-cmp');
  await p.click('.pin:nth-child(1) .rm');
  await measured(1);
  const left = await shown(0);
  assert.deepEqual([await active(), left['p-name'], left.eye, left['d-lit2'], left['y-say']], [0, 'Selected place', 40, moved['d-lit2'], moved['y-say']]);
  assert.equal(await p.isVisible('#p-pin'), false);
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
if (store) console.log(`    fixtures: ${replayed} replayed, ${recorded} recorded`);
assert.deepEqual(errors, []);
await browser.close();
srv.close();
