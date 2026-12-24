import * as THREE from 'three';
import { GLTFLoader } from '../vendor/GLTFLoader.js';
import { labels } from './labels.js';
import { createTrails } from './trails.js';
import { createDetail, detailShader } from './detail.js';

const { PI, sin, cos, sqrt, asin, atan, min, max, exp } = Math;
const { clamp, lerp, smoothstep } = THREE.MathUtils;
const RAD = PI / 180;
const X = new THREE.Vector3(1, 0, 0);
const Y = new THREE.Vector3(0, 1, 0);
const Z = new THREE.Vector3(0, 0, 1);
const asset = name => new URL('../assets/' + name, import.meta.url).href;
// Blender model units relative to an Earth radius of one. Only the camera
// moves when zooming. The seat and its photo inherit the same fixed scale.
const MODEL_SCALE = .023;
const ALTITUDE = 1 + 2.3 * MODEL_SCALE;
const FIT_ANGLE = 18 * RAD;
const SIDE_ANGLE = 30 * RAD;
// Each locked shot holds the same pose relative to the flight heading.
// Frame dimensions and offsets are fractions of the unobstructed map.
const SHOTS = {
  chase: { azimuth:-53, elevation:31, width:.79, height:.68, x:-.025, y:.052 },
  side:  { azimuth: -7, elevation:20, width:.88, height:.69, x:-.015, y:-.05 },
  front: { azimuth: 72, elevation:18, width:.81, height:.75, x:.015, y:0 },
  above: { azimuth:-24, elevation:58, width:.83, height:.75, x:-.02, y:-.012 }
};
const GLIDE_SECONDS = 4;
const POLAR_SUN = new THREE.Vector3(-.68,.74,.26).normalize();
const orbitDistance = (range, elevation) => Math.hypot(range*cos(elevation), ALTITUDE + range*sin(elevation));

// The Blender globe has Greenwich on +Z, east on +X, and the pole on +Y.
function unit({ lat, lon }, out = new THREE.Vector3()) {
  const a = lat * RAD, b = lon * RAD;
  return out.set(cos(a) * sin(b), sin(a), cos(a) * cos(b));
}

// Heading is a bearing on the tangent plane. Keep the previous tangent while
// crossing a pole or a new waypoint, then steer into the new bearing.
function navigatorFrame() {
  const up = new THREE.Vector3(), right = new THREE.Vector3(), side = new THREE.Vector3();
  const basis = new THREE.Matrix4(), target = new THREE.Quaternion();
  const orientation = new THREE.Quaternion();
  let lastTime;
  return (state, dt, cinematic) => {
    const resumed = Math.abs(state.now-lastTime) > 3000;
    lastTime = state.now;
    unit(state, up);
    if (state.phase === 'flight') {
      const h = (state.heading || 0) * RAD;
      side.set(cos(state.lon * RAD), 0, -sin(state.lon * RAD));
      right.crossVectors(up, side).multiplyScalar(cos(h)).addScaledVector(side, sin(h));
    } else {
      right.set(0, 0, 1).projectOnPlane(up).normalize();
      // Line up with the first meridian before departure so the opening
      // leg runs ahead of the team even at the pole's ambiguous bearing.
      if (state.phase === 'countdown' && state.next && Number.isFinite(state.launch-state.now)) {
        const progress = 1-smoothstep(state.launch-state.now,2000,25000);
        right.applyAxisAngle(Y,state.next.lon * RAD * progress);
      }
    }
    side.crossVectors(right, up).normalize();
    target.setFromRotationMatrix(basis.makeBasis(right, up, side));
    if (!dt || resumed) return orientation.copy(target);
    right.copy(X).applyQuaternion(orientation).projectOnPlane(up);
    if (right.lengthSq() < 1e-5) return orientation.copy(target);
    right.normalize();
    side.crossVectors(right, up);
    orientation.setFromRotationMatrix(basis.makeBasis(right, up, side));
    const limit = cinematic ? .26 : .56;
    return orientation.rotateTowards(target, min(dt * limit, orientation.angleTo(target) * (1-exp(-4*dt))));
  };
}

const sphereVertex = `
  varying vec3 vPosition;
  varying vec2 vUv;
  void main() {
    vPosition = position;
    vUv = uv;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.);
  }
`;

