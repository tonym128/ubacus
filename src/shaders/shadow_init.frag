// Shadow height field by doubling. After k passes S(x) is the highest the sun's upper (r) or lower (g) limb
// ray can be blocked at x by any terrain within 2^k texels, so eleven passes cover a 2000-texel march.
in vec2 vUv;
out vec4 o;
uniform int uL;
uniform vec4 uRay;  // unit direction x, z; tan(upper limb), tan(lower limb)
uniform float uTex; // texel in metres
void main() {
  vec2 p = uLvl[uL].xy + vUv * uLvl[uL].z;
  float d = uTex * 1.5;
  float h = ground(p + uRay.xy * d);
  o = vec4(h - d * uRay.z, h - d * uRay.w, 0.0, 1.0);
}
