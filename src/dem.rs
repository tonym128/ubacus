//! Elevation model: three nested square mosaics, each 4x coarser and 4x wider than the last.
//!
//! Every level is ONE continuous array of pixel-centred samples. Tiles are only a transport format,
//! so there are no tile edges to stitch: interpolation simply runs across them.
use crate::geo;

pub const TILE: usize = 256;
pub const TILES: usize = 6;
pub const N: usize = TILE * TILES;
pub const LEVELS: usize = 3;

pub struct Level {
    pub zoom: u32,
    /// Tile coordinates of the north-west corner.
    pub ox: i64,
    pub oy: i64,
    pub h: Vec<f32>,
    pub loaded: [bool; TILES * TILES],
    pub any: bool,
    scale: f64,
}

impl Level {
    fn new(zoom: u32, mx: f64, my: f64) -> Self {
        let s = (1u64 << zoom) as f64;
        Level {
            zoom,
            ox: (mx * s).round() as i64 - TILES as i64 / 2,
            oy: (my * s).round() as i64 - TILES as i64 / 2,
            h: vec![0.0; N * N],
            loaded: [false; TILES * TILES],
            any: false,
            scale: s * TILE as f64,
        }
    }
    /// Continuous texel position of a mercator point (texel centres at integers).
    #[inline]
    fn texel(&self, mx: f64, my: f64) -> (f64, f64) {
        (
            mx * self.scale - (self.ox * TILE as i64) as f64 - 0.5,
            my * self.scale - (self.oy * TILE as i64) as f64 - 0.5,
        )
    }
    #[inline]
    fn bilinear(&self, x: f64, y: f64) -> f32 {
        let (xi, yi) = (x as usize, y as usize);
        let (fx, fy) = ((x - xi as f64) as f32, (y - yi as f64) as f32);
        let i = yi * N + xi;
        let (a, b, c, d) = (self.h[i], self.h[i + 1], self.h[i + N], self.h[i + N + 1]);
        let t = a + (b - a) * fx;
        let u = c + (d - c) * fx;
        t + (u - t) * fy
    }
    #[inline]
    fn inside(x: f64, y: f64) -> bool {
        x >= 0.0 && y >= 0.0 && x < (N - 1) as f64 && y < (N - 1) as f64
    }
}

pub struct Dem {
    pub levels: Vec<Level>,
    pub lat: f64,
    pub lon: f64,
    pub mx: f64,
    pub my: f64,
    /// Metres per unit of normalised mercator at the anchor.
    pub mpu: f64,
}