function setUpEarth(scene, day, night, common, detail) {
  const earth = scene.getObjectByName('Earth');
  const shell = scene.getObjectByName('Atmosphere');
  const sky = scene.getObjectByName('Sky');
  [earth, shell, sky].forEach(mesh => mesh.material.dispose());
  // Grade the day mosaic toward blue twilight, retaining the warm satellite
  // city lights on the dark side of the globe.
  earth.material = new THREE.ShaderMaterial({
    uniforms: { sun: common.sun, day: { value: day }, night: { value: night }, ...detail.uniforms },
    vertexShader: sphereVertex,
    fragmentShader: `
      uniform sampler2D day, night;
      ${detailShader}
      uniform vec3 sun;
      varying vec3 vPosition;
      varying vec2 vUv;
      void main() {
        vec3 n = normalize(vPosition);
        vec3 viewDir = normalize(cameraPosition - vPosition);
        float illumination = smoothstep(-.64,.85,dot(n,normalize(sun)));
        vec3 albedo = texture2D(day, vUv).rgb;
        vec3 dark = texture2D(night, vUv).rgb;
        refineEarth(vUv, albedo, dark);
        vec3 ground = albedo * vec3(.82, .96, 1.06) + vec3(.005,.044,.09);
        float water = smoothstep(.005, .16, albedo.b - albedo.r);
        ground += vec3(.015, .075, .16) * water;
        vec3 shade = min(dark,.30) * vec3(1.12,1.13,1.34) + ground * vec3(.16,.29,.4);
        vec3 rgb = mix(shade, ground, illumination);
        rgb += vec3(1.,.64,.23) * clamp(dark.r * 2.32 - .29, 0.,1.) * (.85-.66*illumination);
        // Preserve street-level variations in the night mosaic beneath the
        // gold route as the higher-resolution regional imagery resolves.
        vec3 city = vec3(.22,.31,.42)*ground + dark*vec3(.42,.35,.32);
        city += vec3(.16,.095,.03) * smoothstep(.10,.9,dark.r);
        rgb = mix(rgb, mix(city,ground,illumination), detailMix);
        float horizon = 1. - clamp(dot(n,viewDir),0.,1.);
        rgb = mix(rgb,vec3(.19,.58,.96),.67 * pow(horizon, 2.8));
        rgb += vec3(.53,.7,.83) * pow(horizon, 13.);
        gl_FragColor = vec4(rgb,1.);
      }
    `
  });
  shell.material = new THREE.ShaderMaterial({
    vertexShader: sphereVertex, transparent: true, depthWrite: false,
    side: THREE.BackSide, blending: THREE.AdditiveBlending,
    fragmentShader: `
      varying vec3 vPosition;
      void main() {
        vec3 d = normalize(vPosition - cameraPosition);
        float h = max(length(cross(cameraPosition,d))-1.,0.);
        vec3 halo = vec3(.22,.61,1.)*exp(-h*76.) + vec3(.29,.46,.55)*exp(-h*345.);
        gl_FragColor = vec4(halo*(1.-smoothstep(.034,.055,h)),1.);
      }
    `
  });
  shell.renderOrder = -2;
  sky.renderOrder = 1;
  sky.material = new THREE.ShaderMaterial({
    vertexShader: sphereVertex, uniforms: common, side: THREE.DoubleSide, depthWrite: false,
    fragmentShader: `
      uniform float clock, dpr;
      uniform vec2 size, offset;
      vec2 hash(vec2 p) {
        vec3 p3 = fract(vec3(p.xyx) * vec3(.1031,.1030,.0973));
        p3 += dot(p3,p3.yzx+33.33);
        return fract((p3.xx+p3.yz)*p3.zy);
      }
      float stars(vec2 p, float stepSize, float radius) {
        vec2 id = floor(p/stepSize);
        vec2 rnd = hash(id);
        vec2 delta = abs(fract(p/stepSize)-(.08+.84*rnd))*stepSize/radius;
        float lum = .25 + .75*rnd.x*rnd.x;
        float r = dot(delta,delta);
        float star = 1.-smoothstep(0.,2.4,r);
        if (radius>1.) {
          star += .29/(1.+.12*r)+.5/(1.+.17*r+abs(delta.x*delta.y)*23.);
          lum *= .83+.17*sin(clock*1.6+rnd.y*90.);
        }
        return star * lum;
      }
      void main() {
        vec2 p = gl_FragCoord.xy / dpr;
        vec2 uv = p / size;
        float x = p.x / max(size.y,450.);
        float y = uv.y;
        float t = clock*.075;
        vec3 rgb = mix(vec3(.039,.185,.32), vec3(.012,.032,.099), smoothstep(.17,.99,y));
        float path = .55+.065*sin(x*3.6 + t)+.057*sin(x*7.1+t*.7)+.018*cos(x*17.+t);
        float band = y-path;
        float ribbon = exp(-abs(band)*7.) * smoothstep(-.05,.012,band);
        ribbon *= .77+.15*sin(40.*x+sin(x*9.)*4.+t)+.08*sin(167.*x+t);
        rgb += vec3(.005,.215,.17)*ribbon + vec3(.01,.08,.17)*exp(-abs(band)*3.5);
        rgb += vec3(.16,.04,.2) * exp(-abs(y-.6-.17*cos(x*2.7))*7.)*.47;
        rgb += vec3(.75,.87,1.)*stars(p+offset,25.,.54);
        rgb += vec3(.9,.96,1.)*stars(p+1.7*offset,108.,1.06);
        rgb += (hash(gl_FragCoord.xy).x-.5)/255.;
        gl_FragColor = vec4(rgb,1.);
      }
    `
  });
  return sky;
}

// Pins, snow and the short-lived gold particles behind the runners.
function effects(scene, common) {
  function cloud(count, vertexShader, fragmentShader, order) {
    const geometry = new THREE.BufferGeometry();
    const positions = new THREE.BufferAttribute(new Float32Array(count * 3), 3);
    geometry.setAttribute('position', positions);
    const material = new THREE.ShaderMaterial({
      uniforms: common, vertexShader, fragmentShader, depthWrite: false, transparent: true
    });
    const points = new THREE.Points(geometry, material);
    points.frustumCulled = false;
    points.renderOrder = order;
    scene.add(points);
    return points;
  }
  const snow = cloud(240, `
    uniform float clock, dpr;
    uniform vec2 size;
    varying float fade;
    void main() {
      float i = float(gl_VertexID);
      float speed = fract(i*.56984);
      float x = fract(i*.754877+.011*sin(clock*.6+i)+clock*.003);
      float y = fract(i*.48731-clock*(10.+speed*24.)/size.y);
      gl_Position = vec4(2.*vec2(x,y)-1.,-.9,1.);
      gl_PointSize = (1.6 + 3.4*speed*speed)*dpr;
      fade = .22+.5*speed;
    }`, `
    varying float fade;
    void main() {
      gl_FragColor = vec4(.93,.97,1.,fade*(1.-smoothstep(.05,.5,length(gl_PointCoord-.5))));
    }`, 8);
  const locator = cloud(2, `
    uniform float dpr;
    uniform vec2 size;
    uniform vec3 currentStop;
    uniform vec3 selectedStop;
    uniform float beacon;
    flat varying int nextStop;
    void main() {
      nextStop = gl_VertexID;
      gl_Position = projectionMatrix * viewMatrix * vec4(position,1.);
      if (dot(normalize(position),cameraPosition)<1.) gl_Position.x = 3.*gl_Position.w;
      // Only merge truly coincident locations. Close-by stops are distinct.
      if (distance(selectedStop,position)<.000001) gl_Position.x = 3.*gl_Position.w;
      if (nextStop == 1 && dot(currentStop,cameraPosition)>=1.) {
        vec4 center = projectionMatrix * viewMatrix * vec4(currentStop,1.);
        vec2 delta = (center.xy/center.w - gl_Position.xy/gl_Position.w) * size;
        if (length(delta) < 42.) gl_Position.x = 3.*gl_Position.w;
      }
      // The entire flat point must sit in front of the curved surface.
      gl_Position.z -= .0006 * gl_Position.w;
      gl_PointSize = (nextStop==0 ? 44.+16.*beacon : 35.) * dpr;
    }`, `
    uniform float clock;
    uniform float beacon, flying;
    flat varying int nextStop;
    void main() {
      float r = length(gl_PointCoord-.5);
      float pulse = fract(clock*.64);
      float ring = 1.-smoothstep(.012,.032,abs(r-.18));
      float wave = (1.-smoothstep(.006,.021,abs(r-.18-.30*pulse)))*(1.-pulse);
      float core = 1.-smoothstep(.071,.097,r);
      vec3 ink = nextStop==0 ? vec3(1.,.79,.34) : vec3(.33,1.,.88);
      vec3 rgb = mix(vec3(.01,.06,.13),ink,max(core,max(wave,ring)));
      if (nextStop == 0) {
        rgb = mix(rgb,vec3(1.,.22,.19),core*beacon);
        rgb += core*beacon * (.28+.28*cos(clock*4.));
      }
      float strength = nextStop==0 ? max(flying,beacon) : 1.;
      gl_FragColor = vec4(rgb,max(1.-smoothstep(.19,.23,r),wave)*strength);
    }`, 1);
  locator.name = 'ReginaldBeacon';
  const glitter = cloud(190, `
    uniform float dpr, clock;
    uniform mat4 vehicle;
    varying float fade;
    void main() {
      float id = float(gl_VertexID);
      float age = fract(clock*.43 + id*.75488);
      float rx = sin(id*1.79);
      float spread = age * age;
      vec3 p = vec3(-1.22-age*(2.95+rx),.19-age*.46+sin(id*2.93)*(.09+spread*.51),.4*rx);
      gl_Position = projectionMatrix * viewMatrix * vehicle * vec4(p,1.);
      gl_PointSize = (3.+13.*pow(fract(id*.3782),4.))*dpr;
      fade = (1.-age*age)*(.74+.26*sin(clock*4.+id*6.5));
    }`, `
    varying float fade;
    void main() {
      vec2 p = abs(gl_PointCoord-.5);
      float r = length(p);
      float core = 1.-smoothstep(.025,.17,r);
      float crossLight = (1.-smoothstep(.001,.018,p.x*p.y))*(1.-smoothstep(.0,.5,r));
      gl_FragColor = vec4(1.,.7+.3*core,.25+.54*core, fade*max(crossLight,core));
    }`, 2);

  const v = new THREE.Vector3();
  function update(state) {
    snow.geometry.setDrawRange(0, min(240, Math.round(common.size.value.width * common.size.value.height / 7100)));
    const pins = locator.geometry.attributes.position;
    unit(state, common.currentStop.value).toArray(pins.array);
    if (state.next) unit(state.next, v).toArray(pins.array, 3);
    locator.geometry.setDrawRange(0, state.phase === 'flight' && state.next ? 2 : 1);
    pins.needsUpdate = true;
  }
  return { update, glitter };
}

