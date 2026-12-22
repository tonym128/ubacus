//! Photovoltaic yield from hourly climate data, with the terrain skyline applied to the direct beam.
use crate::{horizon::Skyline, sun::{self, DaySun, DAY_MS}};
use std::f64::consts::PI;

/// Wiring, inverter, temperature and soiling losses.
pub const PERFORMANCE: f64 = 0.80;
const ALBEDO: f64 = 0.2;
const STEP: f64 = 600_000.0;

/// Month x UTC hour means of direct-normal (W/m2), diffuse horizontal (W/m2) and cloud cover (%).
pub struct Climate {
    pub data: Vec<f32>,
}
impl Climate {
    pub const LEN: usize = 12 * 24 * 3;
    fn at(&self, m: usize, ms: f64, k: usize) -> f64 {
        // Hourly means are stamped at the end of the hour.
        let h = (ms / 3.6e6).rem_euclid(24.0) as usize;
        self.data[(m * 24 + (h + 1) % 24) * 3 + k] as f64
    }
}

struct Sample { m: usize, dir: [f64; 3], dni: f64, dhi: f64, lit: bool }

pub struct Yield {
    pub tilt: f64,
    pub az: f64,
    /// kWh per day per kWp, by month: with terrain, and on open ground.
    pub month: [f64; 12],
    pub open: [f64; 12],
}

/// `mids`: local midnight of a representative day in each month.
pub fn assess(sky: &Skyline, cl: &Climate, mids: &[f64], fixed: Option<(f64, f64)>) -> Yield {
    let svf = sky.sky_view();
    let mut s = vec![];
    for (m, &t0) in mids.iter().enumerate().take(12) {
        let ds = DaySun::new(t0, sky.lat, sky.lon);
        let mut t = t0 + STEP / 2.0;
        while t < t0 + DAY_MS {
            let p = ds.at(t);
            if p.alt > -0.01 {
                let (sa, ca) = p.alt.sin_cos();
                s.push(Sample {
                    m,
                    dir: [p.az.sin() * ca, sa, p.az.cos() * ca],
                    dni: cl.at(m, t, 0),
                    dhi: cl.at(m, t, 1),
                    lit: sky.clearance(p) > sun::SUN_RADIUS,
                });
            }
            t += STEP;
        }
    }
    let run = |tilt: f64, az: f64, terrain: bool| -> [f64; 12] {
        let n = [az.sin() * tilt.sin(), tilt.cos(), az.cos() * tilt.sin()];
        let (fs, fg) = ((1.0 + tilt.cos()) / 2.0, (1.0 - tilt.cos()) / 2.0 * ALBEDO);
        let mut out = [0.0; 12];
        for q in &s {
            let c = (n[0] * q.dir[0] + n[1] * q.dir[1] + n[2] * q.dir[2]).max(0.0);
            let beam = if terrain && !q.lit { 0.0 } else { q.dni };
            let dif = q.dhi * if terrain { svf } else { 1.0 };
            out[q.m] += (beam * c + dif * fs + (dif + beam * q.dir[1].max(0.0)) * fg) * STEP / 3.6e9 * PERFORMANCE;
        }
        out
    };
    let total = |v: &[f64; 12]| v.iter().sum::<f64>();
    let (tilt, az) = fixed.unwrap_or_else(|| {
        let mut best = (0.0, 0.0, -1.0);
        for ti in 0..=14 {
            for ai in 0..24 {
                let (t, a) = ((ti as f64 * 5.0).to_radians(), ai as f64 * PI / 12.0);
                let v = total(&run(t, a, true));
                if v > best.2 + 1e-9 { best = (t, a, v) }
                if ti == 0 { break }
            }
        }
        (best.0, best.1)
    });
    Yield { tilt, az, month: run(tilt, az, true), open: run(tilt, az, false) }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::horizon::BINS;

    /// A skyline of the same height all the way round.
    fn ring(lat: f64, deg: f32) -> Skyline {
        Skyline { lat, lon: 0.0, ground: 0.0, eye: 0.0, ang: vec![deg.to_radians(); BINS], dist: vec![1000.0; BINS], done: BINS }
    }
    fn climate(dni: f32, dhi: f32) -> Climate {
        Climate { data: [dni, dhi, 0.0].repeat(12 * 24) }
    }
    /// The first of each month of 2025, near enough.
    fn mids() -> Vec<f64> {
        (0..12).map(|m| 1_735_689_600_000.0 + (m as f64 * 30.4).floor() * DAY_MS).collect()
    }

    #[test]
    fn diffuse_light_on_a_flat_panel_is_simple_arithmetic() {
        // 100 W/m2 for the 12.1 hours the equatorial sun is up, less losses.
        let y = assess(&ring(0.0, 0.0), &climate(0.0, 100.0), &mids(), Some((0.0, 0.0)));
        for v in y.month { assert!((v - 0.1 * 12.1 * PERFORMANCE).abs() < 0.03, "{v}") }
    }
    #[test]
    fn open_ground_loses_nothing() {
        let y = assess(&ring(46.0, 0.0), &climate(700.0, 80.0), &mids(), Some((0.5, PI)));
        for (a, b) in y.month.iter().zip(y.open) { assert!((a - b).abs() < 0.02 * b, "{a} {b}") }
    }
    #[test]
    fn a_ridge_above_the_winter_sun_takes_the_beam() {
        // At 46N the December sun peaks near 21 degrees and the June sun near 67.
        let y = assess(&ring(46.0, 30.0), &climate(700.0, 0.0), &mids(), Some((0.5, PI)));
        assert!(y.month[11] == 0.0 && y.open[11] > 1.0, "{} {}", y.month[11], y.open[11]);
        assert!(y.month[5] > 0.5 * y.open[5]);
    }
    #[test]
    fn best_panels_face_the_equator() {
        let n = assess(&ring(46.0, 0.0), &climate(700.0, 80.0), &mids(), None);
        let s = assess(&ring(-46.0, 0.0), &climate(700.0, 80.0), &mids(), None);
        assert!((n.az - PI).abs() < 0.3, "{}", n.az);
        assert!(s.az.sin().abs() < 0.3 && s.az.cos() > 0.9, "{}", s.az);
        assert!(n.tilt > 0.4 && s.tilt > 0.4);
    }
}
