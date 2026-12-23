//! The application core exposed to JavaScript. Long work is cut into slices of a few milliseconds per frame.
use crate::{cam::{self, surf, Camera}, dem::{self, Dem, LEVELS, TILES}, geo, horizon::{Skyline, Year, BINS, ROWS}, render::{self, light, Light, Opts, Renderer, IMG}, solar::{self, Climate}, spots, sun::{self, DAY_MS}};
use std::collections::VecDeque;
use wasm_bindgen::prelude::*;
use web_sys::{HtmlCanvasElement, ImageBitmap};

pub const DREW: u32 = 1;
pub const TODAY: u32 = 2;
pub const YEAR: u32 = 4;
pub const HEAT: u32 = 8;
pub const BUSY: u32 = 16;

struct Pin { lat: f64, lon: f64, color: [f32; 3], sky: Skyline, year: Year, told: bool }
struct Step { dir: [f64; 3], lit: bool, hour: i32, alt: f64 }

#[wasm_bindgen]
pub struct Engine {
    r: Renderer,
    dem: Dem,
    cam: Camera,
    pins: Vec<Pin>,
    active: usize,
    analysing: bool,
    hmax: f32,
    time: f64,
    day: [f64; 2],
    starts: Vec<f64>,
    light: Light,
    paths: Vec<Vec<Step>>,
    dirty_paths: bool,
    dirty_light: bool,
    dirty_shadow: bool,
    dirty_nrm: [bool; LEVELS],
    dirty_mips: bool,
    last_nrm: f64,
    last_mip: f64,
    draw: bool,
    fills: VecDeque<(usize, usize)>,
    heat_q: VecDeque<(Light, f32)>,
    heat_map: Vec<f32>,
    heat_on: bool,
    /// The hours that a 1 in the map stands for.
    heat_unit: f32,
    heat_done: f32,
    heat_all: f32,
    opts: Opts,
    path_on: bool,
    idle: f64,
    scale: f64,
    avg: f64,
    clean: bool,
    capped: bool,
    slow_avg: f64,
    at_floor: u32,
    climate: Option<Climate>,
}

/// How far from the middle of the finest level a pin may be, as a share of its width.
const REACH: f64 = 0.36;

fn now() -> f64 { web_sys::window().and_then(|w| w.performance()).map_or(0.0, |p| p.now()) }

#[wasm_bindgen]
impl Engine {
    #[wasm_bindgen(constructor)]
    pub fn new(canvas: HtmlCanvasElement, quality: u32) -> Result<Engine, JsError> {
        let r = Renderer::new(canvas, quality).map_err(|e| JsError::new(&e))?;
        let l = light(0.0, 0.0, 0.0);
        Ok(Engine {
            r, dem: Dem::new(0.0, 0.0, 13), cam: Camera::new(), pins: vec![], active: 0, analysing: false, hmax: 0.0, time: 0.0, day: [0.0, DAY_MS], starts: vec![],
            light: l, paths: vec![], dirty_paths: true, dirty_light: true, dirty_shadow: true, dirty_nrm: [true; 3], dirty_mips: false, last_nrm: 0.0, last_mip: 0.0, draw: true,
            fills: VecDeque::new(), heat_q: VecDeque::new(), heat_map: vec![], heat_on: false, heat_unit: 1.0, heat_done: 0.0, heat_all: 1.0,
            opts: Opts { clouds: false, cover: 0.3, cloud_base: 2000.0, time: 0.0, contours: 0.0, heat: 0.0, heat_max: 12.0, heat_share: 1.0, gain: 1.0, snow: 2500.0 },
            path_on: true, idle: 0.0, scale: 1.0, avg: 8.0, clean: false, capped: false, slow_avg: 0.0, at_floor: 0, climate: None,
        })
    }

    /// The browser gave back a lost graphics context, empty. Rebuild what was on it; imagery and the sun map are the caller's to reload.
    pub fn restore(&mut self) -> Result<(), JsError> {
        self.r = Renderer::new(self.r.canvas.clone(), self.r.quality).map_err(|e| JsError::new(&e))?;
        self.r.set_levels(&self.dem);
        for l in 0..LEVELS { for s in 0..TILES * TILES { self.r.put_heights(l, s, &self.dem.tile(l, s)) } }
        self.light = light(0.0, 0.0, 0.0); // differs from any real one, so the sky is redrawn
        self.dirty_nrm = [true; 3];
        self.touch_all();
        Ok(())
    }

