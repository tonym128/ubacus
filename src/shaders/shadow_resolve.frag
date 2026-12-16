// Fraction of the solar disc visible, hence true penumbrae.
in vec2 vUv;
out vec4 o;
uniform sampler2D uS;
uniform int uL;
uniform float uWeight;
void main() {
  vec2 p = uLvl[uL].xy + vUv * uLvl[uL].z;
  vec2 s = texelFetch(uS, ivec2(gl_FragCoord.xy), 0).rg - ground(p);
  o = vec4(clamp(-s.r / max(s.g - s.r, 1e-3), 0.0, 1.0) * uWeight);
}
