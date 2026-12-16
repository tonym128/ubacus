//! WebGL2 renderer. Everything here is driven by the engine; nothing is drawn unless something changed.
use crate::{atmos, cam::{self, Camera, M4}, dem::{self, Dem, LEVELS, N, TILE, TILES}, geo, sun};
use std::{cell::RefCell, collections::HashMap};
use wasm_bindgen::{JsCast, JsValue};
use web_sys::{HtmlCanvasElement, ImageBitmap, WebGl2RenderingContext as Gl, *};

const COMMON: &str = include_str!("shaders/common.glsl");
const SKY: &str = include_str!("shaders/sky.glsl");
const CLOUDS: &str = include_str!("shaders/clouds_common.glsl");
const QUAD: &str = include_str!("shaders/fs_quad.vert");
pub const IMG: usize = 5;
const GRID: usize = 32;
const NOISE: usize = 64;

pub struct Prog { p: WebGlProgram, u: RefCell<HashMap<&'static str, Option<WebGlUniformLocation>>> }

fn program(gl: &Gl, head: &str, vs: &str, fs: &[&str]) -> Result<Prog, String> {
    let sh = |ty, src: String| -> Result<WebGlShader, String> {
        let s = gl.create_shader(ty).ok_or("context lost")?;
        gl.shader_source(&s, &src);
        gl.compile_shader(&s);
        if !gl.get_shader_parameter(&s, Gl::COMPILE_STATUS).as_bool().unwrap_or(false) {
            return Err(gl.get_shader_info_log(&s).unwrap_or_default());
        }
        Ok(s)
    };
    let p = gl.create_program().ok_or("context lost")?;
    gl.attach_shader(&p, &sh(Gl::VERTEX_SHADER, format!("{head}{COMMON}{vs}"))?);
    gl.attach_shader(&p, &sh(Gl::FRAGMENT_SHADER, format!("{head}{COMMON}{}", fs.concat()))?);
    gl.link_program(&p);
    if !gl.get_program_parameter(&p, Gl::LINK_STATUS).as_bool().unwrap_or(false) {
        return Err(gl.get_program_info_log(&p).unwrap_or_default());
    }
    Ok(Prog { p, u: Default::default() })
}

struct Target { tex: WebGlTexture, fb: WebGlFramebuffer, n: i32 }

/// Render targets for one resolution of the shadow solver.
struct Chain { s: Vec<[Target; 2]>, vis: Vec<Target> }

struct View { w: i32, h: i32, samples: i32, ms: WebGlFramebuffer, rb: [WebGlRenderbuffer; 2], fb: WebGlFramebuffer, col: WebGlTexture, dep: WebGlTexture, cfb: WebGlFramebuffer, cl: WebGlTexture, cw: i32, ch: i32 }

#[derive(Clone, Copy, PartialEq)]
pub struct Light { pub dir: [f64; 3], pub up: f64, pub lo: f64, pub moon: [f64; 3], pub moon_lit: f64 }

pub struct Look { pub exposure: f32, pub sun: [f32; 3], pub amb: [f32; 3], pub night: f32, pub moon: [f32; 3] }

pub struct Opts { pub clouds: bool, pub cover: f32, pub cloud_base: f32, pub time: f32, pub contours: f32, pub heat: f32, pub heat_max: f32, pub heat_share: f32, pub gain: f32, pub snow: f32 }

pub struct Renderer {
    gl: Gl,
    pub canvas: HtmlCanvasElement,
    p_terrain: Prog, p_sky: Prog, p_lut: Prog, p_nrm: Prog, p_init: Prog, p_step: Prog, p_res: Prog, p_cloud: Prog, p_final: Prog, p_line: Prog, p_sprite: Prog,
    vao_terrain: WebGlVertexArrayObject, vao_line: WebGlVertexArrayObject, vao_sprite: WebGlVertexArrayObject, vao_none: WebGlVertexArrayObject,
    b_nodes: WebGlBuffer, b_line: WebGlBuffer, b_sprite: WebGlBuffer,
    index_count: i32,
    heights: WebGlTexture, normals: WebGlTexture, nrm_fb: WebGlFramebuffer,
    imgs: Vec<WebGlTexture>,
    img_fb: WebGlFramebuffer,
    img_dirty: [bool; IMG],
    sky: Target,
    noise: WebGlTexture,
    hi: Chain, lo: Chain, use_lo: bool,
    heat: Vec<Target>,
    view: Option<View>,
    pub lvl: [f32; 12],
    pub img_rect: [[f32; 4]; IMG],
    pub look: Look,
    pub quality: u32,
    nodes: Vec<f32>,
    pub n_nodes: usize,
}

type R<T> = Result<T, String>;

impl Renderer {
    pub fn new(canvas: HtmlCanvasElement, quality: u32) -> R<Self> {
        let at = WebGlContextAttributes::new();
        at.set_antialias(false);
        at.set_alpha(false);
        at.set_depth(false);
        at.set_preserve_drawing_buffer(true);
        at.set_power_preference(WebGlPowerPreference::HighPerformance);
        let gl: Gl = canvas.get_context_with_context_options("webgl2", &at).ok().flatten().ok_or("WebGL2 is not available in this browser")?.unchecked_into();
        let ext = |n: &str| gl.get_extension(n).ok().flatten().is_some();
        if !ext("EXT_color_buffer_float") {
            return Err("This graphics driver cannot render to floating-point textures".into());
        }
        let linear = ext("OES_texture_float_linear");
        let head = format!("#version 300 es\n{}", if linear { "#define FLOAT_LINEAR\n" } else { "" });
        let pr = |vs: &str, fs: &[&str]| program(&gl, &head, vs, fs);
        let p_terrain = pr(include_str!("shaders/terrain.vert"), &[SKY, CLOUDS, include_str!("shaders/terrain.frag")])?;
        let p_sky = pr(QUAD, &[SKY, include_str!("shaders/sky.frag")])?;
        let p_lut = pr(QUAD, &[include_str!("shaders/skylut.frag")])?;
        let p_nrm = pr(QUAD, &[include_str!("shaders/normals.frag")])?;
        let p_init = pr(QUAD, &[include_str!("shaders/shadow_init.frag")])?;
        let p_step = pr(QUAD, &[include_str!("shaders/shadow_step.frag")])?;
        let p_res = pr(QUAD, &[include_str!("shaders/shadow_resolve.frag")])?;
        let p_cloud = pr(QUAD, &[SKY, CLOUDS, include_str!("shaders/clouds.frag")])?;
        let p_final = pr(QUAD, &[include_str!("shaders/final.frag")])?;
        let p_line = pr(include_str!("shaders/line.vert"), &[include_str!("shaders/line.frag")])?;
        let p_sprite = pr(include_str!("shaders/sprite.vert"), &[include_str!("shaders/sprite.frag")])?;

        let tex = || gl.create_texture().ok_or("context lost".to_string());
        let buf = || gl.create_buffer().ok_or("context lost".to_string());
        let vao = || gl.create_vertex_array().ok_or("context lost".to_string());
        let fbo = || gl.create_framebuffer().ok_or("context lost".to_string());
        let wrap = |t: u32, f: u32, m: u32| {
            gl.tex_parameteri(t, Gl::TEXTURE_MAG_FILTER, f as i32);
            gl.tex_parameteri(t, Gl::TEXTURE_MIN_FILTER, m as i32);
            gl.tex_parameteri(t, Gl::TEXTURE_WRAP_S, Gl::CLAMP_TO_EDGE as i32);
            gl.tex_parameteri(t, Gl::TEXTURE_WRAP_T, Gl::CLAMP_TO_EDGE as i32);
        };
        let n = N as i32;
        let flt = if linear { Gl::LINEAR } else { Gl::NEAREST };

        let heights = tex()?;
        gl.bind_texture(Gl::TEXTURE_2D_ARRAY, Some(&heights));
        gl.tex_storage_3d(Gl::TEXTURE_2D_ARRAY, 1, Gl::R32F, n, n, LEVELS as i32);
        wrap(Gl::TEXTURE_2D_ARRAY, flt, flt);
        let normals = tex()?;
        gl.bind_texture(Gl::TEXTURE_2D_ARRAY, Some(&normals));
        gl.tex_storage_3d(Gl::TEXTURE_2D_ARRAY, 9, Gl::RGBA8, n, n, LEVELS as i32);
        wrap(Gl::TEXTURE_2D_ARRAY, Gl::LINEAR, Gl::LINEAR_MIPMAP_LINEAR);

        let aniso = gl.get_extension("EXT_texture_filter_anisotropic").ok().flatten().is_some();
        let mut imgs = vec![];
        for _ in 0..IMG {
            let t = tex()?;
            gl.bind_texture(Gl::TEXTURE_2D, Some(&t));
            gl.tex_storage_2d(Gl::TEXTURE_2D, 9, Gl::SRGB8_ALPHA8, n, n);
            wrap(Gl::TEXTURE_2D, Gl::LINEAR, Gl::LINEAR_MIPMAP_LINEAR);
            if aniso { gl.tex_parameterf(Gl::TEXTURE_2D, 0x84FE, if quality > 1 { 8.0 } else { 4.0 }) }
            imgs.push(t);
        }
        let target = |w: i32, h: i32, fmt: u32, f: u32| -> R<Target> {
            let t = tex()?;
            gl.bind_texture(Gl::TEXTURE_2D, Some(&t));
            gl.tex_storage_2d(Gl::TEXTURE_2D, 1, fmt, w, h);
            wrap(Gl::TEXTURE_2D, f, f);
            let fb = fbo()?;
            gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&fb));
            gl.framebuffer_texture_2d(Gl::FRAMEBUFFER, Gl::COLOR_ATTACHMENT0, Gl::TEXTURE_2D, Some(&t), 0);
            gl.clear_color(0.0, 0.0, 0.0, 0.0);
            gl.clear(Gl::COLOR_BUFFER_BIT);
            Ok(Target { tex: t, fb, n: w })
        };
        let chain = |sizes: [i32; 3]| -> R<Chain> {
            let mut c = Chain { s: vec![], vis: vec![] };
            for s in sizes {
                c.s.push([target(s, s, Gl::RG32F, flt)?, target(s, s, Gl::RG32F, flt)?]);
                c.vis.push(target(s, s, Gl::R8, Gl::LINEAR)?);
            }
            Ok(c)
        };
        let hi = chain(if quality == 0 { [768, 384, 384] } else { [1536, 768, 768] })?;
        let lo = chain([768, 384, 384])?;
        let heat = vec![target(768, 768, Gl::RGBA16F, Gl::LINEAR)?, target(384, 384, Gl::RGBA16F, Gl::LINEAR)?];
        let sky = target(256, 192, Gl::RGBA16F, Gl::LINEAR)?;