    // --- place ----------------------------------------------------------------------------------------------
    /// Move the map. Returns [zoom, x, y] of the north-west tile for each elevation level.
    pub fn set_anchor(&mut self, lat: f64, lon: f64, zoom: u32) -> Vec<f64> {
        self.dem = Dem::new(lat, lon, zoom);
        self.r.set_levels(&self.dem);
        self.r.clear_images();
        let flat = vec![0f32; dem::TILE * dem::TILE];
        for l in 0..LEVELS { for s in 0..TILES * TILES { self.r.put_heights(l, s, &flat) } }
        self.fills.clear();
        self.hmax = 0.0;
        self.analysing = false;
        self.cam.limit = self.dem.rect(0).2 * 0.5;
        self.opts.snow = (4800.0 - 62.0 * (lat.abs() - 10.0).max(0.0)).max(500.0) as f32;
        self.stop_heat();
        self.dirty_nrm = [true; 3];
        self.touch_all();
        self.dem.levels.iter().flat_map(|l| [l.zoom as f64, l.ox as f64, l.oy as f64]).collect()
    }
    /// Is this point close enough to the middle of the loaded terrain to analyse without moving the map?
    pub fn covers(&self, lat: f64, lon: f64) -> bool {
        let (x, z) = self.dem.world(lat, lon);
        x.abs().max(z.abs()) < self.dem.rect(0).2 * REACH
    }
    pub fn put_heights(&mut self, level: usize, slot: usize, data: &[f32]) {
        self.dem.put(level, slot, data);
        self.r.put_heights(level, slot, data);
        self.hmax = data.iter().fold(self.hmax, |a, b| a.max(*b));
        self.dirty_nrm[level] = true;
        self.dirty_shadow = true;
        self.draw = true;
    }
    /// Use a coarse level as a stand-in for finer tiles that have not arrived yet.
    pub fn fill_below(&mut self, level: usize) {
        for s in 0..TILES * TILES { if !self.dem.levels[level].loaded[s] { self.fills.push_back((level, s)) } }
    }
    pub fn filling(&self) -> bool { !self.fills.is_empty() }
    /// Choose the zoom levels for the imagery mosaics. Returns [zoom, x, y] for each.
    pub fn set_imagery(&mut self, zooms: &[u32], gain: f32) -> Vec<f64> {
        self.r.clear_images();
        self.opts.gain = gain;
        self.draw = true;
        let mut out = vec![];
        for (i, &z) in zooms.iter().take(IMG).enumerate() {
            let s = (1u64 << z) as f64;
            let (ox, oy) = ((self.dem.mx * s).round() as i64 - TILES as i64 / 2, (self.dem.my * s).round() as i64 - TILES as i64 / 2);
            self.r.img_rect[i] = render::slot_rect(&self.dem, z, ox, oy);
            out.extend([z as f64, ox as f64, oy as f64]);
        }
        out
    }
    pub fn put_image(&mut self, i: usize, slot: usize, bmp: &ImageBitmap) {
        self.r.put_image(i, slot, bmp);
    }
    /// All terrain is in: start measuring skylines.
    pub fn analyse(&mut self) {
        self.analysing = true;
        for p in &mut self.pins { reset(p, &self.dem) }
        self.dirty_paths = true;
        let base = self.dem.height(self.dem.lat, self.dem.lon) as f64;
        let l = &self.dem.levels[0].h;
        let top = l.iter().step_by(37).fold(0f32, |a, b| a.max(*b)) as f64;
        self.opts.cloud_base = (base + 1500.0).max(top + 400.0) as f32;
        self.draw = true;
    }
    /// Pins as [lat, lon, eye height] triples.
    pub fn set_pins(&mut self, v: &[f64], active: usize) {
        const COL: [[f32; 3]; 4] = [[1.0, 0.76, 0.30], [0.36, 0.74, 0.92], [0.95, 0.45, 0.55], [0.66, 0.50, 0.96]];
        let mut old: Vec<Pin> = std::mem::take(&mut self.pins);
        for (i, c) in v.chunks_exact(3).enumerate() {
            let keep = old.iter().position(|p| p.lat == c[0] && p.lon == c[1] && p.sky.eye == c[2]);
            let mut p = match keep {
                Some(k) => old.remove(k),
                None => Pin { lat: c[0], lon: c[1], color: [1.0; 3], sky: Skyline::new(&self.dem, c[0], c[1], c[2]), year: Year::default(), told: false },
            };
            p.color = COL[i % 4];
            self.pins.push(p);
        }
        self.active = active.min(self.pins.len().saturating_sub(1));
        self.dirty_paths = true;
        self.draw = true;
    }

    // --- time -----------------------------------------------------------------------------------------------
    pub fn set_day(&mut self, start: f64, end: f64) { self.day = [start, end]; self.dirty_paths = true; self.draw = true }
    pub fn set_time(&mut self, ms: f64) {
        if ms == self.time { return }
        self.time = ms;
        self.dirty_light = true;
        self.draw = true;
    }
    /// Local midnights of every day in the year, plus the one after.
    pub fn set_year(&mut self, starts: &[f64]) {
        self.starts = starts.to_vec();
        for p in &mut self.pins { p.year = Year::default() }
        self.dirty_paths = true;
    }

