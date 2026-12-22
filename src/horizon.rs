//! The skyline seen from a point, and everything that follows from it.
//!
//! Ray-casting terrain for every minute of every day is slow. The terrain does not move, though, so we
//! cast once per compass direction, keep the angle of the skyline, and from then on "is the sun up here?"
//! is a table lookup. A whole year costs less than one frame of the old approach.
use crate::{dem::Dem, geo, sun::{self, AzAlt, DaySun}};
use std::f64::consts::{PI, TAU};

pub const BINS: usize = 1440;
/// Carpet image rows: one per five minutes.
pub const ROWS: usize = 288;
pub const SAMPLE_MS: f64 = 300_000.0;

#[derive(Clone)]
pub struct Skyline {
    pub lat: f64,
    pub lon: f64,
    pub ground: f64,
    pub eye: f64,
    /// Elevation angle of the skyline per azimuth bin.
    pub ang: Vec<f32>,
    /// Distance to the ridge that forms it, metres.
    pub dist: Vec<f32>,
    pub done: usize,
}

impl Skyline {
    pub fn new(dem: &Dem, lat: f64, lon: f64, eye: f64) -> Self {
        Skyline { lat, lon, ground: dem.height(lat, lon) as f64, eye, ang: vec![0.0; BINS], dist: vec![0.0; BINS], done: 0 }
    }
    pub fn ready(&self) -> bool {
        self.done == BINS
    }
    /// Trace the next `n` directions.
    pub fn step(&mut self, dem: &Dem, n: usize) {
        let h0 = self.ground + self.eye;
        let (omx, _) = geo::merc(self.lat, self.lon);
        let texel = dem.texel_m(0);
        for b in self.done..(self.done + n).min(BINS) {
            let az = b as f64 / BINS as f64 * TAU;
            let mut best = f64::NEG_INFINITY;
            let mut at = 0.0;
            // Knots on the true great circle, linear in mercator between them.
            let mut d = texel;
            let mut a = self.knot(az, d, omx);
            'ray: loop {
                let d1 = d + 16.0 * (texel * 0.7).max(d * 0.003);
                let b1 = self.knot(az, d1, omx);
                for i in 0..16 {
                    let f = i as f64 / 16.0;
                    let dd = d + (d1 - d) * f;
                    let Some(h) = dem.height_merc(a.0 + (b1.0 - a.0) * f, a.1 + (b1.1 - a.1) * f) else { break 'ray };
                    let t = (h as f64 - dd * dd * geo::CURV - h0) / dd;
                    if t > best { best = t; at = dd }
                }
                d = d1;
                a = b1;
            }
            self.ang[b] = if best.is_finite() { best.atan() as f32 } else { 0.0 };
            self.dist[b] = at as f32;
        }
        self.done = (self.done + n).min(BINS);
    }
    fn knot(&self, az: f64, d: f64, omx: f64) -> (f64, f64) {
        let (la, lo) = geo::destination(self.lat, self.lon, az, d);
        let (mut x, y) = geo::merc(la, lo);
        if x - omx > 0.5 { x -= 1.0 }
        if x - omx < -0.5 { x += 1.0 }
        (x, y)
    }
    #[inline]
    pub fn angle(&self, az: f64) -> f64 {
        let f = az.rem_euclid(TAU) / TAU * BINS as f64;
        let i = f as usize % BINS;
        let t = (f - f.floor()) as f32;
        (self.ang[i] + (self.ang[(i + 1) % BINS] - self.ang[i]) * t) as f64
    }
    /// How far the upper limb stands clear of the skyline (negative: hidden).
    #[inline]
    pub fn clearance(&self, p: AzAlt) -> f64 {
        sun::upper_limb(p) - self.angle(p.az)
    }
    /// Share of the sky dome visible, cosine weighted.
    pub fn sky_view(&self) -> f64 {
        self.ang.iter().map(|a| (a.max(0.0) as f64).cos().powi(2)).sum::<f64>() / BINS as f64
    }

