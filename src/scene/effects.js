// Gnister, ringe og fyrværkeri. Én partikelpulje og en lille ringpulje,
// så effekterne koster få draw calls uanset hvor meget der sker.
import * as THREE from '../../vendor/three/three.module.min.js';

// Puljen tæller fuldt med i punktbudgettet (6.000) sammen med stjerner og ruteprikker.
const CAPACITY = 3600;
const RING_COUNT = 10;
const SHELL_GRAVITY = 3.2;

const sparkVertex = `
  attribute float aSize;
  attribute float aAlpha;
  attribute vec3 aColor;
  uniform float uPixelRatio;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    gl_PointSize = aAlpha > 0.0 ? min(aSize * uPixelRatio * (36.0 / -mvPosition.z), 40.0 * uPixelRatio) : 0.0;
    vAlpha = aAlpha;
    vColor = aColor;
  }
`;

const sparkFragment = `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 centered = gl_PointCoord - 0.5;
    float distance = length(centered);
    float core = smoothstep(0.5, 0.0, distance);
    vec3 color = mix(vColor, vec3(1.0), pow(core, 4.0) * 0.7);
    gl_FragColor = vec4(color, pow(core, 1.6) * vAlpha);
  }
`;

export const FAMILY_COLORS = ['#FF7AC3', '#6FB4FF', '#FFC94D', '#5CE08A', '#FF8E53', '#FFFFFF'];

