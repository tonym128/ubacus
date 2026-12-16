in vec4 vCol;
in vec3 vD;
out vec4 o;
uniform float uFade;
void main() {
  float a = vCol.a * uFade * clamp(vD.y + 0.5 - abs(vD.x), 0.0, 1.0);
  if (vD.z >= 0.0 && mod(vD.z, 12.0) > 7.0) a = 0.0;
  o = vec4(vCol.rgb * a, a);
}
