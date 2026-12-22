//! Sun and moon positions (Meeus, low-precision series: ~0.01 deg for the sun).
//! Azimuth is clockwise from true north. All angles in radians unless noted.
use std::f64::consts::{PI, TAU};

pub const DAY_MS: f64 = 86_400_000.0;
/// Mean angular radius of the solar disc.
pub const SUN_RADIUS: f64 = 0.2666 * PI / 180.0;

#[derive(Clone, Copy, Debug)]
pub struct AzAlt {
    pub az: f64,
    pub alt: f64,
}

fn centuries(ms: f64) -> f64 {
    (ms / DAY_MS + 2_440_587.5 - 2_451_545.0) / 36_525.0
}

/// Right ascension and declination of the sun.
fn sun_equatorial(ms: f64) -> (f64, f64) {
    let t = centuries(ms + 69_000.0); // delta-T, near enough for decades either side of now
    let l0 = 280.46646 + t * (36_000.76983 + t * 0.000_3032);
    let m = (357.52911 + t * (35_999.05029 - 0.000_1537 * t)).to_radians();
    let c = m.sin() * (1.914602 - t * (0.004817 + 0.000014 * t))
        + (2.0 * m).sin() * (0.019993 - 0.000101 * t)
        + (3.0 * m).sin() * 0.000289;
    let om = (125.04 - 1934.136 * t).to_radians();
    let lam = (l0 + c - 0.00569 - 0.00478 * om.sin()).to_radians();
    let eps = (23.439291 - 0.0130042 * t + 0.00256 * om.cos()).to_radians();
    (
        (eps.cos() * lam.sin()).atan2(lam.cos()),
        (eps.sin() * lam.sin()).asin(),
    )
}

/// Greenwich mean sidereal time.
fn gmst(ms: f64) -> f64 {
    let d = ms / DAY_MS + 2_440_587.5 - 2_451_545.0;
    (280.46061837 + 360.98564736629 * d).rem_euclid(360.0).to_radians()
}

fn horizontal(h: f64, dec: f64, sl: f64, cl: f64) -> AzAlt {
    let (sd, cd) = dec.sin_cos();
    let (sh, ch) = h.sin_cos();
    let alt = (sl * sd + cl * cd * ch).clamp(-1.0, 1.0).asin();
    let az = (-cd * sh).atan2(sd * cl - cd * sl * ch);
    AzAlt { az: az.rem_euclid(TAU), alt }
}

/// Atmospheric refraction added to a true altitude (Saemundsson).
pub fn refract(alt: f64) -> f64 {
    let h = alt.to_degrees();
    // Below the horizon the formula loses meaning; fade it out so the result stays monotonic.
    let hc = h.max(-1.0);
    let r = 1.02 / (hc + 10.3 / (hc + 5.11)).to_radians().tan() / 60.0;
    let fade = if h < -1.0 { (1.0 + (h + 1.0) / 4.0).max(0.0) } else { 1.0 };
    alt + (r.max(0.0) * fade).to_radians()
}

/// True (airless) position of the sun's centre.
pub fn sun(ms: f64, lat: f64, lon: f64) -> AzAlt {
    let (ra, dec) = sun_equatorial(ms);
    let (sl, cl) = lat.to_radians().sin_cos();
    horizontal(gmst(ms) + lon.to_radians() - ra, dec, sl, cl)
}

/// The sun over one day with the slow terms interpolated, for bulk evaluation.
pub struct DaySun {
    t0: f64,
    ra0: f64,
    dra: f64,
    dec: [f64; 3],
    h0: f64,
    sl: f64,
    cl: f64,
}

impl DaySun {
    pub fn new(t0: f64, lat: f64, lon: f64) -> Self {
        let (ra0, d0) = sun_equatorial(t0);
        let (_, d1) = sun_equatorial(t0 + DAY_MS / 2.0);
        let (ra2, d2) = sun_equatorial(t0 + DAY_MS);
        let (sl, cl) = lat.to_radians().sin_cos();
        DaySun {
            t0,
            ra0,
            dra: (ra2 - ra0).rem_euclid(TAU),
            dec: [d0, d1, d2],
            h0: gmst(t0) + lon.to_radians(),
            sl,
            cl,
        }
    }
    #[inline]
    pub fn at(&self, ms: f64) -> AzAlt {
        let f = (ms - self.t0) / DAY_MS;
        let [a, b, c] = self.dec;
        let dec = a + f * (-3.0 * a + 4.0 * b - c) + f * f * (2.0 * a - 4.0 * b + 2.0 * c);
        let h = self.h0 + f * TAU * 1.002_737_909_35 - (self.ra0 + f * self.dra);
        horizontal(h, dec, self.sl, self.cl)
    }
}

/// Apparent altitude of the sun's upper limb: positive exactly when a sea-level observer sees any sun.
#[inline]
pub fn upper_limb(p: AzAlt) -> f64 {
    refract(p.alt + SUN_RADIUS)
}

pub struct Moon {
    /// As seen from the ground: parallax and refraction are in.
    pub pos: AzAlt,
    /// Apparent altitude of the upper limb, as `upper_limb` is for the sun.
    pub limb: f64,
    /// Illuminated fraction 0..1
    pub lit: f64,
}

