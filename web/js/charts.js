// Small canvas charts. Every one takes plain data and returns a hit-test for the shared tooltip.
export const C = { lit: '#cc8f1e', litHi: '#f7be54', shade: '#7d7ac2', grid: 'rgba(190,198,225,.13)', axis: '#a3a8c0', text: '#eceaf4', surface: '#141a26', pins: ['#cc8f1e', '#3f9fc4', '#e0607a', '#9a6fe0'] };
const FONT = '"Barlow Semi Condensed", system-ui, sans-serif';

export function prep(cv, h) {
  const dpr = Math.min(devicePixelRatio || 1, 3), w = cv.clientWidth || cv.parentElement.clientWidth;
  if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); cv.style.height = `${h}px`; }
  const g = cv.getContext('2d');
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, w, h);
  g.font = `12px ${FONT}`;
  return [g, w, h];
}
const label = (g, s, x, y, a = 'left', c = C.axis) => { g.fillStyle = c; g.textAlign = a; g.fillText(s, x, y); };
function bar(g, x, y, w, h, r) { if (h <= 0) return; g.beginPath(); g.roundRect(x, y, w, h, [Math.min(r, h), Math.min(r, h), 0, 0]); g.fill(); }

// The view from the pin: ridge line and the sun's paths across it.
export function skyline(cv, { sky, paths, now, south }) {
  const [g, w, h] = prep(cv, 170), x0 = 24, b = h - 18, t = 8;
  const peak = Math.max(...sky.slice(0, 1440), ...paths.flatMap((p) => Array.from(p.pts).filter((_, i) => i % 2))), top = Math.min(90, Math.max(30, Math.ceil((peak + 4) / 15) * 15));
  // Centre on the side the noon sun is on.
  const X = (az) => x0 + (((az - (south ? 180 : 0)) % 360 + 360) % 360) / 360 * (w - x0 - 2), Y = (a) => b - Math.max(a, 0) / top * (b - t);
  for (let a = 0; a <= top; a += top > 60 ? 30 : 15) { g.strokeStyle = C.grid; g.beginPath(); g.moveTo(x0, Y(a)); g.lineTo(w, Y(a)); g.stroke(); label(g, `${a}°`, x0 - 4, Y(a) + 4, 'right'); }
  const ang = (az) => sky[Math.round(((az % 360) + 360) % 360 * 4) % 1440];
  for (const p of paths) {
    for (const pass of [0, 1]) {
      g.beginPath();
      let px = null;
      for (let i = 0; i < p.pts.length; i += 2) {
        const [az, al] = [p.pts[i], p.pts[i + 1]], vis = al > Math.max(ang(az), -0.3), x = X(az);
        if (al > -1 && vis === !!pass && px !== null && Math.abs(x - px) < w / 3) g.lineTo(x, Y(al)); else g.moveTo(x, Y(al));
        px = x;
      }
      g.strokeStyle = p.main ? (pass ? C.litHi : C.shade) : `rgba(214,218,236,${pass ? 0.55 : 0.2})`;
      g.lineWidth = p.main ? (pass ? 2.5 : 2) : 1.2;
      g.stroke();
    }
    if (p.label) {
      let k = 1; for (let i = 1; i < p.pts.length; i += 2) if (p.pts[i] > p.pts[k]) k = i;
      label(g, p.label, X(p.pts[k - 1]), Y(p.pts[k]) - 5, 'center', '#c3c7da');
    }
  }
  g.beginPath(); g.moveTo(x0, b);
  for (let i = 0; i <= 720; i++) { const az = (south ? 180 : 0) + i / 2 + (i === 720 ? -0.01 : 0); g.lineTo(X(az), Y(ang(az))); }
  g.lineTo(w - 2, b); g.closePath();
  g.fillStyle = 'rgba(44,52,78,.82)'; g.fill();
  g.strokeStyle = '#8b93b5'; g.lineWidth = 1.2; g.stroke();
  for (const [s, a] of [['N', 0], ['E', 90], ['S', 180], ['W', 270]]) label(g, s, X(a) + (X(a) < x0 + 6 ? 6 : 0), h - 4, 'center');
  if (now && now.alt > -1) {
    g.beginPath(); g.arc(X(now.az), Y(now.alt), 6, 0, 7); g.fillStyle = now.lit ? C.litHi : '#b9b6dd'; g.fill(); g.lineWidth = 2; g.strokeStyle = C.surface; g.stroke();
  }
  return (x) => { if (x < x0) return null; const az = ((x - x0) / (w - x0 - 2) * 360 + (south ? 180 : 0)) % 360; return { az, alt: ang(az), dist: sky[1440 + Math.round(az * 4) % 1440] }; };
}

