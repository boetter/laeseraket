// De små verdener langs ruten: hjemplanet, måne, rustplanet, isplanet og præmieplaneten.
import * as THREE from '../../vendor/three/three.module.min.js';
import { createToonMaterial, createGlowMaterial } from './materials.js';
import { makeRingTexture } from './textures.js';

export const PLANET_STYLES = {
  home: { radius: 1.2, seed: 11, atmosphere: '#6FD8FF', atmosphereOpacity: 0.55, rim: '#9FF0FF', spin: 0.07, tilt: 0.35 },
  moon: { radius: 0.7, seed: 23, atmosphere: '#E8E4FF', atmosphereOpacity: 0.3, rim: '#C9C2FF', spin: 0.05, tilt: 0.2 },
  rust: { radius: 0.82, seed: 37, atmosphere: '#FF8A5C', atmosphereOpacity: 0.38, rim: '#FFB08A', spin: 0.06, tilt: -0.3 },
  ice: { radius: 0.9, seed: 41, atmosphere: '#8CF0FF', atmosphereOpacity: 0.45, rim: '#C8F8FF', spin: 0.05, tilt: 0.25 },
  goal: { radius: 1.55, seed: 53, atmosphere: '#9A78FF', atmosphereOpacity: 0.95, rim: '#D9C8FF', spin: 0.04, tilt: -0.28 }
};

// Et lille flag: hvid stang og en orange vimpel, der kan vaje.
export function createFlag(shared, { height = 0.9, width = 0.55, color = '#FF6B35' } = {}) {
  const group = new THREE.Group();
  const poleMaterial = createToonMaterial(shared, { color: '#FFFFFF', emissive: '#3A3F66', emissiveIntensity: 0.4, rimStrength: 0.3 });
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.034, height, 10), poleMaterial);
  pole.position.y = height / 2;
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), createToonMaterial(shared, { color: '#FFC94D', emissive: '#5A3A00', emissiveIntensity: 0.5 }));
  knob.position.y = height + 0.03;

  const segmentsX = 10;
  const segmentsY = 4;
  const cloth = new THREE.PlaneGeometry(width, width * 0.62, segmentsX, segmentsY);
  cloth.translate(width / 2, 0, 0);
  const position = cloth.attributes.position;
  const base = new Float32Array(position.array.length);
  for (let i = 0; i < position.count; i += 1) {
    const x = position.getX(i);
    const y = position.getY(i);
    // Rektangel -> trekant: højden skrumper mod spidsen.
    position.setY(i, y * (1 - x / width));
  }
  base.set(position.array);
  const clothMaterial = createToonMaterial(shared, { color, emissive: '#5A1800', emissiveIntensity: 0.35, rimColor: '#FFC0A0', rimStrength: 0.3 });
  clothMaterial.side = THREE.DoubleSide;
  const banner = new THREE.Mesh(cloth, clothMaterial);
  banner.position.set(0.02, height - width * 0.31 - 0.02, 0);
  group.add(pole, knob, banner);

  return {
    group,
    wave(time, strength = 1) {
      const array = position.array;
      for (let i = 0; i < position.count; i += 1) {
        const x = base[i * 3];
        const amount = x / width;
        array[i * 3 + 2] = Math.sin(x * 9 - time * 5.2) * 0.07 * amount * strength;
        array[i * 3 + 1] = base[i * 3 + 1] + Math.sin(x * 7 - time * 4.1) * 0.025 * amount * strength;
      }
      position.needsUpdate = true;
      cloth.computeVertexNormals();
    }
  };
}

function radialRingUvs(geometry, inner, outer) {
  const position = geometry.attributes.position;
  const uv = geometry.attributes.uv;
  for (let i = 0; i < position.count; i += 1) {
    const radius = Math.hypot(position.getX(i), position.getY(i));
    uv.setXY(i, (radius - inner) / (outer - inner), 0.5);
  }
  uv.needsUpdate = true;
}

