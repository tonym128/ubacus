//! CPU twin of the sky shader, used for the handful of values the lighting needs: sunlight colour and sky ambient.
const RG: f64 = 6360e3;
const RT: f64 = 6420e3;
const BR: [f64; 3] = [5.802e-6, 13.558e-6, 33.1e-6];
const BO: [f64; 3] = [0.65e-6, 1.881e-6, 0.085e-6];
const BM: f64 = 3.996e-6;
const BME: f64 = 4.44e-6;
pub const SUN_E: f64 = 20.0;

type V = [f64; 3];
fn add(a: V, d: V, t: f64) -> V { [a[0] + d[0] * t, a[1] + d[1] * t, a[2] + d[2] * t] }
fn dot(a: V, b: V) -> f64 { a[0] * b[0] + a[1] * b[1] + a[2] * b[2] }
fn len(a: V) -> f64 { dot(a, a).sqrt() }
fn exit(p: V, d: V) -> f64 { let b = dot(p, d); -b + (b * b - dot(p, p) + RT * RT).max(0.0).sqrt() }
fn hits(p: V, d: V) -> bool { let b = dot(p, d); b < 0.0 && b * b - dot(p, p) + RG * RG > 0.0 }
fn dens(h: f64) -> V { let h = h.max(0.0); [(-h / 8000.0).exp(), (-h / 1200.0).exp(), (1.0 - (h - 25e3).abs() / 15e3).max(0.0)] }
fn trans(o: V) -> V { std::array::from_fn(|i| (-(BR[i] * o[0] + BME * o[1] + BO[i] * o[2])).exp()) }

fn depth(p: V, d: V, n: usize) -> V {
    let t = exit(p, d);
    let mut o = [0.0; 3];
    for j in 0..n {
        let (a, b) = ((j as f64 / n as f64).powi(2), ((j + 1) as f64 / n as f64).powi(2));
        o = add(o, dens(len(add(p, d, t * 0.5 * (a + b))) - RG), t * (b - a));
    }
    o
}

/// Sunlight reaching an observer, allowing for a disc part-way below the horizon.
pub fn sunlight(alt_m: f64, sun: V) -> [f32; 3] {
    let p = [0.0, RG + alt_m.max(10.0), 0.0];
    let s = { let y = sun[1].max(0.002); let k = ((1.0 - y * y) / (sun[0] * sun[0] + sun[2] * sun[2]).max(1e-9)).sqrt(); [sun[0] * k, y, sun[2] * k] };
    let t = trans(depth(p, s, 40));
    let f = ((sun[1] + 0.035) / 0.03).clamp(0.0, 1.0);
    std::array::from_fn(|i| (t[i] * SUN_E * f) as f32)
}

/// Mean sky radiance times pi: the light falling on open ground from everywhere but the sun.
pub fn ambient(alt_m: f64, sun: V) -> [f32; 3] {
    let p = [0.0, RG + alt_m.max(10.0), 0.0];
    let mut sum = [0.0; 3];
    let ms = { let x = ((sun[1] + 0.22) / 0.34).clamp(0.0, 1.0); x * x * (3.0 - 2.0 * x) };
    for k in 0..12 {
        let a = k as f64 * 2.399963;
        let y = ((k as f64 + 0.5) / 12.0).sqrt();
        let r = (1.0 - y * y).sqrt();
        let d = [a.cos() * r, y, a.sin() * r];
        let (tm, mu) = (exit(p, d), dot(d, sun));
        let pr = 0.0596831 * (1.0 + mu * mu);
        let pm = 0.1193662 * (1.0 - 0.6084) * (1.0 + mu * mu) / (2.6084 * (1.6084 - 1.56 * mu).powf(1.5));
        let mut od = [0.0; 3];
        let mut prev = 0.0;
        for i in 1..=12 {
            let t = tm * (i as f64 / 12.0).powi(2);
            let dt = t - prev;
            let q = add(p, d, 0.5 * (t + prev));
            prev = t;
            let de = dens(len(q) - RG);
            od = add(od, de, dt * 0.5);
            let tv = trans(od);
            od = add(od, de, dt * 0.5);
            let ts = if hits(q, sun) { [0.0; 3] } else { trans(depth(q, sun, 6)) };
            let tint = [0.75, 0.9, 1.0];
            for c in 0..3 {
                sum[c] += tv[c] * dt * ((BR[c] * de[0] * pr + BM * de[1] * pm) * ts[c] + (BR[c] * de[0] + BM * de[1]) * 0.055 * ms * tint[c]);
            }
        }
    }
    std::array::from_fn(|i| (sum[i] / 12.0 * SUN_E * std::f64::consts::PI) as f32)
}