function labelMetrics(ctx, place, role) {
  const selected = role === 'selected';
  const pinned = role === 'current' || role === 'next';
  const font = selected ? '700 16px Barlow, sans-serif' : pinned ? '700 15px Barlow, sans-serif' : place.type === 'water'
    ? 'italic 600 15px Georgia, serif' : '600 14px Barlow, sans-serif';
  ctx.font = font;
  const width = Math.ceil(ctx.measureText(place.name).width + (selected ? 32 : 12));
  const height = selected ? 50 : !pinned && place.type === 'city' ? 35 : 26;
  return { width, height, font, bottom: selected || height === 35 ? 6 : height / 2 };
}

function labelSprite(place, role, { width, height, font }) {
  const selected = role === 'selected';
  const water = place.type === 'water', city = place.type === 'city';
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  canvas.width = width * 2;
  canvas.height = height * 2;
  ctx.scale(2,2);
  ctx.lineJoin = 'round';
  if (selected) {
    ctx.beginPath();
    ctx.roundRect(1, 1, width - 2, 30, 10);
    ctx.fillStyle = '#091c38';
    ctx.fill();
    ctx.strokeStyle = '#ffda8c';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(width/2, 31);
    ctx.lineTo(width/2, height-6);
    ctx.stroke();
  }
  if (selected || (role === 'label' && city)) {
    ctx.beginPath();
    ctx.arc(width/2, height-6, selected ? 4 : 2.4, 0, 2*PI);
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#062140';
    ctx.stroke();
    ctx.fillStyle = selected ? '#ffd575' : '#fff8da';
    ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = font;
  const y = selected ? 16 : 13;
  ctx.lineWidth = 3.6;
  ctx.strokeStyle = 'rgba(5, 18, 39, .82)';
  ctx.strokeText(place.name, width/2, y);
  ctx.fillStyle = role === 'current' ? '#ffe29a' : role === 'next' ? '#85fff1' :
    selected ? '#fff' : water ? '#a3edff' : city ? '#fff' : '#fff1be';
  ctx.fillText(place.name, width/2, y);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.generateMipmaps = false;
  texture.minFilter = THREE.LinearFilter;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: texture, transparent: true, depthTest: false, depthWrite: false, toneMapped: false
  }));
  sprite.renderOrder = selected ? 10 : 3;
  return sprite;
}