    pub fn day(&self, t0: f64, t1: f64, mut paint: Option<&mut dyn FnMut(usize, f64, bool)>) -> Day {
        let s = DaySun::new(t0, self.lat, self.lon);
        let n = ((t1 - t0) / SAMPLE_MS).round() as usize;
        let mut out = Day { start: t0, rise: f64::NAN, set: f64::NAN, noon: t0, noon_alt: -PI, up: 0.0, windows: vec![], always: false };
        let limb = |t: f64| sun::upper_limb(s.at(t));
        let clear = |t: f64| { let p = s.at(t); sun::upper_limb(p).min(self.clearance(p)) };
        let clear_hi = |t: f64| { let p = s.at(t); self.clearance(p) };
        // A summit sees over the horizon, so the skyline may sit below zero degrees there.
        let lit = |t: f64| if self.angle(s.at(t).az) < 0.0 { clear_hi(t) } else { clear(t) };
        let (mut pl, mut pc) = (limb(t0), lit(t0));
        let mut up_from = (pl > 0.0).then_some(t0);
        let mut lit_from = (pc > 0.0).then_some(t0);
        if let Some(p) = paint.as_mut() { p(0, s.at(t0).alt, pc > 0.0) }
        for i in 1..=n {
            let t = if i == n { t1 } else { t0 + i as f64 * SAMPLE_MS };
            let tp = t0 + (i - 1) as f64 * SAMPLE_MS;
            let p = s.at(t);
            if p.alt > out.noon_alt { out.noon_alt = p.alt; out.noon = t }
            let (l, c) = (limb(t), lit(t));
            if l > 0.0 && pl <= 0.0 {
                let r = root(&limb, tp, t);
                if out.rise.is_nan() { out.rise = r }
                up_from = Some(r);
            } else if l <= 0.0 && pl > 0.0 {
                out.set = root(&limb, tp, t);
                out.up += out.set - up_from.take().unwrap_or(t0);
            }
            if c > 0.0 && pc <= 0.0 {
                lit_from = Some(root(&lit, tp, t));
            } else if c <= 0.0 && pc > 0.0 {
                let e = root(&lit, tp, t);
                out.windows.push((lit_from.take().unwrap_or(t0), e));
            }
            pl = l;
            pc = c;
            if i < n { if let Some(f) = paint.as_mut() { f(i, p.alt, c > 0.0) } }
        }
        if let Some(a) = up_from { out.up += t1 - a }
        if let Some(a) = lit_from { out.windows.push((a, t1)) }
        out.always = out.up >= (t1 - t0) - 1.0;
        // Refine solar noon with a parabola.
        let (a, b, c) = (s.at(out.noon - SAMPLE_MS).alt, out.noon_alt, s.at(out.noon + SAMPLE_MS).alt);
        let den = a - 2.0 * b + c;
        if den.abs() > 1e-12 { out.noon += (0.5 * (a - c) / den).clamp(-1.0, 1.0) * SAMPLE_MS }
        out
    }

    /// Whether the moon is up at all over an open horizon between two instants, and the spans when its upper limb clears the skyline.
    pub fn moon(&self, t0: f64, t1: f64) -> (bool, Vec<(f64, f64)>) {
        let at = |t: f64| sun::moon(t, self.lat, self.lon);
        let clear = |t: f64| { let m = at(t); m.limb - self.angle(m.pos.az) };
        let n = ((t1 - t0) / SAMPLE_MS).round() as usize;
        let (mut up, mut spans, mut from, mut tp) = (false, vec![], None, t0);
        for i in 0..=n {
            let t = if i == n { t1 } else { t0 + i as f64 * SAMPLE_MS };
            up |= at(t).limb > 0.0;
            match (clear(t) > 0.0, from) {
                (true, None) => from = Some(if i == 0 { t0 } else { root(&clear, tp, t) }),
                (false, Some(a)) => { spans.push((a, root(&clear, tp, t))); from = None }
                _ => {}
            }
            tp = t;
        }
        if let Some(a) = from { spans.push((a, t1)) }
        (up, spans)
    }
}

fn root(f: &dyn Fn(f64) -> f64, mut a: f64, mut b: f64) -> f64 {
    let rising = f(b) > 0.0;
    for _ in 0..12 {
        let m = 0.5 * (a + b);
        if (f(m) > 0.0) == rising { b = m } else { a = m }
    }
    0.5 * (a + b)
}

#[derive(Clone, Debug)]
pub struct Day {
    pub start: f64,
    /// Flat-horizon sunrise and sunset; NaN when the sun never crosses.
    pub rise: f64,
    pub set: f64,
    pub noon: f64,
    pub noon_alt: f64,
    /// Milliseconds the sun is above a flat horizon.
    pub up: f64,
    /// Spans of direct sun at the point.
    pub windows: Vec<(f64, f64)>,
    pub always: bool,
}

