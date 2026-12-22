//! Camera: a damped orbit for exploring, and a standing view from the pin.
use crate::dem::Dem;

pub type M4 = [f32; 16];

pub fn mul(a: &M4, b: &M4) -> M4 {
    let mut o = [0.0; 16];
    for c in 0..4 { for r in 0..4 { o[c * 4 + r] = (0..4).map(|k| a[k * 4 + r] * b[c * 4 + k]).sum() } }
    o
}
pub fn invert(m: &M4) -> M4 {
    let m: [f64; 16] = std::array::from_fn(|i| m[i] as f64);
    let mut a = [[0.0f64; 8]; 4];
    for r in 0..4 { for c in 0..4 { a[r][c] = m[c * 4 + r] } a[r][4 + r] = 1.0 }
    for i in 0..4 {
        let p = (i..4).max_by(|x, y| a[*x][i].abs().total_cmp(&a[*y][i].abs())).unwrap();
        a.swap(i, p);
        let d = a[i][i];
        for c in 0..8 { a[i][c] /= d }
        for r in 0..4 { if r != i { let f = a[r][i]; for c in 0..8 { a[r][c] -= f * a[i][c] } } }
    }
    std::array::from_fn(|i| a[i % 4][4 + i / 4] as f32)
}

#[derive(Clone, Copy, Debug)]
pub struct Orbit { pub x: f64, pub z: f64, pub yaw: f64, pub pitch: f64, pub dist: f64 }

pub struct Camera {
    pub goal: Orbit,
    pub cur: Orbit,
    ty: f64,
    pub look: [f64; 3], // yaw, pitch, fov in the standing view
    cur_look: [f64; 3],
    pub standing: bool,
    blend: f64,
    pub limit: f64,
    pub eye: [f64; 3],
    pub fwd: [f64; 3],
    pub fov: f64,
    pub near: f64,
    /// Lens shift in clip space, so the subject is centred in the part of the canvas no panel covers.
    pub shift: [f64; 2],
}

