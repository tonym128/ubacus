in vec2 vUv;
out vec4 o;
uniform sampler2D uS, uFar;
uniform int uL;
uniform vec4 uRay;
uniform float uTex, uReach;
vec2 bil(sampler2D s, vec2 uv) {
#ifdef FLOAT_LINEAR
  return textureLod(s, uv, 0.0).rg;
#else
  ivec2 z = textureSize(s, 0);
  vec2 p = uv * vec2(z) - 0.5, f = fract(p);
  ivec2 i = ivec2(floor(p));
  vec2 a = texelFetch(s, clamp(i, ivec2(0), z - 1), 0).rg, b = texelFetch(s, clamp(i + ivec2(1, 0), ivec2(0), z - 1), 0).rg;
  vec2 c = texelFetch(s, clamp(i + ivec2(0, 1), ivec2(0), z - 1), 0).rg, d = texelFetch(s, clamp(i + ivec2(1, 1), ivec2(0), z - 1), 0).rg;
  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);
#endif
}
void main() {
  vec2 s = texelFetch(uS, ivec2(gl_FragCoord.xy), 0).rg;
  float d = uTex * uReach;
  vec2 uv = vUv + uRay.xy * d / uLvl[uL].z;
  vec2 q = vec2(-1e9);
  if (all(equal(uv, clamp(uv, 0.0, 1.0)))) q = bil(uS, uv);
  else if (uL < 2) {
    vec2 fu = lvlUv(uL + 1, uLvl[uL].xy + uv * uLvl[uL].z);
    if (all(equal(fu, clamp(fu, 0.0, 1.0)))) q = bil(uFar, fu);
  }
  o = vec4(max(s, q - d * uRay.zw), 0.0, 1.0);
}