impl Dem {
    pub fn new(lat: f64, lon: f64, zoom: u32) -> Self {
        let (mx, my) = geo::merc(lat, lon);
        Dem {
            levels: (0..LEVELS as u32).map(|i| Level::new(zoom - 2 * i, mx, my)).collect(),
            lat,
            lon,
            mx,
            my,
            mpu: geo::MERC_C * lat.to_radians().cos(),
        }
    }
    /// World frame: metres from the anchor, x east, z south.
    pub fn world(&self, lat: f64, lon: f64) -> (f64, f64) {
        let (x, y) = geo::merc(lat, lon);
        let mut dx = x - self.mx;
        if dx > 0.5 { dx -= 1.0 }
        if dx < -0.5 { dx += 1.0 }
        (dx * self.mpu, (y - self.my) * self.mpu)
    }
    pub fn unworld(&self, x: f64, z: f64) -> (f64, f64) {
        geo::unmerc(self.mx + x / self.mpu, self.my + z / self.mpu)
    }
    /// World-space corner (x, z) and size of a level.
    pub fn rect(&self, l: usize) -> (f64, f64, f64) {
        let lv = &self.levels[l];
        let s = (1u64 << lv.zoom) as f64;
        (
            (lv.ox as f64 / s - self.mx) * self.mpu,
            (lv.oy as f64 / s - self.my) * self.mpu,
            TILES as f64 / s * self.mpu,
        )
    }
    pub fn texel_m(&self, l: usize) -> f64 {
        self.rect(l).2 / N as f64
    }
    /// Ground height from the finest level covering the point.
    #[inline]
    pub fn height_merc(&self, mx: f64, my: f64) -> Option<f32> {
        for l in &self.levels {
            let (x, y) = l.texel(mx, my);
            if Level::inside(x, y) {
                return Some(l.bilinear(x, y));
            }
        }
        None
    }
    pub fn height_world(&self, x: f64, z: f64) -> f32 {
        self.height_merc(self.mx + x / self.mpu, self.my + z / self.mpu).unwrap_or(0.0)
    }
    pub fn height(&self, lat: f64, lon: f64) -> f32 {
        let (x, z) = self.world(lat, lon);
        self.height_world(x, z)
    }
    pub fn put(&mut self, l: usize, slot: usize, data: &[f32]) {
        let (tx, ty) = (slot % TILES * TILE, slot / TILES * TILE);
        let lv = &mut self.levels[l];
        for r in 0..TILE {
            let o = (ty + r) * N + tx;
            lv.h[o..o + TILE].copy_from_slice(&data[r * TILE..(r + 1) * TILE]);
        }
        lv.loaded[slot] = true;
        lv.any = true;
    }
    /// One tile's heights, as `put` received them.
    pub fn tile(&self, l: usize, slot: usize) -> Vec<f32> {
        let (tx, ty) = (slot % TILES * TILE, slot / TILES * TILE);
        (0..TILE).flat_map(|r| { let o = (ty + r) * N + tx; &self.levels[l].h[o..o + TILE] }).copied().collect()
    }
    /// Stand-in heights for a tile that has not arrived, interpolated from the next level out.
    pub fn fill(&mut self, l: usize, slot: usize) -> Vec<f32> {
        let mut out = vec![0f32; TILE * TILE];
        if l + 1 < LEVELS {
            let (fine, coarse) = (&self.levels[l], &self.levels[l + 1]);
            let (tx, ty) = ((slot % TILES * TILE) as i64, (slot / TILES * TILE) as i64);
            for r in 0..TILE {
                for c in 0..TILE {
                    let mx = ((fine.ox * TILE as i64 + tx + c as i64) as f64 + 0.5) / fine.scale;
                    let my = ((fine.oy * TILE as i64 + ty + r as i64) as f64 + 0.5) / fine.scale;
                    let (x, y) = coarse.texel(mx, my);
                    if Level::inside(x, y) {
                        out[r * TILE + c] = coarse.bilinear(x, y);
                    }
                }
            }
        }
        self.put(l, slot, &out);
        self.levels[l].loaded[slot] = false;
        out
    }
}

/// Dry land below sea level. Anywhere else a negative height is sea floor, which we flatten to the surface.
/// (lat min, lat max, lon min, lon max)
const DEPRESSIONS: &[(f64, f64, f64, f64)] = &[
    (29.5, 33.3, 35.0, 36.0),      // Jordan rift, Dead Sea
    (32.5, 37.2, -117.6, -115.0),  // Death Valley, Salton Sea
    (42.0, 43.6, 87.8, 90.5),      // Turpan
    (10.5, 15.0, 39.8, 42.8),      // Danakil, Lake Assal
    (28.3, 30.6, 25.0, 30.6),      // Qattara, Siwa
    (36.0, 51.0, 46.0, 55.5),      // Caspian lowlands
    (-30.0, -27.0, 136.0, 139.0),  // Kati Thanda - Lake Eyre
    (51.5, 53.2, 4.35, 6.2),       // Netherlands polders
    (-49.8, -48.9, -69.0, -67.9),  // Gran Bajo de San Julian
    (18.2, 18.8, -72.0, -71.3),    // Lago Enriquillo
    (33.8, 34.6, 7.3, 8.9),        // Chott Melrhir
];

pub fn below_sea_ok(lat: f64, lon: f64) -> bool {
    DEPRESSIONS.iter().any(|d| lat >= d.0 && lat <= d.1 && lon >= d.2 && lon <= d.3)
}

