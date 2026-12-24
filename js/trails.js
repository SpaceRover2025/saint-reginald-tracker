import * as THREE from 'three';
import { stops } from './flight.js';

const { lerp, smoothstep, DEG2RAD } = THREE.MathUtils;
const pole = new THREE.Vector3(0, 1, 0);

function unit({lat, lon}, out = new THREE.Vector3()) {
  const a = lat * DEG2RAD, b = lon * DEG2RAD;
  return out.set(Math.cos(a) * Math.sin(b), Math.sin(a), Math.cos(a) * Math.cos(b));
}

// Sample the same short great circles as flightAt. Bake both sides of a
// screen-space stroke once, then reveal the travelled prefix by draw range.
function itinerary() {
  const route = [pole, ...stops.map(p => unit(p)), pole];
  const positions = [], axes = [], distances = [], indices = [];
  let distance = 0;
  const legs = route.slice(1).map((end, i) => {
    const start = route[i], arc = start.angleTo(end);
    const axis = new THREE.Vector3().crossVectors(start, end).normalize();
    const steps = Math.ceil(arc / .01);
    const leg = { start, end, arc, steps, distance, vertex: positions.length / 3, index: indices.length };
    const v = new THREE.Vector3();
    for (let j = 0; j <= steps; j++) {
      const angle = arc * j / steps;
      v.copy(start).applyAxisAngle(axis, angle);
      const k = positions.length / 3;
      positions.push(v.x, v.y, v.z, v.x, v.y, v.z);
      axes.push(axis.x, axis.y, axis.z, axis.x, axis.y, axis.z);
      distances.push(distance + angle, distance + angle);
      if (j < steps) indices.push(k, k+2, k+1, k+1, k+2, k+3);
    }
    distance += arc;
    return leg;
  });
  const geometry = new THREE.BufferGeometry();
  geometry.setIndex(indices);
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('axis', new THREE.Float32BufferAttribute(axes, 3));
  geometry.setAttribute('travel', new THREE.Float32BufferAttribute(distances, 1));
  return { geometry, legs };
}

