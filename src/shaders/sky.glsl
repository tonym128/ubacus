// Needs common. Sky radiance comes from a small precomputed view table.
uniform sampler2D uSky;
uniform vec3 uSun;
vec2 skyUv(vec3 d) {
  float el = asin(clamp(d.y, -1.0, 1.0)) / (0.5 * PI);
  vec2 a = normalize(d.xz + vec2(1e-6, 0.0)), b = normalize(uSun.xz + vec2(1e-6, 0.0));
  float c = acos(clamp(dot(a, b), -1.0, 1.0)) / PI;
  return vec2(c, 0.5 + 0.5 * sign(el) * sqrt(abs(el)));
}
vec3 skyCol(vec3 d) { return texture(uSky, skyUv(d)).rgb; }