// Day-of-year by time-of-day, one pixel per day and five minutes.
export function carpet(cv, { img, days, day, minute }) {
  const [g, w, h] = prep(cv, 190), x0 = 30, b = h - 18;
  if (img) { g.imageSmoothingEnabled = true; g.drawImage(img, x0, 0, w - x0, b); } else { g.fillStyle = 'rgba(120,130,170,.08)'; g.fillRect(x0, 0, w - x0, b); label(g, 'Working out the year…', x0 + (w - x0) / 2, b / 2, 'center'); }
  for (const hr of [0, 6, 12, 18, 24]) { label(g, `${String(hr).padStart(2, '0')}:00`, x0 - 4, Math.min(Math.max(b - hr / 24 * b + 4, 10), b), 'right'); if (hr % 24) { g.strokeStyle = 'rgba(255,255,255,.1)'; g.beginPath(); g.moveTo(x0, b - hr / 24 * b); g.lineTo(w, b - hr / 24 * b); g.stroke(); } }
  monthTicks(g, x0, w, h - 4);
  const x = x0 + (day + 0.5) / days * (w - x0), y = b - minute / 1440 * b;
  g.strokeStyle = 'rgba(255,255,255,.75)'; g.lineWidth = 1; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, b); g.stroke();
  g.beginPath(); g.arc(x, y, 4, 0, 7); g.fillStyle = '#fff'; g.fill(); g.strokeStyle = C.surface; g.lineWidth = 2; g.stroke();
  return (px, py) => (px < x0 || py > b ? null : { day: Math.min(days - 1, Math.floor((px - x0) / (w - x0) * days)), minute: Math.round((1 - py / b) * 288) * 5 });
}
function monthTicks(g, x0, w, y) { 'JFMAMJJASOND'.split('').forEach((m, i) => label(g, m, x0 + (i + 0.5) / 12 * (w - x0), y, 'center')); }

// Twelve monthly bars: a solid part you get and a muted part you lose.
export function months(cv, { got, lost, unit, height = 140 }) {
  const [g, w, h] = prep(cv, height), x0 = 26, b = h - 18, max = niceMax(Math.max(...got.map((v, i) => v + lost[i])));
  for (let i = 0; i <= 3; i++) { const v = max * i / 3, y = b - v / max * (b - 10); g.strokeStyle = C.grid; g.beginPath(); g.moveTo(x0, y); g.lineTo(w, y); g.stroke(); label(g, +v.toFixed(1), x0 - 5, y + 4, 'right'); }
  label(g, unit, w, 9, 'right');
  const s = (w - x0) / 12, bw = Math.min(22, s - 4);
  got.forEach((v, i) => {
    const x = x0 + s * (i + 0.5) - bw / 2, H = v / max * (b - 10), L = lost[i] / max * (b - 10);
    g.fillStyle = C.lit; bar(g, x, b - H, bw, H, L > 3 ? 0 : 4);
    g.fillStyle = C.shade; if (L > 2.5) bar(g, x, b - H - L, bw, L - 2, 4);
  });
  monthTicks(g, x0, w, h - 4);
  return (x) => { const i = Math.floor((x - x0) / s); return i >= 0 && i < 12 ? i : null; };
}
export const niceMax = (v) => { const p = 10 ** Math.floor(Math.log10(Math.max(v, 1e-6))); return [1.2, 1.5, 1.8, 2.4, 3, 4.5, 6, 7.5, 9, 12].map((k) => k * p).find((k) => k >= v * 0.999) || v; };

