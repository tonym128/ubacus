precision highp float;
precision highp int;
precision highp sampler2D;
precision highp sampler2DArray;
precision highp sampler3D;
#define PI 3.14159265
#define N 1536.0
uniform sampler2DArray uH;   // raw metres, three nested levels
uniform vec4 uLvl[3];        // corner x, corner z, size, texel (metres)
uniform float uCurv;

float hRaw(int l, vec2 uv) {
#ifdef FLOAT_LINEAR
  return textureLod(uH, vec3(uv, float(l)), 0.0).r;
#else
  vec2 p = uv * N - 0.5, f = fract(p);
  ivec2 i = ivec2(floor(p)), m = ivec2(int(N) - 1);
  float a = texelFetch(uH, ivec3(clamp(i, ivec2(0), m), l), 0).r;
  float b = texelFetch(uH, ivec3(clamp(i + ivec2(1, 0), ivec2(0), m), l), 0).r;
  float c = texelFetch(uH, ivec3(clamp(i + ivec2(0, 1), ivec2(0), m), l), 0).r;
  float d = texelFetch(uH, ivec3(clamp(i + ivec2(1, 1), ivec2(0), m), l), 0).r;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
#endif
}
vec2 lvlUv(int l, vec2 p) { return (p - uLvl[l].xy) / uLvl[l].z; }
float edge(vec2 uv, float m) { vec2 d = min(uv, 1.0 - uv); return smoothstep(0.0, m, min(d.x, d.y)); }
// Height without curvature. One continuous function of position, so neighbouring patches always agree.
float groundRaw(vec2 p) {
  float h = hRaw(2, clamp(lvlUv(2, p), 0.0, 1.0));
  vec2 u = lvlUv(1, p);
  float w = edge(u, 0.06);
  if (w > 0.0) h = mix(h, hRaw(1, u), w);
  u = lvlUv(0, p);
  w = edge(u, 0.06);
  if (w > 0.0) h = mix(h, hRaw(0, u), w);
  return h;
}
float ground(vec2 p) { return groundRaw(p) - dot(p, p) * uCurv; }

vec3 tonemap(vec3 c) {
  // ACES fit (Hill), keeps saturated sunset colours from clipping to yellow.
  c = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777) * c;
  c = (c * (c + 0.0245786) - 0.000090537) / (c * (0.983729 * c + 0.4329510) + 0.238081);
  c = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602) * c;
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
}
float hash12(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
