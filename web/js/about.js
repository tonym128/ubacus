// The about page: lazy video playback, read-outs tied to the footage, and the skyline explainer.
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const data = await (await fetch('about/data.json')).json();
const pad = (n) => String(n).padStart(2, '0');
const clock = (min) => `${pad(Math.floor(min / 60) % 24)}:${pad(Math.floor(min % 60))}`;
const dur = (h) => { const m = Math.round(h * 60); return m ? `${Math.floor(m / 60)} h ${pad(m % 60)} m` : 'None'; };
const date = (i) => new Date(Date.UTC(2026, 0, 1 + i)).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'UTC' });
const mq = matchMedia('(prefers-reduced-motion: reduce)');
let still = mq.matches || !!navigator.connection?.saveData;

// --- video: load when near, play only while visible ------------------------------------------------------------
const seen = new Set();
const load = (v) => {
  if (v.childElementCount) return;
  for (const [ext, type] of [['av1.mp4', 'video/mp4; codecs="av01.0.08M.08"'], ['mp4', 'video/mp4; codecs="avc1.640028"']]) {
    const s = document.createElement('source');
    s.src = `about/${v.dataset.clip}.${ext}`; s.type = type; v.append(s);
  }
  v.load();
};
// The clip you drag is fetched whole, so every seek is instant and needs no range requests from the host.
const loadWhole = async (v) => {
  if (v.dataset.got) return;
  v.dataset.got = 1;
  const ext = v.canPlayType('video/mp4; codecs="av01.0.08M.08"') === 'probably' ? 'av1.mp4' : 'mp4';
  try { const r = await fetch(`about/${v.dataset.clip}.${ext}`); if (!r.ok) throw 0; v.src = URL.createObjectURL(await r.blob()); v.load(); } catch { delete v.dataset.got; load(v); }
};
const sync = (v) => {
  if ('scrub' in v.dataset) { if (seen.has(v)) loadWhole(v); return; }
  if (seen.has(v) && !still) { load(v); v.play().catch(() => {}); } else v.pause();
};
const vids = $$('video[data-clip]');
const io = new IntersectionObserver((es) => { for (const e of es) { seen[e.isIntersecting ? 'add' : 'delete'](e.target); sync(e.target); } }, { rootMargin: '15%' });
vids.forEach((v) => io.observe(v));
const btn = $('#motion');
const label = () => { btn.setAttribute('aria-pressed', still); btn.textContent = still ? 'Play motion' : 'Pause motion'; };
btn.onclick = () => { still = !still; label(); vids.forEach(sync); };
label();

// --- reveal ----------------------------------------------------------------------------------------------------
const rise = new IntersectionObserver((es) => { for (const e of es) if (e.isIntersecting) { e.target.classList.add('in'); rise.unobserve(e.target); } }, { rootMargin: '0px 0px -3%' });
const reveal = (els) => els.forEach((e) => { e.classList.add('rise'); rise.observe(e); });

// --- year fingerprints -----------------------------------------------------------------------------------------
$('#prints').replaceChildren(...data.carpets.map((c) => {
  const a = document.createElement('a'), i = new Image(365, 144), b = document.createElement('b'), s = document.createElement('span');
  a.href = `./?lat=${c.lat}&lon=${c.lon}&name=${encodeURIComponent(c.name)}`;
  i.src = `about/year-${c.id}.png`; i.loading = 'lazy'; i.alt = '';
  b.textContent = c.name;
  s.textContent = `${dur(c.avg)} of direct sun a day${c.dark ? `, and ${c.dark} days with none` : ''}`;
  a.append(i, b, s);
  return a;
}));
reveal([...$$('.film .copy'), ...$$('.head, .how figure, .versus > *, #prints > a, .more .row > *, .uses dl div, .proof > h2, .facts p')]);

// --- real skyline, as a divider and as the track the sun follows while you read --------------------------------
const Z = data.zermatt, top = Math.max(...Z.sky);
const ridge = `M0 40${Z.sky.map((a, i) => `L${i} ${(38 - (a / top) * 34).toFixed(1)}`).join('')}L360 40Z`;
$('.ridge path').setAttribute('d', ridge);
$('#track path').setAttribute('d', ridge);
const dot = $('#dot');
const onScroll = () => {
  const k = Math.min(1, scrollY / Math.max(1, document.documentElement.scrollHeight - innerHeight));
  dot.style.transform = `translate(${k * innerWidth}px,${-5 * Math.sin(k * Math.PI)}px)`;
};
addEventListener('scroll', onScroll, { passive: true });
addEventListener('resize', onScroll);
onScroll();

