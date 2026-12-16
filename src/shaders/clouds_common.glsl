uniform sampler3D uNoise;
uniform vec4 uCloud;   // coverage, base height, thickness, time
uniform float uCloudVis;
float cloudDensity(vec3 p, float h) {
  vec2 w = vec2(uCloud.w * 9.0, uCloud.w * 4.0);
  vec3 q = vec3(p.x + w.x, p.y, p.z + w.y);
  float big = texture(uNoise, q * vec3(1.0, 1.0, 1.0) / 14000.0).r;
  float cov = smoothstep(1.0 - uCloud.x * 0.92, 1.12 - uCloud.x * 0.62, big);
  float shape = smoothstep(0.0, 0.14, h) * smoothstep(1.0, 0.35, h);
  float det = texture(uNoise, q / 3100.0).g;
  return clamp(cov * shape - det * 0.42, 0.0, 1.0);
}