// Teksturerne males på forhånd (asynkront) og deles, så et nyt sæt stoppesteder ikke maler dem igen.
export function createPlanet(shared, kind) {
  const style = PLANET_STYLES[kind];
  const textures = shared.planetTextures[kind];
  const group = new THREE.Group();
  group.name = `planet-${kind}`;

  const spinAxis = new THREE.Group();
  spinAxis.rotation.z = style.tilt;
  group.add(spinAxis);

  const detail = style.radius > 1 ? [56, 40] : [44, 30];
  const material = createToonMaterial(shared, {
    map: textures.map,
    bumpMap: textures.bump || null,
    bumpScale: textures.bump ? 2.5 : 1,
    emissive: '#1A1638',
    emissiveIntensity: 0.6,
    rimColor: style.rim,
    rimStrength: 0.7,
    rimPower: 2.2
  });
  const sphere = new THREE.Mesh(new THREE.SphereGeometry(style.radius, detail[0], detail[1]), material);
  spinAxis.add(sphere);

  let clouds = null;
  if (textures.clouds) {
    const cloudMaterial = createToonMaterial(shared, {
      map: textures.clouds,
      transparent: true,
      emissive: '#3A4470',
      emissiveIntensity: 0.5,
      rimStrength: 0.2
    });
    cloudMaterial.depthWrite = false;
    clouds = new THREE.Mesh(new THREE.SphereGeometry(style.radius * 1.035, 48, 32), cloudMaterial);
    clouds.renderOrder = 1;
    spinAxis.add(clouds);
  }

  const atmosphere = new THREE.Sprite(createGlowMaterial(shared.glowTexture, style.atmosphere, style.atmosphereOpacity));
  atmosphere.scale.setScalar(style.radius * (kind === 'goal' ? 4 : 3.3));
  atmosphere.renderOrder = -1;
  group.add(atmosphere);

  const halo = new THREE.Sprite(createGlowMaterial(shared.haloTexture, '#FFC94D', 0));
  halo.scale.setScalar(style.radius * 3.0);
  halo.renderOrder = 2;
  group.add(halo);

  const planet = {
    kind,
    group,
    sphere,
    material,
    clouds,
    atmosphere,
    halo,
    radius: style.radius,
    style,
    flag: null,
    ring: null,
    moonlet: null,
    reachedLevel: 0
  };

  if (kind === 'goal') {
    const inner = style.radius * 1.28;
    const outer = style.radius * 1.98;
    const ringGeometry = new THREE.RingGeometry(inner, outer, 120, 1);
    radialRingUvs(ringGeometry, inner, outer);
    const ringMaterial = new THREE.MeshBasicMaterial({
      map: makeRingTexture(style.seed),
      transparent: true,
      side: THREE.DoubleSide,
      depthWrite: false,
      color: '#FFFFFF'
    });
    const ring = new THREE.Mesh(ringGeometry, ringMaterial);
    ring.rotation.x = -Math.PI / 2 + 0.32;
    ring.rotation.y = -0.28;
    ring.renderOrder = 3;
    group.add(ring);
    planet.ring = ring;

    const flag = createFlag(shared, { height: 1.15, width: 0.72 });
    flag.group.position.set(0.12, style.radius * 0.96, 0.08);
    flag.group.rotation.z = -0.12;
    group.add(flag.group);
    planet.flag = flag;
  } else if (kind !== 'home') {
    const flag = createFlag(shared, { height: 0.62, width: 0.38 });
    flag.group.position.set(0.05, style.radius * 0.94, 0.12);
    flag.group.rotation.z = -0.18;
    flag.group.scale.setScalar(0.0001);
    group.add(flag.group);
    planet.flag = flag;
  }
  planet.flagBaseY = planet.flag ? planet.flag.group.position.y : 0;

  if (kind === 'home') {
    // En lillebitte måne kredser om hjemplaneten.
    const moonlet = new THREE.Mesh(
      new THREE.SphereGeometry(0.16, 20, 14),
      createToonMaterial(shared, { color: '#F4EEDC', emissive: '#2A2846', emissiveIntensity: 0.5, rimStrength: 0.5 })
    );
    group.add(moonlet);
    planet.moonlet = moonlet;
  }

  return planet;
}

// pop: kort skalering af hele planeten, flagDrop: flaget falder ned på plads, haloBoost: ekstra glorie,
// flagWave: hvor kraftigt flaget blafrer (1 = en rolig brise).
export function updatePlanet(planet, time, { reached, dim, flagGrow = 1, glowPulse = 0, pop = 0, flagDrop = 0, haloBoost = 0, flagWave = 1 }) {
  planet.group.scale.setScalar(1 + pop);
  planet.sphere.rotation.y = time * planet.style.spin + planet.style.seed;
  if (planet.clouds) {
    planet.clouds.rotation.y = time * planet.style.spin * 1.6 + 1.3;
  }
  if (planet.moonlet) {
    const angle = time * 0.35 + 2.2;
    planet.moonlet.position.set(Math.cos(angle) * planet.radius * 1.75, Math.sin(angle * 0.5) * 0.35 + 0.3, Math.sin(angle) * planet.radius * 1.75);
  }
  const brightness = 1 - dim * 0.42;
  planet.material.color.setScalar(brightness);
  planet.material.userData.rim.uRimStrength.value = 0.7 * brightness;
  planet.atmosphere.material.opacity = planet.style.atmosphereOpacity * (1 - dim * 0.55) * (1 + glowPulse * 0.5);
  const glowSize = planet.kind === 'goal' ? 4 : 3.3;
  planet.atmosphere.scale.setScalar(planet.radius * (glowSize + glowPulse * 0.6));
  if (planet.kind !== 'home' && planet.kind !== 'goal') {
    planet.halo.material.opacity = Math.min(1, reached * 0.75 + haloBoost);
    planet.halo.scale.setScalar(planet.radius * (3.0 + haloBoost * 0.9));
    planet.halo.material.rotation = time * 0.2;
    const scale = Math.max(0.0001, reached * flagGrow);
    planet.flag.group.scale.setScalar(scale);
    planet.flag.group.position.y = planet.flagBaseY + flagDrop;
  }
  if (planet.flag) {
    planet.flag.wave(time, flagWave);
  }
}