// --- hero and Rjukan read-outs, tied to the frame on screen ----------------------------------------------------
const hero = $('[data-clip=hero]'), H = data.hero, span = H.to - H.from;
const pct = (t) => `${((t - H.from) / span) * 100}%`;
const bar = (s, a, b) => { const e = $(s); e.style.left = pct(a); e.style.width = `${((b - a) / span) * 100}%`; };
bar('.bar .up', H.rise, H.set); bar('.bar .lit', H.first, H.last);
const paintHero = (k) => {
  const t = H.from + span * k, lit = t >= H.first && t <= H.last;
  $('#h-clock').textContent = clock((t - H.start) / 6e4);
  $('#h-say').textContent = lit ? 'Sun on the village' : t < H.rise ? 'Before sunrise' : t < H.first ? 'Sun’s up. Village in shade.' : t < H.set ? 'Village back in shade' : 'After sunset';
  $('.bar u').style.left = `${k * 100}%`;
  $('.hero').classList.toggle('sunny', lit);
};
paintHero(0.3);

const town = $('[data-clip=rjukan]'), R = data.rjukan, bars = $('#r-bars');
let dayShown = -1;
const paintTown = (i) => {
  if (i === dayShown) return;
  dayShown = i;
  $('#r-date').textContent = date(i);
  $('#r-say').textContent = R.lit[i] > 0 ? `${dur(R.lit[i])} of direct sun in town` : 'No direct sun in town';
  const g = fit(bars), w = bars.clientWidth, h = bars.clientHeight, m = Math.max(...R.lit);
  for (let d = 0; d < 365; d++) {
    const y = R.lit[d] > 0 ? Math.max(2, (R.lit[d] / m) * (h - 4)) : 2;
    g.globalAlpha = d <= i ? 1 : 0.4;
    g.fillStyle = R.lit[d] > 0 ? '#ffc24d' : '#7d7ac2';
    g.fillRect((d / 365) * w, h - y, w / 365 + 0.3, y);
  }
  g.globalAlpha = 1; g.fillStyle = '#fff'; g.fillRect((i / 365) * w - 1, 0, 3, h);
};
function fit(c) {
  const r = Math.min(2, devicePixelRatio), w = Math.round(c.clientWidth * r), h = Math.round(c.clientHeight * r);
  if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
  const g = c.getContext('2d');
  g.setTransform(r, 0, 0, r, 0, 0); g.clearRect(0, 0, w, h);
  return g;
}

// --- drag the sun ----------------------------------------------------------------------------------------------
const cany = $('[data-scrub]'), rng = $('.drag input'), sun = $('.sun'), C = data.canyon;
let aim = 0.12, held = false, shown = -1;
const paintDrag = () => {
  if (cany.duration && !cany.seeking && Math.abs(cany.currentTime - aim * (cany.duration - 0.05)) > 0.02) cany.currentTime = aim * (cany.duration - 0.05);
  if (aim === shown) return;
  shown = aim;
  const u = aim, a = $('.arc'), x = 40 * (1 - u) ** 2 + 1000 * u * (1 - u) + 960 * u * u, y = 290 * (1 - u) ** 2 - 380 * u * (1 - u) + 290 * u * u;
  sun.style.left = `${x / 10}%`;
  sun.style.top = `${a.offsetTop ?? 0}px`;
  const b = a.getBoundingClientRect(), p = sun.parentElement.getBoundingClientRect();
  sun.style.top = `${b.top - p.top + (y / 300) * b.height}px`;
  if (held) {
    const t = clock((C.from + (C.to - C.from) * aim - C.start) / 6e4);
    $('#c-say').textContent = `${t} on a day in October.`;
    rng.setAttribute('aria-valuetext', t);
  }
};
rng.oninput = () => { held = true; aim = rng.value / 1000; };
addEventListener('resize', () => { shown = -1; dayShown = -1; skyKey = ''; });

