// How much of the direct sun a forecast leaves, and when it is fetched. Needs no browser, build or network.
import assert from 'node:assert/strict';
import { forecast, sunny, timezone } from '../web/js/weather.js';
const H = 36e5, day = (rise, set, ...windows) => ({ rise: rise * H, set: set * H, windows: windows.map((w) => w.map((v) => v * H)) });
// Clear except where told otherwise. sun[i] covers the hour from i - 1 to i.
const f = (o = {}) => ({ start: 0, sun: Object.assign(Array(24).fill(3600), o) });
const is = (d, fc, hours) => { const v = sunny(d, fc); assert.ok(Math.abs(v - hours * H) < 1, `${v / H} h, expected ${hours}`); };
is(day(6, 18, [9, 12]), f(), 3);
is(day(6, 18, [9, 12]), f({ 9: 0, 10: 1800, 13: 0 }), 2.5); // only the hours inside the window count
is(day(6, 18, [9.5, 10.25], [14, 15]), f({ 10: 1800, 11: 0, 15: 900 }), 0.5);
is(day(6.5, 18, [6.5, 8]), f({ 7: 1800 }), 1.5); // half an hour of sun after a half-past sunrise is a clear one
is(day(6, 18, [9, 12]), f(Array(24).fill(0)), 0);
is(day(NaN, NaN, [1, 23]), f({ 2: 1800 }), 21.5); // midnight sun
is(day(3, 1, [4, 6]), f({ 5: 1800 }), 1.5); // sets after midnight
assert.equal(sunny(day(6, 18), f()), null);
assert.equal(sunny(day(6, 18, [9, 12]), null), null);
assert.equal(sunny(day(6, 18, [9, 12]), f({ 11: null })), null);
for (const s of [-24, 24]) assert.equal(sunny(day(6 + s, 18 + s, [9 + s, 12 + s]), f()), null);

const kept = {}, urls = [];
globalThis.localStorage = { getItem: (k) => kept[k] ?? null, setItem: (k, v) => { kept[k] = v; } };
globalThis.fetch = async (u) => { urls.push(u); return { ok: true, json: async () => ({ timezone: 'Europe/Zurich', hourly: { time: [7200, 10800], sunshine_duration: [12.4, null] } }) }; };
const now = Date.now, get = () => forecast(46.02071, 7.74912), one = get();
assert.equal(await timezone(46.02071, 7.74912, one), 'Europe/Zurich');
assert.deepEqual([(await one).start, (await one).sun], [72e5, [12, null]]);
assert.deepEqual(await get(), await one);
assert.equal(urls.length, 1, 'one request gives the zone and the forecast, and is kept');
assert.match(urls[0], /latitude=46\.021&longitude=7\.749&/);
Date.now = () => now() + 61 * 6e4;
await get();
assert.equal(urls.length, 2, 'fetched again after an hour');
assert.equal(await timezone(46.02071, 7.74912, new Promise(() => {})), 'Europe/Zurich', 'a stored zone does not wait');
console.log('ok  sunshine forecast');
