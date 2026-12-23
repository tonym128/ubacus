// Shared state. `S` is what the user chose; `R` is what the running page holds: the engine, and results derived from S.
export const $ = (id) => document.getElementById(id);
export const canvas = $('gl');
export const TAGS = 'ABCD';
export const S = {
  pins: [{ lat: -37.755, lon: 145.697, eye: 2, name: '' }],
  active: 0, time: Date.now(), tz: 'UTC', tzAuto: true, zoom: 13, layer: 'satellite', names: false, tab: 'day',
  heat: null, span: [4, 9, 0, 24], play: null, weather: null, forecast: null, mode: 0,
};
// The pin everything on show describes, and its letter when there are others to confuse it with. Terrain, climate and
// time zone belong to the map instead, which is loaded around pins[0].
export const pin = () => S.pins[S.active];
export const pinTag = () => (S.pins.length > 1 ? TAGS[S.active] : '');
export const coord = (p) => `${Math.abs(p.lat).toFixed(4)}° ${p.lat < 0 ? 'S' : 'N'}, ${Math.abs(p.lon).toFixed(4)}° ${p.lon < 0 ? 'W' : 'E'}`;
export const text = (id, s) => { const e = $(id); if (e.textContent !== s) e.textContent = s; };
// Modules cannot assign to each other's variables, so everything that gets replaced lives here.
export const R = { engine: null, pool: null, gen: 0, net: null, exporting: false, mapped: false, day: null, dayKey: '', sky: null, years: [], carpetImg: null, yearKey: '', hits: [], sel: -1, qT: 0, stop: false, last: 0, lost: false, resets: 0 };
