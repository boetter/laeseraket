// Familiens raket i 3D: samme silhuet som SVG'en i app.js (hvidt skrog,
// orange næse og finner, stor blå koøje, orange stribe, grå dyse, flamme),
// bare lidt federe, som et stykke legetøj.
import * as THREE from '../../vendor/three/three.module.min.js';
import { createToonMaterial, createGlowMaterial } from './materials.js';

const LENGTH = 1.9;
const RADIUS = 0.5;
const NOSE_START = 0.58;

// Skrogets radius (0..1) langs aksen a (0 = hale, 1 = spids).
function hullRadius(a) {
  if (a < 0.16) {
    const t = 1 - a / 0.16;
    return 0.56 + 0.44 * Math.sqrt(Math.max(0, 1 - t * t));
  }
  if (a < 0.36) {
    return 1;
  }
  const t = (a - 0.36) / 0.64;
  return Math.sqrt(Math.max(0, 1 - Math.pow(t, 2.2)));
}

function profilePoints(from, to, steps, grow = 0) {
  const points = [];
  for (let i = 0; i <= steps; i += 1) {
    const a = from + (to - from) * (i / steps);
    points.push(new THREE.Vector2(hullRadius(a) * RADIUS + grow, a * LENGTH - LENGTH / 2));
  }
  return points;
}

// Lathe-geometri bygges om Y-aksen; raketten flyver langs +X.
function latheAlongX(points, segments = 40) {
  const geometry = new THREE.LatheGeometry(points, segments);
  geometry.rotateZ(-Math.PI / 2);
  return geometry;
}

function createHull() {
  const points = [new THREE.Vector2(0, -LENGTH / 2)];
  points.push(...profilePoints(0, NOSE_START, 30));
  return latheAlongX(points, 44);
}

function createNose() {
  const points = profilePoints(NOSE_START, 1, 26);
  points[points.length - 1].x = 0;
  return latheAlongX(points, 44);
}

function createStripe() {
  const from = 0.07;
  const to = 0.15;
  const points = [new THREE.Vector2(hullRadius(from) * RADIUS - 0.01, from * LENGTH - LENGTH / 2)];
  points.push(...profilePoints(from, to, 8, 0.022));
  points.push(new THREE.Vector2(hullRadius(to) * RADIUS - 0.01, to * LENGTH - LENGTH / 2));
  return latheAlongX(points, 44);
}

function createNozzle() {
  const tail = -LENGTH / 2;
  const points = [
    new THREE.Vector2(0.0, tail + 0.04),
    new THREE.Vector2(0.27, tail + 0.04),
    new THREE.Vector2(0.27, tail - 0.04),
    new THREE.Vector2(0.31, tail - 0.14),
    new THREE.Vector2(0.33, tail - 0.2),
    new THREE.Vector2(0.27, tail - 0.21),
    new THREE.Vector2(0.2, tail - 0.12)
  ];
  return latheAlongX(points, 28);
}

// Finnen tegnes som SVG-finnen: fejet bagud forbi halen.
function createFinGeometry() {
  const toAxis = (svgX) => ((svgX - 24) / 73) * LENGTH - LENGTH / 2;
  const toRadial = (svgY) => ((38 - svgY) / 21) * RADIUS;
  const shape = new THREE.Shape();
  shape.moveTo(toAxis(38), toRadial(24));
  shape.bezierCurveTo(toAxis(32), toRadial(10), toAxis(22), toRadial(4), toAxis(10), toRadial(3));
  shape.bezierCurveTo(toAxis(14), toRadial(11), toAxis(17), toRadial(18), toAxis(18), toRadial(27));
  shape.lineTo(toAxis(38), toRadial(29));
  shape.closePath();
  const depth = 0.06;
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: true,
    bevelThickness: 0.045,
    bevelSize: 0.045,
    bevelSegments: 4,
    curveSegments: 14
  });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

function createFlameGeometry(length, radius) {
  const points = [];
  const steps = 18;
  for (let i = 0; i <= steps; i += 1) {
    const t = i / steps;
    const r = Math.sin(Math.PI * Math.pow(t, 0.55)) * radius * (1 - t * 0.15);
    points.push(new THREE.Vector2(Math.max(0.0001, r), t * length));
  }
  points[points.length - 1].x = 0;
  const geometry = new THREE.LatheGeometry(points, 20);
  // +Y bliver til -X, så flammen peger bagud ud af dysen.
  geometry.rotateZ(Math.PI / 2);
  return geometry;
}