        let noise = tex()?;
        gl.bind_texture(Gl::TEXTURE_3D, Some(&noise));
        let sz = NOISE as i32;
        gl.tex_storage_3d(Gl::TEXTURE_3D, 4, Gl::RG8, sz, sz, sz);
        gl.pixel_storei(Gl::UNPACK_ALIGNMENT, 1);
        gl.tex_sub_image_3d_with_opt_u8_array(Gl::TEXTURE_3D, 0, 0, 0, 0, sz, sz, sz, Gl::RG, Gl::UNSIGNED_BYTE, Some(&cloud_noise())).map_err(err)?;
        gl.generate_mipmap(Gl::TEXTURE_3D);
        gl.tex_parameteri(Gl::TEXTURE_3D, Gl::TEXTURE_MIN_FILTER, Gl::LINEAR_MIPMAP_LINEAR as i32);

        // Terrain patch: one 32x32 grid, instanced.
        let vao_terrain = vao()?;
        gl.bind_vertex_array(Some(&vao_terrain));
        let g = GRID as u16 + 1;
        let verts: Vec<f32> = (0..g).flat_map(|y| (0..g).flat_map(move |x| [x as f32, y as f32])).collect();
        let mut idx: Vec<u16> = vec![];
        for y in 0..g - 1 { for x in 0..g - 1 {
            let a = y * g + x;
            idx.extend([a, a + g, a + 1, a + 1, a + g, a + g + 1]);
        } }
        gl.bind_buffer(Gl::ARRAY_BUFFER, Some(&buf()?));
        gl.buffer_data_with_u8_array(Gl::ARRAY_BUFFER, bytes(&verts), Gl::STATIC_DRAW);
        gl.enable_vertex_attrib_array(0);
        gl.vertex_attrib_pointer_with_i32(0, 2, Gl::FLOAT, false, 0, 0);
        gl.bind_buffer(Gl::ELEMENT_ARRAY_BUFFER, Some(&buf()?));
        let ib: Vec<u8> = idx.iter().flat_map(|i| i.to_le_bytes()).collect();
        gl.buffer_data_with_u8_array(Gl::ELEMENT_ARRAY_BUFFER, &ib, Gl::STATIC_DRAW);
        let inst = |b: &WebGlBuffer, stride: i32, at: &[(u32, i32, i32)]| {
            gl.bind_buffer(Gl::ARRAY_BUFFER, Some(b));
            for &(l, n, o) in at {
                gl.enable_vertex_attrib_array(l);
                gl.vertex_attrib_pointer_with_i32(l, n, Gl::FLOAT, false, stride * 4, o * 4);
                gl.vertex_attrib_divisor(l, 1);
            }
        };
        let b_nodes = buf()?;
        inst(&b_nodes, 4, &[(1, 4, 0)]);
        let (vao_line, b_line) = (vao()?, buf()?);
        gl.bind_vertex_array(Some(&vao_line));
        inst(&b_line, 12, &[(0, 3, 0), (1, 3, 3), (2, 4, 6), (3, 2, 10)]);
        let (vao_sprite, b_sprite) = (vao()?, buf()?);
        gl.bind_vertex_array(Some(&vao_sprite));
        inst(&b_sprite, 9, &[(0, 4, 0), (1, 4, 4), (2, 1, 8)]);
        let vao_none = vao()?;
        gl.bind_vertex_array(Some(&vao_none));
        let (nrm_fb, img_fb) = (fbo()?, fbo()?);