impl Camera {
    pub fn new() -> Self {
        let o = Orbit { x: 0.0, z: 0.0, yaw: 0.6, pitch: 0.55, dist: 9000.0 };
        Camera { goal: o, cur: o, ty: 0.0, look: [0.0, 0.1, 1.2], cur_look: [0.0, 0.1, 1.2], standing: false, blend: 0.0,
            limit: 30_000.0, eye: [0.0; 3], fwd: [0.0, 0.0, -1.0], fov: 0.8, near: 5.0, shift: [0.0; 2] }
    }
    fn bound(&mut self) {
        let g = &mut self.goal;
        g.pitch = g.pitch.clamp(0.04, 1.5533);
        g.dist = g.dist.clamp(150.0, self.limit * 2.4);
        g.x = g.x.clamp(-self.limit, self.limit);
        g.z = g.z.clamp(-self.limit, self.limit);
        self.look[1] = self.look[1].clamp(-0.9, 1.45);
        self.look[2] = self.look[2].clamp(0.25, 1.75);
    }
    pub fn snap(&mut self, dem: &Dem) {
        self.bound();
        self.cur = self.goal;
        self.cur_look = self.look;
        self.blend = self.standing as u8 as f64;
        self.ty = surf(dem, self.cur.x, self.cur.z);
    }
    /// Advance by `dt` seconds. Returns true while anything is still moving.
    pub fn update(&mut self, dt: f64, dem: &Dem, pin: [f64; 3]) -> bool {
        self.bound();
        let g = self.goal;
        let k = 1.0 - (-dt * 13.0).exp();
        let mut moved = 0.0f64;
        let mut ease = |c: &mut f64, g: f64, unit: f64| { let d = g - *c; *c += d * k; moved = moved.max((d / unit).abs()) };
        let u = self.cur.dist * 2e-4;
        ease(&mut self.cur.x, g.x, u);
        ease(&mut self.cur.z, g.z, u);
        ease(&mut self.cur.yaw, g.yaw, 2e-4);
        ease(&mut self.cur.pitch, g.pitch, 2e-4);
        let mut ld = self.cur.dist.ln();
        ease(&mut ld, g.dist.ln(), 3e-4);
        self.cur.dist = ld.exp();
        ease(&mut self.ty, surf(dem, g.x, g.z), u.max(0.5));
        for i in 0..3 { ease(&mut self.cur_look[i], self.look[i], 2e-4) }
        let b = self.standing as u8 as f64;
        if self.blend != b {
            let s = dt / 1.3;
            self.blend = if b > self.blend { (self.blend + s).min(1.0) } else { (self.blend - s).max(0.0) };
            moved = 9.0;
        }
        self.pose(dem, pin);
        moved > 1.0
    }
    fn pose(&mut self, dem: &Dem, pin: [f64; 3]) {
        let c = self.cur;
        let (sp, cp) = c.pitch.sin_cos();
        let mut e = [c.x + c.yaw.sin() * cp * c.dist, self.ty + sp * c.dist, c.z + c.yaw.cos() * cp * c.dist];
        e[1] = e[1].max(surf(dem, e[0], e[2]) + (c.dist * 0.02).clamp(8.0, 200.0));
        let f = norm([c.x - e[0], self.ty - e[1], c.z - e[2]]);
        let l = self.cur_look;
        let g = [l[0].sin() * l[1].cos(), l[1].sin(), -l[0].cos() * l[1].cos()];
        let t = { let t = self.blend; t * t * t * (t * (t * 6.0 - 15.0) + 10.0) };
        self.eye = std::array::from_fn(|i| e[i] + (pin[i] - e[i]) * t);
        self.fwd = norm(std::array::from_fn(|i| f[i] + (g[i] - f[i]) * t));
        self.fov = 0.8 + (l[2] - 0.8) * t;
        let clear = self.eye[1] - surf(dem, self.eye[0], self.eye[2]);
        self.near = (clear * 0.25).clamp(0.5, 400.0);
    }
    pub fn view_proj(&self, aspect: f64) -> M4 {
        // Portrait screens get a taller field so the valley still fits across.
        let fov = if aspect < 1.0 { 2.0 * ((self.fov / 2.0).tan() / aspect.powf(0.6)).atan() } else { self.fov };
        let s = norm(cross(self.fwd, [0.0, 1.0, 0.0]));
        let u = cross(s, self.fwd);
        let f = self.fwd;
        let v: M4 = [s[0], u[0], -f[0], 0.0, s[1], u[1], -f[1], 0.0, s[2], u[2], -f[2], 0.0, 0.0, 0.0, 0.0, 1.0].map(|x| x as f32);
        let (n, r) = (self.near, 600_000.0);
        let t = 1.0 / (fov / 2.0).tan();
        let p: M4 = [t / aspect, 0.0, 0.0, 0.0, 0.0, t, 0.0, 0.0, -self.shift[0], -self.shift[1], (r + n) / (n - r), -1.0, 0.0, 0.0, 2.0 * r * n / (n - r), 0.0].map(|x| x as f32);
        mul(&p, &v)
    }
    pub fn heading(&self) -> f64 { self.fwd[0].atan2(-self.fwd[2]) }
    pub fn settled_standing(&self) -> bool { self.blend >= 1.0 }
}

pub fn surf(dem: &Dem, x: f64, z: f64) -> f64 {
    dem.height_world(x, z) as f64 - (x * x + z * z) * crate::geo::CURV
}
pub fn cross(a: [f64; 3], b: [f64; 3]) -> [f64; 3] { [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]] }
pub fn norm(a: [f64; 3]) -> [f64; 3] { let l = (a[0] * a[0] + a[1] * a[1] + a[2] * a[2]).sqrt().max(1e-12); [a[0] / l, a[1] / l, a[2] / l] }

/// March a view ray to the ground. Returns world (x, z).
pub fn pick(dem: &Dem, eye: [f64; 3], dir: [f64; 3]) -> Option<(f64, f64)> {
    let at = |t: f64| eye[1] + dir[1] * t - surf(dem, eye[0] + dir[0] * t, eye[2] + dir[2] * t);
    let (mut t, mut last) = (0.0, 0.0);
    while t < 250_000.0 {
        let h = at(t);
        if h < 0.0 {
            let (mut a, mut b) = (last, t);
            for _ in 0..24 { let m = 0.5 * (a + b); if at(m) < 0.0 { b = m } else { a = m } }
            return Some((eye[0] + dir[0] * b, eye[2] + dir[2] * b));
        }
        last = t;
        t += (h * 0.4).max(t * 0.002).max(4.0);
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn inverse() {
        let c = Camera::new();
        let m = c.view_proj(1.6);
        let i = mul(&m, &invert(&m));
        for k in 0..16 { assert!((i[k] - if k % 5 == 0 { 1.0 } else { 0.0 }).abs() < 2e-3, "{i:?}") }
    }
}
