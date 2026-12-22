//! Picking the sunniest places out of the finished sun map.

/// What counts as a good spot. Lengths are in metres, positions are metres from the grid's north-west corner.
pub struct Want {
    pub cell: f64,
    pub pin: [f64; 2],
    /// Steepest allowed rise or fall to any neighbouring cell, in degrees.
    pub slope: f64,
    pub dist: f64,
    /// Only look this far east, west, north and south of `mid`.
    pub mid: [f64; 2],
    pub reach: f64,
    /// Least distance between two spots.
    pub gap: f64,
    pub count: usize,
}

/// Still water comes as one dead level sheet; real ground, even a valley floor, does not stay this level over this area.
const LEVEL: f32 = 0.01;
const SHEET_M2: f64 = 20_000.0;

fn water(height: &[f32], n: usize, cell: f64) -> Vec<bool> {
    let least = (SHEET_M2 / (cell * cell)).ceil().max(9.0) as usize;
    let (mut seen, mut wet, mut sheet) = (vec![false; n * n], vec![false; n * n], vec![]);
    for s in 0..n * n {
        if seen[s] { continue }
        seen[s] = true;
        sheet.clear();
        sheet.push(s);
        let mut k = 0;
        while k < sheet.len() {
            let i = sheet[k];
            let (x, y) = (i % n, i / n);
            let mut go = |ok: bool, j: usize| if ok && !seen[j] && (height[j] - height[i]).abs() <= LEVEL { seen[j] = true; sheet.push(j) };
            go(x > 0, i.wrapping_sub(1));
            go(x + 1 < n, i + 1);
            go(y > 0, i.wrapping_sub(n));
            go(y + 1 < n, i + n);
            k += 1;
        }
        if sheet.len() >= least { for &i in &sheet { wet[i] = true } }
    }
    wet
}

/// Cells with the most sun, best first. Hours are compared to a tenth, and the nearer of two equals wins.
pub fn sunniest(hours: &[f32], height: &[f32], n: usize, w: &Want) -> Vec<usize> {
    let at = |i: usize| [((i % n) as f64 + 0.5) * w.cell, ((i / n) as f64 + 0.5) * w.cell];
    let far = |a: [f64; 2], b: [f64; 2]| ((a[0] - b[0]).powi(2) + (a[1] - b[1]).powi(2)).sqrt();
    let (wet, rise) = (water(height, n, w.cell), w.slope.to_radians().tan() * w.cell);
    let rise = [0.0, rise, rise * std::f64::consts::SQRT_2];
    let mut left: Vec<(i32, f64, usize)> = vec![];
    for y in 1..n - 1 {
        for x in 1..n - 1 {
            let i = y * n + x;
            let (h, p) = ((hours[i] * 10.0).round() as i32, at(i));
            let d = far(p, w.pin);
            if h < 1 || d > w.dist || (p[0] - w.mid[0]).abs().max((p[1] - w.mid[1]).abs()) >= w.reach { continue }
            // A cell touching water is as likely to be in it, so it goes too.
            let ok = (y - 1..=y + 1).all(|b| (x - 1..=x + 1).all(|a| {
                let j = b * n + a;
                !wet[j] && (height[j] - height[i]).abs() as f64 <= rise[(a != x) as usize + (b != y) as usize]
            }));
            if ok { left.push((h, d, i)) }
        }
    }
    let mut out = vec![];
    while out.len() < w.count {
        let Some(&(_, _, i)) = left.iter().max_by(|a, b| a.0.cmp(&b.0).then(b.1.total_cmp(&a.1))) else { break };
        out.push(i);
        left.retain(|c| far(at(c.2), at(i)) >= w.gap);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    const N: usize = 60;
    fn want() -> Want { Want { cell: 30.0, pin: [900.0, 900.0], slope: 90.0, dist: 1e9, mid: [900.0, 900.0], reach: 1e9, gap: 300.0, count: 5 } }
    /// Gently uneven ground, so none of it passes for water.
    fn ground() -> Vec<f32> { (0..N * N).map(|i| 500.0 + ((i % N * 7 + i / N * 3) % 5) as f32 * 0.5).collect() }
    fn cell(x: usize, y: usize) -> usize { y * N + x }

    #[test]
    fn best_first_and_well_apart() {
        let mut h = vec![5.0; N * N];
        for x in 10..20 { h[cell(x, 10)] = 9.0 + x as f32 * 0.1 } // one ridge, all of it sunny
        h[cell(50, 50)] = 8.0;
        let s = sunniest(&h, &ground(), N, &want());
        assert_eq!((s.len(), s[0], s[1]), (5, cell(19, 10), cell(50, 50)));
        for (k, a) in s.iter().enumerate() { for b in &s[..k] {
            assert!(((a % N) as f64 - (b % N) as f64).hypot((a / N) as f64 - (b / N) as f64) * 30.0 >= 300.0);
        } }
    }
    #[test]
    fn equal_hours_go_to_the_nearest() {
        let mut h = vec![0.0; N * N];
        h[cell(5, 5)] = 8.04;
        h[cell(35, 30)] = 7.96;
        assert_eq!(sunniest(&h, &ground(), N, &want()), [cell(35, 30), cell(5, 5)]);
    }
    #[test]
    fn distance_reach_and_darkness() {
        let mut h = vec![0.0; N * N];
        h[cell(3, 30)] = 9.0;
        h[cell(32, 30)] = 6.0;
        assert_eq!(sunniest(&h, &ground(), N, &Want { dist: 500.0, ..want() }), [cell(32, 30)]);
        assert_eq!(sunniest(&h, &ground(), N, &Want { reach: 750.0, ..want() }), [cell(32, 30)]);
        assert!(sunniest(&vec![0.0; N * N], &ground(), N, &want()).is_empty());
    }
    #[test]
    fn steep_ground_and_knife_edges_are_filtered() {
        let (mut h, mut g) = (vec![3.0; N * N], ground());
        // A crest: level along the top, 45 degrees down both sides.
        for y in 0..N { for x in 0..30 { g[cell(x, y)] -= (x as f32 - 15.0).abs() * 30.0 } h[cell(15, y)] = 10.0 }
        assert_eq!(sunniest(&h, &g, N, &want())[0] % N, 15);
        assert!(sunniest(&h, &g, N, &Want { slope: 20.0, ..want() }).iter().all(|i| i % N > 29));
    }
    #[test]
    fn lakes_do_not_win_but_small_flats_may() {
        let (mut h, mut g) = (vec![3.0; N * N], ground());
        for y in 5..25 { for x in 5..25 { h[cell(x, y)] = 10.0; g[cell(x, y)] = 480.0 } }
        for y in 40..43 { for x in 40..43 { h[cell(x, y)] = 9.0; g[cell(x, y)] = 510.0 } }
        let s = sunniest(&h, &g, N, &want());
        assert!((40..43).contains(&(s[0] % N)) && (40..43).contains(&(s[0] / N)));
        assert!(s.iter().all(|i| h[*i] < 10.0));
    }
}
