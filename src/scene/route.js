// Ruten: en S-kurve fra hjemplaneten til præmieplaneten, der svinger mod og væk fra kameraet.
import * as THREE from '../../vendor/three/three.module.min.js';
import { createGlowMaterial } from './materials.js';

const ROUTE_POINTS = [
  [-9.45, 0.3, 1.15],
  [-8.1, 0.1, 1.6],
  [-6.4, -0.1, 2.9],
  [-4.0, -0.25, 3.5],
  [-0.8, 0.1, 2.3],
  [1.7, 0.5, -1.7],
  [4.7, 0.8, -4.5],
  [7.4, 0.65, -2.6],
  [8.75, 0.6, 0.2]
];

export const PLANET_LAYOUT = {
  // Hjem og mål ligger for enden af kurven; stoppestederne sidder ved siden af den.
  home: { center: [-11.25, 0.35, -0.2] },
  goal: { center: [11.0, 1.05, -0.15] },
  // side: + = mod kameraets side af kurven, - = bagved. lift = højde over ruten.
  moon: { side: -1.5, lift: 1.0 },
  rust: { side: 2.1, lift: -0.7 },
  ice: { side: -1.7, lift: 1.35 }
};

const LUT_SIZE = 1024;

export function createRouteCurve() {
  const points = ROUTE_POINTS.map(([x, y, z]) => new THREE.Vector3(x, y, z));
  const curve = new THREE.CatmullRomCurve3(points, false, 'centripetal');
  const positions = new Float32Array((LUT_SIZE + 1) * 3);
  const vector = new THREE.Vector3();
  for (let i = 0; i <= LUT_SIZE; i += 1) {
    curve.getPointAt(i / LUT_SIZE, vector);
    positions.set([vector.x, vector.y, vector.z], i * 3);
  }

  function pointAt(u, target = new THREE.Vector3()) {
    const clamped = Math.min(1, Math.max(0, u)) * LUT_SIZE;
    const index = Math.min(LUT_SIZE - 1, Math.floor(clamped));
    const t = clamped - index;
    const a = index * 3;
    const b = a + 3;
    return target.set(
      positions[a] + (positions[b] - positions[a]) * t,
      positions[a + 1] + (positions[b + 1] - positions[a + 1]) * t,
      positions[a + 2] + (positions[b + 2] - positions[a + 2]) * t
    );
  }

  function tangentAt(u, target = new THREE.Vector3()) {
    return curve.getTangentAt(Math.min(1, Math.max(0, u)), target);
  }

  return { curve, pointAt, tangentAt };
}

// Placér et stoppested ved siden af kurven, vinkelret på retningen i vandret plan.
export function besideRoute(route, share, side, lift) {
  const point = route.pointAt(share);
  const tangent = route.tangentAt(share);
  const normal = new THREE.Vector3(-tangent.z, 0, tangent.x).normalize();
  // Normalen vendes, så + altid peger mod kameraet (positiv z).
  if (normal.z < 0) {
    normal.negate();
  }
  return point.addScaledVector(normal, side).add(new THREE.Vector3(0, lift, 0));
}

const ribbonVertex = `
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  void main() {
    vUv = uv;
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    vNormalView = normalize(normalMatrix * normal);
    vViewDir = normalize(-mvPosition.xyz);
    gl_Position = projectionMatrix * mvPosition;
  }
`;

const ribbonFragment = `
  uniform float uShare;
  uniform float uTime;
  uniform float uGlow;
  uniform float uGlint;
  uniform vec3 uColorTail;
  uniform vec3 uColorHead;
  varying vec2 vUv;
  varying vec3 vNormalView;
  varying vec3 vViewDir;
  void main() {
    if (vUv.x > uShare) discard;
    float along = uShare > 0.0 ? clamp(vUv.x / uShare, 0.0, 1.0) : 0.0;
    float facing = abs(dot(normalize(vNormalView), normalize(vViewDir)));
    vec3 color = mix(uColorTail, uColorHead, smoothstep(0.0, 1.0, along));
    float pulse = 0.5 + 0.5 * sin(vUv.x * 160.0 - uTime * 3.0);
    float headFade = smoothstep(0.0, 0.004, uShare - vUv.x);
    // Et lysglimt, der løber hen ad sporet under flyveturen (uGlint < 0: intet glimt).
    float glint = uGlint < 0.0 ? 0.0 : exp(-pow((vUv.x - uGlint) / 0.014, 2.0));
    if (uGlow > 0.5) {
      float alpha = pow(facing, 1.6) * (0.42 + 0.3 * along + glint * 0.6) * headFade;
      gl_FragColor = vec4(mix(color, vec3(1.0, 0.9, 0.6), glint * 0.6), alpha);
    } else {
      // Kernen lyser helt ud til starten: hele den fløjne strækning skal læses som "så langt er vi nået".
      float light = 0.95 + 0.2 * facing + pulse * 0.1;
      vec3 hot = mix(color * light, vec3(1.0, 0.93, 0.75), pow(facing, 3.0) * 0.35);
      gl_FragColor = vec4(mix(hot, vec3(1.0, 0.98, 0.9), glint * 0.85), headFade);
    }
  }
`;