    // --- view -----------------------------------------------------------------------------------------------
    pub fn resize(&mut self, w: u32, h: u32) {
        self.r.canvas.set_width(w);
        self.r.canvas.set_height(h);
        self.draw = true;
    }
    pub fn orbit(&mut self, dx: f64, dy: f64) {
        if self.cam.standing {
            let k = self.cam.fov * 0.9;
            self.cam.look[0] -= dx * k;
            self.cam.look[1] += dy * k;
        } else {
            self.cam.goal.yaw -= dx * 3.2;
            self.cam.goal.pitch += dy * 2.4;
        }
        self.wake();
    }
    pub fn pan(&mut self, dx: f64, dy: f64) {
        if self.cam.standing { return self.orbit(dx, dy) }
        let g = &mut self.cam.goal;
        let (s, c) = g.yaw.sin_cos();
        let k = g.dist * 0.95;
        let (a, b) = (-dx * k, -dy * k / g.pitch.sin().max(0.3));
        g.x += a * c + b * s;
        g.z += -a * s + b * c;
        self.wake();
    }
    /// Zoom by a factor about a point of the canvas (0..1).
    pub fn zoom(&mut self, f: f64, u: f64, v: f64) {
        if self.cam.standing { self.cam.look[2] *= f; return self.wake() }
        if f < 1.0 {
            if let Some((x, z)) = self.hit(u, v) {
                let g = &mut self.cam.goal;
                g.x += (x - g.x) * (1.0 - f);
                g.z += (z - g.z) * (1.0 - f);
            }
        }
        self.cam.goal.dist *= f;
        self.wake();
    }
    pub fn camera(&self) -> Vec<f64> {
        let g = self.cam.goal;
        let (la, lo) = self.dem.unworld(g.x, g.z);
        vec![g.yaw, g.pitch, g.dist, la, lo, self.cam.heading(), self.cam.standing as u8 as f64, self.cam.look[0], self.cam.look[1], self.cam.look[2]]
    }
    /// NaN leaves a component as it is.
    pub fn set_camera(&mut self, yaw: f64, pitch: f64, dist: f64, snap: bool) {
        let g = &mut self.cam.goal;
        if !yaw.is_nan() {
            // Turn the short way round.
            let d = (yaw - g.yaw + std::f64::consts::PI).rem_euclid(std::f64::consts::TAU) - std::f64::consts::PI;
            g.yaw += d;
            if snap { g.yaw = yaw }
        }
        if !pitch.is_nan() { g.pitch = pitch }
        if !dist.is_nan() { g.dist = dist }
        if snap { self.cam.snap(&self.dem) }
        self.wake();
    }
    pub fn look_at_pin(&mut self, snap: bool) {
        if let Some(p) = self.pins.get(self.active) {
            let (x, z) = self.dem.world(p.lat, p.lon);
            self.cam.goal.x = x;
            self.cam.goal.z = z;
            if snap { self.cam.snap(&self.dem) }
            self.wake();
        }
    }
    pub fn look_at(&mut self, lat: f64, lon: f64) {
        (self.cam.goal.x, self.cam.goal.z) = self.dem.world(lat, lon);
        self.wake();
    }
    pub fn stand(&mut self, on: bool) {
        self.cam.standing = on;
        if on {
            let d = self.light.dir;
            // Face the sun, or the noon side at night.
            self.cam.look = [if d[1] > -0.1 { d[0].atan2(-d[2]) } else if self.dem.lat > 0.0 { std::f64::consts::PI } else { 0.0 }, 0.22, 1.25];
        }
        self.wake();
    }
    pub fn look(&mut self, yaw: f64, pitch: f64) { self.cam.look[0] = yaw; self.cam.look[1] = pitch; self.wake() }
    fn wake(&mut self) { self.draw = true; self.idle = 0.0 }
    fn touch_all(&mut self) { self.dirty_light = true; self.dirty_shadow = true; self.dirty_paths = true; self.draw = true }

    pub fn set_option(&mut self, name: &str, v: f64) {
        match name {
            "clouds" => self.opts.clouds = v > 0.0,
            "cover" => self.opts.cover = v as f32,
            "contours" => self.opts.contours = v as f32,
            "path" => self.path_on = v > 0.0,
            "heat" => self.opts.heat = v as f32,
            "heat_max" => self.opts.heat_max = v as f32,
            "shift_x" => self.cam.shift[0] = v,
            "shift_y" => self.cam.shift[1] = v,
            "drift" => self.opts.time = v as f32,
            "clean" => self.clean = v > 0.0,
            _ => {}
        }
        self.wake();
    }

    fn eye_of_pin(&self) -> [f64; 3] {
        self.pins.get(self.active).map_or([0.0; 3], |p| {
            let (x, z) = self.dem.world(p.lat, p.lon);
            [x, surf(&self.dem, x, z) + p.sky.eye.max(1.7) + 4.0, z]
        })
    }

    /// Advance and, if anything changed, draw. Returns a bit set of what happened.
    pub fn frame(&mut self, dt: f64) -> Result<u32, JsError> {
        if self.r.lost() { return Ok(0) }
        let t0 = now();
        let mut out = self.work(t0);
        let pin = self.eye_of_pin();
        let moving = self.cam.update(dt.min(0.1), &self.dem, pin);
        if moving { self.draw = true }
        // Let clouds drift for a while after the last touch, then settle so an idle page costs nothing.
        self.idle += dt;
        if self.opts.clouds && !self.clean {
            let sp = (1.0 - (self.idle - 25.0) / 8.0).clamp(0.0, 1.0);
            if sp > 0.0 { self.opts.time += (dt.min(0.1) * sp) as f32; self.draw = true }
        }
        if self.draw || self.scale < 1.0 {
            self.avg += (dt * 1000.0 - self.avg) * 0.08;
            if self.draw {
                // Drop resolution only while that actually buys speed. A display capped at 30 Hz gains nothing from it.
                if self.avg > 21.0 && !self.capped {
                    if self.scale >= 1.0 { self.slow_avg = self.avg }
                    self.scale = (self.scale - 0.02).max(0.5);
                    if self.scale <= 0.5 { self.at_floor += 1 }
                    if self.at_floor > 60 && self.avg > self.slow_avg * 0.9 { self.capped = true; self.scale = 1.0 }
                } else if self.avg < 17.5 { self.scale = (self.scale + 0.01).min(1.0); self.at_floor = 0 }
            } else {
                self.scale = 1.0; // at rest, always finish sharp
            }
            let (w, h) = (self.r.canvas.width() as i32, self.r.canvas.height() as i32);
            self.paint([0, 0, w, h], self.scale)?;
            self.draw = false;
            out |= DREW;
        }
        if moving { out |= BUSY }
        Ok(out)
    }

