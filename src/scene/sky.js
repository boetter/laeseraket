// Stjernelag i forskellige dybder (parallakse), tågeskyer og små svævende detaljer.
import * as THREE from '../../vendor/three/three.module.min.js';
import { createToonMaterial } from './materials.js';
import { createRandom, makeNebulaTexture } from './textures.js';

const starVertex = `
  attribute float aSize;
  attribute float aPhase;
  attribute vec3 aColor;
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uTwinkle;
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    float twinkle = 0.62 + 0.38 * sin(uTime * (0.9 + aPhase * 0.25) + aPhase * 6.2831);
    vAlpha = mix(0.8, twinkle, uTwinkle);
    vColor = aColor;
    gl_PointSize = aSize * uPixelRatio * (0.75 + 0.25 * vAlpha);
  }
`;

const starFragment = `
  varying float vAlpha;
  varying vec3 vColor;
  void main() {
    vec2 centered = gl_PointCoord - 0.5;
    float distance = length(centered);
    float core = smoothstep(0.5, 0.0, distance);
    float sparkle = max(0.0, 1.0 - abs(centered.x) * 14.0) * max(0.0, 1.0 - abs(centered.y) * 2.2)
      + max(0.0, 1.0 - abs(centered.y) * 14.0) * max(0.0, 1.0 - abs(centered.x) * 2.2);
    float alpha = (pow(core, 2.4) + sparkle * 0.35) * vAlpha;
    gl_FragColor = vec4(vColor, alpha);
  }
`;

const STAR_TINTS = ['#FFFFFF', '#FFFFFF', '#DCE6FF', '#C9D6FF', '#FFE9C9', '#E6DAFF'];

