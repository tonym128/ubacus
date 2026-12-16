// Single scattering with ozone, plus a cheap isotropic stand-in for multiple scattering.
in vec2 vUv;
out vec4 o;
uniform vec3 uSun;
uniform float uAlt;
const float RG = 6360e3, RT = 6420e3;
const vec3 BR = vec3(5.802, 13.558, 33.1) * 1e-6, BO = vec3(0.65, 1.881, 0.085) * 1e-6;
const float BM = 3.996e-6, BME = 4.44e-6;
float sph(vec3 p, vec3 d, float r) {
  float b = dot(p, d), c = dot(p, p) - r * r, q = b * b - c;
  return q < 0.0 ? -1.0 : -b + sqrt(q);
}
bool ground(vec3 p, vec3 d) { float b = dot(p, d); return b < 0.0 && b * b - dot(p, p) + RG * RG > 0.0; }
vec3 dens(float h) { h = max(h, 0.0); return vec3(exp(-h / 8000.0), exp(-h / 1200.0), max(0.0, 1.0 - abs(h - 25e3) / 15e3)); }
vec3 trans(vec3 od) { return exp(-(BR * od.x + BME * od.y + BO * od.z)); }
void main() {
  float az = vUv.x * PI, v = vUv.y * 2.0 - 1.0, el = sign(v) * v * v * 0.5 * PI;
  float sa = asin(clamp(uSun.y, -1.0, 1.0));
  vec3 s = vec3(cos(sa), sin(sa), 0.0);
  vec3 d = vec3(cos(el) * cos(az), sin(el), cos(el) * sin(az));
  vec3 p = vec3(0.0, RG + max(uAlt, 10.0), 0.0);
  float tmax = sph(p, d, RT);
  if (ground(p, d)) { float b = dot(p, d); tmax = -b - sqrt(b * b - dot(p, p) + RG * RG); }
  float mu = dot(d, s);
  float pr = 3.0 / (16.0 * PI) * (1.0 + mu * mu);
  float g = 0.78, pm = 3.0 / (8.0 * PI) * (1.0 - g * g) * (1.0 + mu * mu) / ((2.0 + g * g) * pow(1.0 + g * g - 2.0 * g * mu, 1.5));
  vec3 od = vec3(0.0), sum = vec3(0.0);
  float prev = 0.0;
  for (int i = 1; i <= 32; i++) {
    float f = float(i) / 32.0, t = tmax * f * f, dt = t - prev;
    vec3 q = p + d * (0.5 * (t + prev));
    prev = t;
    vec3 de = dens(length(q) - RG);
    od += de * dt * 0.5;
    vec3 T = trans(od);
    od += de * dt * 0.5;
    vec3 Ts = vec3(0.0);
    if (!ground(q, s)) {
      float ts = sph(q, s, RT);
      vec3 os = vec3(0.0);
      for (int j = 0; j < 8; j++) {
        float a = float(j) / 8.0, b = float(j + 1) / 8.0;
        a *= a; b *= b;
        os += dens(length(q + s * ts * 0.5 * (a + b)) - RG) * ts * (b - a);
      }
      Ts = trans(os);
    }
    vec3 sc = BR * de.x * pr + BM * de.y * pm;
    vec3 ms = (BR * de.x + BM * de.y) * 0.055 * smoothstep(-0.22, 0.12, s.y) * vec3(0.75, 0.9, 1.0);
    sum += T * dt * (sc * Ts + ms);
  }
  o = vec4(sum * 20.0, 1.0);
}