    /// Draw one finished frame into a rectangle of the canvas at an exact time. For export.
    pub fn snapshot(&mut self, x: i32, y: i32, w: i32, h: i32, ms: f64) -> Result<(), JsError> {
        self.set_time(ms);
        self.settle();
        let pin = self.eye_of_pin();
        self.cam.update(0.0, &self.dem, pin);
        self.paint([x, y, w, h], 1.0)
    }
    fn settle(&mut self) {
        for l in 0..LEVELS { if self.dirty_nrm[l] { self.r.normals(l); self.dirty_nrm[l] = false; self.dirty_mips = true } }
        if self.dirty_mips { self.r.normals_mip(); self.dirty_mips = false }
        while self.r.images_dirty() { self.r.mip_one(); }
        self.relight(false);
        if self.dirty_paths { self.build_paths() }
    }
    fn relight(&mut self, fast: bool) {
        if self.dirty_light {
            let (la, lo) = self.pins.get(self.active).map_or((self.dem.lat, self.dem.lon), |p| (p.lat, p.lon));
            let l = light(self.time, la, lo);
            if l != self.light {
                self.light = l;
                self.dirty_shadow = true;
                self.r.relight(&l, self.dem.height(la, lo) as f64);
            }
            self.dirty_light = false;
        }
        if self.dirty_shadow {
            self.r.shadows(&self.light, fast);
            self.dirty_shadow = false;
            self.draw = true;
        }
    }

    fn work(&mut self, t0: f64) -> u32 {
        let mut out = 0;
        while let Some((l, s)) = self.fills.pop_front() {
            if !self.dem.levels[l].loaded[s] {
                let d = self.dem.fill(l, s);
                self.r.put_heights(l, s, &d);
                self.dirty_nrm[l] = true;
                self.dirty_shadow = true;
            }
            if now() - t0 > 4.0 { break }
        }
        // While tiles stream in, refresh derived maps a few times a second rather than per tile.
        let loading = !self.analysing;
        if self.dirty_nrm.iter().any(|d| *d) && (!loading || t0 - self.last_nrm > 120.0) {
            let l = self.dirty_nrm.iter().position(|d| *d).unwrap();
            self.r.normals(l);
            self.dirty_nrm[l] = false;
            self.dirty_mips = true;
            self.last_nrm = t0;
            self.draw = true;
        } else if self.dirty_mips {
            self.r.normals_mip();
            self.dirty_mips = false;
            self.draw = true;
        }
        if self.r.images_dirty() && t0 - self.last_mip > 60.0 {
            self.r.mip_one();
            self.last_mip = t0;
            self.draw = true;
        }
        let slow = self.scale < 0.85;
        if self.dirty_light || (self.dirty_shadow && (!loading || t0 - self.last_mip < 20.0 || t0 - self.last_nrm < 20.0)) { self.relight(slow) }

        if self.heat_on {
            let n = [3, 5, 10][self.r.quality.min(2) as usize];
            for _ in 0..n {
                let Some((l, h)) = self.heat_q.pop_front() else { break };
                self.r.heat_add(&l, h);
                self.heat_done += h;
            }
            self.dirty_shadow = true;
            self.draw = true;
            if self.heat_q.is_empty() { self.heat_on = false; self.heat_map = self.r.heat_read().iter().map(|h| h * self.heat_unit).collect(); out |= HEAT }
        }

        if self.analysing {
            let active = self.active;
            let order: Vec<usize> = std::iter::once(active).chain((0..self.pins.len()).filter(|i| *i != active)).filter(|i| *i < self.pins.len()).collect();
            for i in order.iter().copied() {
                while !self.pins[i].sky.ready() && now() - t0 < 6.0 { self.pins[i].sky.step(&self.dem, 24) }
                if self.pins[i].sky.ready() && !self.pins[i].told {
                    self.pins[i].told = true;
                    if i == active { self.dirty_paths = true }
                    out |= TODAY;
                }
            }
            if !self.starts.is_empty() && self.pins.iter().all(|p| p.sky.ready()) {
                for i in order {
                    let total = self.starts.len() - 1;
                    let p = &mut self.pins[i];
                    if p.year.days.len() >= total { continue }
                    while p.year.days.len() < total && now() - t0 < 6.0 { p.year.step(&p.sky, &self.starts, 3) }
                    if p.year.days.len() >= total { out |= YEAR }
                }
            }
        }
        if self.dirty_paths { self.build_paths() }
        out
    }