function createStarLayer(shared, random, { count, box, sizeRange }) {
  const positions = new Float32Array(count * 3);
  const sizes = new Float32Array(count);
  const phases = new Float32Array(count);
  const colors = new Float32Array(count * 3);
  const color = new THREE.Color();
  for (let i = 0; i < count; i += 1) {
    positions[i * 3] = box.x[0] + random() * (box.x[1] - box.x[0]);
    positions[i * 3 + 1] = box.y[0] + random() * (box.y[1] - box.y[0]);
    positions[i * 3 + 2] = box.z[0] + random() * (box.z[1] - box.z[0]);
    const big = random() < 0.08;
    sizes[i] = sizeRange[0] + Math.pow(random(), 2.5) * (sizeRange[1] - sizeRange[0]) + (big ? sizeRange[1] * 0.8 : 0);
    phases[i] = random();
    color.set(STAR_TINTS[Math.floor(random() * STAR_TINTS.length)]);
    colors.set([color.r, color.g, color.b], i * 3);
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geometry.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
  geometry.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
  geometry.setAttribute('aColor', new THREE.BufferAttribute(colors, 3));
  const material = new THREE.ShaderMaterial({
    uniforms: {
      uTime: shared.timeUniform,
      uPixelRatio: shared.pixelRatioUniform,
      uTwinkle: shared.twinkleUniform
    },
    vertexShader: starVertex,
    fragmentShader: starFragment,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  });
  const points = new THREE.Points(geometry, material);
  points.frustumCulled = false;
  points.renderOrder = -10;
  return points;
}

// En lille, tyk bog, der svæver rundt i rummet: omslag i familiefarve og creme sider.
function createFloatingBook(shared, color) {
  const group = new THREE.Group();
  const cover = new THREE.Mesh(
    new THREE.BoxGeometry(0.62, 0.16, 0.46),
    createToonMaterial(shared, { color, emissive: '#1A1638', emissiveIntensity: 0.4, rimStrength: 0.35 })
  );
  const pages = new THREE.Mesh(
    new THREE.BoxGeometry(0.56, 0.12, 0.47),
    createToonMaterial(shared, { color: '#FFF6E0', emissive: '#2A2440', emissiveIntensity: 0.3, rimStrength: 0.2 })
  );
  pages.position.x = 0.04;
  group.add(cover, pages);
  return group;
}

export function createSky(shared) {
  const random = createRandom(7);
  const group = new THREE.Group();
  group.name = 'sky';

  const far = createStarLayer(shared, random, {
    count: 1300,
    box: { x: [-95, 95], y: [-26, 40], z: [-90, -55] },
    sizeRange: [1.4, 3.2]
  });
  const mid = createStarLayer(shared, random, {
    count: 520,
    box: { x: [-55, 55], y: [-14, 22], z: [-45, -22] },
    sizeRange: [1.8, 4.2]
  });
  const near = createStarLayer(shared, random, {
    count: 110,
    box: { x: [-30, 30], y: [-6, 12], z: [-16, -7] },
    sizeRange: [2.4, 5.6]
  });
  group.add(far, mid, near);

  const nebulaTexture = makeNebulaTexture(3);
  const nebulaPurple = new THREE.Sprite(new THREE.SpriteMaterial({
    map: nebulaTexture,
    color: '#7C5CFF',
    transparent: true,
    opacity: 0.32,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  }));
  nebulaPurple.position.set(14, 7, -50);
  nebulaPurple.scale.set(70, 38, 1);
  nebulaPurple.material.rotation = 0.25;
  const nebulaBlue = new THREE.Sprite(new THREE.SpriteMaterial({
    map: makeNebulaTexture(9),
    color: '#2F6BD8',
    transparent: true,
    opacity: 0.3,
    depthWrite: false,
    blending: THREE.AdditiveBlending
  }));
  nebulaBlue.position.set(-22, 3, -60);
  nebulaBlue.scale.set(80, 40, 1);
  nebulaBlue.material.rotation = -0.2;
  nebulaPurple.renderOrder = -20;
  nebulaBlue.renderOrder = -20;
  group.add(nebulaPurple, nebulaBlue);

  // Detaljer at opdage: svævende bøger og små klumpede asteroider.
  const floaters = [];
  const bookSpots = [
    { color: '#FF7AC3', position: [-6.9, 2.9, -3.0], spin: [0.25, 0.4, 0.1] },
    { color: '#6FB4FF', position: [3.0, -1.6, 3.4], spin: [-0.2, 0.3, 0.25] },
    { color: '#5CE08A', position: [7.4, 2.9, -5.6], spin: [0.15, -0.35, 0.2] },
    { color: '#FFC94D', position: [-1.6, 2.7, -4.4], spin: [0.3, 0.2, -0.15] }
  ];
  for (const spot of bookSpots) {
    const book = createFloatingBook(shared, spot.color);
    book.position.set(...spot.position);
    book.rotation.set(random() * 6, random() * 6, random() * 6);
    group.add(book);
    floaters.push({ object: book, base: book.position.clone(), spin: spot.spin, phase: random() * 6, radius: 0.4, hidden: 0 });
  }
  const rockMaterial = createToonMaterial(shared, { color: '#9E93C8', emissive: '#1C1838', emissiveIntensity: 0.5, rimStrength: 0.45 });
  const rockSpots = [
    [-8.6, -1.7, 5.2, 0.22], [-2.6, 1.9, 0.2, 0.14], [1.2, -1.9, 5.6, 0.26],
    [5.6, -0.7, 1.4, 0.18], [9.4, -1.3, 2.8, 0.2], [-12.6, 2.1, -4.5, 0.3],
    [13.6, -1.2, -3.8, 0.24]
  ];
  for (const [x, y, z, size] of rockSpots) {
    const geometry = new THREE.IcosahedronGeometry(size, 1);
    const position = geometry.attributes.position;
    // Lidt klumpet form, så de ligner kartofler frem for kugler. Skalaen afhænger
    // kun af retningen, så de dublerede hjørner i geometrien forbliver samlet.
    const seedA = random() * 6;
    const seedB = random() * 6;
    for (let i = 0; i < position.count; i += 1) {
      const nx = position.getX(i) / size;
      const ny = position.getY(i) / size;
      const nz = position.getZ(i) / size;
      const scale = 1 + 0.22 * Math.sin(nx * 4.1 + seedA) * Math.cos(ny * 3.7 + seedB) + 0.12 * Math.sin(nz * 5.3 + seedA * 2);
      position.setXYZ(i, position.getX(i) * scale, position.getY(i) * scale, position.getZ(i) * scale);
    }
    geometry.computeVertexNormals();
    const rock = new THREE.Mesh(geometry, rockMaterial);
    rock.position.set(x, y, z);
    group.add(rock);
    floaters.push({ object: rock, base: rock.position.clone(), spin: [random() * 0.4, random() * 0.4, random() * 0.4], phase: random() * 6, radius: size * 1.3, hidden: 0 });
  }

  return {
    group,
    // hidden (0..1) sættes af scenen, når en bog eller sten ville ligge oven i en label.
    floaters,
    // Svag enhed: tegn kun halvdelen af stjernerne (de ligger tilfældigt, så det ser jævnt ud).
    reduce() {
      for (const layer of [far, mid, near]) {
        const count = layer.geometry.attributes.position.count;
        layer.geometry.setDrawRange(0, Math.ceil(count / 2));
      }
    },
    update(time) {
      for (const floater of floaters) {
        floater.object.rotation.set(
          floater.phase + time * floater.spin[0],
          floater.phase * 2 + time * floater.spin[1],
          time * floater.spin[2]
        );
        floater.object.position.y = floater.base.y + Math.sin(time * 0.6 + floater.phase) * 0.12;
        floater.object.scale.setScalar(Math.max(0.0001, 1 - floater.hidden));
      }
    }
  };
}