const dotsVertex = `
  attribute float aAlpha;
  uniform float uPixelRatio;
  varying float vAlpha;
  void main() {
    vec4 mvPosition = modelViewMatrix * vec4(position, 1.0);
    gl_Position = projectionMatrix * mvPosition;
    // Tæt på kameraet (flyveturen) må prikkerne ikke vokse til store klatter.
    gl_PointSize = aAlpha > 0.0 ? min((9.0 * uPixelRatio) * (12.0 / -mvPosition.z), 11.0 * uPixelRatio) : 0.0;
    vAlpha = aAlpha;
  }
`;

const dotsFragment = `
  varying float vAlpha;
  void main() {
    vec2 centered = gl_PointCoord - 0.5;
    float distance = length(centered);
    float alpha = smoothstep(0.5, 0.2, distance) * vAlpha;
    gl_FragColor = vec4(vec3(0.86, 0.9, 1.0), alpha);
  }
`;

export function createRouteVisuals(shared, route) {
  const group = new THREE.Group();
  group.name = 'route';
  const uniforms = {
    uShare: { value: 0 },
    uTime: { value: 0 },
    uGlint: { value: -1 },
    uColorTail: { value: new THREE.Color('#FF7420') },
    uColorHead: { value: new THREE.Color('#FFC04A') }
  };

  // Begge rør deler de samme uniform-objekter, så én opdatering styrer dem.
  const core = new THREE.Mesh(
    new THREE.TubeGeometry(route.curve, 420, 0.085, 8, false),
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uGlow: { value: 0 } },
      vertexShader: ribbonVertex,
      fragmentShader: ribbonFragment,
      transparent: true,
      depthWrite: false
    })
  );
  core.renderOrder = 4;
  const glow = new THREE.Mesh(
    new THREE.TubeGeometry(route.curve, 420, 0.34, 10, false),
    new THREE.ShaderMaterial({
      uniforms: { ...uniforms, uGlow: { value: 1 } },
      vertexShader: ribbonVertex,
      fragmentShader: ribbonFragment,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending
    })
  );
  glow.renderOrder = 3;
  group.add(glow, core);

  const dotCount = 150;
  const dotPositions = new Float32Array(dotCount * 3);
  const dotAlpha = new Float32Array(dotCount);
  const dotGeometry = new THREE.BufferGeometry();
  dotGeometry.setAttribute('position', new THREE.BufferAttribute(dotPositions, 3));
  dotGeometry.setAttribute('aAlpha', new THREE.BufferAttribute(dotAlpha, 1));
  const dots = new THREE.Points(
    dotGeometry,
    new THREE.ShaderMaterial({
      uniforms: { uPixelRatio: shared.pixelRatioUniform },
      vertexShader: dotsVertex,
      fragmentShader: dotsFragment,
      transparent: true,
      depthWrite: false
    })
  );
  dots.frustumCulled = false;
  dots.renderOrder = 4;
  group.add(dots);

  // Små perler på ruten ved hvert stoppested.
  const beads = [];
  const point = new THREE.Vector3();

  return {
    group,
    uniforms,
    beads,
    addBead(share) {
      const bead = new THREE.Sprite(createGlowMaterial(shared.glowTexture, '#FFFFFF', 0.6));
      route.pointAt(share, bead.position);
      bead.scale.setScalar(0.55);
      bead.renderOrder = 5;
      group.add(bead);
      beads.push({ share, sprite: bead });
      return bead;
    },
    // rocketShare: hvor raketten står; prikkerne foran den starter først ved dens næse.
    // glint: hvor på sporet lysglimtet er (-1 = intet).
    update(share, time, rocketShare = share, glint = -1) {
      uniforms.uShare.value = share;
      uniforms.uGlint.value = glint;
      uniforms.uTime.value = time;
      const spacing = 1 / dotCount;
      const phase = (time * 0.012) % spacing;
      for (let i = 0; i < dotCount; i += 1) {
        const u = i * spacing + phase;
        route.pointAt(u, point);
        dotPositions[i * 3] = point.x;
        dotPositions[i * 3 + 1] = point.y;
        dotPositions[i * 3 + 2] = point.z;
        const ahead = u - rocketShare;
        dotAlpha[i] = ahead > 0.012 && u < 0.995 ? Math.min(1, (ahead - 0.012) * 30) * 0.75 : 0;
      }
      dotGeometry.attributes.position.needsUpdate = true;
      dotGeometry.attributes.aAlpha.needsUpdate = true;
      for (const bead of beads) {
        const reached = share >= bead.share - 0.0005;
        bead.sprite.material.color.set(reached ? '#FFC94D' : '#9FB0E8');
        bead.sprite.material.opacity = reached ? 0.95 : 0.45;
        bead.sprite.scale.setScalar(reached ? 0.7 : 0.45);
      }
    }
  };
}
