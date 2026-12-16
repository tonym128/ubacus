//! A small PDF writer: Helvetica text, filled boxes, lines, and JPEG or raw images. A4 portrait, millimetres, origin top-left.
use std::fmt::Write;
use wasm_bindgen::prelude::*;

const K: f64 = 72.0 / 25.4;
const H: f64 = 297.0;
// Advance widths for ASCII 32..=126, thousandths of an em.
const REG: [u16; 95] = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
const BOLD: [u16; 95] = [278,333,474,556,556,889,722,238,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,333,333,584,584,584,611,975,722,722,722,722,667,611,778,722,278,556,722,611,833,722,778,667,778,722,667,611,722,667,944,667,667,611,333,278,333,584,556,333,556,611,556,611,556,333,611,611,278,278,556,278,889,611,611,611,611,389,556,333,611,556,778,556,556,500,389,280,389,584];

#[wasm_bindgen]
pub struct Pdf { pages: Vec<String>, objs: Vec<Vec<u8>>, imgs: usize }

fn rgb(c: u32) -> String {
    let f = |s: u32| (c >> s & 255) as f64 / 255.0;
    format!("{:.3} {:.3} {:.3}", f(16), f(8), f(0))
}

#[wasm_bindgen]
impl Pdf {
    #[wasm_bindgen(constructor)]
    #[allow(clippy::new_without_default)]
    pub fn new() -> Pdf { Pdf { pages: vec![], objs: vec![], imgs: 0 } }
    pub fn page(&mut self) { self.pages.push(String::new()) }
    fn out(&mut self) -> &mut String {
        if self.pages.is_empty() { self.page() }
        self.pages.last_mut().unwrap()
    }
    pub fn width(&self, s: &str, size: f64, bold: bool) -> f64 {
        let t = if bold { &BOLD } else { &REG };
        s.chars().map(|c| if (' '..='~').contains(&c) { t[c as usize - 32] } else { 556 } as f64).sum::<f64>() / 1000.0 * size / K
    }
    /// `align`: 0 left, 1 centre, 2 right. `size` in points.
    #[allow(clippy::too_many_arguments)]
    pub fn text(&mut self, x: f64, y: f64, s: &str, size: f64, bold: bool, color: u32, align: u8) {
        let x = x - self.width(s, size, bold) * align as f64 / 2.0;
        let mut e = String::new();
        for c in s.chars() {
            let b = match c { '–' => 150, '—' => 151, '’' => 146, '·' => 183, '°' => 176, '²' => 178, c if (c as u32) < 256 => c as u32, _ => 63 };
            match b { 40 | 41 | 92 => { let _ = write!(e, "\\{}", b as u8 as char); } 32..=126 => e.push(b as u8 as char), _ => { let _ = write!(e, "\\{b:03o}"); } }
        }
        let _ = writeln!(self.out(), "BT /F{} {size} Tf {} rg {:.2} {:.2} Td ({e}) Tj ET", bold as u8 + 1, rgb(color), x * K, (H - y) * K);
    }
    pub fn rect(&mut self, x: f64, y: f64, w: f64, h: f64, color: u32) {
        let _ = writeln!(self.out(), "{} rg {:.2} {:.2} {:.2} {:.2} re f", rgb(color), x * K, (H - y - h) * K, w * K, h * K);
    }
    #[allow(clippy::too_many_arguments)]
    pub fn jpeg(&mut self, data: &[u8], pw: u32, ph: u32, x: f64, y: f64, w: f64, h: f64) { self.image(data, "/DCTDecode", pw, ph, x, y, w, h) }
    /// Raw RGBA pixels (alpha ignored).
    #[allow(clippy::too_many_arguments)]
    pub fn rgba(&mut self, data: &[u8], pw: u32, ph: u32, x: f64, y: f64, w: f64, h: f64) {
        let raw: Vec<u8> = data.chunks_exact(4).flat_map(|p| [p[0], p[1], p[2]]).collect();
        // Runs dominate the daylight chart, so run-length coding does nearly as well as deflate.
        self.image(&run_length(&raw), "/RunLengthDecode", pw, ph, x, y, w, h)
    }
    #[allow(clippy::too_many_arguments)]
    fn image(&mut self, data: &[u8], filter: &str, pw: u32, ph: u32, x: f64, y: f64, w: f64, h: f64) {
        let mut o = format!("<</Type/XObject/Subtype/Image/Width {pw}/Height {ph}/ColorSpace/DeviceRGB/BitsPerComponent 8/Filter{filter}/Length {}>>stream\n", data.len()).into_bytes();
        o.extend_from_slice(data);
        o.extend_from_slice(b"\nendstream");
        self.objs.push(o);
        self.imgs += 1;
        let n = self.imgs;
        let _ = writeln!(self.out(), "q {:.2} 0 0 {:.2} {:.2} {:.2} cm /I{n} Do Q", w * K, h * K, x * K, (H - y - h) * K);
    }
    pub fn finish(&self) -> Vec<u8> {
        // 1 catalog, 2 pages, 3-4 fonts, 5.. images, then page + content pairs
        let first = 5 + self.objs.len();
        let mut objs: Vec<Vec<u8>> = vec![b"<</Type/Catalog/Pages 2 0 R>>".to_vec()];
        let kids: String = (0..self.pages.len()).map(|i| format!("{} 0 R ", first + i * 2)).collect();
        objs.push(format!("<</Type/Pages/Count {}/Kids[{kids}]>>", self.pages.len()).into_bytes());
        for f in ["Helvetica", "Helvetica-Bold"] { objs.push(format!("<</Type/Font/Subtype/Type1/BaseFont/{f}/Encoding/WinAnsiEncoding>>").into_bytes()) }
        objs.extend(self.objs.iter().cloned());
        let xo: String = (0..self.imgs).map(|i| format!("/I{} {} 0 R", i + 1, 5 + i)).collect();
        for (i, p) in self.pages.iter().enumerate() {
            objs.push(format!("<</Type/Page/Parent 2 0 R/MediaBox[0 0 595.28 841.89]/Resources<</Font<</F1 3 0 R/F2 4 0 R>>/XObject<<{xo}>>>>/Contents {} 0 R>>", first + i * 2 + 1).into_bytes());
            objs.push(format!("<</Length {}>>stream\n{p}\nendstream", p.len()).into_bytes());
        }
        let mut o = b"%PDF-1.4\n%\xE2\xE3\xCF\xD3\n".to_vec();
        let mut at = vec![];
        for (i, b) in objs.iter().enumerate() {
            at.push(o.len());
            o.extend(format!("{} 0 obj\n", i + 1).bytes());
            o.extend_from_slice(b);
            o.extend_from_slice(b"\nendobj\n");
        }
        let x = o.len();
        o.extend(format!("xref\n0 {}\n0000000000 65535 f \n", objs.len() + 1).bytes());
        for a in at { o.extend(format!("{a:010} 00000 n \n").bytes()) }
        o.extend(format!("trailer<</Size {}/Root 1 0 R>>\nstartxref\n{x}\n%%EOF\n", objs.len() + 1).bytes());
        o
    }
}

