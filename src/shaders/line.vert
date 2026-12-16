layout(location = 0) in vec3 aA;
layout(location = 1) in vec3 aB;
layout(location = 2) in vec4 aCol;
layout(location = 3) in vec2 aW;     // width px, dash
uniform mat4 uVP;
uniform vec3 uEye;
uniform vec2 uRes;
out vec4 vCol;
out vec3 vD;
void main() {
  vec2 q = vec2(gl_VertexID & 1, (gl_VertexID >> 1) & 1);
  vec4 a = uVP * vec4(aA - uEye, 1.0), b = uVP * vec4(aB - uEye, 1.0);
  float n = 0.5;
  if (a.w < n && b.w < n) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  if (a.w < n) a = mix(a, b, (n - a.w) / (b.w - a.w));
  if (b.w < n) b = mix(b, a, (n - b.w) / (a.w - b.w));
  vec2 pa = a.xy / a.w * uRes * 0.5, pb = b.xy / b.w * uRes * 0.5, d = pb - pa;
  float len = length(d);
  d = len > 1e-4 ? d / len : vec2(1.0, 0.0);
  vec4 c = mix(a, b, q.x);
  float w = aW.x * 0.5 + 1.0;
  vec2 off = vec2(-d.y, d.x) * (q.y * 2.0 - 1.0) * w + d * (q.x * 2.0 - 1.0) * 0.5;
  c.xy += off / (uRes * 0.5) * c.w;
  gl_Position = c;
  vCol = aCol;
  vD = vec3((q.y * 2.0 - 1.0) * w, aW.x * 0.5, aW.y > 0.0 ? q.x * len : -1.0);
}
