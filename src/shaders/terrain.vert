layout(location = 0) in vec2 aGrid;   // 0..32 integers
layout(location = 1) in vec4 aNode;   // x, z, size, morph end distance
uniform mat4 uVP;
uniform vec3 uEye;
out vec3 vP;
out float vRaw;
void main() {
  float q = aNode.z / 32.0;
  vec2 p = aNode.xy + aGrid * q;
  float h = ground(p);
  float dist = distance(vec3(p.x, h, p.y), uEye);
  float k = clamp((dist / aNode.w - 0.88) / 0.10, 0.0, 1.0);
  p -= fract(aGrid * 0.5) * 2.0 * q * k;   // slide odd vertices onto the coarser grid
  vRaw = groundRaw(p);
  vP = vec3(p.x, vRaw - dot(p, p) * uCurv, p.y);
  gl_Position = uVP * vec4(vP - uEye, 1.0);
}
