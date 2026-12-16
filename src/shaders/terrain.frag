in vec3 vP;
in float vRaw;
out vec4 o;
uniform vec3 uEye;
uniform sampler2DArray uNrm;
uniform sampler2D uSh0, uSh1, uSh2, uHeat0, uHeat1;
uniform sampler2D uImg[5];
uniform vec4 uImgR[5];     // corner x, z, size, enabled
uniform vec3 uSunCol, uAmb, uMoonDir, uMoonCol;
uniform vec4 uMode;        // exposure, imagery gain, contour interval, heat opacity
uniform vec4 uHeatC;       // scale max hours, unused, snow line, imagery desaturation

vec3 heatRamp(float t) {
  // Night-slope indigo to sun-slope gold; lightness rises steadily so it also reads in greyscale.
  const vec3 c[6] = vec3[6](vec3(0.055, 0.050, 0.150), vec3(0.200, 0.090, 0.330), vec3(0.480, 0.130, 0.360),
                            vec3(0.800, 0.270, 0.200), vec3(0.960, 0.560, 0.130), vec3(1.000, 0.900, 0.520));
  t = clamp(t, 0.0, 1.0) * 5.0;
  int i = int(min(t, 4.0));
  return mix(c[i], c[i + 1], t - float(i));
}
vec4 layer(sampler2D s, vec4 r, vec2 p, vec2 dx, vec2 dy) {
  vec2 u = (p - r.xy) / r.z;
  vec4 c = textureGrad(s, u, dx / r.z, dy / r.z);
  return vec4(c.rgb / max(c.a, 1e-3), smoothstep(0.35, 1.0, c.a) * edge(u, 0.02) * r.w);
}
vec3 relief(float h, vec3 n, float open) {
  float slope = 1.0 - n.y;
  float e = h / uHeatC.z;
  vec3 c = mix(vec3(0.145, 0.190, 0.085), vec3(0.230, 0.235, 0.110), smoothstep(0.0, 0.35, e));
  c = mix(c, vec3(0.330, 0.285, 0.185), smoothstep(0.3, 0.7, e));
  c = mix(c, vec3(0.270, 0.250, 0.230), smoothstep(0.10, 0.32, slope));
  c = mix(c, vec3(0.800, 0.840, 0.880), smoothstep(0.92, 1.06, e - slope * 0.5));
  return c * (0.6 + 0.4 * open);
}
void main() {
  vec2 p = vP.xz;
  vec2 u0 = lvlUv(0, p), u1 = lvlUv(1, p), u2 = lvlUv(2, p);
  if (min(min(u2.x, u2.y), min(1.0 - u2.x, 1.0 - u2.y)) < 0.0) discard;
  float w0 = edge(u0, 0.06), w1 = edge(u1, 0.06);
  vec4 nt = texture(uNrm, vec3(u2, 2.0));
  nt = mix(nt, texture(uNrm, vec3(u1, 1.0)), w1);
  nt = mix(nt, texture(uNrm, vec3(u0, 0.0)), w0);
  vec3 n; n.xz = nt.xy * 2.0 - 1.0; n.y = sqrt(max(1.0 - dot(n.xz, n.xz), 0.02));
  float vis = mix(mix(texture(uSh2, u2).r, texture(uSh1, u1).r, w1), texture(uSh0, u0).r, w0);

  vec3 toEye = uEye - vP;
  float dist = length(toEye);
  vec3 V = toEye / dist;
  vec2 dx = dFdx(p), dy = dFdy(p);
  vec3 alb = relief(vRaw, n, nt.w);
  vec4 c;
  c = layer(uImg[4], uImgR[4], p, dx, dy); alb = mix(alb, c.rgb * uMode.y, c.a);
  c = layer(uImg[3], uImgR[3], p, dx, dy); alb = mix(alb, c.rgb * uMode.y, c.a);
  c = layer(uImg[2], uImgR[2], p, dx, dy); alb = mix(alb, c.rgb * uMode.y, c.a);
  c = layer(uImg[1], uImgR[1], p, dx, dy); alb = mix(alb, c.rgb * uMode.y, c.a);
  c = layer(uImg[0], uImgR[0], p, dx, dy); alb = mix(alb, c.rgb * uMode.y, c.a);

  float water = smoothstep(0.5, 1.0, nt.z);
  float ndl = max(dot(n, uSun), 0.0);
  // Photographs already contain shading; lean partly on the flat term so slopes are not darkened twice.
  float lam = mix(ndl, max(uSun.y, 0.0) * 0.5 + 0.5 * ndl, 0.45);
  float cs = 1.0;
  if (uCloudVis > 0.0 && uSun.y > 0.02) {
    vec3 q = vP + uSun * (uCloud.y + uCloud.z * 0.4 - vP.y) / uSun.y;
    cs = 1.0 - 0.72 * uCloudVis * smoothstep(0.0, 0.35, cloudDensity(q, 0.4)) * smoothstep(0.02, 0.12, uSun.y);
  }
  vec3 E = uSunCol * lam * vis * cs;
  vec3 amb = uAmb * (0.35 + 0.65 * nt.w) * (0.75 + 0.25 * n.y);
  amb += uMoonCol * max(dot(n, uMoonDir), 0.0);
  vec3 col = alb / PI * (E + amb);

  if (water > 0.0) {
    vec3 wn = vec3(0.0, 1.0, 0.0);
    vec3 R = reflect(-V, wn); R.y = abs(R.y) + 0.01;
    float fr = 0.02 + 0.98 * pow(1.0 - max(dot(V, wn), 0.0), 5.0);
    float sp = pow(max(dot(normalize(R), uSun), 0.0), 260.0);
    vec3 wc = mix(vec3(0.012, 0.035, 0.05) / PI * (E + amb), skyCol(normalize(R)), fr) + uSunCol * sp * vis * cs * 1.2;
    col = mix(col, wc, water * 0.85);
  }

  vec3 heat = vec3(0.0);
  if (uMode.w > 0.0) {
    vec2 a = texture(uHeat1, u1).ra, b = texture(uHeat0, u0).ra;
    float t = mix(a.x, b.x, w0) / uHeatC.x;
    float shade = 0.45 + 0.75 * max(dot(n, normalize(vec3(-0.5, 0.8, -0.45))), 0.0) * (0.4 + 0.6 * nt.w);
    float lum = dot(alb, vec3(0.3, 0.6, 0.1));
    heat = heatRamp(t) * mix(1.0, clamp(shade * (0.8 + 0.8 * lum), 0.0, 1.35), 0.75);
  }
  if (uMode.z > 0.0) {
    float q = vRaw / uMode.z, f = abs(fract(q - 0.5) - 0.5) / max(fwidth(q), 1e-5);
    float major = abs(fract(q / 5.0 - 0.5) - 0.5) / max(fwidth(q / 5.0), 1e-5);
    float ln = max((1.0 - smoothstep(0.4, 1.2, f)) * 0.35, (1.0 - smoothstep(0.8, 1.8, major)) * 0.6);
    ln *= 1.0 - smoothstep(0.25, 0.7, fwidth(q));
    col = mix(col, vec3(0.75, 0.62, 0.42) * (dot(col, vec3(0.33)) * 2.6 + 0.02 / uMode.x), ln * (1.0 - water));
  }

  // Air between the eye and the ground, lit by the sky behind it.
  vec3 ext = vec3(5.8, 13.5, 33.1) * 1e-6 * 0.55 + 6e-6;
  float hm = max(0.5 * (vP.y + uEye.y), 0.0);
  vec3 T = exp(-ext * dist * exp(-hm / 7000.0) * (uMode.w > 0.0 ? 0.35 : 1.0));
  vec3 dir = -V; dir.y = max(dir.y, 0.015);
  col = col * T + skyCol(normalize(dir)) * (1.0 - T);
  // The sunlight map is laid on after tone mapping so its colours match the legend exactly.
  vec3 disp = mix(tonemap(col * uMode.x), heat, uMode.w * w1 * exp(-dist * 4e-6));
  o = vec4(disp + (hash12(gl_FragCoord.xy) - 0.5) / 255.0, 1.0);
}