export function createTrails(scene, camera) {
  const { geometry, legs } = itinerary();
  const head = new THREE.Vector3();
  const uniforms = {
    size: { value: new THREE.Vector2() }, head: { value: head },
    endVertex: { value: 0 }, travelled: { value: 0 },
    dpr: { value: 1 }, diameter: { value: 0 }
  };
  const history = new THREE.Mesh(geometry, new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      uniform vec2 size;
      uniform vec3 head;
      uniform int endVertex;
      uniform float travelled;
      attribute vec3 axis;
      attribute float travel;
      varying float edge, facing, recent;
      void main() {
        vec3 p = gl_VertexID >= endVertex ? head : position;
        vec4 center = projectionMatrix * viewMatrix * vec4(p,1.);
        vec4 tangent = projectionMatrix * viewMatrix * vec4(cross(axis,p),0.);
        vec2 dir = (tangent.xy * center.w - center.xy * tangent.w) * size;
        vec2 normal = vec2(-dir.y, dir.x) / max(length(dir),.00001);
        facing = dot(p,cameraPosition)-1.;
        recent = 1. - smoothstep(.08,.38, travelled - travel);
        edge = (gl_VertexID % 2 == 0 ? -1. : 1.) * mix(2.5,5.,recent);
        center.xy += 2. * edge * normal * center.w / size;
        // Bias toward the camera so the full stroke clears the ground.
        center.z -= .00004;
        gl_Position = center;
      }
    `,
    fragmentShader: `
      varying float edge, facing, recent;
      void main() {
        if (facing < 0.) discard;
        float r = abs(edge);
        float width = mix(.8,1.55,recent);
        float core = 1.-smoothstep(width-.48,width+.48,r);
        float rim = 1.-smoothstep(width+.22,width+1.35,r);
        float glow = (1.-smoothstep(width+1.,5.,r)) * .32 * recent;
        vec3 halo = mix(vec3(1.,.62,.13),vec3(.03,.08,.19),rim);
        vec3 ink = mix(halo,vec3(1.,.79,.34),core);
        gl_FragColor = vec4(ink,mix(max(glow,.5*rim),.68+.32*recent,core));
      }
    `
  }));
  history.name = 'Flight history';
  history.renderOrder = -1;

  const dots = new THREE.BufferGeometry();
  const points = new THREE.BufferAttribute(new Float32Array(1536 * 3), 3);
  points.setUsage(THREE.DynamicDrawUsage);
  dots.setAttribute('position', points);
  const future = new THREE.Points(dots, new THREE.ShaderMaterial({
    uniforms, transparent: true, depthWrite: false,
    vertexShader: `
      uniform float dpr, diameter;
      void main() {
        gl_Position = projectionMatrix * viewMatrix * vec4(position,1.);
        gl_Position.z -= .00004;
        gl_PointSize = diameter * dpr;
      }
    `,
    fragmentShader: `
      void main() {
        float r = length(gl_PointCoord-.5);
        float core = 1.-smoothstep(.19,.31,r);
        float halo = 1.-smoothstep(.24,.50,r);
        gl_FragColor = vec4(mix(vec3(.03,.22,.29),vec3(.33,1.,.88),core), .4*halo+.4*core);
      }
    `
  }));
  future.name = 'Next leg';
  for (const overlay of [history, future]) {
    overlay.frustumCulled = false;
    overlay.visible = false;
    scene.add(overlay);
  }

  let leg, segment;
  function update(state) {
    history.visible = state.phase !== 'countdown';
    future.visible = state.phase === 'flight';
    if (!history.visible) return;
    leg = legs[state.stopCount];
    unit(state, head);
    const angle = Math.min(leg.arc, leg.start.angleTo(head));
    segment = Math.ceil(angle / leg.arc * leg.steps);
    geometry.setDrawRange(0, leg.index + segment * 6);
    uniforms.endVertex.value = leg.vertex + 2 * segment;
    // After returning home, give the whole route the same historical weight.
    uniforms.travelled.value = leg.distance + angle + (future.visible ? 0 : 1);
  }

  const a = new THREE.Vector3(), b = new THREE.Vector3(), point = new THREE.Vector3();
  const screen = new THREE.Matrix4(), from = new THREE.Vector4(), to = new THREE.Vector4();
  function draw({width, height, dpr = 1}) {
    if (!history.visible) return;
    uniforms.size.value.set(width, height);
    if (!future.visible) return;
    uniforms.dpr.value = dpr;
    // Walk backwards from the destination so the dots stay anchored as
    // the sleigh moves. Space them in pixels even on foreshortened arcs.
    screen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    const span = a.copy(leg.end).applyMatrix4(screen).sub(b.copy(head).applyMatrix4(screen));
    const length = Math.hypot(span.x * width, span.y * height) / 2;
    const scale = Number.isFinite(length) ? smoothstep(length, 15, 76) : 1;
    const spacing = lerp(4.4, 10, scale);
    uniforms.diameter.value = lerp(5.4, 9.4, scale);
    let count = 0, offset = spacing / 2;
    a.copy(leg.end);
    from.copy(a).applyMatrix4(screen);
    // At steep zooms some offscreen samples pass behind the camera.
    // Avoid unbounded projected lengths near the camera plane.
    const minDepth = (camera.position.length() - 1) * .25;
    const last = Math.max(0, segment - 1);
    for (let j = leg.steps - 1; j >= last && count < points.count; j--) {
      if (j === last) b.copy(head);
      else b.fromBufferAttribute(geometry.attributes.position, leg.vertex + j * 2);
      to.copy(b).applyMatrix4(screen);
      if (from.w > minDepth && to.w > minDepth && (a.dot(camera.position) >= 1 || b.dot(camera.position) >= 1)) {
        const x = from.x / from.w, y = from.y / from.w;
        const dx = to.x / to.w - x, dy = to.y / to.w - y;
        const pixels = Math.hypot(dx * width, dy * height) / 2;
        for (; offset < pixels && count < points.count; offset += spacing) {
          const t = offset / pixels;
          if (Math.abs(x + t * dx) > 1 || Math.abs(y + t * dy) > 1) continue;
          // Convert the pixel fraction back to a perspective-correct world fraction.
          point.lerpVectors(a, b, t * from.w / lerp(to.w, from.w, t)).normalize();
          if (point.dot(camera.position) >= 1) point.toArray(points.array, count++ * 3);
        }
        offset -= pixels;
      }
      a.copy(b);
      from.copy(to);
    }
    dots.setDrawRange(0, count);
    if (count) points.needsUpdate = true;
  }
  function destroy() {
    for (const overlay of [history, future]) {
      overlay.removeFromParent();
      overlay.geometry.dispose();
      overlay.material.dispose();
    }
  }
  return { update, draw, destroy };
}
