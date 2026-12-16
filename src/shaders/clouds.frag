in vec2 vUv;
out vec4 o;
uniform mat4 uInv;
uniform vec3 uEye, uSunCol, uAmb;
uniform sampler2D uDepth;
uniform vec4 uParm;  // exposure, unused, depth uv scale
void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 q = uInv * vec4(ndc, 1.0, 1.0);
  vec3 d = normalize(q.xyz / q.w);
  float z = texture(uDepth, vUv * uParm.zw).r, far = 1e9;
  if (z < 1.0) { q = uInv * vec4(ndc, z * 2.0 - 1.0, 1.0); far = length(q.xyz / q.w); }
  float y0 = uCloud.y, y1 = uCloud.y + uCloud.z;
  // Let the slab follow the curve of the Earth far away.
  float dy = abs(d.y) < 1e-4 ? 1e-4 : d.y;
  float a = (y0 - uEye.y) / dy, b = (y1 - uEye.y) / dy;
  float t0 = max(min(a, b), 0.0), t1 = min(max(a, b), min(far, 90000.0));
  o = vec4(0.0, 0.0, 0.0, 1.0);
  if (t1 <= t0) return;
  float st = min((t1 - t0) / 28.0, 900.0);
  float t = t0 + st * hash12(gl_FragCoord.xy);
  float T = 1.0, mu = dot(d, uSun);
  float ph = mix(0.75, 2.6, pow(max(mu, 0.0), 8.0)) / (4.0 * PI) * 2.6;
  vec3 c = vec3(0.0);
  for (int i = 0; i < 28 && t < t1; i++) {
    vec3 p = uEye + d * t;
    float h = (p.y - y0) / uCloud.z;
    float r = cloudDensity(p, h) * (1.0 - smoothstep(35000.0, 85000.0, t));
    if (r > 0.003) {
      float od = 0.0;
      for (int j = 1; j <= 3; j++) {
        vec3 s = p + uSun * uCloud.z * 0.16 * float(j);
        od += cloudDensity(s, (s.y - y0) / uCloud.z);
      }
      float sh = exp(-od * 1.6) + 0.25 * exp(-od * 0.35);
      vec3 L = uSunCol * sh * ph + uAmb * (0.22 + 0.16 * h);
      float ex = exp(-r * st * 0.006);
      c += T * (1.0 - ex) * L;
      T *= ex;
      if (T < 0.02) { T = 0.0; break; }
    }
    t += st;
  }
  // Haze the distant ones into the sky.
  float fog = 1.0 - exp(-t0 * 1.4e-5);
  c = mix(c, skyCol(normalize(vec3(d.x, max(d.y, 0.02), d.z))) * (1.0 - T), fog);
  float al = (1.0 - T) * uCloudVis;
  o = vec4(T < 1.0 ? tonemap(c / (1.0 - T) * uParm.x) * al : vec3(0.0), 1.0 - al);
}