        Ok(Renderer { canvas, p_terrain, p_sky, p_lut, p_nrm, p_init, p_step, p_res, p_cloud, p_final, p_line, p_sprite, vao_terrain, vao_line, vao_sprite, vao_none,
            b_nodes, b_line, b_sprite, index_count: idx.len() as i32, heights, normals, nrm_fb, imgs, img_fb, img_dirty: [false; IMG], sky, noise, hi, lo, use_lo: false, heat,
            view: None, lvl: [0.0; 12], img_rect: [[0.0; 4]; IMG],
            look: Look { exposure: 1.0, sun: [1.0; 3], amb: [0.3; 3], night: 0.0, moon: [0.0; 3] }, quality, nodes: vec![], n_nodes: 0, gl })
    }

    pub fn lost(&self) -> bool { self.gl.is_context_lost() }

    // --- uniforms -------------------------------------------------------------------------------------------
    fn loc(&self, p: &Prog, n: &'static str) -> Option<WebGlUniformLocation> {
        p.u.borrow_mut().entry(n).or_insert_with(|| self.gl.get_uniform_location(&p.p, n)).clone()
    }
    fn f1(&self, p: &Prog, n: &'static str, a: f32) { self.gl.uniform1f(self.loc(p, n).as_ref(), a) }
    fn i1(&self, p: &Prog, n: &'static str, a: i32) { self.gl.uniform1i(self.loc(p, n).as_ref(), a) }
    fn v(&self, p: &Prog, n: &'static str, a: &[f32]) {
        let l = self.loc(p, n);
        match a.len() { 2 => self.gl.uniform2fv_with_f32_array(l.as_ref(), a), 3 => self.gl.uniform3fv_with_f32_array(l.as_ref(), a), _ => self.gl.uniform4fv_with_f32_array(l.as_ref(), a) }
    }
    fn m(&self, p: &Prog, n: &'static str, a: &M4) { self.gl.uniform_matrix4fv_with_f32_array(self.loc(p, n).as_ref(), false, a) }
    fn bind(&self, p: &Prog, n: &'static str, unit: u32, target: u32, t: &WebGlTexture) {
        self.gl.active_texture(Gl::TEXTURE0 + unit);
        self.gl.bind_texture(target, Some(t));
        self.i1(p, n, unit as i32);
    }
    fn begin(&self, p: &Prog) {
        self.gl.use_program(Some(&p.p));
        self.bind(p, "uH", 0, Gl::TEXTURE_2D_ARRAY, &self.heights);
        self.v(p, "uLvl", &self.lvl);
        self.f1(p, "uCurv", geo::CURV as f32);
    }
    fn quad(&self, fb: Option<&WebGlFramebuffer>, x: i32, y: i32, w: i32, h: i32) {
        self.gl.bind_framebuffer(Gl::FRAMEBUFFER, fb);
        self.gl.viewport(x, y, w, h);
        self.gl.bind_vertex_array(Some(&self.vao_none));
        self.gl.draw_arrays(Gl::TRIANGLES, 0, 3);
    }

    // --- data in --------------------------------------------------------------------------------------------
    pub fn set_levels(&mut self, d: &Dem) {
        for l in 0..LEVELS {
            let (x, z, s) = d.rect(l);
            self.lvl[l * 4..l * 4 + 4].copy_from_slice(&[x as f32, z as f32, s as f32, (s / N as f64) as f32]);
        }
    }
    pub fn put_heights(&self, l: usize, slot: usize, data: &[f32]) {
        let gl = &self.gl;
        gl.active_texture(Gl::TEXTURE0);
        gl.bind_texture(Gl::TEXTURE_2D_ARRAY, Some(&self.heights));
        let t = TILE as i32;
        let a = js_sys::Float32Array::from(data);
        let _ = gl.tex_sub_image_3d_with_opt_array_buffer_view(Gl::TEXTURE_2D_ARRAY, 0, (slot % TILES) as i32 * t, (slot / TILES) as i32 * t, l as i32, t, t, 1, Gl::RED, Gl::FLOAT, Some(&a));
    }
    pub fn put_image(&mut self, i: usize, slot: usize, bmp: &ImageBitmap) {
        let gl = &self.gl;
        gl.active_texture(Gl::TEXTURE0 + 7);
        gl.bind_texture(Gl::TEXTURE_2D, Some(&self.imgs[i]));
        let t = TILE as i32;
        let _ = gl.tex_sub_image_2d_with_u32_and_u32_and_image_bitmap(Gl::TEXTURE_2D, 0, (slot % TILES) as i32 * t, (slot / TILES) as i32 * t, Gl::RGBA, Gl::UNSIGNED_BYTE, bmp);
        self.img_dirty[i] = true;
    }
    pub fn clear_images(&mut self) {
        let gl = &self.gl;
        gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&self.img_fb));
        gl.clear_color(0.0, 0.0, 0.0, 0.0);
        for i in 0..IMG {
            gl.framebuffer_texture_2d(Gl::FRAMEBUFFER, Gl::COLOR_ATTACHMENT0, Gl::TEXTURE_2D, Some(&self.imgs[i]), 0);
            gl.clear(Gl::COLOR_BUFFER_BIT);
            self.img_dirty[i] = true;
            self.img_rect[i] = [0.0, 0.0, 1.0, 0.0];
        }
        gl.framebuffer_texture_2d(Gl::FRAMEBUFFER, Gl::COLOR_ATTACHMENT0, Gl::TEXTURE_2D, None, 0);
    }
    /// Refresh the mip chain of one changed mosaic. Returns true if more are waiting.
    pub fn mip_one(&mut self) -> bool {
        if let Some(i) = self.img_dirty.iter().position(|d| *d) {
            self.gl.active_texture(Gl::TEXTURE0 + 7);
            self.gl.bind_texture(Gl::TEXTURE_2D, Some(&self.imgs[i]));
            self.gl.generate_mipmap(Gl::TEXTURE_2D);
            self.img_dirty[i] = false;
        }
        self.img_dirty.iter().any(|d| *d)
    }
    pub fn images_dirty(&self) -> bool { self.img_dirty.iter().any(|d| *d) }

    pub fn normals(&self, l: usize) {
        let gl = &self.gl;
        gl.disable(Gl::BLEND);
        self.begin(&self.p_nrm);
        self.i1(&self.p_nrm, "uL", l as i32);
        gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&self.nrm_fb));
        gl.framebuffer_texture_layer(Gl::FRAMEBUFFER, Gl::COLOR_ATTACHMENT0, Some(&self.normals), 0, l as i32);
        self.quad(Some(&self.nrm_fb), 0, 0, N as i32, N as i32);
    }
    pub fn normals_mip(&self) {
        self.gl.active_texture(Gl::TEXTURE0 + 1);
        self.gl.bind_texture(Gl::TEXTURE_2D_ARRAY, Some(&self.normals));
        self.gl.generate_mipmap(Gl::TEXTURE_2D_ARRAY);
    }

    // --- shadows --------------------------------------------------------------------------------------------
    fn solve(&self, c: &Chain, s: &Light, sink: impl Fn(usize, &Chain, &WebGlTexture)) {
        let gl = &self.gl;
        gl.disable(Gl::BLEND);
        let h = (s.dir[0] * s.dir[0] + s.dir[2] * s.dir[2]).sqrt().max(1e-6);
        let ray = [(s.dir[0] / h) as f32, (s.dir[2] / h) as f32, s.up.clamp(-1.5, 1.555).tan() as f32, s.lo.clamp(-1.5, 1.55).tan() as f32];
        let mut finals = [0usize; 3];
        for l in (0..LEVELS).rev() {
            let n = c.s[l][0].n;
            let texel = self.lvl[l * 4 + 2] / n as f32;
            let p = &self.p_init;
            self.begin(p);
            self.i1(p, "uL", l as i32);
            self.v(p, "uRay", &ray);
            self.f1(p, "uTex", texel);
            self.quad(Some(&c.s[l][0].fb), 0, 0, n, n);
            let p = &self.p_step;
            self.begin(p);
            self.i1(p, "uL", l as i32);
            self.v(p, "uRay", &ray);
            self.f1(p, "uTex", texel);
            let passes = (n as f32 * 1.415).log2().ceil() as i32;
            let mut src = 0;
            let far = if l < 2 { &c.s[l + 1][finals[l + 1]].tex } else { &self.sky.tex };
            for k in 0..passes {
                self.bind(p, "uS", 2, Gl::TEXTURE_2D, &c.s[l][src].tex);
                self.bind(p, "uFar", 3, Gl::TEXTURE_2D, far);
                self.f1(p, "uReach", (1 << k) as f32);
                self.quad(Some(&c.s[l][1 - src].fb), 0, 0, n, n);
                src = 1 - src;
            }
            finals[l] = src;
            sink(l, c, &c.s[l][src].tex);
        }
    }
    fn resolve(&self, l: usize, s: &WebGlTexture, t: &Target, weight: f32) {
        let p = &self.p_res;
        self.begin(p);
        self.i1(p, "uL", l as i32);
        self.f1(p, "uWeight", weight);
        self.bind(p, "uS", 2, Gl::TEXTURE_2D, s);
        self.quad(Some(&t.fb), 0, 0, t.n, t.n);
    }
    pub fn shadows(&mut self, s: &Light, fast: bool) {
        self.use_lo = fast;
        let c = if fast { &self.lo } else { &self.hi };
        self.solve(c, s, |l, c, t| self.resolve(l, t, &c.vis[l], 1.0));
    }
    pub fn heat_clear(&self) {
        for t in &self.heat {
            self.gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&t.fb));
            self.gl.clear_color(0.0, 0.0, 0.0, 0.0);
            self.gl.clear(Gl::COLOR_BUFFER_BIT);
        }
    }
    /// Add one sun position, worth `hours`, to the sunlight map.
    pub fn heat_add(&mut self, s: &Light, hours: f32) {
        // The fast shadow set doubles as scratch space here.
        self.use_lo = false;
        self.solve(&self.lo, s, |l, _, t| {
            if l < 2 {
                self.gl.enable(Gl::BLEND);
                self.gl.blend_func(Gl::ONE, Gl::ONE);
                self.resolve(l, t, &self.heat[l], hours);
                self.gl.disable(Gl::BLEND);
            }
        });
    }
    pub fn heat_read(&self) -> Vec<f32> {
        let a = js_sys::Float32Array::new_with_length(768 * 768 * 4);
        self.gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&self.heat[0].fb));
        let _ = self.gl.read_pixels_with_opt_array_buffer_view(0, 0, 768, 768, Gl::RGBA, Gl::FLOAT, Some(&a));
        a.to_vec().chunks_exact(4).map(|p| p[0]).collect()
    }
    /// Sun visibility at a texel of the finest level, for tests.
    pub fn vis_at(&self, u: f64, v: f64) -> f64 {
        let t = if self.use_lo { &self.lo.vis[0] } else { &self.hi.vis[0] };
        self.gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&t.fb));
        let mut b = [0u8; 4];
        let _ = self.gl.read_pixels_with_opt_u8_array((u * t.n as f64) as i32, (v * t.n as f64) as i32, 1, 1, Gl::RGBA, Gl::UNSIGNED_BYTE, Some(&mut b));
        b[0] as f64 / 255.0
    }

    // --- sky ------------------------------------------------------------------------------------------------
    pub fn relight(&mut self, s: &Light, alt_m: f64) {
        self.gl.disable(Gl::BLEND);
        let p = &self.p_lut;
        self.begin(p);
        self.v(p, "uSun", &v3(s.dir));
        self.f1(p, "uAlt", alt_m as f32);
        self.quad(Some(&self.sky.fb), 0, 0, 256, 192);
        let sun_c = atmos::sunlight(alt_m, s.dir);
        let night = (1.0 - ((s.dir[1] + 0.26) / 0.20).clamp(0.0, 1.0)) as f32;
        let mut amb = atmos::ambient(alt_m, s.dir);
        for (a, b) in amb.iter_mut().zip([0.0016, 0.0026, 0.0052]) { *a += b * night }
        let mp = (s.moon[1] / 0.1).clamp(0.0, 1.0) * night as f64;
        let mk = (0.030 * s.moon_lit.powf(1.5) * mp) as f32;
        let lum = |c: &[f32; 3]| c[0] * 0.25 + c[1] * 0.65 + c[2] * 0.1;
        let key = (0.25 * (lum(&sun_c) * (s.dir[1].max(0.12) as f32) + lum(&amb) * 1.2)).max(0.0011);
        // Eyes adapt, but not all the way: dusk should still feel like dusk.
        let exposure = 0.80 * key.powf(-0.86);
        self.look = Look { exposure, sun: sun_c, amb, night, moon: [mk * 0.75, mk * 0.87, mk] };
    }

    // --- frame ----------------------------------------------------------------------------------------------
    fn ensure_view(&mut self, w: i32, h: i32) -> R<()> {
        if self.view.as_ref().is_some_and(|v| v.w == w && v.h == h) { return Ok(()) }
        let gl = &self.gl;
        if let Some(v) = self.view.take() {
            for f in [&v.ms, &v.fb, &v.cfb] { gl.delete_framebuffer(Some(f)) }
            for r in &v.rb { gl.delete_renderbuffer(Some(r)) }
            for t in [&v.col, &v.dep, &v.cl] { gl.delete_texture(Some(t)) }
        }
        let max = gl.get_parameter(Gl::MAX_SAMPLES).ok().and_then(|v| v.as_f64()).unwrap_or(4.0) as i32;
        let samples = [2, 4, 4][self.quality.min(2) as usize].min(max);
        let mk = || "context lost".to_string();
        let tex = |fmt: u32, w: i32, h: i32, f: u32| -> R<WebGlTexture> {
            let t = gl.create_texture().ok_or_else(mk)?;
            gl.active_texture(Gl::TEXTURE0 + 7);
            gl.bind_texture(Gl::TEXTURE_2D, Some(&t));
            gl.tex_storage_2d(Gl::TEXTURE_2D, 1, fmt, w, h);
            for (k, v) in [(Gl::TEXTURE_MAG_FILTER, f), (Gl::TEXTURE_MIN_FILTER, f), (Gl::TEXTURE_WRAP_S, Gl::CLAMP_TO_EDGE), (Gl::TEXTURE_WRAP_T, Gl::CLAMP_TO_EDGE)] {
                gl.tex_parameteri(Gl::TEXTURE_2D, k, v as i32);
            }
            Ok(t)
        };
        let fbo = || gl.create_framebuffer().ok_or_else(mk);
        let (ms, fb, cfb) = (fbo()?, fbo()?, fbo()?);
        let rb = [gl.create_renderbuffer().ok_or_else(mk)?, gl.create_renderbuffer().ok_or_else(mk)?];
        gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&ms));
        for (r, fmt, att) in [(&rb[0], Gl::RGBA8, Gl::COLOR_ATTACHMENT0), (&rb[1], Gl::DEPTH_COMPONENT24, Gl::DEPTH_ATTACHMENT)] {
            gl.bind_renderbuffer(Gl::RENDERBUFFER, Some(r));
            gl.renderbuffer_storage_multisample(Gl::RENDERBUFFER, samples, fmt, w, h);
            gl.framebuffer_renderbuffer(Gl::FRAMEBUFFER, att, Gl::RENDERBUFFER, Some(r));
        }
        let col = tex(Gl::RGBA8, w, h, Gl::LINEAR)?;
        let dep = tex(Gl::DEPTH_COMPONENT24, w, h, Gl::NEAREST)?;
        gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&fb));
        gl.framebuffer_texture_2d(Gl::FRAMEBUFFER, Gl::COLOR_ATTACHMENT0, Gl::TEXTURE_2D, Some(&col), 0);
        gl.framebuffer_texture_2d(Gl::FRAMEBUFFER, Gl::DEPTH_ATTACHMENT, Gl::TEXTURE_2D, Some(&dep), 0);
        let (cw, ch) = ((w + 1) / 2, (h + 1) / 2);
        let cl = tex(Gl::RGBA8, cw, ch, Gl::LINEAR)?;
        gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&cfb));
        gl.framebuffer_texture_2d(Gl::FRAMEBUFFER, Gl::COLOR_ATTACHMENT0, Gl::TEXTURE_2D, Some(&cl), 0);
        self.view = Some(View { w, h, samples, ms, rb, fb, col, dep, cfb, cl, cw, ch });
        Ok(())
    }

    fn select(&mut self, cam: &Camera, vp: &M4, hmax: f32) {
        let (leaf_texels, c) = [(64.0, 3.8), (32.0, 3.8), (32.0, 5.2)][self.quality.min(2) as usize];
        let leaf = self.lvl[3] as f64 * leaf_texels;
        let lods = if leaf_texels > 32.0 { 7 } else { 8 };
        let planes: Vec<[f64; 4]> = (0..4).map(|i| {
            let s = if i & 1 == 0 { 1.0 } else { -1.0 };
            let r = i / 2;
            std::array::from_fn(|k| (vp[k * 4 + 3] + s * vp[k * 4 + r]) as f64)
        }).collect();
        self.nodes.clear();
        let root = self.lvl[10] as f64 / 3.0;
        let mut st: Vec<(f64, f64, f64, i32)> = vec![];
        for j in 0..3 { for i in 0..3 { st.push((self.lvl[8] as f64 + i as f64 * root, self.lvl[9] as f64 + j as f64 * root, root, lods)) } }
        while let Some((x, z, s, lod)) = st.pop() {
            let fx = x.abs().max((x + s).abs());
            let fz = z.abs().max((z + s).abs());
            let (y0, y1) = (-(fx * fx + fz * fz) * geo::CURV - 450.0, hmax as f64);
            let lo = [x - cam.eye[0], y0 - cam.eye[1], z - cam.eye[2]];
            let hi = [x + s - cam.eye[0], y1 - cam.eye[1], z + s - cam.eye[2]];
            if planes.iter().any(|p| (0..3).map(|k| if p[k] > 0.0 { p[k] * hi[k] } else { p[k] * lo[k] }).sum::<f64>() + p[3] < 0.0) { continue }
            let d = (0..3).map(|k| lo[k].max(-hi[k]).max(0.0).powi(2)).sum::<f64>().sqrt();
            let range = |l: i32| leaf * c * (1u32 << l) as f64;
            if lod == 0 || d > range(lod - 1) {
                let end = if lod == lods { 1e12 } else { range(lod) };
                self.nodes.extend([x as f32, z as f32, s as f32, end as f32]);
            } else {
                let h = s / 2.0;
                for (a, b) in [(0.0, 0.0), (h, 0.0), (0.0, h), (h, h)] { st.push((x + a, z + b, h, lod - 1)) }
            }
        }
        self.n_nodes = self.nodes.len() / 4;
    }

    /// Draw the scene into a rectangle of the canvas. `scale` renders at reduced resolution when motion demands it.
    #[allow(clippy::too_many_arguments)]
    pub fn draw(&mut self, rect: [i32; 4], scale: f64, cam: &Camera, s: &Light, o: &Opts, hmax: f32, lines: &[f32], sprites: &[f32], depth_lines: bool) -> R<()> {
        let [x, y, w, h] = rect;
        self.ensure_view(w, h)?;
        let aspect = w as f64 / h as f64;
        let vp = cam.view_proj(aspect);
        let inv = cam::invert(&vp);
        self.select(cam, &vp, hmax);
        let gl = &self.gl;
        let v = self.view.as_ref().unwrap();
        let (sw, sh) = (((w as f64 * scale) as i32).max(16), ((h as f64 * scale) as i32).max(16));
        let eye = v3(cam.eye);
        let sun_d = v3(s.dir);
        let k = &self.look;

        gl.bind_framebuffer(Gl::FRAMEBUFFER, Some(&v.ms));
        gl.viewport(0, 0, sw, sh);
        gl.depth_mask(true);
        gl.clear_depth(1.0);
        gl.clear(Gl::DEPTH_BUFFER_BIT);
        gl.enable(Gl::DEPTH_TEST);
        gl.depth_func(Gl::LEQUAL);
        gl.disable(Gl::BLEND);

        let cloud_u = |p: &Prog, vis: f32| {
            self.v(p, "uCloud", &[o.cover, o.cloud_base, 900.0, o.time]);
            self.f1(p, "uCloudVis", vis);
            self.bind(p, "uNoise", 13, Gl::TEXTURE_3D, &self.noise);
        };
        let p = &self.p_terrain;
        self.begin(p);
        self.m(p, "uVP", &vp);
        self.v(p, "uEye", &eye);
        self.v(p, "uSun", &sun_d);
        self.v(p, "uSunCol", &k.sun);
        self.v(p, "uAmb", &k.amb);
        self.v(p, "uMoonDir", &v3(s.moon));
        self.v(p, "uMoonCol", &k.moon);
        self.v(p, "uMode", &[k.exposure, o.gain, o.contours, o.heat]);
        self.v(p, "uHeatC", &[o.heat_max.max(0.1) * o.heat_share, 0.0, o.snow, 0.0]);
        cloud_u(p, if o.clouds { 1.0 } else { 0.0 });
        self.bind(p, "uNrm", 1, Gl::TEXTURE_2D_ARRAY, &self.normals);
        let ch = if self.use_lo { &self.lo } else { &self.hi };
        self.bind(p, "uSh0", 2, Gl::TEXTURE_2D, &ch.vis[0].tex);
        self.bind(p, "uSh1", 3, Gl::TEXTURE_2D, &ch.vis[1].tex);
        self.bind(p, "uSh2", 4, Gl::TEXTURE_2D, &ch.vis[2].tex);
        self.bind(p, "uHeat0", 5, Gl::TEXTURE_2D, &self.heat[0].tex);
        self.bind(p, "uHeat1", 6, Gl::TEXTURE_2D, &self.heat[1].tex);
        self.bind(p, "uSky", 7, Gl::TEXTURE_2D, &self.sky.tex);
        let mut units = [0i32; IMG];
        for i in 0..IMG {
            units[i] = 8 + i as i32;
            gl.active_texture(Gl::TEXTURE0 + units[i] as u32);
            gl.bind_texture(Gl::TEXTURE_2D, Some(&self.imgs[i]));
        }
        gl.uniform1iv_with_i32_array(self.loc(p, "uImg[0]").as_ref(), &units);
        self.v(p, "uImgR", self.img_rect.as_flattened());
        gl.bind_vertex_array(Some(&self.vao_terrain));
        gl.bind_buffer(Gl::ARRAY_BUFFER, Some(&self.b_nodes));
        gl.buffer_data_with_u8_array(Gl::ARRAY_BUFFER, bytes(&self.nodes), Gl::DYNAMIC_DRAW);
        gl.enable(Gl::CULL_FACE);
        gl.draw_elements_instanced_with_i32(Gl::TRIANGLES, self.index_count, Gl::UNSIGNED_SHORT, 0, self.n_nodes as i32);
        gl.disable(Gl::CULL_FACE);

        let p = &self.p_sky;
        self.begin(p);
        self.m(p, "uInv", &inv);
        self.v(p, "uSun", &sun_d);
        self.v(p, "uMoon", &v3(s.moon));
        self.v(p, "uSunCol", &k.sun);
        self.v(p, "uMisc", &[k.exposure, k.night, s.moon_lit as f32]);
        self.bind(p, "uSky", 7, Gl::TEXTURE_2D, &self.sky.tex);
        gl.bind_vertex_array(Some(&self.vao_none));
        gl.draw_arrays(Gl::TRIANGLES, 0, 3);

        gl.enable(Gl::BLEND);
        gl.blend_func(Gl::ONE, Gl::ONE_MINUS_SRC_ALPHA);
        gl.depth_mask(false);
        for (p, vao, b, data, stride) in [(&self.p_line, &self.vao_line, &self.b_line, lines, 12), (&self.p_sprite, &self.vao_sprite, &self.b_sprite, sprites, 9)] {
            if data.is_empty() { continue }
            self.begin(p);
            self.m(p, "uVP", &vp);
            self.v(p, "uEye", &eye);
            self.v(p, "uRes", &[sw as f32 / scale as f32, sh as f32 / scale as f32]);
            gl.bind_vertex_array(Some(vao));
            gl.bind_buffer(Gl::ARRAY_BUFFER, Some(b));
            gl.buffer_data_with_u8_array(Gl::ARRAY_BUFFER, bytes(data), Gl::DYNAMIC_DRAW);
            let n = (data.len() / stride) as i32;
            self.f1(p, "uFade", 1.0);
            gl.draw_arrays_instanced(Gl::TRIANGLE_STRIP, 0, 4, n);
            // Parts behind a mountain stay faintly visible.
            if depth_lines {
                gl.depth_func(Gl::GREATER);
                self.f1(p, "uFade", 0.28);
                gl.draw_arrays_instanced(Gl::TRIANGLE_STRIP, 0, 4, n);
                gl.depth_func(Gl::LEQUAL);
            }
        }
        gl.disable(Gl::BLEND);
        gl.disable(Gl::DEPTH_TEST);
        gl.depth_mask(true);

        gl.bind_framebuffer(Gl::READ_FRAMEBUFFER, Some(&v.ms));
        gl.bind_framebuffer(Gl::DRAW_FRAMEBUFFER, Some(&v.fb));
        gl.blit_framebuffer(0, 0, sw, sh, 0, 0, sw, sh, Gl::COLOR_BUFFER_BIT, Gl::NEAREST);
        let fade = 1.0 - ((cam.eye[1] as f32 - (o.cloud_base - 700.0)) / 600.0).clamp(0.0, 1.0);
        let clouds = o.clouds && o.cover > 0.02 && fade > 0.0;
        let (cw, chh) = ((v.cw as f64 * scale) as i32, (v.ch as f64 * scale) as i32);
        if clouds {
            gl.blit_framebuffer(0, 0, sw, sh, 0, 0, sw, sh, Gl::DEPTH_BUFFER_BIT, Gl::NEAREST);
            let p = &self.p_cloud;
            self.begin(p);
            self.m(p, "uInv", &inv);
            self.v(p, "uEye", &eye);
            self.v(p, "uSun", &sun_d);
            self.v(p, "uSunCol", &k.sun);
            self.v(p, "uAmb", &k.amb);
            self.v(p, "uParm", &[k.exposure, 0.0, sw as f32 / w as f32, sh as f32 / h as f32]);
            cloud_u(p, fade);
            self.bind(p, "uSky", 7, Gl::TEXTURE_2D, &self.sky.tex);
            self.bind(p, "uDepth", 2, Gl::TEXTURE_2D, &v.dep);
            self.quad(Some(&v.cfb), 0, 0, cw, chh);
        }
        let p = &self.p_final;
        self.begin(p);
        self.bind(p, "uCol", 2, Gl::TEXTURE_2D, &v.col);
        self.bind(p, "uCl", 3, Gl::TEXTURE_2D, &v.cl);
        self.bind(p, "uDepth", 4, Gl::TEXTURE_2D, &v.dep);
        self.v(p, "uScale", &[sw as f32 / w as f32, sh as f32 / h as f32, cw as f32 / v.cw as f32, chh as f32 / v.ch as f32]);
        self.f1(p, "uHasCl", clouds as u8 as f32);
        self.quad(None, x, y, w, h);
        let _ = v.samples;
        Ok(())
    }
}

