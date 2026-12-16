in vec2 vUv;
out vec4 o;
uniform mat4 uInv;      // camera-relative inverse view-projection
uniform vec3 uMoon;
uniform vec3 uSunCol;
uniform vec3 uMisc;     // exposure, night amount, moon lit fraction
void main() {
  vec4 q = uInv * vec4(vUv * 2.0 - 1.0, 1.0, 1.0);
  vec3 d = normalize(q.xyz / q.w);
  // From high up the horizon sits below eye level; carry the horizon colour down to it.
  vec3 c = skyCol(normalize(vec3(d.x, max(d.y, 0.006), d.z)));
  float px = fwidth(dot(d, uSun)) + 1e-7;
  float m = dot(d, uSun);
  c += uSunCol * 260.0 * smoothstep(cos(0.00465) - px, cos(0.00465) + px, m) * step(-0.02, d.y);
  if (uMisc.y > 0.0) {
    c += vec3(0.00035, 0.0006, 0.0012) * uMisc.y * (0.6 + 0.6 * (1.0 - max(d.y, 0.0)));
    if (d.y > 0.0) {
      vec3 g = d * 190.0, f = floor(g);
      float r = hash12(f.xy + f.z * 37.7);
      vec3 ctr = f + 0.5;
      float s = smoothstep(0.42, 0.0, length(g - ctr)) * step(0.985, r);
      c += s * s * vec3(0.9, 0.95, 1.1) * 0.02 * pow((r - 0.985) / 0.015, 3.0) * uMisc.y * smoothstep(0.0, 0.2, d.y);
    }
  }
  float mm = dot(d, uMoon);
  if (mm > 0.9998 && uMoon.y > -0.01) {
    // Draw the phase by lighting a small sphere from the sun's side.
    vec3 r = normalize(cross(uMoon, vec3(0.0, 1.0, 0.0))), u = cross(r, uMoon);
    vec2 e = vec2(dot(d, r), dot(d, u)) / 0.0085;
    float l = dot(e, e);
    if (l < 1.0) {
      vec3 n = r * e.x + u * e.y - uMoon * sqrt(1.0 - l);
      float day = max(dot(n, normalize(uSun * 400.0 - uMoon)), 0.0);
      c += vec3(1.0, 0.97, 0.9) * (0.004 + 0.12 * sqrt(day)) * smoothstep(1.0, 0.9, l);
    }
  }
  o = vec4(tonemap(c * uMisc.x), 1.0);
}
