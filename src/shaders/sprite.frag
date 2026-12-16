in vec2 vQ;
in vec4 vCol;
flat in int vK;
flat in float vS;
out vec4 o;
uniform float uFade;
void main() {
  float r = length(vQ), aa = 3.0 / vS, a;
  vec3 c = vCol.rgb;
  if (vK == 1) {            // sun with glow
    float core = smoothstep(0.30 + aa, 0.30, r);
    a = max(core, 0.55 * pow(max(1.0 - r, 0.0), 2.4));
    c = mix(c, vec3(1.0), core * 0.6);
  } else if (vK == 2) {     // ring
    a = smoothstep(aa, 0.0, abs(r - 0.8) - 0.1);
  } else {                  // dot with dark rim
    a = smoothstep(1.0, 1.0 - aa, r);
    c = mix(vec3(0.05, 0.06, 0.09), c, smoothstep(0.78, 0.78 - aa, r));
  }
  a *= vCol.a * uFade;
  o = vec4(c * a, a);
}