function createPorthole(materials, side) {
  const group = new THREE.Group();
  const ring = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.055, 14, 40), materials.ring);
  const glass = new THREE.Mesh(new THREE.SphereGeometry(0.19, 28, 16), materials.glass);
  glass.scale.set(1, 1, 0.42);
  const shine = new THREE.Mesh(new THREE.SphereGeometry(0.055, 14, 10), materials.shine);
  shine.scale.set(1, 1, 0.5);
  shine.position.set(-0.06, 0.065, 0.07);
  const sparkle = new THREE.Mesh(new THREE.SphereGeometry(0.024, 10, 8), materials.shine);
  sparkle.position.set(0.07, -0.06, 0.07);
  group.add(ring, glass, shine, sparkle);
  const axial = ((47 - 24) / 73) * LENGTH - LENGTH / 2;
  group.position.set(axial + 0.02, 0.04, side * (RADIUS - 0.035));
  if (side < 0) {
    group.rotation.y = Math.PI;
  }
  return group;
}

export function createRocket(shared) {
  const materials = {
    hull: createToonMaterial(shared, { color: '#FFFFFF', emissive: '#2A2F55', emissiveIntensity: 0.35, rimStrength: 0.5 }),
    nose: createToonMaterial(shared, { color: '#FF6A2E', emissive: '#5A1800', emissiveIntensity: 0.35, rimColor: '#FFB38A', rimStrength: 0.35 }),
    fin: createToonMaterial(shared, { color: '#FF7A3D', emissive: '#5A1800', emissiveIntensity: 0.3, rimColor: '#FFB38A', rimStrength: 0.35 }),
    stripe: createToonMaterial(shared, { color: '#FF5E26', emissive: '#4A1200', emissiveIntensity: 0.3, rimStrength: 0.2 }),
    nozzle: createToonMaterial(shared, { color: '#8E9BC4', emissive: '#1A2040', emissiveIntensity: 0.5, rimStrength: 0.4 }),
    ring: createToonMaterial(shared, { color: '#D3DCF7', emissive: '#30385E', emissiveIntensity: 0.4, rimStrength: 0.3 }),
    glass: createToonMaterial(shared, { color: '#4FA3EC', emissive: '#103A70', emissiveIntensity: 0.9, rimColor: '#BFE3FF', rimStrength: 0.6 }),
    shine: new THREE.MeshBasicMaterial({ color: '#F2F9FF' }),
    flameOuter: new THREE.MeshBasicMaterial({ color: '#FFC94D', transparent: true, opacity: 0.92, depthWrite: false }),
    flameInner: new THREE.MeshBasicMaterial({ color: '#FF6B35', transparent: true, opacity: 0.95, depthWrite: false }),
    flameCore: new THREE.MeshBasicMaterial({ color: '#FFF4D6', transparent: true, opacity: 0.9, depthWrite: false })
  };

  const root = new THREE.Group();
  root.name = 'rocket';
  const bank = new THREE.Group();
  const body = new THREE.Group();
  root.add(bank);
  bank.add(body);

  body.add(new THREE.Mesh(createHull(), materials.hull));
  body.add(new THREE.Mesh(createNose(), materials.nose));
  body.add(new THREE.Mesh(createStripe(), materials.stripe));
  body.add(new THREE.Mesh(createNozzle(), materials.nozzle));

  const finGeometry = createFinGeometry();
  for (let i = 0; i < 4; i += 1) {
    const fin = new THREE.Mesh(finGeometry, materials.fin);
    fin.rotation.x = (Math.PI / 2) * i + Math.PI / 4;
    body.add(fin);
  }

  body.add(createPorthole(materials, 1));
  body.add(createPorthole(materials, -1));

  const flame = new THREE.Group();
  flame.position.x = -LENGTH / 2 - 0.16;
  const outer = new THREE.Mesh(createFlameGeometry(0.95, 0.27), materials.flameOuter);
  const inner = new THREE.Mesh(createFlameGeometry(0.62, 0.18), materials.flameInner);
  const core = new THREE.Mesh(createFlameGeometry(0.3, 0.1), materials.flameCore);
  outer.renderOrder = 2;
  inner.renderOrder = 3;
  core.renderOrder = 4;
  flame.add(outer, inner, core);
  body.add(flame);

  const engineGlow = new THREE.Sprite(createGlowMaterial(shared.glowTexture, '#FF7A3A', 0.85));
  engineGlow.position.set(-LENGTH / 2 - 0.45, 0, 0);
  engineGlow.scale.setScalar(1.6);
  engineGlow.renderOrder = 5;
  body.add(engineGlow);

  // Et svagt, varmt skær omkring hele raketten løfter den ud af baggrunden.
  const aura = new THREE.Sprite(createGlowMaterial(shared.glowTexture, '#FF9A5C', 0.16));
  aura.scale.setScalar(3.2);
  aura.renderOrder = 1;
  bank.add(aura);

  return {
    root,
    bank,
    body,
    flame,
    flameParts: { outer, inner, core },
    engineGlow,
    aura,
    length: LENGTH,
    tailOffset: -LENGTH / 2 - 0.25
  };
}
