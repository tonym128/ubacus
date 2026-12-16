layout(location = 0) in vec4 aP;      // position, size px
layout(location = 1) in vec4 aCol;
layout(location = 2) in float aKind;
uniform mat4 uVP;
uniform vec3 uEye;
uniform vec2 uRes;
out vec2 vQ;
out vec4 vCol;
flat out int vK;
flat out float vS;
void main() {
  vQ = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1) * 2.0 - 1.0;
  vec4 c = uVP * vec4(aP.xyz - uEye, 1.0);
  c.xy += vQ * aP.w / uRes * c.w;
  gl_Position = c;
  vCol = aCol; vK = int(aKind); vS = aP.w;
}