// --- skyline explainer -----------------------------------------------------------------------------------------
const sky = $('#sky'), slide = $('#k-day'), D = Math.PI / 180;
let skyKey = '', born = 0, skySeen = false;
new IntersectionObserver(([e]) => { skySeen = e.isIntersecting; if (skySeen && !born) born = performance.now(); }, { threshold: 0.3 }).observe(sky);
const sunAt = (doy, ha) => {
  const dec = 23.44 * D * Math.sin((2 * Math.PI * (doy - 79.5)) / 365.25), la = Z.lat * D;
  const s = Math.sin(la) * Math.sin(dec) + Math.cos(la) * Math.cos(dec) * Math.cos(ha);
  return [(Math.atan2(Math.sin(ha), Math.cos(ha) * Math.sin(la) - Math.tan(dec) * Math.cos(la)) / D + 180 + 360) % 360, Math.asin(s) / D];
};
const paintSky = (now) => {
  const doy = +slide.value, grow = still ? 1 : born ? Math.min(1, (now - born) / 1800) : 0, run = still ? 0.5 : ((now - born) / 7000) % 1;
  const key = `${doy}|${grow}|${run}|${sky.clientWidth}`;
  if (key === skyKey) return;
  skyKey = key;
  const g = fit(sky), w = sky.clientWidth, h = sky.clientHeight, X = (a) => (a / 360) * w, Y = (a) => h - 26 - (a / 74) * (h - 44);
  const over = (az, al) => al > Z.sky[Math.floor(az) % 360];
  const path = [];
  for (let i = -180; i <= 180; i++) { const p = sunAt(doy, i * D); if (p[1] > -1) path.push(p); }
  g.lineWidth = 4; g.lineCap = 'round';
  const stroke = (lit) => { g.strokeStyle = lit ? '#ffc24d' : '#7d7ac2'; g.beginPath(); for (let i = 1; i < path.length; i++) if (over(...path[i]) === lit && Math.abs(path[i][0] - path[i - 1][0]) < 60) { g.moveTo(X(path[i - 1][0]), Y(path[i - 1][1])); g.lineTo(X(path[i][0]), Y(path[i][1])); } g.stroke(); };
  stroke(true);
  const s = path[Math.floor(run * path.length)], up = s && over(...s);
  if (up) { const G = g.createRadialGradient(X(s[0]), Y(s[1]), 4, X(s[0]), Y(s[1]), 90); G.addColorStop(0, 'rgba(255,214,130,.6)'); G.addColorStop(1, 'rgba(255,194,77,0)'); g.fillStyle = G; g.fillRect(0, 0, w, h); }
  // The land, drawn in as it is measured.
  const n = Math.floor(grow * 360);
  g.fillStyle = '#28304d'; g.beginPath(); g.moveTo(0, h);
  for (let i = 0; i <= n; i++) g.lineTo(X(i), Y(Z.sky[i % 360]));
  g.lineTo(X(n), h); g.fill();
  if (grow < 1) { g.strokeStyle = '#fff'; g.lineWidth = 2; g.beginPath(); g.moveTo(X(n), h); g.lineTo(X(n), Y(Z.sky[n % 360])); g.stroke(); }
  g.globalAlpha = 0.75; g.lineWidth = 3; g.setLineDash([2, 8]); stroke(false); g.setLineDash([]); g.globalAlpha = 1;
  if (s) { g.fillStyle = up ? '#fff3cf' : '#b6b3e6'; g.beginPath(); g.arc(X(s[0]), Y(s[1]), up ? 11 : 8, 0, 7); g.fill(); }
  g.fillStyle = '#c3c7da'; g.font = '600 17px "Barlow Semi Condensed",sans-serif'; g.textAlign = 'center';
  for (const [a, t] of [[45, 'NE'], [90, 'E'], [135, 'SE'], [180, 'S'], [225, 'SW'], [270, 'W'], [315, 'NW']]) g.fillText(t, X(a), h - 9);
};
const readSky = () => {
  const i = +slide.value;
  $('#k-date').textContent = date(i); slide.setAttribute('aria-valuetext', date(i));
  $('#k-rise').textContent = clock(Z.rise[i]); $('#k-first').textContent = clock(Z.first[i]); $('#k-lit').textContent = dur(Z.lit[i]);
};
slide.oninput = readSky;
readSky();

// --- one loop ---------------------------------------------------------------------------------------------------
const t0 = performance.now();
(function tick(now) {
  if (seen.has(hero) && hero.duration && hero.currentTime) paintHero(hero.currentTime / hero.duration);
  if (seen.has(town)) paintTown(town.duration && town.currentTime ? Math.min(364, Math.floor((town.currentTime / town.duration) * 365)) : 3);
  if (seen.has(cany)) {
    if (!held && !still) aim = 0.5 - 0.42 * Math.cos((now - t0) / 4200);
    paintDrag();
  }
  if (skySeen) paintSky(now);
  requestAnimationFrame(tick);
})(t0);
