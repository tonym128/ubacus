// Per level, once per terrain change: surface normal, water flag, and how open each texel is to the sky.
in vec2 vUv;
out vec4 o;
uniform int uL;
void main() {
  float t = 1.0 / N, m = uLvl[uL].w;
  float h = hRaw(uL, vUv);
  float x0 = hRaw(uL, vUv - vec2(t, 0)), x1 = hRaw(uL, vUv + vec2(t, 0));
  float y0 = hRaw(uL, vUv - vec2(0, t)), y1 = hRaw(uL, vUv + vec2(0, t));
  vec3 n = normalize(vec3(x0 - x1, 2.0 * m, y0 - y1));
  float water = (abs(h) + abs(x0) + abs(x1) + abs(y0) + abs(y1)) == 0.0 ? 1.0 : 0.0;
  float open = 0.0;
  for (int i = 0; i < 8; i++) {
    float a = float(i) * PI / 4.0 + 0.2, best = 0.0, r = 2.0;
    vec2 d = vec2(cos(a), sin(a));
    for (int j = 0; j < 5; j++) {
      best = max(best, (hRaw(uL, clamp(vUv + d * r * t, 0.0, 1.0)) - h) / (r * m));
      r *= 2.0;
    }
    open += 1.0 / (1.0 + best * best);
  }
  o = vec4(n.xz * 0.5 + 0.5, water, open / 8.0);
}