    fn build_paths(&mut self) {
        self.dirty_paths = false;
        self.draw = true;
        self.paths.clear();
        let Some(p) = self.pins.get(self.active) else { return };
        let ready = p.sky.ready();
        let mut days = vec![(self.day[0], self.day[1])];
        // The two solstices frame every other path of the year.
        if self.starts.len() > 360 { for d in sun::solstices(self.starts.len() - 1) { days.push((self.starts[d], self.starts[d + 1])) } }
        for (a, b) in days {
            let n = ((b - a) / 600_000.0).round() as usize;
            self.paths.push((0..=n).map(|i| {
                let q = sun::sun(a + i as f64 * 600_000.0, p.lat, p.lon);
                let alt = sun::refract(q.alt);
                Step { dir: render::dir(q.az, alt), lit: !ready || p.sky.clearance(q) > 0.0, hour: if i % 6 == 0 { i as i32 / 6 } else { -1 }, alt }
            }).collect());
        }
    }

    fn frame_of_path(&self) -> ([f64; 3], f64) {
        let Some(p) = self.pins.get(self.active) else { return ([0.0; 3], 1.0) };
        let (x, z) = self.dem.world(p.lat, p.lon);
        let c = [x, surf(&self.dem, x, z) + 2.0, z];
        if self.cam.standing { (self.cam.eye, 60_000.0) } else { (c, self.cam.cur.dist * 0.33) }
    }

    fn overlays(&self) -> (Vec<f32>, Vec<f32>) {
        let (mut l, mut s): (Vec<f32>, Vec<f32>) = (vec![], vec![]);
        let dpr = (self.r.canvas.width() as f64 / self.r.canvas.client_width().max(1) as f64).clamp(1.0, 3.0) as f32;
        let mut line = |a: [f64; 3], b: [f64; 3], c: [f32; 4], w: f32, dash: f32| {
            l.extend(render::v3(a).iter().chain(&render::v3(b)).chain(&c).chain(&[w * dpr, dash]));
        };
        let mut dot = |a: [f64; 3], size: f32, c: [f32; 4], kind: f32| {
            s.extend(render::v3(a).iter().chain(&[size * dpr]).chain(&c).chain(&[kind]));
        };
        const GOLD: [f32; 4] = [1.0, 0.76, 0.30, 0.95];
        const SHADE: [f32; 4] = [0.56, 0.55, 0.78, 0.80];
        let (c, r) = self.frame_of_path();
        let at = |d: [f64; 3]| [c[0] + d[0] * r, c[1] + d[1] * r, c[2] + d[2] * r];
        if self.path_on && !self.paths.is_empty() {
            for (i, p) in self.paths.iter().enumerate() {
                for w in p.windows(2) {
                    if w[0].alt < -0.01 && w[1].alt < -0.01 { continue }
                    let lit = w[0].lit && w[1].lit;
                    if i == 0 {
                        line(at(w[0].dir), at(w[1].dir), if lit { GOLD } else { SHADE }, if lit { 4.0 } else { 2.5 }, 0.0);
                    } else {
                        line(at(w[0].dir), at(w[1].dir), [0.85, 0.88, 0.95, if lit { 0.42 } else { 0.16 }], 1.2, 0.0);
                    }
                }
            }
            for q in self.paths[0].iter().filter(|q| q.hour >= 0 && q.alt > 0.0) {
                dot(at(q.dir), 4.5, if q.lit { GOLD } else { SHADE }, 0.0);
            }
            if !self.cam.standing {
                for i in 0..72 {
                    let f = |k: i32| { let a = k as f64 / 72.0 * std::f64::consts::TAU; at([a.sin(), 0.0, -a.cos()]) };
                    line(f(i), f(i + 1), [0.85, 0.88, 0.95, 0.30], 1.2, 0.0);
                }
            }
            if let Some(p) = self.pins.get(self.active) {
                let d = self.light.dir;
                if self.light.up > -0.01 {
                    let q = sun::AzAlt { az: d[0].atan2(-d[2]), alt: 0.0 };
                    let lit = !p.sky.ready() || self.light.up > p.sky.angle(q.az);
                    if !self.cam.standing {
                        if lit { line(c, at(d), [1.0, 0.82, 0.42, 0.55], 1.6, 0.0) } else {
                            let k = (p.sky.dist[((q.az.rem_euclid(std::f64::consts::TAU) / std::f64::consts::TAU * BINS as f64) as usize) % BINS] as f64 / r).min(1.0);
                            let m = at([d[0] * k, d[1] * k, d[2] * k]);
                            line(c, m, SHADE, 1.6, 1.0);
                            if k < 1.0 { line(m, at(d), [1.0, 0.82, 0.42, 0.55], 1.6, 0.0); dot(m, 4.0, SHADE, 0.0) }
                        }
                    }
                    let warm = (d[1] * 5.0).clamp(0.0, 1.0) as f32;
                    if !self.cam.standing { dot(at(d), 30.0, [1.0, 0.62 + 0.28 * warm, 0.25 + 0.4 * warm, 1.0], 1.0) }
                }
            }
        }
        if !self.cam.settled_standing() {
            for (i, p) in self.pins.iter().enumerate() {
                let (x, z) = self.dem.world(p.lat, p.lon);
                let y = surf(&self.dem, x, z);
                let up = self.cam.cur.dist * 0.035;
                let col = [p.color[0], p.color[1], p.color[2], 1.0];
                line([x, y, z], [x, y + up, z], col, 2.0, 0.0);
                dot([x, y + up, z], if i == self.active { 9.0 } else { 7.0 }, col, 0.0);
                if i == self.active { dot([x, y + up, z], 15.0, [col[0], col[1], col[2], 0.7], 2.0) }
            }
        }
        (l, s)
    }

