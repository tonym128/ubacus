//! Minimal MP4 muxer for a single constant-rate video track fed by WebCodecs (H.264 or VP9).
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Mp4 { w: u16, h: u16, fps: u32, mdat: Vec<u8>, sizes: Vec<u32>, keys: Vec<u32>, config: Vec<u8>, avc: bool }

fn bx(t: &[u8; 4], body: &[&[u8]]) -> Vec<u8> {
    let n: usize = 8 + body.iter().map(|b| b.len()).sum::<usize>();
    let mut o = (n as u32).to_be_bytes().to_vec();
    o.extend_from_slice(t);
    for b in body { o.extend_from_slice(b) }
    o
}
fn u32s(v: &[u32]) -> Vec<u8> { v.iter().flat_map(|x| x.to_be_bytes()).collect() }

#[wasm_bindgen]
impl Mp4 {
    /// `config` is the avcC record for H.264; leave it empty for VP9.
    #[wasm_bindgen(constructor)]
    pub fn new(w: u16, h: u16, fps: u32, avc: bool) -> Mp4 { Mp4 { w, h, fps, mdat: vec![], sizes: vec![], keys: vec![], config: vec![], avc } }
    pub fn config(&mut self, c: &[u8]) { self.config = c.to_vec() }
    pub fn frame(&mut self, data: &[u8], key: bool) {
        self.mdat.extend_from_slice(data);
        self.sizes.push(data.len() as u32);
        if key { self.keys.push(self.sizes.len() as u32) }
    }
    pub fn finish(&self) -> Vec<u8> {
        let n = self.sizes.len() as u32;
        let (scale, step) = (self.fps * 512, 512);
        let dur = n * step;
        let matrix = u32s(&[0x10000, 0, 0, 0, 0x10000, 0, 0, 0, 0x40000000]);
        let ftyp = bx(b"ftyp", &[b"isom", &[0, 0, 2, 0], b"isomiso2mp41"]);
        let mvhd = bx(b"mvhd", &[&u32s(&[0, 0, 0, scale, dur, 0x10000]), &[1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0], &matrix, &[0; 24], &u32s(&[2])]);
        // Full volume is 0x0100; the two bytes after it are reserved.
        let tkhd = bx(b"tkhd", &[&u32s(&[7, 0, 0, 1, 0, dur, 0, 0, 0, 0]), &matrix, &u32s(&[(self.w as u32) << 16, (self.h as u32) << 16])]);
        let mdhd = bx(b"mdhd", &[&u32s(&[0, 0, 0, scale, dur, 0x55C40000])]);
        let hdlr = bx(b"hdlr", &[&u32s(&[0, 0]), b"vide", &[0; 12], b"Ubacus\0"]);
        let (wb, hb) = (self.w.to_be_bytes(), self.h.to_be_bytes());
        let codec = if self.avc { bx(b"avcC", &[&self.config]) } else { bx(b"vpcC", &[&[1, 0, 0, 0, 0, 40, 0x82, 1, 1, 1, 0, 0]]) };
        let mut name = [0u8; 32];
        name[..7].copy_from_slice(b"\x06Ubacus");
        let entry = bx(if self.avc { b"avc1" } else { b"vp09" }, &[&[0, 0, 0, 0, 0, 0, 0, 1], &[0; 16], &wb, &hb, &[0, 0x48, 0, 0, 0, 0x48, 0, 0, 0, 0, 0, 0, 0, 1], &name, &[0, 24, 0xFF, 0xFF], &codec]);
        let stsd = bx(b"stsd", &[&u32s(&[0, 1]), &entry]);
        let stts = bx(b"stts", &[&u32s(&[0, 1, n, step])]);
        let mut k = vec![0, self.keys.len() as u32];
        k.extend(&self.keys);
        let stss = bx(b"stss", &[&u32s(&k)]);
        let stsc = bx(b"stsc", &[&u32s(&[0, 1, 1, n, 1])]);
        let mut s = vec![0, 0, n];
        s.extend(&self.sizes);
        let stsz = bx(b"stsz", &[&u32s(&s)]);
        let moov = |off: u32| {
            let stco = bx(b"stco", &[&u32s(&[0, 1, off])]);
            let stbl = bx(b"stbl", &[&stsd, &stts, &stss, &stsc, &stsz, &stco]);
            let dref = bx(b"dref", &[&u32s(&[0, 1]), &bx(b"url ", &[&u32s(&[1])])]);
            let minf = bx(b"minf", &[&bx(b"vmhd", &[&u32s(&[1, 0, 0])]), &bx(b"dinf", &[&dref]), &stbl]);
            let mdia = bx(b"mdia", &[&mdhd, &hdlr, &minf]);
            bx(b"moov", &[&mvhd, &bx(b"trak", &[&tkhd, &mdia])])
        };
        let off = ftyp.len() + moov(0).len() + 8;
        let mut o = Vec::with_capacity(off + self.mdat.len());
        o.extend(&ftyp);
        o.extend(moov(off as u32));
        o.extend(((self.mdat.len() + 8) as u32).to_be_bytes());
        o.extend_from_slice(b"mdat");
        o.extend_from_slice(&self.mdat);
        o
    }
}
