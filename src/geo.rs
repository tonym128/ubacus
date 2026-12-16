//! Web-Mercator and great-circle helpers.
use std::f64::consts::PI;

pub const EARTH_R: f64 = 6_371_008.8;
pub const MERC_C: f64 = 2.0 * PI * 6_378_137.0;
/// Terrestrial refraction bends light along the surface; k = 0.13 is the usual survey value.
pub const TERR_K: f64 = 0.13;
/// Apparent drop of a point at ground distance d is `d * d * CURV`.
pub const CURV: f64 = (1.0 - TERR_K) / (2.0 * EARTH_R);

/// Normalised mercator (0..1, y down).
pub fn merc(lat: f64, lon: f64) -> (f64, f64) {
    let lat = lat.clamp(-85.05, 85.05).to_radians();
    ((lon + 180.0) / 360.0, (1.0 - lat.tan().asinh() / PI) / 2.0)
}

pub fn unmerc(x: f64, y: f64) -> (f64, f64) {
    let lat = (PI * (1.0 - 2.0 * y)).sinh().atan().to_degrees();
    let lon = (x.rem_euclid(1.0)) * 360.0 - 180.0;
    (lat, lon)
}

/// Destination along a great circle. Azimuth is clockwise from north, radians.
pub fn destination(lat: f64, lon: f64, az: f64, dist: f64) -> (f64, f64) {
    let (p, d) = (lat.to_radians(), dist / EARTH_R);
    let (sp, cp) = p.sin_cos();
    let (sd, cd) = d.sin_cos();
    let sp2 = sp * cd + cp * sd * az.cos();
    let l2 = lon.to_radians() + (az.sin() * sd * cp).atan2(cd - sp * sp2);
    (sp2.clamp(-1.0, 1.0).asin().to_degrees(), l2.to_degrees())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn round_trip() {
        for &(a, b) in &[(-37.755, 145.697), (46.5, 7.9), (70.0, -179.0)] {
            let (x, y) = merc(a, b);
            let (c, d) = unmerc(x, y);
            assert!((a - c).abs() < 1e-9 && (b - d).abs() < 1e-9);
        }
    }
    #[test]
    fn destination_north() {
        let (la, lo) = destination(10.0, 20.0, 0.0, EARTH_R.to_radians());
        assert!((la - 11.0).abs() < 1e-9 && (lo - 20.0).abs() < 1e-9);
    }
}