/// Decode a Terrarium PNG to metres, repairing voids and lone spikes.
pub fn decode_terrarium(bytes: &[u8], z: u32, tx: f64, ty: f64) -> Result<Vec<f32>, String> {
    let mut dec = png::Decoder::new(std::io::Cursor::new(bytes));
    dec.set_transformations(png::Transformations::EXPAND | png::Transformations::STRIP_16);
    let mut rd = dec.read_info().map_err(|e| e.to_string())?;
    let mut buf = vec![0; rd.output_buffer_size().ok_or("size")?];
    let info = rd.next_frame(&mut buf).map_err(|e| e.to_string())?;
    if info.width as usize != TILE || info.height as usize != TILE {
        return Err(format!("unexpected tile size {}x{}", info.width, info.height));
    }
    let ch = info.color_type.samples();
    if ch < 3 {
        return Err("not an RGB tile".into());
    }
    let mut h: Vec<f32> = buf
        .chunks_exact(ch)
        .take(TILE * TILE)
        .map(|p| p[0] as f32 * 256.0 + p[1] as f32 + p[2] as f32 / 256.0 - 32768.0)
        .collect();
    let s = (1u64 << z) as f64;
    let (lat, lon) = geo::unmerc((tx + 0.5) / s, (ty + 0.5) / s);
    let px = geo::MERC_C * lat.to_radians().cos() / s / TILE as f64;
    clean(&mut h, px as f32, below_sea_ok(lat, lon));
    Ok(h)
}

fn clean(h: &mut [f32], px: f32, keep_negative: bool) {
    let bad = |v: f32| !(-11_500.0..=8_900.0).contains(&v);
    // Voids: grow valid neighbours inward.
    for _ in 0..TILE {
        let mut fixes = vec![];
        for i in 0..h.len() {
            if bad(h[i]) {
                let (mut s, mut n) = (0.0, 0.0);
                for j in neighbours(i) {
                    if !bad(h[j]) { s += h[j]; n += 1.0 }
                }
                if n > 0.0 { fixes.push((i, s / n)) }
            }
        }
        if fixes.is_empty() { break }
        for (i, v) in fixes { h[i] = v }
    }
    for v in h.iter_mut() {
        if bad(*v) || (*v < 0.0 && !keep_negative) { *v = 0.0 }
    }
    // Spikes: a pixel far above or far below every neighbour is an artefact, not a mountain.
    let lim = 60.0 + 2.5 * px;
    let mut fixes = vec![];
    for i in 0..h.len() {
        let (mut lo, mut hi, mut s, mut n) = (f32::MAX, f32::MIN, 0.0, 0.0);
        for j in neighbours(i) {
            lo = lo.min(h[j]); hi = hi.max(h[j]); s += h[j]; n += 1.0;
        }
        if h[i] > hi + lim || h[i] < lo - lim { fixes.push((i, s / n)) }
    }
    for (i, v) in fixes { h[i] = v }
}

fn neighbours(i: usize) -> impl Iterator<Item = usize> {
    let (x, y) = ((i % TILE) as i32, (i / TILE) as i32);
    (-1..=1).flat_map(move |dy| (-1..=1).map(move |dx| (x + dx, y + dy, dx, dy))).filter_map(|(a, b, dx, dy)| {
        ((dx, dy) != (0, 0) && (0..TILE as i32).contains(&a) && (0..TILE as i32).contains(&b))
            .then(|| b as usize * TILE + a as usize)
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn spikes_and_voids_removed() {
        let mut h = vec![500.0; TILE * TILE];
        h[1000] = -32768.0;
        h[5000] = 4000.0;
        h[9000] = -20.0;
        clean(&mut h, 15.0, false);
        assert!(h.iter().all(|v| (*v - 500.0).abs() < 1.0));
    }
    #[test]
    fn continuous_across_tiles() {
        // A plane tilted in x must interpolate exactly across the tile boundary.
        let mut d = Dem::new(-37.755, 145.697, 13);
        for slot in 0..TILES * TILES {
            let tx = slot % TILES * TILE;
            let t: Vec<f32> = (0..TILE * TILE).map(|i| (tx + i % TILE) as f32).collect();
            d.put(0, slot, &t);
            assert_eq!(d.tile(0, slot), t);
        }
        let l = &d.levels[0];
        let y = 700.0;
        for i in 0..40 {
            let x = 508.0 + i as f64 * 0.2;
            assert!((l.bilinear(x, y) as f64 - x).abs() < 1e-3);
        }
    }
}
