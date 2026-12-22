// From Open-Meteo. Climate: three full years of hourly radiation, averaged by month and hour. Forecast: hours of sunshine for the next few days.
const KEY = 'ubacus-climate-v1';
const read = () => { try { return JSON.parse(localStorage.getItem(KEY)) || {}; } catch { return {}; } };
function save(k, v) {
  try {
    const all = read();
    all[k] = v;
    const ks = Object.keys(all);
    for (const old of ks.slice(0, Math.max(0, ks.length - 45))) delete all[old];
    localStorage.setItem(KEY, JSON.stringify(all));
  } catch { /* private mode */ }
}
const cell = (lat, lon) => `${lat.toFixed(1)},${lon.toFixed(1)}`;

// sun[i] is the seconds of sunshine in the hour that ends at start + i hours. The reply also names the time zone.
export async function forecast(lat, lon, signal) {
  const k = `fc:${cell(lat, lon)}`, c = read()[k];
  if (c && Math.abs(Date.now() - c.at) < 36e5) return c;
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&timezone=auto&timeformat=unixtime&forecast_days=4&hourly=sunshine_duration`, { signal });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const j = await r.json(), f = { at: Date.now(), tz: j.timezone, start: j.hourly.time[0] * 1000, sun: j.hourly.sunshine_duration.map((v) => (v === null ? v : Math.round(v))) };
  save(k, f);
  return f;
}
// The zone never changes, so a stored one answers at once and works offline; otherwise it comes with the forecast.
export async function timezone(lat, lon, coming) {
  const k = `tz:${cell(lat, lon)}`, c = read()[k];
  if (c) return c;
  const { tz } = await coming;
  save(k, tz);
  return tz;
}
// Milliseconds of direct sun the forecast leaves in day `d`, or null if it does not cover every window.
// Sunshine is compared with the daylight in its hour, so the hours of sunrise and sunset do not pass for cloudy ones.
export function sunny(d, f) {
  if (!f || !d.windows.length) return null;
  const wraps = d.set < d.rise, up = wraps || !Number.isFinite(d.rise) ? -Infinity : d.rise, down = wraps || !Number.isFinite(d.set) ? Infinity : d.set;
  let sum = 0;
  for (const [a, b] of d.windows) for (let i = Math.floor((a - f.start) / 36e5) + 1; f.start + (i - 1) * 36e5 < b; i++) {
    const e = f.start + i * 36e5, s = e - 36e5, v = f.sun[i];
    if (!Number.isFinite(v)) return null;
    const lit = Math.min(b, e) - Math.max(a, s), light = Math.max(lit, Math.min(down, e) - Math.max(up, s));
    sum += lit * Math.min(1, v * 1000 / light);
  }
  return sum;
}

export async function climate(lat, lon, signal) {
  const k = `cl:${cell(lat, lon)}`, c = read()[k];
  if (c) return { data: Float32Array.from(c.d), years: c.y, measured: true };
  const y1 = new Date().getUTCFullYear() - 1, y0 = y1 - 2;
  const r = await fetch(`https://archive-api.open-meteo.com/v1/archive?latitude=${lat.toFixed(3)}&longitude=${lon.toFixed(3)}&start_date=${y0}-01-01&end_date=${y1}-12-31&hourly=direct_normal_irradiance,diffuse_radiation,cloud_cover&timezone=GMT`, { signal });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  const h = (await r.json()).hourly;
  const sum = new Float64Array(12 * 24 * 3), n = new Float64Array(12 * 24 * 3);
  const cols = [h.direct_normal_irradiance, h.diffuse_radiation, h.cloud_cover];
  for (let i = 0; i < h.time.length; i++) {
    const m = +h.time[i].slice(5, 7) - 1, hr = +h.time[i].slice(11, 13), o = (m * 24 + hr) * 3;
    for (let j = 0; j < 3; j++) if (cols[j][i] != null) { sum[o + j] += cols[j][i]; n[o + j]++; }
  }
  const data = Float32Array.from(sum, (v, i) => Math.round(v / Math.max(n[i], 1) * 10) / 10);
  save(k, { d: Array.from(data), y: `${y0}–${y1}` });
  return { data, years: `${y0}–${y1}`, measured: true };
}

// Offline stand-in: typical cloud by latitude band, and a simple clear-sky beam thinned by it.
const BANDS = [
  [10, [75, 73, 70, 68, 72, 80, 85, 85, 82, 78, 75, 76]], [23.5, [65, 62, 58, 55, 58, 65, 70, 72, 68, 62, 60, 65]],
  [35, [58, 55, 50, 48, 50, 55, 60, 60, 55, 52, 55, 60]], [45, [55, 52, 48, 45, 48, 52, 55, 55, 52, 55, 58, 60]],
  [60, [60, 58, 55, 52, 52, 55, 58, 58, 58, 62, 65, 68]], [91, [70, 68, 65, 60, 58, 60, 65, 68, 70, 72, 75, 75]],
];
export function typical(lat, lon) {
  const b = BANDS.find((q) => Math.abs(lat) < q[0])[1];
  const data = new Float32Array(12 * 24 * 3), rad = Math.PI / 180;
  for (let m = 0; m < 12; m++) {
    const cloud = b[lat < 0 ? (m + 6) % 12 : m] / 100, dec = -23.44 * Math.cos((m * 30.4 + 25) / 365 * 2 * Math.PI) * rad;
    for (let h = 0; h < 24; h++) {
      const H = ((h - 0.5) * 15 + lon - 180) * rad;
      const s = Math.sin(lat * rad) * Math.sin(dec) + Math.cos(lat * rad) * Math.cos(dec) * Math.cos(H);
      const o = (m * 24 + h) * 3;
      if (s > 0.02) {
        const dni = 1361 * 0.7 ** (1 / s) ** 0.678;
        data[o] = dni * (1 - cloud);
        data[o + 1] = s * (110 + 230 * cloud);
      }
      data[o + 2] = cloud * 100;
    }
  }
  return { data, years: 'latitude averages', measured: false };
}

// Mean daytime cloud, percent, weighted to hours with light.
export function monthCloud(data, m) {
  let a = 0, n = 0;
  for (let h = 0; h < 24; h++) { const o = (m * 24 + h) * 3, w = data[o + 1]; a += w * data[o + 2]; n += w; }
  return n ? a / n : data.slice(m * 72, m * 72 + 72).filter((_, i) => i % 3 === 2).reduce((x, y) => x + y, 0) / 24;
}
