in vec2 vUv;
out vec4 o;
uniform sampler2D uCol, uCl, uDepth;
uniform vec4 uScale;  // used fraction of the colour and cloud targets
uniform float uHasCl;
void main() {
  vec3 c = texture(uCol, vUv * uScale.xy).rgb;
  if (uHasCl > 0.5) {
    // Upsample from half resolution, ignoring neighbours on the other side of a ridge line.
    ivec2 z = textureSize(uCl, 0);
    vec2 q = vUv * uScale.zw * vec2(z) - 0.5;
    vec2 lim = uScale.zw * vec2(z) - 1.0;
    bool sky = texture(uDepth, vUv * uScale.xy).r >= 1.0;
    vec4 k = vec4(0.0);
    float W = 0.0;
    for (int j = -1; j <= 2; j++) for (int i = -1; i <= 2; i++) {
      vec2 p = clamp(floor(q) + vec2(i, j), vec2(0.0), lim), d = p - q;
      bool s = texture(uDepth, (p + 0.5) / (vec2(z) * uScale.zw) * uScale.xy).r >= 1.0;
      float w = exp(-dot(d, d) * 0.9) * (s == sky ? 1.0 : 1e-4);
      k += texelFetch(uCl, ivec2(p), 0) * w;
      W += w;
    }
    k /= W;
    c = c * k.a + k.rgb;
  }
  vec2 e = vUv - 0.5;
  o = vec4(c * (1.0 - 0.22 * dot(e, e)), 1.0);
}