export function createEffects(shared, random) {
  const group = new THREE.Group();
  group.name = 'effects';

  const positions = new Float32Array(CAPACITY * 3);
  const colors = new Float32Array(CAPACITY * 3);
  const sizes = new Float32Array(CAPACITY);
  const alphas = new Float32Array(CAPACITY);
  const velocities = new Float32Array(CAPACITY * 3);
  const ages = new Float32Array(CAPACITY);
  const lifes = new Float32Array(CAPACITY);
  const baseSizes = new Float32Array(CAPACITY);
  const gravities = new Float32Array(CAPACITY);
  const drags = new Float32Array(CAPACITY);
  let cursor = 0;
  let alive = 0;

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aAlpha', new THREE.BufferAttribute(alphas, 1));
  const points = new THREE.Points(geometry, new THREE.ShaderMaterial({
    uniforms: { uPixelRatio: shared.pixelRatioUniform },
    vertexShader: sparkVertex,
    fragmentShader: sparkFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  }));
  points.frustumCulled = false;
  points.renderOrder = 20;
  group.add(points);

  const ringGeometry = new THREE.RingGeometry(0.86, 1, 72, 1);
  const rings = [];
  for (let i = 0; i < RING_COUNT; i += 1) {
    const ring = new THREE.Mesh(ringGeometry, new THREE.MeshBasicMaterial({
      color: '#FFC94D',
      transparent: true,
      opacity: 0,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide
    }));
    ring.visible = false;
    ring.renderOrder = 19;
    group.add(ring);
    rings.push({ mesh: ring, age: 1, life: 1, from: 0.3, to: 3, strength: 0.65 });
  }
  let ringCursor = 0;

  const scheduled = [];
  const shells = [];
  const color = new THREE.Color();
  const direction = new THREE.Vector3();
  const trailPoint = new THREE.Vector3();

  function emit({
    origin,
    count,
    speed = [1, 3],
    life = [0.6, 1.2],
    size = [3, 6],
    colors: palette = ['#FFC94D'],
    gravity = 0,
    drag = 1.6,
    cone = null,
    spread = 1,
    round = false
  }) {
    for (let n = 0; n < count; n += 1) {
      const i = cursor;
      cursor = (cursor + 1) % CAPACITY;
      if (cone) {
        direction.copy(cone.direction);
        direction.x += (random() - 0.5) * cone.width;
        direction.y += (random() - 0.5) * cone.width;
        direction.z += (random() - 0.5) * cone.width;
        direction.normalize();
      } else {
        const u = random() * 2 - 1;
        const angle = random() * Math.PI * 2;
        const s = Math.sqrt(1 - u * u);
        direction.set(s * Math.cos(angle), u, s * Math.sin(angle));
      }
      // Runde salver: næsten samme fart i alle retninger giver en pæn kugle af gnister.
      const spreadSpeed = round ? 0.85 + random() * 0.15 : random();
      const velocity = speed[0] + spreadSpeed * (speed[1] - speed[0]);
      positions[i * 3] = origin.x + (random() - 0.5) * 0.1 * spread;
      positions[i * 3 + 1] = origin.y + (random() - 0.5) * 0.1 * spread;
      positions[i * 3 + 2] = origin.z + (random() - 0.5) * 0.1 * spread;
      velocities[i * 3] = direction.x * velocity;
      velocities[i * 3 + 1] = direction.y * velocity;
      velocities[i * 3 + 2] = direction.z * velocity;
      ages[i] = 0;
      lifes[i] = life[0] + random() * (life[1] - life[0]);
      baseSizes[i] = size[0] + random() * (size[1] - size[0]);
      gravities[i] = gravity;
      drags[i] = drag;
      color.set(palette[Math.floor(random() * palette.length)]);
      colors[i * 3] = color.r;
      colors[i * 3 + 1] = color.g;
      colors[i * 3 + 2] = color.b;
      alphas[i] = 1;
      sizes[i] = baseSizes[i];
    }
    alive = Math.min(CAPACITY, alive + count);
    geometry.attributes.aColor.needsUpdate = true;
  }

  function ring(origin, { color: tint = '#FFC94D', from = 0.4, to = 3.2, life = 1.1, delay = 0, strength = 0.65 } = {}) {
    const entry = rings[ringCursor];
    ringCursor = (ringCursor + 1) % rings.length;
    entry.mesh.position.copy(origin);
    entry.mesh.material.color.set(tint);
    entry.age = -delay;
    entry.life = life;
    entry.from = from;
    entry.to = to;
    entry.strength = strength;
    entry.mesh.visible = false;
  }

  function schedule(delay, action) {
    scheduled.push({ delay, action });
  }

  // En raket, der stiger op med et glødende spor og springer ud i toppunktet.
  function launch({ from, to, duration = 1, trailColors = ['#FFE29A', '#FFC94D', '#FFFFFF'], onBurst }) {
    const velocity = to.clone().sub(from).divideScalar(duration);
    velocity.y += 0.5 * SHELL_GRAVITY * duration;
    shells.push({
      position: from.clone(),
      velocity,
      age: 0,
      duration,
      trailColors,
      trailDebt: 0,
      onBurst
    });
  }

  function updateShells(dt) {
    for (let i = shells.length - 1; i >= 0; i -= 1) {
      const shell = shells[i];
      const step = Math.min(dt, shell.duration - shell.age);
      shell.velocity.y -= SHELL_GRAVITY * step;
      shell.position.addScaledVector(shell.velocity, step);
      shell.age += step;
      shell.trailDebt += step * 70;
      while (shell.trailDebt >= 1) {
        shell.trailDebt -= 1;
        trailPoint.copy(shell.position).addScaledVector(shell.velocity, -random() * step);
        emit({
          origin: trailPoint,
          count: 1,
          speed: [0.05, 0.4],
          life: [0.35, 0.7],
          size: [3, 5.5],
          colors: shell.trailColors,
          gravity: 0.6,
          drag: 2
        });
      }
      if (shell.age >= shell.duration) {
        shells.splice(i, 1);
        shell.onBurst(shell.position.clone());
      }
    }
  }

  function update(dt, camera) {
    if (dt > 0) {
      updateShells(dt);
    }
    for (let i = scheduled.length - 1; i >= 0; i -= 1) {
      scheduled[i].delay -= dt;
      if (scheduled[i].delay <= 0) {
        const { action } = scheduled[i];
        scheduled.splice(i, 1);
        action();
      }
    }
    let living = 0;
    for (let i = 0; i < CAPACITY; i += 1) {
      if (alphas[i] <= 0) {
        continue;
      }
      ages[i] += dt;
      const t = ages[i] / lifes[i];
      if (t >= 1) {
        alphas[i] = 0;
        continue;
      }
      living += 1;
      const damping = Math.exp(-drags[i] * dt);
      velocities[i * 3] *= damping;
      velocities[i * 3 + 1] = velocities[i * 3 + 1] * damping - gravities[i] * dt;
      velocities[i * 3 + 2] *= damping;
      positions[i * 3] += velocities[i * 3] * dt;
      positions[i * 3 + 1] += velocities[i * 3 + 1] * dt;
      positions[i * 3 + 2] += velocities[i * 3 + 2] * dt;
      // Gnisterne holder lyset længe og slukker først til sidst.
      const fade = t < 0.1 ? 0 : (t - 0.1) / 0.9;
      alphas[i] = 1 - fade * fade;
      sizes[i] = baseSizes[i] * (1 - t * 0.35);
    }
    alive = living;
    geometry.attributes.position.needsUpdate = true;
    geometry.attributes.aAlpha.needsUpdate = true;
    geometry.attributes.aSize.needsUpdate = true;

    let ringsActive = 0;
    for (const entry of rings) {
      if (entry.age >= entry.life) {
        entry.mesh.visible = false;
        continue;
      }
      entry.age += dt;
      if (entry.age < 0) {
        ringsActive += 1;
        continue;
      }
      const t = Math.min(1, entry.age / entry.life);
      const eased = 1 - Math.pow(1 - t, 3);
      entry.mesh.visible = t < 1;
      entry.mesh.scale.setScalar(entry.from + (entry.to - entry.from) * eased);
      entry.mesh.material.opacity = Math.pow(1 - t, 1.5) * entry.strength;
      entry.mesh.quaternion.copy(camera.quaternion);
      if (t < 1) {
        ringsActive += 1;
      }
    }
    return alive > 0 || ringsActive > 0 || scheduled.length > 0 || shells.length > 0;
  }

  function clear() {
    alphas.fill(0);
    scheduled.length = 0;
    shells.length = 0;
    for (const entry of rings) {
      entry.age = entry.life;
      entry.mesh.visible = false;
    }
    alive = 0;
    geometry.attributes.aAlpha.needsUpdate = true;
  }

  return {
    group,
    emit,
    ring,
    schedule,
    launch,
    update,
    clear,
    isActive: () => alive > 0 || scheduled.length > 0 || shells.length > 0 || rings.some((entry) => entry.age < entry.life)
  };
}