fn run_length(d: &[u8]) -> Vec<u8> {
    let mut o = Vec::with_capacity(d.len() / 4);
    let mut i = 0;
    while i < d.len() {
        let mut r = 1;
        while i + r < d.len() && r < 128 && d[i + r] == d[i] { r += 1 }
        if r > 1 { o.extend([(257 - r) as u8, d[i]]); i += r; continue }
        let s = i;
        while i < d.len() && i - s < 128 && !(i + 1 < d.len() && d[i + 1] == d[i]) { i += 1 }
        o.push((i - s - 1) as u8);
        o.extend_from_slice(&d[s..i]);
    }
    o.push(128);
    o
}

#[cfg(test)]
mod tests {
    #[test]
    fn run_length_round_trips() {
        let d: Vec<u8> = (0..3000u32).map(|i| if i % 700 < 400 { 7 } else { (i * i % 251) as u8 }).collect();
        let e = super::run_length(&d);
        let (mut o, mut i) = (vec![], 0);
        loop {
            let l = e[i] as usize;
            i += 1;
            if l == 128 { break }
            if l < 128 { o.extend_from_slice(&e[i..i + l + 1]); i += l + 1 } else { o.extend(std::iter::repeat_n(e[i], 257 - l)); i += 1 }
        }
        assert_eq!(o, d);
    }
}