    fn paint(&mut self, rect: [i32; 4], scale: f64) -> Result<(), JsError> {
        let (l, s) = self.overlays();
        self.opts.heat_share = if self.heat_q.is_empty() { 1.0 } else { (self.heat_done / self.heat_all).max(0.01) } / self.heat_unit;
        self.r.draw(rect, scale, &self.cam, &self.light, &self.opts, self.hmax, &l, &s, !self.cam.standing).map_err(|e| JsError::new(&e))
    }

    /// Screen anchors for text: [kind, index, x, y] with x and y in 0..1. Kinds: 0 pin, 1 hour, 2 compass point.
    pub fn labels(&self, aspect: f64) -> Vec<f32> {
        let vp = self.cam.view_proj(aspect);
        let mut out = vec![];
        let mut put = |kind: f32, i: f32, p: [f64; 3]| {
            let q: [f64; 3] = std::array::from_fn(|k| p[k] - self.cam.eye[k]);
            let c: [f64; 4] = std::array::from_fn(|r| vp[r] as f64 * q[0] + vp[4 + r] as f64 * q[1] + vp[8 + r] as f64 * q[2] + vp[12 + r] as f64);
            if c[3] > 1.0 && c[0].abs() < c[3] * 1.02 && c[1].abs() < c[3] * 1.02 {
                out.extend([kind, i, (c[0] / c[3] * 0.5 + 0.5) as f32, (0.5 - c[1] / c[3] * 0.5) as f32]);
            }
        };
        if !self.cam.standing {
            for (i, p) in self.pins.iter().enumerate() {
                let (x, z) = self.dem.world(p.lat, p.lon);
                put(0.0, i as f32, [x, surf(&self.dem, x, z) + self.cam.cur.dist * 0.035, z]);
            }
        }
        if self.path_on && !self.paths.is_empty() {
            let (c, r) = self.frame_of_path();
            let at = |d: [f64; 3], k: f64| [c[0] + d[0] * r * k, c[1] + d[1] * r * k, c[2] + d[2] * r * k];
            for q in self.paths[0].iter().filter(|q| q.hour >= 0 && q.hour < 24 && q.alt > 0.02) { put(1.0, q.hour as f32, at(q.dir, 1.0)) }
            for i in 0..4 {
                let a = i as f64 * std::f64::consts::FRAC_PI_2;
                let e = if self.cam.standing { self.pins[self.active].sky.angle(a).max(0.0) + 0.02 } else { 0.0 };
                put(2.0, i as f32, at(render::dir(a, e), 1.07));
            }
        }
        out
    }