impl Day {
    pub fn lit(&self) -> f64 {
        self.windows.iter().map(|w| w.1 - w.0).sum()
    }
    /// [start, rise, set, noon, noon_alt_deg, up, lit, first, last, always, n, (a, b)*]
    pub fn flat(&self) -> Vec<f64> {
        let mut v = vec![
            self.start, self.rise, self.set, self.noon, self.noon_alt.to_degrees(), self.up, self.lit(),
            self.windows.first().map_or(f64::NAN, |w| w.0),
            self.windows.last().map_or(f64::NAN, |w| w.1),
            self.always as u8 as f64,
            self.windows.len() as f64,
        ];
        for w in &self.windows { v.extend([w.0, w.1]) }
        v
    }
}

/// One year at one point, filled in a day at a time.
#[derive(Default)]
pub struct Year {
    pub days: Vec<Day>,
    /// Day x five-minute raster: 0 night, 1 astronomical, 2 nautical, 3 civil twilight, 4 sun blocked, 5 sun.
    pub raster: Vec<u8>,
}

impl Year {
    pub fn step(&mut self, sky: &Skyline, starts: &[f64], n: usize) {
        let total = starts.len() - 1;
        if self.raster.len() != total * ROWS { self.raster = vec![0; total * ROWS] }
        for d in self.days.len()..(self.days.len() + n).min(total) {
            let r = &mut self.raster;
            let mut paint = |i: usize, alt: f64, lit: bool| {
                if i < ROWS {
                    let a = alt.to_degrees();
                    r[i * total + d] = if lit { 5 } else if a > -0.833 { 4 } else if a > -6.0 { 3 } else if a > -12.0 { 2 } else if a > -18.0 { 1 } else { 0 };
                }
            };
            self.days.push(sky.day(starts[d], starts[d + 1], Some(&mut paint)));
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::dem::{TILE, TILES};

    fn dem_with(f: impl Fn(f64, f64) -> f32) -> Dem {
        let mut d = Dem::new(46.0, 8.0, 13);
        for l in 0..3 {
            let (x0, z0, s) = d.rect(l);
            let t = s / crate::dem::N as f64;
            for slot in 0..TILES * TILES {
                let v: Vec<f32> = (0..TILE * TILE).map(|i| {
                    let x = x0 + ((slot % TILES * TILE + i % TILE) as f64 + 0.5) * t;
                    let z = z0 + ((slot / TILES * TILE + i / TILE) as f64 + 0.5) * t;
                    f(x, z)
                }).collect();
                d.put(l, slot, &v);
            }
        }
        d
    }
    fn sky(d: &Dem) -> Skyline {
        let mut s = Skyline::new(d, 46.0, 8.0, 0.0);
        s.step(d, BINS);
        s
    }
    const T0: f64 = 1_742_428_800_000.0; // 2025-03-20T00:00Z

    #[test]
    fn flat_world_loses_nothing() {
        let d = dem_with(|_, _| 0.0);
        let day = sky(&d).day(T0, T0 + sun::DAY_MS, None);
        assert_eq!(day.windows.len(), 1);
        assert!((day.windows[0].0 - day.rise).abs() < 15_000.0);
        assert!((day.lit() - day.up).abs() < 30_000.0);
        // Equinox at 46N: a little over 12 hours. Sunrise 05:36 UTC.
        assert!((day.up / 3.6e6 - 12.14).abs() < 0.05, "{}", day.up / 3.6e6);
    }
    #[test]
    fn wall_to_the_east_has_the_right_angle() {
        // 1000 m wall 5 km east: atan((1000 - drop)/5000) = 11.29 deg
        let d = dem_with(|x, _| if x > 5000.0 { 1000.0 } else { 0.0 });
        let s = sky(&d);
        let a = s.angle(PI / 2.0).to_degrees();
        assert!((a - 11.29).abs() < 0.06, "{a}");
        assert!(s.angle(1.5 * PI).to_degrees().abs() < 0.1);
        let day = s.day(T0, T0 + sun::DAY_MS, None);
        let lost = (day.windows[0].0 - day.rise) / 60_000.0;
        assert!(lost > 60.0 && lost < 80.0, "{lost}");
        assert!((day.set - day.windows[0].1).abs() < 60_000.0);
    }
    #[test]
    fn sun_can_return_behind_a_peak() {
        // A lone tower south of the point hides the midday sun and gives it back: two windows.
        let d = dem_with(|x, z| if x.abs() < 400.0 && (z - 1500.0).abs() < 200.0 { 2500.0 } else { 0.0 });
        assert_eq!(sky(&d).day(T0, T0 + sun::DAY_MS, None).windows.len(), 2);
    }
    #[test]
    fn far_mountains_sink_below_the_horizon() {
        // 100 km away a 500 m ridge is hidden by the curve of the Earth.
        let d = dem_with(|x, _| if x > 100_000.0 { 500.0 } else { 0.0 });
        assert!(sky(&d).angle(PI / 2.0).to_degrees() < 0.05);
    }
    /// An open horizon all round, at sea level.
    fn open(lat: f64, lon: f64) -> Skyline {
        Skyline { lat, lon, ground: 0.0, eye: 0.0, ang: vec![0.0; BINS], dist: vec![0.0; BINS], done: BINS }
    }
    /// Moonrise and moonset as minutes of a local day; an end of the day where the moon is up at midnight.
    fn moon_minutes(s: &Skyline, date: f64, tz: f64) -> Vec<(f64, f64)> {
        let t0 = date - tz * 3.6e6;
        s.moon(t0, t0 + sun::DAY_MS).1.iter().map(|w| ((w.0 - t0) / 6e4, (w.1 - t0) / 6e4)).collect()
    }
    const JAN1: f64 = 1_767_225_600_000.0; // 2026-01-01T00:00Z
    const fn hm(h: u32, m: u32) -> f64 { (h * 60 + m) as f64 }

    #[test]
    fn moonrise_and_moonset_match_the_us_naval_observatory() {
        // aa.usno.navy.mil/api/rstt/oneday: day of 2026 from 0, place, hours from UTC, spans of the moon being up.
        let day = hm(24, 0);
        for (d, lat, lon, tz, want) in [
            (151.0, 51.48, 0.0, 0.0, vec![(0.0, hm(3, 47)), (hm(21, 59), day)]),       // Greenwich, 1 June
            (258.0, 47.37, 8.54, 2.0, vec![(hm(13, 19), hm(21, 29))]),                 // Zurich, 16 September
            (68.0, 40.71, -74.01, -4.0, vec![(hm(1, 44), hm(10, 33))]),                // New York, 10 March
            (356.0, -33.87, 151.21, 11.0, vec![(0.0, hm(4, 7)), (hm(19, 32), day)]),   // Sydney, 23 December
            (14.0, 59.91, 10.75, 1.0, vec![(hm(7, 55), hm(11, 14))]),                  // Oslo, 15 January
        ] {
            let got = moon_minutes(&open(lat, lon), JAN1 + d * sun::DAY_MS, tz);
            assert_eq!(got.len(), want.len());
            for (g, w) in got.iter().zip(&want) { assert!((g.0 - w.0).abs() < 1.0 && (g.1 - w.1).abs() < 1.0, "{got:?} {want:?}") }
        }
    }
    #[test]
    fn the_moon_skips_a_rise_and_a_set_each_month() {
        let s = open(51.48, 0.0);
        let (mut no_rise, mut no_set) = (0, 0);
        for d in 0..29 {
            let w = moon_minutes(&s, JAN1 + d as f64 * sun::DAY_MS, 0.0);
            no_rise += w.iter().all(|w| w.0 == 0.0) as u32;
            no_set += w.iter().all(|w| w.1 == 1440.0) as u32;
        }
        assert_eq!((no_rise, no_set), (1, 1));
        // Far north it stays down for days, or up for days.
        let s = open(78.0, 15.0);
        let days: Vec<_> = (0..29).map(|d| s.moon(JAN1 + d as f64 * sun::DAY_MS, JAN1 + (d + 1) as f64 * sun::DAY_MS)).collect();
        assert!(days.iter().any(|d| !d.0 && d.1.is_empty()));
        assert!(days.iter().any(|d| d.0 && d.1.len() == 1 && d.1[0].1 - d.1[0].0 == sun::DAY_MS));
    }
    #[test]
    fn terrain_hides_the_moon() {
        let t0 = JAN1 + 258.0 * sun::DAY_MS;
        let mut s = open(47.37, 8.54);
        let (_, free) = s.moon(t0, t0 + sun::DAY_MS);
        // A peak due south splits the span; a ring of cliffs takes all of it.
        for a in &mut s.ang[700..740] { *a = 1.0 }
        let (_, two) = s.moon(t0, t0 + sun::DAY_MS);
        assert_eq!((two.len(), two[0].0, two[1].1), (2, free[0].0, free[0].1));
        s.ang.fill(1.0);
        assert_eq!(s.moon(t0, t0 + sun::DAY_MS), (true, vec![]));
    }
}