// Hours of sun through the year, one line per place.
export function lines(cv, { series }) {
  const [g, w, h] = prep(cv, 160), x0 = 24, b = h - 18, all = series.flatMap((s) => Array.from(s.v)), max = niceMax(Math.max(3, ...all)), n = series[0].v.length - 1;
  for (let i = 0; i <= 3; i++) { const y = b - i / 3 * (b - 10); g.strokeStyle = C.grid; g.beginPath(); g.moveTo(x0, y); g.lineTo(w, y); g.stroke(); label(g, +(max * i / 3).toFixed(1), x0 - 5, y + 4, 'right'); }
  label(g, 'hours of sun per day', w, 9, 'right');
  for (const s of series) {
    g.strokeStyle = s.color; g.lineWidth = 2; g.lineJoin = 'round'; g.beginPath();
    s.v.forEach((v, i) => g.lineTo(x0 + i / (s.v.length - 1) * (w - x0), b - v / max * (b - 10)));
    g.stroke();
  }
  monthTicks(g, x0, w, h - 4);
  return (x) => (x < x0 ? null : Math.max(0, Math.min(n, Math.round((x - x0) / (w - x0) * n))));
}

// The two scrubber strips along the bottom.
export function dayStrip(cv, { start, end, info, tw, hours }) {
  const [g, w, h] = prep(cv, 40), X = (t) => (t - start) / (end - start) * w, y = 4, H = 22;
  g.save(); g.beginPath(); g.roundRect(0, y, w, H, 5); g.clip();
  g.fillStyle = '#0f1426'; g.fillRect(0, y, w, H);
  const span = (a, b, c) => { if (Number.isFinite(a) && Number.isFinite(b)) { g.fillStyle = c; g.fillRect(X(a), y, X(b) - X(a), H); } };
  span(tw[0], tw[1], '#2b3157');
  if (info.always) span(start, end, '#7d7ac2'); else if (info.rise < info.set) span(info.rise, info.set, '#7d7ac2'); else { span(start, info.set, '#7d7ac2'); span(info.rise, end, '#7d7ac2'); }
  for (const [a, b] of info.windows) span(a, b, '#f2b445');
  g.restore();
  for (const t of hours) { const x = X(t.t); g.fillStyle = 'rgba(200,206,230,.45)'; g.fillRect(x, y + H, 1, t.h % 6 ? 3 : 5); if (w > 700 ? t.h % 2 === 0 : t.h % 4 === 0) label(g, String(t.h).padStart(2, '0'), x, h, 'center'); }
}
export function yearStrip(cv, { v, up }) {
  const [g, w, h] = prep(cv, 26), n = v?.length || 365, b = h;
  const max = Math.max(...(up || [12]), 1);
  g.save(); g.beginPath(); g.roundRect(0, 0, w, h, 5); g.clip();
  g.fillStyle = '#0f1426'; g.fillRect(0, 0, w, h);
  const area = (a, c) => { g.fillStyle = c; g.beginPath(); g.moveTo(0, b); a.forEach((q, i) => g.lineTo((i + 0.5) / n * w, b - q / max * (h - 3))); g.lineTo(w, b); g.fill(); };
  if (up) area(up, '#7d7ac2');
  if (v) area(v, '#f2b445');
  g.restore();
  g.font = `11px ${FONT}`;
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].forEach((m, i) => { const x = i / 12 * w; if (i) { g.fillStyle = 'rgba(10,13,24,.35)'; g.fillRect(x, 0, 1, h); } });
}