    // --- sunlight map ---------------------------------------------------------------------------------------
    /// Accumulate hours of direct sun a day over the whole map, averaged over the days that begin at `starts`.
    pub fn start_heat(&mut self, starts: &[f64], step_min: f64, max_hours: f64) {
        let ends: Vec<f64> = starts.iter().map(|s| s + DAY_MS).collect();
        self.start_heat_spans(starts, &ends, step_min, max_hours);
    }
    /// The same for part of each day. Steps are stretched or squeezed to fill each span exactly.
    /// The map is kept in half floats, which lose a little of every small number added to a large one, so this counts whole
    /// steps and turns them into hours afterwards.
    pub fn start_heat_spans(&mut self, starts: &[f64], ends: &[f64], step_min: f64, max_hours: f64) {
        self.heat_unit = (step_min / 60.0 / starts.len() as f64) as f32;
        self.r.heat_clear();
        self.heat_q.clear();
        self.heat_map.clear();
        for (&s, &e) in starts.iter().zip(ends) {
            let n = ((e - s) / 60_000.0 / step_min).round();
            let min = (e - s) / 60_000.0 / n;
            // Sixty-fourths of a step add up without loss; an ordinary day is exactly one.
            let w = ((min / step_min * 64.0).round() / 64.0) as f32;
            for i in 0..n as usize {
                let l = light(s + (i as f64 + 0.5) * min * 60_000.0, self.dem.lat, self.dem.lon);
                if l.up > 0.0 { self.heat_q.push_back((l, w)) }
            }
        }
        self.heat_on = true; // even with no sun to add: the answer is then 0 h everywhere
        // Visit sun positions in a scattered order, so the map looks right early and only sharpens.
        let v: Vec<_> = self.heat_q.drain(..).collect();
        let n = v.len();
        let mut k = (n as f64 * 0.618) as usize | 1;
        while k > 1 && gcd(k, n) != 1 { k += 1 }
        self.heat_q = (0..n).map(|i| v[i * k % n]).collect();
        self.heat_all = v.iter().map(|x| x.1).sum();
        self.heat_done = 0.0;
        self.opts.heat_max = max_hours as f32;
        self.draw = true;
    }
    pub fn stop_heat(&mut self) { self.heat_on = false; self.heat_q.clear(); self.heat_map.clear(); self.r.heat_clear(); self.draw = true }
    /// The hours that all but the sunniest 2% of the map fall below, for a colour scale that uses its whole range.
    pub fn heat_top(&self) -> f64 {
        let mut v: Vec<f32> = self.heat_map.iter().step_by(13).copied().collect();
        if v.is_empty() { return 1.0 }
        let k = v.len() * 98 / 100;
        *v.select_nth_unstable_by(k, f32::total_cmp).1 as f64
    }
    /// Hours at a point on the map, NaN when unknown.
    pub fn heat_at(&self, lat: f64, lon: f64) -> f64 {
        if self.heat_map.is_empty() { return f64::NAN }
        let (x, z) = self.dem.world(lat, lon);
        let (x0, z0, s) = self.dem.rect(0);
        let (u, v) = ((x - x0) / s, (z - z0) / s);
        if !(0.0..1.0).contains(&u) || !(0.0..1.0).contains(&v) { return f64::NAN }
        self.heat_map[(v * 768.0) as usize * 768 + (u * 768.0) as usize] as f64
    }
    /// Width of one square of the sun map in metres.
    pub fn heat_cell(&self) -> f64 { self.dem.rect(0).2 / 768.0 }
    /// The sunniest spots near the first pin, best first, as [lat, lon, hours, height, distance, azimuth in degrees]. Slope in degrees, distance in metres.
    pub fn sunniest(&self, slope: f64, dist: f64) -> Vec<f64> {
        let Some(p) = self.pins.first().filter(|_| !self.heat_map.is_empty()) else { return vec![] };
        let ((x0, z0, s), (px, pz), cell) = (self.dem.rect(0), self.dem.world(p.lat, p.lon), self.heat_cell());
        let at = |i: usize| (x0 + ((i % 768) as f64 + 0.5) * cell, z0 + ((i / 768) as f64 + 0.5) * cell);
        let height: Vec<f32> = (0..768 * 768).map(|i| { let (x, z) = at(i); self.dem.height_world(x, z) }).collect();
        let want = spots::Want { cell, pin: [px - x0, pz - z0], slope, dist, mid: [-x0, -z0], reach: s * REACH, gap: dist.min(s * REACH) / 4.0, count: 5 };
        spots::sunniest(&self.heat_map, &height, 768, &want).into_iter().flat_map(|i| {
            let ((x, z), h) = (at(i), self.heat_map[i] as f64);
            let (la, lo) = self.dem.unworld(x, z);
            [la, lo, h, height[i] as f64, (x - px).hypot(z - pz), (x - px).atan2(pz - z).to_degrees().rem_euclid(360.0)]
        }).collect()
    }