function cartography(scene, camera, sleigh, bounds) {
  const places = [], cells = new Map(), boundsSphere = new THREE.Sphere();
  const frustum = new THREE.Frustum(), projection = new THREE.Matrix4();
  const byCoordinate = new Map();
  const key = (lat, lon) => lat + '/' + lon;
  for (const [index, item] of labels.entries()) {
    const p = { ...item, index, anchor: unit(item) };
    if (p.priority < 5) {
      places.push(p);
      if (!byCoordinate.has(key(p.lat, p.lon))) byCoordinate.set(key(p.lat, p.lon), p);
      continue;
    }
    // A 6° square fits in a spherical cap of radius 4.25°, even at the equator.
    const lat = Math.floor(p.lat / 6) * 6 + 3, lon = Math.floor(p.lon / 6) * 6 + 3;
    const id = key(lat, lon);
    if (!cells.has(id)) cells.set(id, { normal: unit({lat,lon}), members: [] });
    cells.get(id).members.push(p);
  }
  const local = [];
  const stop = point => point && byCoordinate.get(key(point.lat, point.lon));
  const projected = new THREE.Vector3();
  // Reserve individual sections so a diagonal formation leaves room
  // underneath for stop labels, especially from the chase camera.
  const segments = Math.ceil((bounds.max.x-bounds.min.x)/4);
  const sections = Array.from({length:segments}, (_, i) => Array.from({length:8}, (_, j) =>
    new THREE.Vector3(
      lerp(bounds.min.x,bounds.max.x,(i+(j&1))/segments),
      (j & 2 ? bounds.min : bounds.max).y,
      (j & 4 ? bounds.min : bounds.max).z
    )
  ));
  const occupied = [];
  const visible = [];
  const cache = new Map();
  const measure = document.createElement('canvas').getContext('2d');
  let selected;
  function select(lat, lon) {
    selected = byCoordinate.get(key(lat, lon));
    return selected;
  }
  function draw(view, tracking, state, zoom) {
    const { width, height, focal, centerX, centerY, freeHeight, freeWidth } = view;
    while (visible.length) visible.pop().visible = false;
    occupied.length = 0;
    camera.updateMatrixWorld();
    const distance = camera.position.length();
    const detail = focal / (distance-1);
    const level = detail < 320 ? 1 : detail < 480 ? 2 : detail < 920 ? 3 : detail < 2800 ? 4 : 5;
    const limit = tracking && state.phase !== 'flight' && zoom <= 1 ? min(3, level) : level;
    const padding = detail < 590 ? 30 : 13;
    // Reserve the sleigh's actual projected footprint, also in free view.
    const z = -projected.copy(sleigh.position).applyMatrix4(camera.matrixWorldInverse).z;
    if (sleigh.visible && z > 0 && sleigh.position.dot(camera.position) > .77) {
      sleigh.updateMatrixWorld();
      for (const corners of sections) {
        let l = Infinity, r = -Infinity, t = Infinity, b = -Infinity;
        for (const corner of corners) {
          projected.copy(corner).applyMatrix4(sleigh.matrixWorld).project(camera);
          const x = (projected.x+1)*width/2, y = (1-projected.y)*height/2;
          l = min(l,x); r = max(r,x); t = min(t,y); b = max(b,y);
        }
        occupied.push({ l,r,t,b });
      }
    }
    if (state.phase === 'flight') {
      for (const pin of [state, state.next]) {
        if (!pin || unit(pin, projected).dot(camera.position) < 1) continue;
        projected.project(camera);
        const x = (projected.x+1)*width/2, y = (1-projected.y)*height/2;
        occupied.push({l:x-10, r:x+10, t:y-10, b:y+10});
      }
    }
    const current = stop(state.current || state.previous);
    const next = state.phase === 'flight' && stop(state.next);
    const visit = (place, role) => {
      const chosen = role === 'selected', pinned = role === 'current' || role === 'next';
      if (!chosen && (place === selected || (!pinned && place.priority > limit))) return;
      const facing = place.anchor.dot(camera.position);
      if (facing < 1 + (pinned ? 0 : .09)*(distance-1)) return;
      projected.copy(place.anchor).project(camera);
      const x = (projected.x+1)*width/2, y = (1-projected.y)*height/2;
      if (Math.abs(x-centerX) > freeWidth/2 || Math.abs(y-centerY) > freeHeight/2) return;
      const metrics = (place[role] ??= labelMetrics(measure, place, role));
      const { width: w, height: h } = metrics;
      let l = x-w/2, r = l+w, b = y + metrics.bottom, t = b-h;
      const gap = pinned ? 2 : padding;
      function fits(dx, dy) {
        l = x-w/2 + dx; r = l+w; b = y+metrics.bottom+dy; t = b-h;
        return l >= centerX-freeWidth/2+3 && r <= centerX+freeWidth/2-14 &&
          t >= centerY-freeHeight/2 && b <= centerY+freeHeight/2 &&
          !occupied.some(box => box.r+gap > l && box.l-gap < r && box.t-5 < b && box.b+5 > t);
      }
      if (pinned && state.phase === 'flight') {
        const side = (role === 'next' ? 1 : -1) * (w/2+14);
        // Leave space for the sleigh's idle bob on small displays.
        const offset = tracking ? 21 : 0;
        if (!fits(side,offset) && !fits(-side,offset) &&
            !fits(side,38) && !fits(-side,38) && !fits(0,34) && !fits(0,-34) &&
            !fits(side,56) && !fits(-side,56) && !fits(0,70)) return;
      } else if (pinned && tracking) {
        if (!fits(0, 22) && !fits(0, 38)) return;
      } else if (!chosen && !fits(0,0)) {
        if (place.priority !== 1 || !selected || !fits(0,30)) return;
      }
      // Only retain a bounded set of recently visible text textures. No
      // sprite or GPU allocation is needed for labels culled above.
      let sprite = cache.get(metrics);
      if (sprite) cache.delete(metrics);
      else {
        sprite = labelSprite(place, role, metrics);
        sprite.position.copy(place.anchor);
        scene.add(sprite);
      }
      cache.set(metrics, sprite);
      sprite.center.set((x-l)/w, (b-y)/h);
      const depth = -projected.copy(place.anchor).applyMatrix4(camera.matrixWorldInverse).z;
      sprite.scale.set(w*depth/focal, h*depth/focal, 1);
      sprite.visible = true;
      visible.push(sprite);
      occupied.push({ l, r, t, b });
    };
    if (selected) visit(selected, 'selected');
    if (current) visit(current, 'current');
    if (next) visit(next, 'next');
    const maxCount = clamp(Math.floor(freeWidth*freeHeight / (tracking ? 52000 : 24500)), 4, 35);
    for (const place of places) {
      if (visible.length >= maxCount) break;
      if (place !== current && place !== next) visit(place, 'label');
    }
    if (limit === 5 && visible.length < maxCount) {
      local.length = 0;
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      frustum.setFromProjectionMatrix(projection);
      boundsSphere.radius = .075;
      for (const cell of cells.values()) {
        if (cell.normal.dot(camera.position) + distance * boundsSphere.radius < 1) continue;
        boundsSphere.center.copy(cell.normal);
        if (frustum.intersectsSphere(boundsSphere)) local.push(...cell.members);
      }
      local.sort((a,b) => a.index-b.index);
      for (const place of local) {
        if (visible.length >= maxCount) break;
        visit(place, 'label');
      }
    }
    while (cache.size > 80) {
      const [key, sprite] = cache.entries().next().value;
      cache.delete(key);
      sprite.removeFromParent();
      sprite.material.map.dispose();
      sprite.material.dispose();
    }
  }
  return { select, draw };
}

const wrapAngle = angle => Math.atan2(sin(angle), cos(angle));

