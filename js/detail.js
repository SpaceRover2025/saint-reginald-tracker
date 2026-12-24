import * as THREE from 'three';

// One 45-degree tile per slot. The shader addresses each sampler with a
// constant index so this works on mobile WebGL implementations too.
const slots = [0, 1, 2, 3];
export const detailShader = `
  uniform sampler2D dayTiles[4], nightTiles[4];
  uniform vec2 tileOrigins[4];
  uniform float detailMix;
  void refineEarth(vec2 uv, inout vec3 albedo, inout vec3 lights) {
    if (detailMix <= 0.) return;
    vec2 cell = uv * vec2(8., 4.);
    vec2 offset;
    ${slots.map(i => `
    offset = cell - tileOrigins[${i}];
    if (all(lessThan(abs(offset - .5), vec2(.5)))) {
      vec2 edge = min(offset, 1. - offset);
      float amount = detailMix * smoothstep(0., .005, min(edge.x, edge.y));
      albedo = mix(albedo, texture2D(dayTiles[${i}], offset).rgb, amount);
      lights = mix(lights, texture2D(nightTiles[${i}], offset).rgb, amount);
      return;
    }`).join('')}
  }
`;

// Request detail only after the view settles. Keep the low-resolution
// mosaics resident, including when a file is missing or the network drops.
export function createDetail(renderer, asset, invalidate) {
  const uniforms = {
    dayTiles: {value: slots.map(() => null)},
    nightTiles: {value: slots.map(() => null)},
    tileOrigins: {value: slots.map(() => new THREE.Vector2(-2, -2))},
    detailMix: {value: 0}
  };
  const loader = new THREE.TextureLoader();
  const cache = slots.map(() => ({key: ''}));
  const maxTiles = navigator.deviceMemory <= 2 ? 1 : 4;
  const enabled = !navigator.connection?.saveData && renderer.capabilities.maxTextureSize >= 1536;
  let last = '', timer, closed = false;

  function clear(i) {
    cache[i] = {key: ''};
    uniforms.tileOrigins.value[i].set(-2, -2);
    for (const list of [uniforms.dayTiles.value, uniforms.nightTiles.value]) {
      list[i]?.dispose();
      list[i] = null;
    }
  }

  async function load(i, key) {
    clear(i);
    const entry = cache[i];
    entry.key = key;
    const results = await Promise.allSettled(['day', 'night'].map(layer =>
      loader.loadAsync(asset('detail/' + layer + '-' + key + '.webp'))));
    if (closed || entry !== cache[i] || results.some(r => r.status === 'rejected')) {
      for (const result of results) result.value?.dispose();
      // Keep the base map visible. A later visit to the region can retry
      // this pair after a network interruption without polling every frame.
      if (!closed && entry === cache[i]) entry.key = '';
      return;
    }
    const [day, night] = results.map(r => r.value);
    day.flipY = night.flipY = false;
    uniforms.dayTiles.value[i] = day;
    uniforms.nightTiles.value[i] = night;
    uniforms.tileOrigins.value[i].set(...key.split('-').map(Number));
    invalidate();
  }

  function update(camera, focal, zoom, target) {
    if (!enabled) return;
    const detail = focal / (camera.position.length() - 1);
    const mix = THREE.MathUtils.smoothstep(detail, 1200, 2350) *
      THREE.MathUtils.smoothstep(zoom, 1.1, 1.85);
    uniforms.detailMix.value = mix;
    const keys = [];
    if (mix > 0) {
      const pos = camera.position;
      const lat = target?.lat ?? Math.asin(pos.y / pos.length()) * 180 / Math.PI;
      const lon = target?.lon ?? Math.atan2(pos.x, pos.z) * 180 / Math.PI;
      const x = (lon + 180) / 45;
      const y = Math.min(3.99999, Math.max(0, (90 - lat) / 45));
      const neighbors = n => [Math.floor(n), Math.floor(n) + (n % 1 < .5 ? -1 : 1)];
      for (const row of neighbors(y)) {
        if (row < 0 || row >= 4) continue;
        for (const col of neighbors(x)) {
          if (keys.length >= maxTiles) break;
          keys.push(((col + 8) % 8) + '-' + row);
        }
      }
    }
    const key = keys.join(',');
    if (key === last) return;
    last = key;
    clearTimeout(timer);
    timer = setTimeout(() => {
      for (const id of keys) {
        if (cache.some(item => item.key === id)) continue;
        const i = cache.findIndex(item => !keys.includes(item.key));
        if (i >= 0) load(i, id);
      }
      if (!keys.length) slots.forEach(clear);
    }, keys.length ? 240 : 5000);
  }
  function destroy() {
    closed = true;
    clearTimeout(timer);
    slots.forEach(clear);
  }
  return { uniforms, update, destroy };
}