    // --- answers --------------------------------------------------------------------------------------------
    fn hit(&self, u: f64, v: f64) -> Option<(f64, f64)> {
        let a = self.r.canvas.width() as f64 / self.r.canvas.height().max(1) as f64;
        let i = cam::invert(&self.cam.view_proj(a));
        let (x, y) = (u * 2.0 - 1.0, 1.0 - v * 2.0);
        let f = |r: usize| i[r] as f64 * x + i[4 + r] as f64 * y + i[8 + r] as f64 * 0.9 + i[12 + r] as f64;
        let w = f(3);
        cam::pick(&self.dem, self.cam.eye, cam::norm([f(0) / w, f(1) / w, f(2) / w]))
    }
    /// [lat, lon, height, distance from centre as a share of the loaded half-width] under a canvas point, or empty.
    pub fn pick(&self, u: f64, v: f64) -> Vec<f64> {
        self.hit(u, v).map_or(vec![], |(x, z)| {
            let (la, lo) = self.dem.unworld(x, z);
            vec![la, lo, self.dem.height_world(x, z) as f64]
        })
    }
    pub fn elevation(&self, lat: f64, lon: f64) -> f64 { self.dem.height(lat, lon) as f64 }
    pub fn pin_ready(&self, i: usize) -> bool { self.pins.get(i).is_some_and(|p| p.sky.ready()) && self.analysing }
    pub fn year_ready(&self, i: usize) -> bool { self.analysing && self.pins.get(i).is_some_and(|p| !self.starts.is_empty() && p.year.days.len() + 1 == self.starts.len()) }
    /// See `Day::flat` for the layout.
    pub fn pin_day(&self, i: usize, start: f64, end: f64) -> Vec<f64> { self.pins[i].sky.day(start, end, None).flat() }
    /// [1 if the moon is up at all over an open horizon, (from, to)* when it stands clear of the skyline]
    pub fn pin_moon(&self, i: usize, start: f64, end: f64) -> Vec<f64> {
        let (up, spans) = self.pins[i].sky.moon(start, end);
        std::iter::once(up as u8 as f64).chain(spans.into_iter().flat_map(|w| [w.0, w.1])).collect()
    }
    /// Ten values per day: start, rise, set, noon, noon altitude, up, lit, first, last, always.
    pub fn pin_year(&self, i: usize) -> Vec<f64> { self.pins[i].year.days.iter().flat_map(|d| { let mut v = d.flat(); v.truncate(10); v }).collect() }
    /// Day-by-time picture of the year, RGBA, midnight at the bottom.
    pub fn carpet(&self, i: usize) -> Vec<u8> {
        let y = &self.pins[i].year;
        const C: [[u8; 3]; 6] = [[13, 17, 32], [19, 25, 46], [29, 37, 66], [52, 58, 98], [116, 112, 158], [247, 190, 84]];
        let w = y.raster.len() / ROWS;
        (0..ROWS).rev().flat_map(|r| y.raster[r * w..(r + 1) * w].iter().flat_map(|v| { let c = C[*v as usize]; [c[0], c[1], c[2], 255] })).collect()
    }
    /// Skyline angle in degrees then ridge distance in metres, per quarter degree of azimuth.
    pub fn skyline(&self, i: usize) -> Vec<f32> { let s = &self.pins[i].sky; s.ang.iter().map(|a| a.to_degrees()).chain(s.dist.iter().copied()).collect() }
    /// [azimuth, apparent altitude] pairs in degrees between two instants.
    pub fn sun_path(&self, start: f64, end: f64, n: u32) -> Vec<f64> {
        let (la, lo) = self.pins.get(self.active).map_or((self.dem.lat, self.dem.lon), |p| (p.lat, p.lon));
        (0..=n).flat_map(|i| { let p = sun::sun(start + (end - start) * i as f64 / n as f64, la, lo); [p.az.to_degrees(), sun::refract(p.alt).to_degrees()] }).collect()
    }
    /// [sun az, sun alt, lit at the active pin, moon az, moon alt, moon fraction, ridge distance, skyline altitude]
    pub fn sky_now(&self, ms: f64) -> Vec<f64> {
        let Some(p) = self.pins.get(self.active) else { return vec![] };
        let (s, m) = (sun::sun(ms, p.lat, p.lon), sun::moon(ms, p.lat, p.lon));
        let b = (s.az / std::f64::consts::TAU * BINS as f64) as usize % BINS;
        vec![s.az.to_degrees(), sun::refract(s.alt).to_degrees(), (p.sky.ready() && p.sky.clearance(s) > 0.0) as u8 as f64, m.pos.az.to_degrees(), m.pos.alt.to_degrees(), m.lit, p.sky.dist[b] as f64, p.sky.angle(s.az).to_degrees()]
    }
    /// Find when the sun's centre crosses an apparent altitude (degrees): [morning, evening], NaN if it does not.
    pub fn crossing(&self, start: f64, end: f64, alt: f64) -> Vec<f64> {
        let Some(p) = self.pins.get(self.active) else { return vec![f64::NAN; 2] };
        let f = |t: f64| sun::refract(sun::sun(t, p.lat, p.lon).alt).to_degrees() - alt;
        let mut o = [f64::NAN; 2];
        let mut t = start;
        while t < end {
            let (a, b) = (f(t), f(t + 600_000.0));
            if (a > 0.0) != (b > 0.0) {
                let x = t + 600_000.0 * a / (a - b);
                if b > a { if o[0].is_nan() { o[0] = x } } else { o[1] = x }
            }
            t += 600_000.0;
        }
        o.to_vec()
    }
    /// Month x UTC hour x [direct normal, diffuse, cloud %].
    pub fn set_climate(&mut self, data: &[f32]) { self.climate = (data.len() == Climate::LEN).then(|| Climate { data: data.to_vec() }) }
    /// [tilt, azimuth, 12 x kWh/kWp/day here, 12 x on open ground]. Pass NaN tilt to optimise.
    pub fn solar(&self, i: usize, mids: &[f64], tilt: f64, az: f64) -> Vec<f64> {
        let (Some(c), Some(p)) = (&self.climate, self.pins.get(i)) else { return vec![] };
        let y = solar::assess(&p.sky, c, mids, (!tilt.is_nan()).then(|| (tilt.to_radians(), az.to_radians())));
        [y.tilt.to_degrees(), y.az.to_degrees()].into_iter().chain(y.month).chain(y.open).collect()
    }

    // --- diagnostics ----------------------------------------------------------------------------------------
    /// [render scale, mean frame ms, terrain patches, GPU sun visibility at the active pin]
    pub fn stats(&self) -> Vec<f64> {
        let v = self.pins.get(self.active).map_or(f64::NAN, |p| {
            let (x, z) = self.dem.world(p.lat, p.lon);
            let (x0, z0, s) = self.dem.rect(0);
            self.r.vis_at((x - x0) / s, (z - z0) / s)
        });
        vec![self.scale, self.avg, self.r.n_nodes as f64, v]
    }
}

fn gcd(a: usize, b: usize) -> usize { if b == 0 { a } else { gcd(b, a % b) } }

fn reset(p: &mut Pin, d: &Dem) {
    p.sky = Skyline::new(d, p.lat, p.lon, p.sky.eye);
    p.year = Year::default();
    p.told = false;
}

/// Decode an elevation tile. Runs in a worker.
#[wasm_bindgen]
pub fn decode_terrarium(bytes: &[u8], z: u32, x: f64, y: f64) -> Result<Vec<f32>, JsError> {
    dem::decode_terrarium(bytes, z, x, y).map_err(|e| JsError::new(&e))
}
#[wasm_bindgen]
pub fn to_merc(lat: f64, lon: f64) -> Vec<f64> { let (x, y) = geo::merc(lat, lon); vec![x, y] }
#[wasm_bindgen]
pub fn from_merc(x: f64, y: f64) -> Vec<f64> { let (a, b) = geo::unmerc(x, y); vec![a, b] }