// Camera-centred sphere coordinates. Intersecting the actual viewing ray lets
// us keep a selected point fixed under the pointer, even away from the centre.
function earthView() {
  const frame = new THREE.Quaternion(), euler = new THREE.Euler(0,0,0,'YXZ');
  let latitude = 0, longitude = 0, bearing = 0, returningNorth = false;
  function orient() {
    return frame.setFromEuler(euler.set(-latitude, longitude, -bearing));
  }
  function center(place) {
    latitude = place.lat * RAD;
    longitude = place.lon * RAD;
    bearing = 0;
    returningNorth = false;
    orient();
  }
  function sphereAt(point, view, zoom) {
    const { centerX, centerY, focal, radius } = view;
    const x = point.x-centerX, y = centerY-point.y;
    const direction = new THREE.Vector3(x, y, -focal).normalize();
    const distance = Math.hypot(1, focal/(zoom*radius));
    const disc = 1 - distance*distance*(direction.x**2 + direction.y**2);
    if (disc < 0) return null;
    direction.multiplyScalar(-distance * direction.z - sqrt(disc));
    direction.z += distance;
    return direction;
  }
  function anchor(point, view, zoom) {
    return sphereAt(point, view, zoom)?.applyQuaternion(frame);
  }
  function pin(world, point, view, zoom) {
    if (!world) return false;
    const local = sphereAt(point, view, zoom);
    if (!local) return false;
    local.applyAxisAngle(Z,-bearing);
    const lat = asin(clamp(world.y / Math.hypot(local.y,local.z), -1, 1)) -
      Math.atan2(local.y,local.z);
    const forward = cos(lat)*local.z - sin(lat)*local.y;
    const lon = Math.atan2(world.x,world.z) - Math.atan2(local.x,forward);
    // The inverse is ambiguous beyond either pole. Avoid jumping to the
    // opposite meridian when the user drags through the pole.
    if (Math.abs(lat) > PI/2 || Math.abs(wrapAngle(lon-longitude)) > PI/3) return false;
    latitude = lat;
    longitude = wrapAngle(lon);
    orient();
    return true;
  }
  function pan(dx, dy, view, zoom, point) {
    if (point && Math.abs(latitude) < 82*RAD) {
      const world = anchor({x:point.x-dx, y:point.y-dy}, view, zoom);
      if (pin(world,point,view,zoom)) return;
    }
    const k = (Math.hypot(1,view.focal/(view.radius*zoom))-1)/view.focal;
    const delta = (dy*cos(bearing) + dx*sin(bearing))*k;
    latitude = clamp(latitude+delta, -PI/2, PI/2);
    longitude = wrapAngle(longitude-(dx*cos(bearing)-dy*sin(bearing))*k/max(.14,cos(latitude)));
    orient();
  }
  function rotate(radians) {
    returningNorth = false;
    bearing = wrapAngle(bearing+radians);
    orient();
  }
  function step(ease) {
    if (returningNorth) {
      bearing *= 1-ease;
      if (Math.abs(bearing) < .0004) { bearing = 0; returningNorth = false; }
      orient();
    }
    return frame;
  }
  return { anchor, pin, pan, center, rotate, step, get bearing() { return bearing; },
    reset: () => { returningNorth = true; } };
}

function interaction(canvas, signal, { orbit, zoom, follow, resetNorth, turn, locked }) {
  const pointers = new Map();
  const listen = (type, fn, options = {}) => canvas.addEventListener(type, e => {
    if (locked()) pointers.clear();
    else fn(e);
  }, { signal, ...options });
  function local(e) {
    const rect = canvas.getBoundingClientRect();
    return {x:e.clientX-rect.left, y:e.clientY-rect.top};
  }
  function pinch() {
    const [a, b] = pointers.values();
    return {
      length: Math.hypot(b.x-a.x,b.y-a.y), angle: Math.atan2(b.y-a.y,b.x-a.x),
      center: {x:(a.x+b.x)/2, y:(a.y+b.y)/2}
    };
  }
  listen('pointerdown', event => {
    if (event.button !== 0 || pointers.size >= 2) return;
    canvas.setPointerCapture(event.pointerId);
    pointers.set(event.pointerId, { ...local(event), dragging: false });
  });
  listen('pointermove', event => {
    const p = pointers.get(event.pointerId);
    if (!p) return;
    const {x,y} = local(event);
    if (pointers.size === 2) {
      const before = pinch();
      Object.assign(p, { x, y });
      const after = pinch();
      if (min(before.length,after.length) > 8) {
        zoom(after.length / before.length, after.center, before.center, wrapAngle(before.angle-after.angle));
      }
    } else {
      if (!p.dragging && Math.hypot(x-p.x, y-p.y) < 3) return;
      if (event.shiftKey) turn(-(x-p.x) * .008);
      else orbit(x-p.x, y-p.y, {x,y});
      Object.assign(p, { x, y, dragging: true });
    }
  });
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    listen(type, e => pointers.delete(e.pointerId));
  }
  // Cancel the browser's fling only on the interactive map. A fast swipe
  // can otherwise swallow the first tap on the follow button in Chrome.
  listen('touchmove', e => {
    if (e.cancelable) e.preventDefault();
  }, { passive: false });
  listen('wheel', e => {
    e.preventDefault();
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? 300 : 1);
    zoom(exp(-clamp(delta, -160, 160) * (e.ctrlKey ? .008 : .0018)), local(e));
  }, { passive: false });
  listen('dblclick', e => zoom(e.shiftKey ? 1/1.65 : 1.65, local(e)));
  listen('keydown', e => {
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    switch (e.key) {
      case 'ArrowLeft': orbit(64, 0); break;
      case 'ArrowRight': orbit(-64, 0); break;
      case 'ArrowUp': orbit(0, 64); break;
      case 'ArrowDown': orbit(0, -64); break;
      case '+': case '=': zoom(1.2); break;
      case '-': case '_': zoom(1 / 1.2); break;
      case 'Home': follow(); break;
      case 'n': case 'N': resetNorth(); break;
      default: return;
    }
    e.preventDefault();
  });
}

// Project the long formation in its local flight frame. A sphere would
// leave excessive headroom in landscape and crop the lead cat on a turn.
function formation(bounds) {
  const pivot = bounds.getCenter(new THREE.Vector3()).x * MODEL_SCALE;
  const corners = Array.from({length:8}, (_, i) => new THREE.Vector3(
    (i&1 ? bounds.min : bounds.max).x,
    (i&2 ? bounds.min : bounds.max).y - 1.18,
    (i&4 ? bounds.min : bounds.max).z
  ).multiplyScalar(MODEL_SCALE).applyAxisAngle(Z,.035));
  const points = corners.map(() => new THREE.Vector3());
  const box = { x: 0, y: 0, width: 0, height: 0 };
  let near;
  function rotate(azimuth, elevation) {
    const ca = cos(azimuth), sa = sin(azimuth), ce = cos(elevation), se = sin(elevation);
    near = 0;
    for (let i=0; i<points.length; i++) {
      const {x,y,z} = corners[i];
      const depth = (x-pivot)*sa + z*ca;
      points[i].set((x-pivot)*ca-z*sa, y*ce-depth*se, y*se+depth*ce);
      near = max(near, points[i].z);
    }
  }
  function project(range, focal) {
    let l = Infinity, r = -Infinity, t = -Infinity, b = Infinity;
    for (const p of points) {
      const scale = focal/(range-p.z);
      l = min(l,p.x*scale); r = max(r,p.x*scale);
      t = max(t,p.y*scale); b = min(b,p.y*scale);
    }
    box.x = (l+r)/2;
    box.y = (t+b)/2;
    box.width = r-l;
    box.height = t-b;
    return box;
  }
  function fit(width,height,focal,gliding = false) {
    let lo = near, hi = near + 1;
    while (project(hi,focal).width > width || box.height > height) hi *= 2;
    for (let i=0; i<16; i++) {
      const range = .5*(lo+hi);
      project(range,focal);
      // Round off the change of framing constraint as the long formation
      // turns from horizontal to diagonal. Both axes still fit the frame.
      const outside = gliding ? (box.width/width)**8 + (box.height/height)**8 > 1 :
        box.width > width || box.height > height;
      if (outside) lo = range;
      else hi = range;
    }
    return hi;
  }
  return { pivot, rotate, project, fit, get near() { return near; } };
}