pub fn light(ms: f64, lat: f64, lon: f64) -> Light {
    let p = sun::sun(ms, lat, lon);
    let m = sun::moon(ms, lat, lon);
    let app = sun::refract(p.alt);
    Light {
        dir: dir(p.az, app),
        up: sun::refract(p.alt + sun::SUN_RADIUS),
        lo: sun::refract(p.alt - sun::SUN_RADIUS),
        moon: dir(m.pos.az, m.pos.alt),
        moon_lit: m.lit,
    }
}
pub fn dir(az: f64, alt: f64) -> [f64; 3] { [az.sin() * alt.cos(), alt.sin(), -az.cos() * alt.cos()] }
pub fn v3(a: [f64; 3]) -> [f32; 3] { a.map(|x| x as f32) }
pub fn err(e: JsValue) -> String { e.as_string().unwrap_or_else(|| format!("{e:?}")) }
fn bytes(v: &[f32]) -> &[u8] { unsafe { std::slice::from_raw_parts(v.as_ptr() as *const u8, v.len() * 4) } }

/// Tiling noise for clouds: r = billowy base, g = wispy detail.
fn cloud_noise() -> Vec<u8> {
    let hash = |x: i32, y: i32, z: i32, p: i32, k: u32| -> f32 {
        let w = |a: i32| a.rem_euclid(p) as u32;
        let mut h = w(x).wrapping_mul(0x9E37_79B1) ^ w(y).wrapping_mul(0x85EB_CA77) ^ w(z).wrapping_mul(0xC2B2_AE3D) ^ k.wrapping_mul(0x27D4_EB2F);
        h = (h ^ (h >> 15)).wrapping_mul(0x2C1B_3C6D);
        h = (h ^ (h >> 12)).wrapping_mul(0x297A_2D39);
        (h ^ (h >> 15)) as f32 / u32::MAX as f32
    };
    let value = |x: f32, y: f32, z: f32, p: i32, k: u32| {
        let (i, j, l) = (x.floor(), y.floor(), z.floor());
        let s = |t: f32| t * t * (3.0 - 2.0 * t);
        let (u, v, w) = (s(x - i), s(y - j), s(z - l));
        let g = |a: i32, b: i32, c: i32| hash(i as i32 + a, j as i32 + b, l as i32 + c, p, k);
        let m = |a: f32, b: f32, t: f32| a + (b - a) * t;
        m(m(m(g(0, 0, 0), g(1, 0, 0), u), m(g(0, 1, 0), g(1, 1, 0), u), v), m(m(g(0, 0, 1), g(1, 0, 1), u), m(g(0, 1, 1), g(1, 1, 1), u), v), w)
    };
    let worley = |x: f32, y: f32, z: f32, p: i32, k: u32| {
        let (i, j, l) = (x.floor() as i32, y.floor() as i32, z.floor() as i32);
        let mut d = 9f32;
        for a in -1..=1 { for b in -1..=1 { for c in -1..=1 {
            let (q, r, s) = (i + a, j + b, l + c);
            let (dx, dy, dz) = (q as f32 + hash(q, r, s, p, k) - x, r as f32 + hash(q, r, s, p, k + 1) - y, s as f32 + hash(q, r, s, p, k + 2) - z);
            d = d.min(dx * dx + dy * dy + dz * dz);
        } } }
        1.0 - d.sqrt().min(1.0)
    };
    let n = NOISE;
    let mut o = Vec::with_capacity(n * n * n * 2);
    for z in 0..n { for y in 0..n { for x in 0..n {
        let f = |p: i32| (x as f32 * p as f32 / n as f32, y as f32 * p as f32 / n as f32, z as f32 * p as f32 / n as f32);
        let (a, b, c) = (f(4), f(8), f(16));
        let v = value(a.0, a.1, a.2, 4, 1) * 0.55 + value(b.0, b.1, b.2, 8, 2) * 0.28 + value(c.0, c.1, c.2, 16, 3) * 0.17;
        let w = worley(a.0, a.1, a.2, 4, 11);
        let d = worley(b.0, b.1, b.2, 8, 21) * 0.6 + value(c.0, c.1, c.2, 16, 31) * 0.4;
        let r = ((v - 0.22) / 0.56 * 0.62 + w * 0.5 - 0.06).clamp(0.0, 1.0);
        o.push((r * 255.0) as u8);
        o.push(((1.0 - d) * 255.0) as u8);
    } } }
    o
}

pub fn slot_rect(d: &Dem, zoom: u32, ox: i64, oy: i64) -> [f32; 4] {
    let s = (1u64 << zoom) as f64;
    [((ox as f64 / s - d.mx) * d.mpu) as f32, ((oy as f64 / s - d.my) * d.mpu) as f32, (dem::TILES as f64 / s * d.mpu) as f32, 1.0]
}