pub fn moon(ms: f64, lat: f64, lon: f64) -> Moon {
    let d = (ms + 69_000.0) / DAY_MS + 2_440_587.5 - 2_451_545.0;
    let r = |x: f64| x.to_radians();
    let l = 218.316 + 13.176396 * d;
    let m = r(134.963 + 13.064993 * d);
    let f = r(93.272 + 13.229350 * d);
    let ds = r(297.850 + 12.190749 * d); // elongation
    let ms_ = r(357.529 + 0.98560028 * d);
    // The largest terms of Meeus chapter 47: within 0.1 deg of JPL Horizons, about half a minute of moonrise at mid latitudes.
    let lam = r(l + 6.289 * m.sin() - 1.274 * (m - 2.0 * ds).sin() + 0.658 * (2.0 * ds).sin()
        + 0.214 * (2.0 * m).sin()
        - 0.185 * ms_.sin()
        - 0.114 * (2.0 * f).sin()
        + 0.059 * (2.0 * ds - 2.0 * m).sin()
        + 0.057 * (2.0 * ds - ms_ - m).sin()
        + 0.053 * (2.0 * ds + m).sin()
        + 0.046 * (2.0 * ds - ms_).sin()
        - 0.041 * (ms_ - m).sin()
        - 0.035 * ds.sin()
        - 0.030 * (ms_ + m).sin());
    let b = r(5.128 * f.sin() + 0.281 * (m + f).sin() + 0.278 * (m - f).sin() + 0.173 * (2.0 * ds - f).sin()
        + 0.055 * (2.0 * ds - m + f).sin()
        + 0.046 * (2.0 * ds - m - f).sin()
        + 0.033 * (2.0 * ds + f).sin());
    let dist = 385_001.0 - 20_905.0 * m.cos() - 3_699.0 * (2.0 * ds - m).cos() - 2_956.0 * (2.0 * ds).cos() - 570.0 * (2.0 * m).cos();
    let e = r(23.4397);
    let ra = (lam.sin() * e.cos() - b.tan() * e.sin()).atan2(lam.cos());
    let dec = (b.sin() * e.cos() + b.cos() * e.sin() * lam.sin()).asin();
    let (sl, cl) = lat.to_radians().sin_cos();
    let mut pos = horizontal(gmst(ms) + lon.to_radians() - ra, dec, sl, cl);
    pos.alt -= (6378.0 / dist) * pos.alt.cos(); // parallax
    let limb = refract(pos.alt + (1737.4 / dist).asin());
    pos.alt = refract(pos.alt);
    let (sra, sdec) = sun_equatorial(ms);
    let psi = (sdec.sin() * dec.sin() + sdec.cos() * dec.cos() * (sra - ra).cos()).clamp(-1.0, 1.0).acos();
    let inc = (149_598_000.0 * psi.sin()).atan2(dist - 149_598_000.0 * psi.cos());
    Moon { pos, limb, lit: (1.0 + inc.cos()) / 2.0 }
}

/// Day indices of 21 June and 21 December in a year of `days` days.
pub fn solstices(days: usize) -> [usize; 2] { [171, 354].map(|d| d + (days > 365) as usize) }

#[cfg(test)]
mod tests {
    use super::*;
    // 2025-06-21T12:00:00Z
    const JUN21: f64 = 1_750_507_200_000.0;

    #[test]
    fn solstice_noon_at_greenwich() {
        // Sun crosses the Greenwich meridian about 12:02 UTC; altitude = 90 - 51.4779 + 23.44
        let p = sun(JUN21 + 110_000.0, 51.4779, 0.0);
        assert!((p.alt.to_degrees() - 61.96).abs() < 0.02, "{}", p.alt.to_degrees());
        assert!((p.az.to_degrees() - 180.0).abs() < 0.3, "{}", p.az.to_degrees());
    }

    #[test]
    fn day_interpolation_matches_direct() {
        let d = DaySun::new(JUN21 - DAY_MS / 2.0, -37.755, 145.697);
        for i in 0..96 {
            let t = JUN21 - DAY_MS / 2.0 + i as f64 * 900_000.0;
            let (a, b) = (d.at(t), sun(t, -37.755, 145.697));
            assert!((a.alt - b.alt).abs().to_degrees() < 0.001);
        }
    }

    #[test]
    fn refraction_at_horizon() {
        // The conventional sunrise: centre of the disc 0.833 deg below the true horizon.
        let l = upper_limb(AzAlt { az: 0.0, alt: (-0.833f64).to_radians() }).to_degrees();
        assert!(l.abs() < 0.02, "{l}");
    }

    #[test]
    fn refraction_monotonic() {
        let mut last = -100.0;
        for i in -2000..9000 {
            let r = refract((i as f64 / 100.0).to_radians());
            assert!(r > last);
            last = r;
        }
    }

    #[test]
    fn full_moon_is_bright() {
        // Full moon 2025-06-11 07:44 UTC
        assert!(moon(1_749_627_840_000.0, 0.0, 0.0).lit > 0.99);
        // New moon 2025-06-25 10:32 UTC
        assert!(moon(1_750_847_520_000.0, 0.0, 0.0).lit < 0.01);
    }

    #[test]
    fn solstices_fall_on_the_21st() {
        for (feb, days) in [(28, 365), (29, 366)] {
            let before = |months: &[usize]| months.iter().sum::<usize>() + 20;
            assert_eq!(solstices(days), [before(&[31, feb, 31, 30, 31]), before(&[31, feb, 31, 30, 31, 30, 31, 31, 30, 31, 30])]);
        }
    }
}