function layout(canvas, frame, renderer, camera, common, team) {
  const width = max(1, canvas.clientWidth), height = max(1, canvas.clientHeight);
  const bounds = canvas.getBoundingClientRect();
  const rect = frame?.getBoundingClientRect();
  const hasFrame = rect && rect.width && rect.height;
  const freeWidth = hasFrame ? rect.width : width;
  const freeHeight = hasFrame ? rect.height : height;
  const centerX = hasFrame ? rect.left - bounds.left + freeWidth/2 : width/2;
  const centerY = hasFrame ? rect.top - bounds.top + freeHeight/2 : height/2;
  const focal = max(height * 1.25, width * .82);
  const dpr = min(window.devicePixelRatio || 1, 2, sqrt(2900000 / (width * height)));
  common.dpr.value = dpr;
  common.size.value.set(width, height);
  renderer.setPixelRatio(dpr);
  renderer.setSize(width, height, false);
  camera.fov = 2 * atan(height / (2 * focal)) / RAD;
  camera.aspect = width / height;
  const heroWidth = min(.42 * freeWidth, .413 * freeHeight, 320);
  team.rotate(SIDE_ANGLE,FIT_ANGLE);
  const range = team.fit(.83*freeWidth,.66*freeHeight,focal);
  const normalDistance = orbitDistance(range, FIT_ANGLE);
  const closeRange = max(4.8*MODEL_SCALE*focal/(.54*freeWidth), 3*MODEL_SCALE*focal/(.56*freeHeight));
  const closestFollow = orbitDistance(min(closeRange,range*.64), FIT_ANGLE);
  const radius = focal / sqrt(normalDistance*normalDistance - 1);
  const fit = min(min(freeHeight, freeWidth) * .44, radius*.65);
  const followMax = focal / (radius * sqrt(closestFollow*closestFollow - 1));
  const nearest = 1 + focal / 9600;
  const maxZoom = focal / (radius * sqrt(nearest*nearest - 1));
  return { width, height, centerX, centerY, focal, radius, fit, freeHeight, freeWidth, heroWidth,
    dpr, range, minZoom: fit/radius, maxZoom, followMax };
}

export async function createGlobe(canvas, { onFollowChange, onBearingChange, onError } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false });
  const loader = new GLTFLoader(), textures = new THREE.TextureLoader();
  const compact = renderer.capabilities.maxTextureSize < 4096 || navigator.connection?.saveData ||
    (navigator.deviceMemory <= 4 && window.innerWidth < 740);
  const files = [
    loader.loadAsync(asset('earth.glb')),
    loader.loadAsync(asset('sleigh.glb')),
    textures.loadAsync(asset(compact ? 'earth-small.jpg' : 'earth.jpg')),
    textures.loadAsync(asset('night.jpg')),
    textures.loadAsync(asset('reginald.png'))
  ];
  const [world, vehicle, day, night, photo] = await Promise.all(files).catch(error => {
    renderer.dispose();
    throw error;
  });
  const scene = world.scene, camera = world.cameras[0];
  const sleigh = vehicle.scene;
  const bounds = new THREE.Box3().setFromObject(sleigh, true);
  bounds.max.y = max(bounds.max.y,2.7);
  const mixer = vehicle.animations.length ? new THREE.AnimationMixer(sleigh) : null;
  if (mixer) {
    // Enclose the full running cycle, independent of its current pose.
    bounds.expandByPoint(new THREE.Vector3(-2.4, 0, -1.25));
    bounds.expandByPoint(new THREE.Vector3(20, 2.8, 1.25));
    for (const clip of vehicle.animations) mixer.clipAction(clip).play();
    mixer.update(0);
  }
  const team = formation(bounds);
  const common = {
    beacon: { value: 0 }, flying: { value: 0 },
    clock: { value: 0 }, dpr: { value: 1 }, size: { value: new THREE.Vector2() },
    sun: { value: POLAR_SUN.clone() }, currentStop: { value: new THREE.Vector3() },
    selectedStop: { value: new THREE.Vector3() },
    offset: { value: new THREE.Vector2() }, vehicle: { value: sleigh.matrixWorld }
  };
  day.flipY = night.flipY = false;
  day.anisotropy = min(8, renderer.capabilities.getMaxAnisotropy());
  night.anisotropy = min(4, day.anisotropy);
  const detail = createDetail(renderer, asset, () => { dirty = true; });
  const sky = setUpEarth(scene, day, night, common, detail);
  const overlays = effects(scene, common);
  const trails = createTrails(scene, camera);
  for (const light of ['Key', 'Fill', 'Rim']) camera.add(scene.getObjectByName(light));
  scene.getObjectByName('Fill').intensity = 1.5;
  photo.colorSpace = THREE.SRGBColorSpace;
  const cat = new THREE.Sprite(new THREE.SpriteMaterial({
    map: photo, alphaTest: .035, depthWrite: true, toneMapped: false
  }));
  // Tuck only the bottom corners into the bench when viewed head-on.
  cat.material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace('#include <alphatest_fragment>', `
      float edge = abs(vMapUv.x-.5);
      float halfSeat = .31 + .22*smoothstep(0.,.27,vMapUv.y);
      diffuseColor.a *= 1.-smoothstep(halfSeat-.02,halfSeat,edge);
      #include <alphatest_fragment>
    `);
  };
  const seat = sleigh.getObjectByName('ReginaldSeat');
  const catHeight = (seat.userData.spriteHeight || 1.65) * 1.085;
  cat.scale.set(catHeight * photo.image.width / photo.image.height, catHeight, 1);
  cat.center.set(.5, .13);
  seat.add(cat);
  scene.add(sleigh);
  sleigh.scale.setScalar(MODEL_SCALE);
  const materials = new Map();
  sleigh.traverse(node => {
    if (node.material) materials.set(node.material, node.material.transparent);
  });
  let lastOpacity = 1;
  function crossfade(opacity) {
    if (opacity === lastOpacity) return;
    lastOpacity = opacity;
    common.beacon.value = 1-opacity;
    sleigh.visible = opacity > 0;
    for (const [material, alpha] of materials) {
      const transparent = alpha || opacity < 1;
      if (transparent !== material.transparent) {
        material.transparent = transparent;
        material.needsUpdate = true;
      }
      material.opacity = opacity;
    }
  }
  const map = cartography(scene, camera, sleigh, bounds);

  const frame = document.getElementById('globe-frame');
  const controller = new AbortController();
  const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
  let view, previousTime = 0, dirty = true, running = true, raf;
  let state = { phase: 'countdown', lat: 90, lon: 0 };
  const resize = () => {
    view = layout(canvas, frame, renderer, camera, common, team);
    overlays.update(state);
    dirty = true;
  };
  const observer = new ResizeObserver(resize);
  observer.observe(canvas);
  if (frame) observer.observe(frame);
  window.addEventListener('resize', resize, { signal: controller.signal });
  reduced.addEventListener('change', () => { dirty = true; }, { signal: controller.signal });
  resize();

  const navigate = navigatorFrame();
  const surface = earthView();
  const orbitFrame = new THREE.Quaternion(), desired = new THREE.Quaternion();
  const yaw = new THREE.Quaternion();
  const rotation = new THREE.Quaternion(), normal = new THREE.Vector3();
  const angles = new THREE.Euler(0,0,0,'YXZ');
  let previousBearing = NaN, zoomAnchor;
  let tracking = true, targetZoom = 1, currentZoom = 1, focus = 1, cinematic = null;
  let destination = null, glide = null;
  let azimuth = SIDE_ANGLE, elevation = 0;
  let selected;
  function select(lat, lon) {
    selected = map.select(lat, lon);
    const target = common.selectedStop.value;
    if (selected) target.copy(selected.anchor);
    else target.set(0,0,0);
  }
  const setTracking = value => {
    if (value === tracking) return;
    tracking = value;
    dirty = true;
    onFollowChange?.(value);
  };
  function orbit(dx, dy, point) {
    if (tracking) {
      azimuth -= dx * PI / max(210, view.heroWidth);
      elevation = clamp(elevation + dy * .005, -17 * RAD, 25 * RAD);
    } else {
      select();
      zoomAnchor = null;
      surface.pan(dx,dy,view,currentZoom,point);
    }
    common.offset.value.x += dx * .22;
    common.offset.value.y -= dy * .22;
    dirty = true;
  }
  function turn(radians) {
    if (tracking) azimuth += radians;
    else surface.rotate(radians);
    zoomAnchor = null;
    dirty = true;
  }
  function zoom(factor, point, before = point, twist = 0) {
    if (cinematic) return;
    if (Number.isFinite(factor) && factor > 0) {
      targetZoom = clamp(targetZoom * factor, view.minZoom, tracking ? view.followMax : view.maxZoom);
      zoomAnchor = null;
      if (!tracking && point) {
        const world = surface.anchor(before, view, currentZoom);
        if (twist) surface.rotate(twist);
        if (world) {
          surface.pin(world, point, view, currentZoom);
          zoomAnchor = {world,point};
        }
      }
      dirty = true;
    }
  }
  function follow() {
    if (cinematic) return;
    setTracking(true);
    select();
    azimuth = SIDE_ANGLE;
    elevation = 0;
    zoomAnchor = null;
    targetZoom = 1;
    dirty = true;
  }
  function explore() {
    if (cinematic) return;
    surface.center(state);
    setTracking(false);
    zoomAnchor = null;
    dirty = true;
  }
  function resetNorth() {
    if (cinematic) return;
    if (tracking) explore();
    zoomAnchor = null;
    surface.reset();
    dirty = true;
  }
  function focusPlace(lat, lon, amount) {
    if (cinematic || !Number.isFinite(lat) || !Number.isFinite(lon)) return;
    setTracking(false);
    select(lat, lon);
    surface.center({lat,lon});
    zoomAnchor = null;
    focus = 0;
    const distance = 1 + view.focal / (2.35 * view.freeHeight);
    const regionalZoom = view.focal / (view.radius * sqrt(distance*distance - 1));
    targetZoom = clamp(amount ?? regionalZoom, view.minZoom, view.maxZoom);
    dirty = true;
  }
  function setCinematic(enabled, angle = 'chase') {
    const shot = enabled ? (Object.hasOwn(SHOTS, angle) ? SHOTS[angle] : SHOTS.chase) : null;
    if (destination === shot) return;
    destination = shot;
    glide = null;
    // A new choice while gliding starts at the actual rendered pose. A
    // stream opened on a preset starts there on its very first frame.
    if (shot && cinematic && !reduced.matches) {
      glide = { from: cinematic, elapsed: 0, turn: wrapAngle((shot.azimuth-cinematic.azimuth)*RAD)/RAD };
      cinematic = { ...cinematic };
    } else cinematic = shot;
    if (!cinematic) return follow();
    setTracking(true);
    select();
    targetZoom = currentZoom = focus = 1;
    azimuth = cinematic.azimuth * RAD;
    elevation = 0;
    zoomAnchor = null;
    dirty = true;
  }
  function advanceGlide(dt) {
    if (!glide) return;
    glide.elapsed += dt;
    if (glide.elapsed >= GLIDE_SECONDS || reduced.matches) {
      cinematic = destination;
      glide = null;
    } else {
      const u = smoothstep(glide.elapsed,0,GLIDE_SECONDS);
      cinematic.azimuth = glide.from.azimuth + glide.turn*u;
      for (const key of ['elevation','x','y','width','height']) {
        cinematic[key] = lerp(glide.from[key],destination[key],u);
      }
    }
    azimuth = cinematic.azimuth*RAD;
  }
  interaction(canvas, controller.signal, { orbit, zoom, follow, turn, resetNorth, locked: () => cinematic });

  // Work in a moving local frame. The camera orbits the globe at a distance
  // defined by its projected radius. A pitch toward the sleigh keeps the
  // horizon in view on tall screens without stretching the photo or planet.
  function render(dt) {
    advanceGlide(dt);
    const first = !dt || reduced.matches;
    const ease = first ? 1 : 1 - exp(-10 * dt);
    targetZoom = clamp(targetZoom, view.minZoom, tracking ? view.followMax : view.maxZoom);
    currentZoom = lerp(currentZoom, targetZoom, first ? 1 : 1 - exp(-15*dt));
    if (tracking) currentZoom = min(currentZoom, view.followMax);
    if (Math.abs(currentZoom - targetZoom) < .0001) currentZoom = targetZoom;
    focus = lerp(focus, tracking ? 1 : 0, ease);
    const { width, height, centerX, centerY, focal, radius, fit, freeHeight } = view;
    const overview = 1 - smoothstep(currentZoom, fit / radius, 1);
    const heading = navigate(state, first ? 0 : dt, cinematic);
    const mapDistance = Math.hypot(1, focal / (radius * currentZoom));
    let range = sqrt(max(0, mapDistance**2 - (ALTITUDE*cos(FIT_ANGLE))**2)) - ALTITUDE*sin(FIT_ANGLE);
    const elev = cinematic ? cinematic.elevation * RAD :
      lerp(clamp(FIT_ANGLE + elevation, 4*RAD, 50*RAD), 52*RAD, overview);
    const close = tracking && !cinematic ? smoothstep(view.range/range,1,1.65) : 0;
    const centered = focus*(1-overview);
    let offsetX = 0, offsetY = 0;
    if (tracking) {
      team.rotate(azimuth,elev);
      if (cinematic) range = team.fit(cinematic.width*view.freeWidth,cinematic.height*freeHeight,focal,true);
      else if (close < 1) range = max(range,team.fit(.89*view.freeWidth,.78*freeHeight,focal)*(1-close));
      // Zooming past the group portrait moves the pivot to Reginald's seat.
      // Keep enough separation to circle around even when facing the team.
      if (close) range = max(range, team.near+max(0,close*team.pivot*sin(azimuth)*cos(elev))+.08);
      if (close < 1) {
        const box = team.project(range,focal);
        offsetX = box.x * centered * (1-close);
        offsetY = box.y * centered * (1-close);
      }
    }
    const distance = tracking ? orbitDistance(range,elev) : mapDistance;
    const pitch = asin(min(1, ALTITUDE * cos(elev) / distance));
    const t = common.clock.value;
    const bob = reduced.matches ? 0 : .045 * sin(t * 1.65);
    const orientation = desired.copy(heading).multiply(yaw.setFromAxisAngle(Y, azimuth));
    if (tracking) {
      orientation.multiply(rotation.setFromAxisAngle(X, -elev - pitch));
      orbitFrame.slerp(orientation, focus > .999 ? 1 : ease);
    } else {
      if (zoomAnchor) {
        surface.pin(zoomAnchor.world, zoomAnchor.point, view, currentZoom);
        if (currentZoom === targetZoom) zoomAnchor = null;
      }
      orbitFrame.slerp(surface.step(ease), focus < .001 ? 1 : ease);
    }
    if (onBearingChange) {
      angles.setFromQuaternion(orbitFrame);
      const headingAngle = !tracking && focus < .01 ? surface.bearing : -angles.z;
      const bearing = Math.round(headingAngle / RAD * 10) / 10;
      if (bearing !== previousBearing) {
        previousBearing = bearing;
        onBearingChange(bearing);
      }
    }
    camera.position.copy(Z).applyQuaternion(orbitFrame).multiplyScalar(distance);
    camera.position.addScaledVector(normal.copy(X).applyQuaternion(heading), team.pivot*centered*(1-close));
    view.distance = camera.position.length();
    camera.quaternion.copy(orbitFrame).multiply(rotation.setFromAxisAngle(X, focus * pitch * (1-overview)));
    const x = centerX - offsetX + (cinematic ? view.freeWidth*cinematic.x : 0);
    const y = centerY + offsetY + (cinematic ? freeHeight*cinematic.y : -freeHeight*.045*centered);
    camera.setViewOffset(width, height, width/2 - x, height/2 - y, width, height);
    sky.position.copy(camera.position);
    sleigh.quaternion.copy(heading);
    sleigh.rotateZ(.035 + bob * .35);
    sleigh.position.copy(unit(state, normal)).multiplyScalar(ALTITUDE + bob * MODEL_SCALE);
    sleigh.position.addScaledVector(normal.copy(Y).applyQuaternion(sleigh.quaternion), -1.18 * MODEL_SCALE);
    // Keep the billboard in front of the seat cushion from high camera angles.
    const aerial = cinematic ? smoothstep(cinematic.elevation, 35, SHOTS.above.elevation) : 0;
    cat.center.y = lerp(.13,.24,aerial);
    cat.position.copy(Z).applyQuaternion(camera.quaternion)
      .applyQuaternion(rotation.copy(sleigh.quaternion).invert()).multiplyScalar(.36);
    // The map leaves surface features readable at any magnification. In
    // Follow, transition to that same beacon as the vehicle recedes.
    const relative = (currentZoom-view.minZoom)/(1-view.minZoom);
    const opacity = smoothstep(relative,.10,.45) * smoothstep(focus,.2,.95);
    // In the aerial shot the ground pin would be drawn on top of the seat.
    common.flying.value = state.phase === 'flight' ? 1-aerial : 0;
    crossfade(opacity);
    if (mixer && sleigh.visible && !reduced.matches) {
      mixer.update(dt * (state.phase === 'flight' ? 1 : .33));
    }
    overlays.glitter.visible = opacity > .85 && state.phase !== 'complete';
    detail.update(camera, focal, currentZoom, tracking ? state : null);
    map.draw(view, tracking, state, currentZoom);
    trails.draw(view);
    renderer.render(scene, camera);
  }
  function animate(now) {
    if (!running) return;
    raf = requestAnimationFrame(animate);
    const delta = now - previousTime;
    if (!dirty && reduced.matches) return;
    if (!reduced.matches && delta < (view.width < 760 ? 30 : 15)) return;
    const dt = previousTime ? min(delta * .001, .1) : 0;
    previousTime = now;
    if (!reduced.matches) common.clock.value += dt;
    dirty = false;
    try {
      render(dt);
    } catch (error) {
      destroy();
      onError?.(error);
    }
  }
  function destroy() {
    if (!running) return;
    running = false;
    cancelAnimationFrame(raf);
    observer.disconnect();
    controller.abort();
    trails.destroy();
    detail.destroy();
    mixer?.stopAllAction();
    mixer?.uncacheRoot(sleigh);
    const resources = new Set([photo, day, night]);
    scene.traverse(node => {
      if (node.geometry) resources.add(node.geometry);
      if (node.material) {
        resources.add(node.material);
        if (node.material.map) resources.add(node.material.map);
      }
    });
    resources.forEach(resource => resource.dispose());
    renderer.dispose();
  }
  canvas.addEventListener('webglcontextrestored', () => { dirty = true; }, { signal: controller.signal });
  raf = requestAnimationFrame(animate);
  return {
    update(value) {
      if (!running || !Number.isFinite(value?.lat) || !Number.isFinite(value?.lon)) return;
      const changed = value.phase !== state.phase || value.lat !== state.lat || value.lon !== state.lon;
      state = value;
      trails.update(state);
      // Blend between polar blue hour and solstice sunlight over the
      // last 15 seconds before takeoff and the final approach home.
      const solar = state.phase === 'flight' ? smoothstep(state.finish-state.now,0,15000) :
        state.phase === 'countdown' ? 1-smoothstep(state.launch-state.now,0,15000) : 0;
      if (solar > 0) {
        unit({lat: -23.4, lon: 180 - 360 * (state.now % 86400000) / 86400000}, common.sun.value)
          .lerp(POLAR_SUN,1-solar).normalize();
      } else common.sun.value.copy(POLAR_SUN);
      if (changed || !previousTime) {
        overlays.update(state);
        dirty = true;
      }
    },
    follow, zoom, resetNorth, setCinematic, focus: focusPlace, toggleFollow: () => tracking ? explore() : follow(), destroy
  };
}
