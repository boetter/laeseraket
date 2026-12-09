// Rumrejsen ("Diorama"): hele rejsen ses på én gang som et lille
// miniaturelandskab set lidt oppefra. På smalle skærme følger et vindue raketten.
import * as THREE from '../../vendor/three/three.module.min.js';
import { createRandom, makeGlowTexture, makeHaloTexture, makePlanetTextures, makeToonGradient, nextMacrotask } from './textures.js';
import { createRocket } from './rocket.js';
import { createPlanet, updatePlanet, PLANET_STYLES } from './planets.js';
import { createRouteCurve, createRouteVisuals, besideRoute, PLANET_LAYOUT } from './route.js';
import { createSky } from './sky.js';
import { createEffects } from './effects.js';
import { fitView, viewDirection } from './camera.js';
import { createPose, createRidePlan, sampleReturn, copyPose } from './ride.js';
import {
  AUTO_DOCK_DELAY, GOAL_SHOW_SECONDS, LAND_FLIGHT, LAND_SECONDS, VICTORY_SECONDS, dockPlacement, landingAt, planFireworks, victoryAt
} from './goalshow.js';

const FOV = 29;
const ELEVATION = 29;
const FOLLOW_THRESHOLD = 20;
const MILESTONE_SECONDS = 2.5;
const RIDE_RETURN_SECONDS = 0.9;
const LEAVE_SECONDS = 0.8;
// Så længe følgekameraet holder en fejret planet i billedet (fejringen varer MILESTONE_SECONDS).
const FOCUS_SECONDS = 3.2;
// Overblikket på tablet-bredder zoomes ca. 17 % ind (se overviewZoom).
const TABLET_ZOOM = 0.17;
// Fyrværkeriet ved målet: kransens radius omkring planeten og hvor meget brede skærme zoomer ind.
const FIREWORK_SPREAD = 3.4;
const GOAL_PUSH_IN = 0.4;
const FLAG_PLANT_SECONDS = 1.1;
const BOOST_HOLD_SECONDS = 0.75;
const QUALITY_SAMPLE_MS = 2500;
const CAPTION_SECONDS = 2.2;
const CAPTION_RISE = 34;
const SLOW_FRAME_MS = 40;
const MARK_KINDS = ['moon', 'rust', 'ice'];
const MARK_LAYOUT = [PLANET_LAYOUT.moon, PLANET_LAYOUT.rust, PLANET_LAYOUT.ice];
// Skal matche maskens udtoninger i scene.css (11 % foroven og forneden, 7 % i siderne).
const BOTTOM_FADE = 0.11;
const TOP_FADE = 0.11;
const SIDE_FADE = 0.07;
// Hvor langt rakettens finner og flamme når ned under ruten, i verdensenheder.
const ROCKET_REACH = 1.05;
const LABEL_GAP = 5;
const LABEL_EDGE = 4;
// Kameraets op-retning i verden (fast elevation, ingen azimut).
const SCREEN_UP = new THREE.Vector3(0, Math.cos(THREE.MathUtils.degToRad(ELEVATION)), -Math.sin(THREE.MathUtils.degToRad(ELEVATION)));
const SCREEN_RIGHT = new THREE.Vector3(1, 0, 0);

let supportCache = null;

// Kun til testbænke og automatiske tjek: målinger af layoutet i skærmkoordinater.
export const DEBUG_LAYOUT = Symbol('scene-debug-layout');

export function isSupported() {
  if (supportCache !== null) {
    return supportCache;
  }
  try {
    const canvas = document.createElement('canvas');
    const context = canvas.getContext('webgl2');
    supportCache = Boolean(context);
    const loser = context && context.getExtension('WEBGL_lose_context');
    if (loser) {
      loser.loseContext();
    }
  } catch {
    supportCache = false;
  }
  return supportCache;
}

// Billedløkken: højst ét billede venter ad gangen. Alt, der beder om et billede inde fra et
// billede (billedtekster under turen, fejringer, gnister), får det samme ventende billede — ellers
// starter hver bøn en løkke mere, som kører videre for evigt og gør hver tur langsommere.
//   schedule/unschedule: requestAnimationFrame og cancelAnimationFrame
//   draw(now): tegner ét billede;  keepGoing(): skal der komme et billede mere bagefter?
export function createFrameLoop({ schedule, unschedule, draw, keepGoing }) {
  let handle = 0;
  function tick(now) {
    handle = 0;
    draw(now);
    if (keepGoing()) {
      request();
    }
  }
  function request() {
    if (!handle) {
      handle = schedule(tick);
    }
  }
  function cancel() {
    if (handle) {
      unschedule(handle);
      handle = 0;
    }
  }
  return { request, cancel, pending: () => handle !== 0 };
}

const clamp01 = (value) => Math.min(1, Math.max(0, Number.isFinite(value) ? value : 0));
// Ved start står raketten med halen ved Start i stedet for midt i planeten. Forskydningen
// fortoner sig over den første del af rejsen, så hver eneste bog stadig flytter raketten.
const LAUNCH_PAD = 0.06;
const LAUNCH_FADE = 0.16;
const rocketShareOf = (share) => (share < LAUNCH_FADE ? LAUNCH_PAD + share * (1 - LAUNCH_PAD / LAUNCH_FADE) : share);
const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const smooth = (edge0, edge1, x) => {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
};
// Lille overskud, så flag og fejringer "popper" op som legetøj.
const easeOutBack = (t) => {
  const c = 1.9;
  return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2);
};
const easeOutBounce = (t) => {
  const n = 7.5625;
  const d = 2.75;
  if (t < 1 / d) {
    return n * t * t;
  }
  if (t < 2 / d) {
    const u = t - 1.5 / d;
    return n * u * u + 0.75;
  }
  if (t < 2.5 / d) {
    const u = t - 2.25 / d;
    return n * u * u + 0.9375;
  }
  const u = t - 2.625 / d;
  return n * u * u + 0.984375;
};

function normalizeMarks(marks) {
  if (!Array.isArray(marks)) {
    return [];
  }
  return marks
    .filter((mark) => mark && Number.isFinite(mark.share))
    .map((mark) => ({
      share: clamp01(mark.share),
      label: String(mark.label ?? ''),
      sub: String(mark.sub ?? ''),
      reached: Boolean(mark.reached)
    }))
    .sort((a, b) => a.share - b.share);
}

function isAboveRoute(planetPosition, routePoint) {
  return planetPosition.clone().sub(routePoint).dot(SCREEN_UP) > 0;
}

function createLabel(className, title, sub) {
  const node = document.createElement('div');
  node.className = `scene-label ${className}`;
  const titleNode = document.createElement('span');
  titleNode.className = 'scene-label__title';
  titleNode.textContent = title;
  node.append(titleNode);
  const subNode = document.createElement('span');
  subNode.className = 'scene-label__sub';
  subNode.textContent = sub;
  if (sub) {
    node.append(subNode);
  }
  // box: hvor labelen sidst blev placeret (bruges til billedtekster og til at holde småting væk fra den).
  return { node, titleNode, subNode, box: { visible: false, left: 0, top: 0, width: 0, height: 0 } };
}

export async function createScene(container, options = {}) {
  const still = Boolean(options.still);
  const reducedMotion = Boolean(options.reducedMotion) || still;
  const live = !reducedMotion;
  const random = createRandom(2026);

  // De tunge planetteksturer males først, i små bidder, så siden ikke fryser imens.
  const planetTextures = {};
  for (const kind of Object.keys(PLANET_STYLES)) {
    planetTextures[kind] = await makePlanetTextures(kind, PLANET_STYLES[kind].seed);
    await nextMacrotask();
  }
  const planetTextureList = Object.values(planetTextures).flatMap((set) => Object.values(set));

  container.classList.add('scene-host');
  if (!live) {
    container.classList.add('scene-host--static');
  }
  const stage = document.createElement('div');
  stage.className = 'scene-stage';
  const labelLayer = document.createElement('div');
  labelLayer.className = 'scene-labels';

  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setClearColor(0x000000, 0);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  const canvas = renderer.domElement;
  canvas.className = 'scene-canvas';
  canvas.setAttribute('aria-hidden', 'true');
  // Raketten som en rigtig knap, så tastatur og kontakt-styring også kan give den fart (som på
  // 2D-banen). Den er usynlig, til den får fokus, og fingre og mus rammer stadig lærredet.
  const rocketButton = document.createElement('button');
  rocketButton.type = 'button';
  rocketButton.className = 'scene-rocket-button';
  rocketButton.setAttribute('aria-label', 'Giv raketten fart');
  stage.append(canvas, labelLayer, rocketButton);
  container.append(stage);

  const shared = {
    toonGradient: makeToonGradient(),
    glowTexture: makeGlowTexture(),
    haloTexture: makeHaloTexture(),
    planetTextures,
    pixelRatioUniform: { value: renderer.getPixelRatio() },
    timeUniform: { value: 0 },
    twinkleUniform: { value: live ? 1 : 0 }
  };

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOV, 2, 0.1, 400);

  // Varmt hovedlys forfra, køligt lilla modlys bagfra og en blød himmel/jord-fyld.
  scene.add(new THREE.HemisphereLight('#B4C3FF', '#3A2A66', 1.35));
  const key = new THREE.DirectionalLight('#FFE2BF', 2.6);
  key.position.set(-6, 9, 12);
  const rimLight = new THREE.DirectionalLight('#9A78FF', 1.6);
  rimLight.position.set(8, 4, -12);
  scene.add(key, rimLight);

  const sky = createSky(shared);
  scene.add(sky.group);

  const route = createRouteCurve();
  const routeVisuals = createRouteVisuals(shared, route);
  scene.add(routeVisuals.group);

  const home = createPlanet(shared, 'home');
  home.group.position.set(...PLANET_LAYOUT.home.center);
  const goal = createPlanet(shared, 'goal');
  goal.group.position.set(...PLANET_LAYOUT.goal.center);
  scene.add(home.group, goal.group);

  const rocket = createRocket(shared);
  scene.add(rocket.root);

  const effects = createEffects(shared, random);
  scene.add(effects.group);

  const startLabel = createLabel('scene-label--start', options.startLabel ?? 'Start', '');
  startLabel.above = isAboveRoute(home.group.position, route.pointAt(0));
  const goalLabel = createLabel('scene-label--goal', options.goalLabel ?? 'Præmien', '');
  // Præmiens label hører til under planeten; ruten ender til venstre for den.
  goalLabel.above = false;
  labelLayer.append(startLabel.node, goalLabel.node);

  // Stoppesteder: planet + perle på ruten + HTML-label.
  let stops = [];

  function buildStops(marks) {
    for (const stop of stops) {
      scene.remove(stop.planet.group);
      disposeObject(stop.planet.group);
      routeVisuals.group.remove(stop.bead);
      stop.bead.material.dispose();
      stop.label.node.remove();
    }
    routeVisuals.beads.length = 0;
    stops = marks.map((mark, index) => {
      const kind = MARK_KINDS[index % MARK_KINDS.length];
      const layout = MARK_LAYOUT[index % MARK_LAYOUT.length];
      const planet = createPlanet(shared, kind);
      planet.group.position.copy(besideRoute(route, mark.share, layout.side, layout.lift));
      scene.add(planet.group);
      const bead = routeVisuals.addBead(mark.share);
      const label = createLabel('scene-label--mark', mark.label, mark.sub);
      // Labelen sidder på den side af planeten, der vender væk fra ruten, så raketten aldrig dækker den.
      label.above = isAboveRoute(planet.group.position, route.pointAt(mark.share));
      labelLayer.append(label.node);
      return {
        mark,
        planet,
        bead,
        label,
        reachedLevel: mark.reached ? 1 : 0,
        flagGrow: 1,
        flagDrop: 0,
        flagAnim: null,
        party: null
      };
    });
  }

  function applyMarks(marks) {
    const normalized = normalizeMarks(marks);
    const sameLayout = normalized.length === stops.length
      && normalized.every((mark, index) => Math.abs(mark.share - stops[index].mark.share) < 1e-6);
    if (!sameLayout) {
      buildStops(normalized);
    }
    normalized.forEach((mark, index) => {
      const stop = stops[index];
      stop.mark = mark;
      stop.label.titleNode.textContent = mark.label;
      stop.label.subNode.textContent = mark.sub;
      if (mark.sub && !stop.label.subNode.isConnected) {
        stop.label.node.append(stop.label.subNode);
      }
      stop.label.node.classList.toggle('is-reached', mark.reached);
      if (!live) {
        stop.reachedLevel = mark.reached ? 1 : 0;
      }
    });
    overviewDirty = true;
  }

  const state = {
    width: 0,
    height: 0,
    share: clamp01(options.share),
    displayShare: clamp01(options.share),
    flight: null,
    mode: 'overview',
    time: 0,
    boost: 0,
    boostHold: 0,
    boostSparks: 0,
    kick: 0,
    roll: null,
    cheer: null,
    ride: null,
    goalPulse: 0,
    goalShow: null,
    // level 1 = raketten står parkeret på præmieplaneten; rest = sekunder ved målet uden landing.
    dock: { level: clamp01(options.share) >= 0.9999 ? 1 : 0, anim: null, rest: 0 },
    // Planeten, der fejres lige nu: følgekameraet holder den i billedet sammen med raketten.
    focus: null,
    paused: false,
    documentHidden: document.visibilityState === 'hidden',
    onScreen: true,
    contextLost: false,
    destroyed: false,
    ready: false,
    pointer: new THREE.Vector2(),
    pointerEased: new THREE.Vector2(),
    camTarget: new THREE.Vector3(),
    camDistance: 30,
    camInitialized: false,
    frames: 0,
    fpsWindowStart: 0,
    fps: 0,
    lastFrameTime: 0,
    pixelRatioCap: 2,
    qualityReduced: false,
    qualitySample: { time: 0, frames: 0, done: !live }
  };

  let overviewDirty = true;
  let overview = null;
  // Løftet om det første billede: true, når det er tegnet; false, hvis scenen nedlægges forinden.
  let resolveReady;
  const ready = new Promise((resolve) => {
    resolveReady = resolve;
  });
  const loop = createFrameLoop({
    schedule: (callback) => requestAnimationFrame(callback),
    unschedule: (handle) => cancelAnimationFrame(handle),
    draw: (now) => frame(now),
    keepGoing: () => loopActive()
  });
  let clearTimer = 0;
  const direction = viewDirection(ELEVATION, 0);

  applyMarks(options.marks);

  // Teksturer og shaders sendes til grafikkortet i bidder, før det første billede tegnes.
  for (const texture of planetTextureList) {
    renderer.initTexture(texture);
    await nextMacrotask();
  }
  // compileAsync advarer i konsollen, hvis browseren ikke kan oversætte shaders parallelt.
  if (renderer.extensions.has('KHR_parallel_shader_compile')) {
    await renderer.compileAsync(scene, camera);
  } else {
    renderer.compile(scene, camera);
  }
  await nextMacrotask();

  // --- Kameraindramning --------------------------------------------------

  function planetPoints(planet, extra = 0) {
    const center = planet.group.position;
    const points = [{ point: center.clone(), radius: planet.radius * 1.15 + extra }];
    if (planet.flag) {
      const top = center.clone().add(new THREE.Vector3(0, planet.radius + (planet.kind === 'goal' ? 1.25 : 0.7), 0));
      points.push({ point: top, radius: 0.25 });
    }
    return points;
  }

  // Plads til labelen på den rigtige side af planeten.
  function labelPoint(planet, label, labelSpace) {
    if (label.above) {
      return { point: labelAnchor(planet, true, tempA, true).clone(), radius: 0.1, above: labelSpace };
    }
    return { point: planet.group.position.clone(), radius: planet.radius, below: labelSpace };
  }

  // Ruten (og dermed raketten) skal holde sig over den nederste udtoning.
  function routeFloor(bottomMargin) {
    return 2 * Math.max(0, BOTTOM_FADE * state.height - bottomMargin) / state.height;
  }

  // Hvor raketten står (eller er på vej hen): på ruten, eller parkeret på præmieplaneten.
  function rocketAnchor(share, target) {
    if (state.dock.level === 1 || state.dock.anim) {
      dockPlacement(goal, 1.15, direction, target, tempQuaternion);
      return target;
    }
    return route.pointAt(rocketShareOf(share), target);
  }

  function dockedRocketPoints() {
    if (state.dock.level === 0 && !state.dock.anim) {
      return [];
    }
    return [{ point: rocketAnchor(1, new THREE.Vector3()), radius: 1.3 }];
  }

  // Tablet-bredder: overblikket er lavt i forhold til bredden, så alt bliver småt. Her zoomes
  // ind, så ruten fylder scenen; enderne må gerne nå ud i kanternes udtoning.
  function overviewZoom() {
    const w = state.width;
    return 1 + TABLET_ZOOM * smooth(600, 700, w) * (1 - smooth(1000, 1160, w));
  }

  function computeOverview() {
    const zoom = overviewZoom();
    const labelSpace = 2 * 40 / state.height;
    const margins = { left: 26, right: 26, top: 10, bottom: 8 };
    const floor = routeFloor(margins.bottom);
    const points = [];
    for (let u = 0; u <= 1.0001; u += 0.025) {
      points.push({ point: route.pointAt(u), radius: 0.45, radiusBelow: ROCKET_REACH, below: floor });
    }
    points.push(...planetPoints(home, 0.2));
    points.push(labelPoint(home, startLabel, labelSpace));
    points.push(...planetPoints(goal));
    points.push({ point: goal.group.position.clone(), radius: goal.radius * 2.05 });
    points.push(labelPoint(goal, goalLabel, labelSpace));
    points.push(...dockedRocketPoints());
    for (const stop of stops) {
      points.push(...planetPoints(stop.planet));
      points.push(labelPoint(stop.planet, stop.label, labelSpace));
    }
    const view = fitView({
      points,
      direction,
      fov: FOV,
      width: state.width,
      height: state.height,
      margins
    });
    if (zoom > 1) {
      view.distance /= zoom;
      view.pixelsPerUnit *= zoom;
    }
    return view;
  }

  function labelOf(planet) {
    if (planet === home) {
      return startLabel;
    }
    if (planet === goal) {
      return goalLabel;
    }
    return stops.find((stop) => stop.planet === planet).label;
  }

  function computeFollow(share) {
    const labelSpace = 2 * 38 / state.height;
    const margins = { left: 30, right: 30, top: 8, bottom: 8 };
    const floor = routeFloor(margins.bottom);
    const rocketShare = rocketShareOf(share);
    const rocketPoint = rocketAnchor(share, new THREE.Vector3());
    const tangent = route.tangentAt(rocketShare);
    const points = [
      { point: rocketPoint.clone(), radius: 1.25, below: floor },
      { point: rocketPoint.clone().addScaledVector(tangent, 3.2), radius: 0.6, below: floor },
      { point: rocketPoint.clone().addScaledVector(tangent, -2.6), radius: 0.6, below: floor }
    ];
    const next = stops.find((stop) => stop.mark.share > share + 0.002);
    const previous = [...stops].reverse().find((stop) => stop.mark.share <= share + 0.002);
    const added = new Set();
    const addPlanet = (planet) => {
      if (added.has(planet)) {
        return;
      }
      added.add(planet);
      points.push(...planetPoints(planet));
      points.push(labelPoint(planet, labelOf(planet), labelSpace));
    };
    if (next) {
      addPlanet(next.planet);
    } else {
      addPlanet(goal);
    }
    if (next && next === stops[stops.length - 1] && 1 - share < 0.2) {
      addPlanet(goal);
    }
    if (previous && share - previous.mark.share < 0.12) {
      addPlanet(previous.planet);
    }
    if (share < 0.1) {
      addPlanet(home);
    }
    if (state.focus) {
      addPlanet(state.focus.planet);
    }
    return fitView({
      points,
      direction,
      fov: FOV,
      width: state.width,
      height: state.height,
      margins,
      maxPixelsPerUnit: Math.min(state.width, state.height * 1.6) / 11
    });
  }

  // Målfesten: præmieplaneten, raketten på den og plads til fyrværkeriet rundt om.
  function computeGoalView() {
    const center = goal.group.position;
    const points = [
      { point: center.clone(), radius: goal.radius * 2.1 },
      { point: center.clone().addScaledVector(SCREEN_UP, FIREWORK_SPREAD * 0.55), radius: FIREWORK_SPREAD * 0.95 },
      labelPoint(goal, goalLabel, 2 * 40 / state.height),
      ...dockedRocketPoints()
    ];
    return fitView({
      points,
      direction,
      fov: FOV,
      width: state.width,
      height: state.height,
      margins: { left: 12, right: 12, top: 6, bottom: 8 }
    });
  }

  function desiredView() {
    if (overviewDirty || !overview) {
      overview = computeOverview();
      overviewDirty = false;
    }
    state.mode = overview.pixelsPerUnit < FOLLOW_THRESHOLD ? 'follow' : 'overview';
    const view = state.mode === 'follow' ? computeFollow(state.displayShare) : overview;
    if (!state.goalShow) {
      return view;
    }
    // På smalle skærme fylder festen hele billedet; på brede glider kameraet et stykke ind mod den.
    const show = computeGoalView();
    const weight = state.mode === 'follow' ? 1 : GOAL_PUSH_IN;
    show.target.lerp(view.target, 1 - weight);
    show.distance = view.distance + (show.distance - view.distance) * weight;
    return show;
  }

  const tempQuaternion = new THREE.Quaternion();
  const tempA = new THREE.Vector3();
  const tempB = new THREE.Vector3();
  const tempC = new THREE.Vector3();

  const basePose = createPose();
  const ridePose = createPose();

  // Den normale indramning (overblik eller følgekamera) med blid svæven og parallakse.
  function updateBasePose(dt, calm) {
    const view = desiredView();
    if (!state.camInitialized || !live) {
      state.camTarget.copy(view.target);
      state.camDistance = view.distance;
      state.camInitialized = true;
    } else {
      // Under en fejring skal kameraet hurtigere frem til det, der fejres.
      const rate = state.focus || state.goalShow ? 3.4 : 2.6;
      const k = 1 - Math.exp(-dt * rate);
      state.camTarget.lerp(view.target, k);
      state.camDistance += (view.distance - state.camDistance) * k;
    }
    let yaw = 0;
    let pitch = 0;
    if (live) {
      const k = 1 - Math.exp(-dt * 3);
      state.pointerEased.lerp(state.pointer, k);
      yaw = (state.pointerEased.x * 0.045 + Math.sin(state.time * 0.21) * 0.012) * calm;
      pitch = (-state.pointerEased.y * 0.03 + Math.sin(state.time * 0.17 + 1) * 0.008) * calm;
    }
    tempA.copy(direction);
    tempA.applyAxisAngle(THREE.Object3D.DEFAULT_UP, yaw);
    tempB.crossVectors(tempA, THREE.Object3D.DEFAULT_UP).normalize();
    tempA.applyAxisAngle(tempB, pitch);
    basePose.eye.copy(state.camTarget).addScaledVector(tempA, state.camDistance);
    basePose.look.copy(state.camTarget);
    basePose.fov = FOV;
    if (live) {
      basePose.eye.y += Math.sin(state.time * 0.5) * 0.06 * calm;
    }
  }

  function updateCamera(dt) {
    if (state.width <= 0 || state.height <= 0) {
      return;
    }
    const ride = state.ride;
    updateBasePose(dt, ride ? 1 - rideWeight() : 1);
    let pose = basePose;
    if (ride && ride.ending) {
      pose = sampleReturn(ride.ending.from, basePose, ride.ending.elapsed, RIDE_RETURN_SECONDS, ridePose);
    } else if (ride) {
      pose = ride.plan.sample(ride.elapsed, basePose, ridePose);
    }
    camera.position.copy(pose.eye);
    if (camera.fov !== pose.fov) {
      camera.fov = pose.fov;
      camera.updateProjectionMatrix();
    }
    camera.lookAt(pose.look);
    if (state.boost > 0 && live) {
      camera.position.x += Math.sin(state.time * 61) * 0.025 * state.boost;
      camera.position.y += Math.sin(state.time * 47) * 0.02 * state.boost;
    }
    camera.updateMatrixWorld();
  }

  // Hvor meget af billedet flyveturen styrer lige nu (0 = normal indramning, 1 = helt på tur).
  function rideWeight() {
    const ride = state.ride;
    if (!ride) {
      return 0;
    }
    if (ride.ending) {
      return 1 - ride.ending.elapsed / RIDE_RETURN_SECONDS;
    }
    return ride.plan.presence(ride.elapsed);
  }

  // --- Raketten ------------------------------------------------------------

  const basis = new THREE.Matrix4();
  const forward = new THREE.Vector3();
  const upVector = new THREE.Vector3();
  const side = new THREE.Vector3();
  const tangentBefore = new THREE.Vector3();
  const tangentAfter = new THREE.Vector3();
  const routePosition = new THREE.Vector3();
  const routeQuaternion = new THREE.Quaternion();
  const dockPosition = new THREE.Vector3();
  const dockQuaternion = new THREE.Quaternion();
  const REST = { travel: 0, arc: 0, squash: 0, hop: 0, spin: 0, thrust: null };

  // Landing på præmieplaneten: 'land' (fra ruten op på planeten), 'leave' (tilbage, hvis siderne
  // bliver færre igen) og 'victory' (et sejrshop for en raket, der allerede står der).
  function startDock(kind) {
    state.dock.anim = { kind, elapsed: 0 };
    state.dock.rest = 0;
  }

  function updateDock(dt) {
    const dock = state.dock;
    const atGoal = state.displayShare >= 0.9999 && !state.flight;
    if (!live) {
      dock.level = atGoal ? 1 : 0;
      dock.anim = null;
      return { ...REST, travel: dock.level };
    }
    if (!dock.anim) {
      if (dock.level === 0 && atGoal) {
        dock.rest += dt;
        if (dock.rest >= AUTO_DOCK_DELAY) {
          startDock('land');
        }
      } else if (dock.level === 1 && !atGoal) {
        startDock('leave');
      } else {
        dock.rest = 0;
      }
    }
    const anim = dock.anim;
    if (!anim) {
      return { ...REST, travel: dock.level };
    }
    anim.elapsed += dt;
    const t = anim.elapsed;
    if (anim.kind === 'land') {
      if (t >= LAND_SECONDS) {
        dock.level = 1;
        dock.anim = null;
        overviewDirty = true;
        return { ...REST, travel: 1 };
      }
      return { ...REST, ...landingAt(t) };
    }
    if (anim.kind === 'victory') {
      if (t >= VICTORY_SECONDS) {
        dock.anim = null;
        return { ...REST, travel: 1 };
      }
      return { ...REST, travel: 1, ...victoryAt(t) };
    }
    if (t >= LEAVE_SECONDS) {
      dock.level = 0;
      dock.anim = null;
      overviewDirty = true;
      return { ...REST };
    }
    return { ...REST, travel: 1 - easeInOut(t / LEAVE_SECONDS), thrust: 1.2 };
  }

  function updateRocket(dt) {
    const share = rocketShareOf(state.displayShare);
    route.pointAt(share, routePosition);
    route.tangentAt(share, forward);
    // Dæmpet dybderetning: raketten læses bedst i profil, også når ruten svinger mod kameraet.
    forward.z *= 0.55;
    forward.normalize();
    upVector.set(0, 1, 0).addScaledVector(forward, -forward.y).normalize();
    side.crossVectors(forward, upVector);
    basis.makeBasis(forward, upVector, side);
    routeQuaternion.setFromRotationMatrix(basis);
    // Udlign det meste af perspektivets størrelsesforskel på raketten, så den hverken
    // bliver en kæmpe tæt på kameraet eller en prik langt væk.
    const basePosition = tempC.copy(state.camTarget).addScaledVector(direction, state.camDistance);
    const cameraDistance = Math.max(1, basePosition.distanceTo(routePosition));
    const reference = Math.max(1, state.camDistance);
    const scale = 1.15 * Math.pow(cameraDistance / reference, 0.8);
    rocket.root.scale.setScalar(scale);

    const pose = updateDock(dt);
    const docked = pose.travel;
    if (docked > 0) {
      dockPlacement(goal, scale, direction, dockPosition, dockQuaternion);
      rocket.root.position.lerpVectors(routePosition, dockPosition, docked);
      rocket.root.position.y += pose.arc;
      rocket.root.position.addScaledVector(tempA.set(1, 0, 0).applyQuaternion(dockQuaternion), pose.hop);
      rocket.root.quaternion.slerpQuaternions(routeQuaternion, dockQuaternion, docked);
    } else {
      rocket.root.position.copy(routePosition);
      rocket.root.quaternion.copy(routeQuaternion);
    }

    route.tangentAt(Math.max(0, share - 0.015), tangentBefore);
    route.tangentAt(Math.min(1, share + 0.015), tangentAfter);
    const turn = tangentBefore.cross(tangentAfter).y;
    const targetBank = THREE.MathUtils.clamp(-turn * 4.5, -0.55, 0.55) * (1 - docked);
    if (live) {
      rocket.bank.rotation.x += (targetBank - rocket.bank.rotation.x) * (1 - Math.exp(-dt * 3));
    } else {
      rocket.bank.rotation.x = targetBank;
    }

    const time = state.time;
    let speed = 0;
    if (state.flight) {
      speed = Math.abs(state.flight.to - state.flight.from) / state.flight.duration;
    }
    const cruising = 1 + state.boost * 1.9 + Math.min(1.0, speed * 16) + (state.ride ? 0.7 : 0);
    // Parkeret på planeten er motoren slukket; under hop og landing blusser den op.
    const thrust = pose.thrust ?? cruising * (1 - docked);
    const flameWidth = 1 + (thrust - 1) * 0.4;
    rocket.flame.visible = thrust > 0.02;
    rocket.engineGlow.visible = thrust > 0.02;
    if (live) {
      const float = 1 - docked;
      rocket.body.position.set(0, Math.sin(time * 1.85) * 0.07 * float, 0);
      rocket.body.rotation.z = Math.sin(time * 1.85 + 0.6) * 0.035 * float;
      // Squash and stretch: et kort tryk sammen og så et spring frem, når der gives gas.
      const kickPhase = 1 - state.kick;
      const kick = state.kick > 0 ? Math.sin(kickPhase * Math.PI * 2.5) * (1 - kickPhase) * 0.26 : 0;
      const squash = kick + pose.squash;
      rocket.body.scale.set(1 - squash, 1 + squash * 0.55, 1 + squash * 0.55);
      rocket.body.position.x = state.kick > 0 ? Math.sin(kickPhase * Math.PI) * 0.3 * float : 0;
      const flicker = 1 + Math.sin(time * 24.2) * 0.12 + Math.sin(time * 37.7) * 0.07;
      const wobble = Math.sin(time * 29) * 0.05;
      rocket.flame.scale.set(flicker * thrust, flameWidth + wobble, flameWidth + wobble);
      rocket.flameParts.inner.scale.x = 1 + Math.sin(time * 31 + 1) * 0.1;
      rocket.engineGlow.scale.setScalar(1.5 + (thrust - 1) * 0.9 + Math.sin(time * 19) * 0.12);
      rocket.engineGlow.material.opacity = Math.min(1, 0.75 + (thrust - 1) * 0.2);
      if (state.cheer) {
        // Glæde: raketten hopper og vrikker (ved målet længe, ved ankomsten på flyveturen kort).
        state.cheer.elapsed += dt;
        const t = state.cheer.elapsed;
        const length = state.cheer.duration;
        const envelope = smooth(0, 0.2, t) * (1 - smooth(length * 0.7, length, t));
        rocket.body.position.y += Math.abs(Math.sin(t * 5.2)) * 0.34 * envelope * float;
        rocket.body.rotation.z += Math.sin(t * 10.4) * 0.32 * envelope;
        if (t >= length) {
          state.cheer = null;
        }
      }
    } else {
      rocket.body.position.set(0, 0, 0);
      rocket.body.rotation.z = 0;
      rocket.body.scale.set(1, 1, 1);
      rocket.flame.scale.set(Math.max(0.001, thrust), flameWidth, flameWidth);
      rocket.engineGlow.scale.setScalar(1.5 + (thrust - 1) * 0.9);
    }

    rocket.body.rotation.x = pose.spin;
    if (state.roll) {
      state.roll.elapsed += dt;
      const t = Math.min(1, state.roll.elapsed / state.roll.duration);
      rocket.body.rotation.x += easeInOut(t) * Math.PI * 2;
      if (t >= 1) {
        state.roll = null;
      }
    }

    if (state.boostSparks > 0 && live) {
      state.boostSparks -= dt;
      const nozzle = rocket.body.localToWorld(tempA.set(rocket.tailOffset, 0, 0));
      const backwards = tempB.set(-1, 0, 0).applyQuaternion(rocket.root.quaternion);
      effects.emit({
        origin: nozzle,
        count: 11,
        speed: [3, 7],
        life: [0.4, 0.95],
        size: [4, 9],
        colors: ['#FFE29A', '#FFC94D', '#FF8E53', '#FFFFFF'],
        gravity: 0.6,
        drag: 2.2,
        cone: { direction: backwards, width: 1.0 }
      });
    }
  }

  // --- Planeter og labels --------------------------------------------------

  function goalShowPulse() {
    if (!state.goalShow) {
      return 0;
    }
    const t = state.goalShow.elapsed;
    const envelope = smooth(0, 0.3, t) * (1 - smooth(GOAL_SHOW_SECONDS - 1.2, GOAL_SHOW_SECONDS, t));
    return envelope * (1 + 0.8 * Math.sin(t * 6.5));
  }

  function updatePlanets(dt) {
    const time = state.time;
    updatePlanet(home, time, { reached: 1, dim: 0 });
    const pulse = live ? 0.5 + 0.5 * Math.sin(time * 1.96) : 0.5;
    const showPulse = goalShowPulse();
    // Flaget på præmieplaneten blafrer vildt under festen.
    const flagWave = 1 + 1.6 * Math.min(1, showPulse);
    updatePlanet(goal, time, { reached: 1, dim: 0, glowPulse: pulse + state.goalPulse + showPulse, pop: showPulse * 0.045 + state.goalPulse * 0.03, flagWave });
    if (state.goalPulse > 0 && live) {
      state.goalPulse = Math.max(0, state.goalPulse - dt * 0.8);
    }
    if (state.goalShow && live) {
      state.goalShow.elapsed += dt;
      if (state.goalShow.elapsed >= GOAL_SHOW_SECONDS) {
        state.goalShow = null;
      }
    }
    if (state.focus && live) {
      state.focus.elapsed += dt;
      if (state.focus.elapsed >= FOCUS_SECONDS) {
        state.focus = null;
      }
    }
    for (const stop of stops) {
      const target = stop.mark.reached ? 1 : 0;
      if (live) {
        stop.reachedLevel += (target - stop.reachedLevel) * (1 - Math.exp(-dt * 4));
      } else {
        stop.reachedLevel = target;
      }
      if (stop.flagAnim && live) {
        stop.flagAnim.elapsed += dt;
        const t = Math.min(1, stop.flagAnim.elapsed / FLAG_PLANT_SECONDS);
        // Flaget vokser frem i luften og falder så ned i jorden med et lille hop.
        stop.flagGrow = Math.max(0, easeOutBack(Math.min(1, t * 2.4)));
        stop.flagDrop = 0.9 * (1 - easeOutBounce(t));
        if (t >= 1) {
          stop.flagAnim = null;
          stop.flagGrow = 1;
          stop.flagDrop = 0;
        }
      }
      let pop = 0;
      let haloBoost = 0;
      if (stop.party) {
        if (live) {
          stop.party.elapsed += dt;
        }
        const t = stop.party.elapsed;
        pop = Math.sin(Math.min(1, t / 0.5) * Math.PI) * 0.2 * (1 - smooth(0, 0.5, t) * 0.4);
        haloBoost = 0.9 * (1 - smooth(0.2, MILESTONE_SECONDS, t));
        if (t >= MILESTONE_SECONDS) {
          stop.party = null;
        }
      }
      updatePlanet(stop.planet, time, {
        reached: stop.reachedLevel,
        dim: 1 - stop.reachedLevel,
        flagGrow: stop.flagGrow,
        flagDrop: stop.flagDrop,
        pop,
        haloBoost
      });
    }
  }

  const projected = new THREE.Vector3();
  const edge = new THREE.Vector3();
  const cameraUp = new THREE.Vector3();

  const rocketBox = { x: 0, y: 0, radius: 0 };

  function measureRocket() {
    projected.copy(rocket.root.position).project(camera);
    rocketBox.x = (projected.x * 0.5 + 0.5) * state.width;
    rocketBox.y = (-projected.y * 0.5 + 0.5) * state.height;
    cameraUp.set(1, 0, 0).applyQuaternion(camera.quaternion);
    edge.copy(rocket.root.position).addScaledVector(cameraUp, rocket.length * 0.6).project(camera);
    rocketBox.radius = Math.max(26, Math.abs((edge.x - projected.x) * 0.5 * state.width));
  }

  // Punktet labelen hænger fra: under planeten, eller over planeten og dens flag.
  function labelAnchor(planet, above, target, framing = false) {
    // Over planeten tæller flaget kun med, så langt det er rejst; ellers svæver labelen for højt.
    // Indramningen regner altid med et rejst flag, så der er plads, når det kommer.
    const flagScale = planet.flag ? (framing ? 1 : Math.min(1, planet.flag.group.scale.x)) : 0;
    const reach = above ? planet.radius + 0.12 + 0.66 * flagScale : -planet.radius;
    return target.copy(planet.group.position).addScaledVector(SCREEN_UP, reach);
  }

  function placeLabel(label, planet) {
    const center = planet.group.position;
    projected.copy(center).project(camera);
    const x = (projected.x * 0.5 + 0.5) * state.width;
    const centerY = (-projected.y * 0.5 + 0.5) * state.height;
    // En planet, hvis midte ligger uden for billedet eller ude i kantens udtoning, viser ingen
    // label (følgekameraet på smalle skærme); ellers ville labelen svæve over ingenting.
    const visible = projected.z < 1
      && x >= state.width * SIDE_FADE && x <= state.width * (1 - SIDE_FADE)
      && centerY >= state.height * TOP_FADE && centerY <= state.height * (1 - BOTTOM_FADE);
    label.node.classList.toggle('is-hidden', !visible);
    label.box.visible = visible;
    if (!visible) {
      return;
    }
    labelAnchor(planet, label.above, edge).project(camera);
    const anchorY = (-edge.y * 0.5 + 0.5) * state.height;
    const labelWidth = label.node.offsetWidth;
    const labelHeight = label.node.offsetHeight;
    let top = label.above ? anchorY - LABEL_GAP - labelHeight : anchorY + LABEL_GAP;
    if (label.above && top < LABEL_EDGE) {
      // Ingen plads over planeten (følgekameraet): hellere under den end oven i den,
      // medmindre raketten netop er der.
      labelAnchor(planet, false, edge).project(camera);
      const belowTop = (-edge.y * 0.5 + 0.5) * state.height + LABEL_GAP;
      measureRocket();
      const nearestX = Math.max(x - labelWidth / 2, Math.min(rocketBox.x, x + labelWidth / 2));
      const nearestY = Math.max(belowTop, Math.min(rocketBox.y, belowTop + labelHeight));
      if (Math.hypot(nearestX - rocketBox.x, nearestY - rocketBox.y) > rocketBox.radius * 1.8) {
        top = belowTop;
      }
    }
    let left = x - labelWidth / 2;
    left = Math.min(Math.max(left, LABEL_EDGE), state.width - LABEL_EDGE - labelWidth);
    top = Math.min(Math.max(top, LABEL_EDGE), state.height - LABEL_EDGE - labelHeight);
    // translate (ikke transform): så kan CSS-pulsen skalere labelen om dens egen midte.
    label.node.style.translate = `${left.toFixed(1)}px ${top.toFixed(1)}px`;
    Object.assign(label.box, { left, top, width: labelWidth, height: labelHeight });
  }

  function allLabels() {
    return [startLabel, goalLabel, ...stops.map((stop) => stop.label)];
  }

  function updateLabels() {
    placeLabel(startLabel, home);
    placeLabel(goalLabel, goal);
    for (const stop of stops) {
      placeLabel(stop.label, stop.planet);
    }
    placeCaption();
    placeRocketButton();
  }

  // Fokusringen følger raketten; uden fokus er der intet at se, og intet at måle.
  function placeRocketButton() {
    if (document.activeElement !== rocketButton) {
      return;
    }
    measureRocket();
    const size = rocketBox.radius * 2;
    rocketButton.style.width = `${size.toFixed(1)}px`;
    rocketButton.style.height = `${size.toFixed(1)}px`;
    rocketButton.style.translate = `${(rocketBox.x - rocketBox.radius).toFixed(1)}px ${(rocketBox.y - rocketBox.radius).toFixed(1)}px`;
  }

  // Pulsen spilles forfra hver gang: klassen fjernes, layoutet beregnes, og klassen sættes igen.
  function pulseLabel(label) {
    label.node.classList.remove('is-pulse');
    void label.node.offsetWidth;
    label.node.classList.add('is-pulse');
  }

  // Svævende bøger og sten må aldrig ligge oven i en label: rammer de én, skrumper de væk, til der er fri bane.
  const floaterPoint = new THREE.Vector3();

  function clearFloaters(dt) {
    const labels = allLabels().filter((label) => label.box.visible);
    const pixelsPerUnit = state.height / 2 / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    for (const floater of sky.floaters) {
      floaterPoint.copy(floater.object.position).applyMatrix4(camera.matrixWorldInverse);
      const depth = Math.max(0.1, -floaterPoint.z);
      floaterPoint.copy(floater.object.position).project(camera);
      const x = (floaterPoint.x * 0.5 + 0.5) * state.width;
      const y = (-floaterPoint.y * 0.5 + 0.5) * state.height;
      const reach = floater.radius * pixelsPerUnit / depth + 6;
      const blocked = labels.some(({ box }) => x > box.left - reach && x < box.left + box.width + reach
        && y > box.top - reach && y < box.top + box.height + reach);
      const target = blocked ? 1 : 0;
      floater.hidden = live && dt > 0 ? floater.hidden + (target - floater.hidden) * (1 - Math.exp(-dt * 10)) : target;
    }
  }

  // --- Billedtekster: over raketten (say) eller over en planet på flyveturen ----

  let caption = null;
  let captionTimer = 0;

  function removeCaption() {
    clearTimeout(captionTimer);
    if (caption) {
      caption.node.remove();
      caption = null;
    }
  }

  // Hvor billedteksten kan stå: x, og hvor den slutter foroven (above) eller begynder forneden (below).
  function captionAnchor(anchor) {
    if (!anchor) {
      measureRocket();
      return { x: rocketBox.x, above: rocketBox.y - rocketBox.radius * 0.95, below: null };
    }
    const label = labelOf(anchor);
    edge.copy(anchor.group.position).addScaledVector(SCREEN_UP, anchor.radius * 1.15).project(camera);
    const x = (edge.x * 0.5 + 0.5) * state.width;
    let above = (-edge.y * 0.5 + 0.5) * state.height - 4;
    edge.copy(anchor.group.position).addScaledVector(SCREEN_UP, -anchor.radius * 1.1).project(camera);
    let below = (-edge.y * 0.5 + 0.5) * state.height + 4;
    if (label.box.visible) {
      above = Math.min(above, label.box.top - 4);
      if (label.box.top > below - 8) {
        below = label.box.top + label.box.height + 4;
      }
    }
    return { x, above, below };
  }

  function placeCaption() {
    if (!caption) {
      return;
    }
    const { x, above, below } = captionAnchor(caption.anchor);
    const width = caption.node.offsetWidth;
    const height = caption.node.offsetHeight;
    // Teksten stiger op til CAPTION_RISE px over sit udgangspunkt; den plads holdes fri for kanten.
    const rise = live ? CAPTION_RISE : 0;
    let left = x - width / 2;
    let top = above - height;
    // Ingen plads over planeten: så står teksten under den (og dens label) i stedet for oven i den.
    if (below !== null && top < LABEL_EDGE + rise && below + height < state.height - LABEL_EDGE) {
      top = below;
    }
    left = Math.min(Math.max(left, LABEL_EDGE), state.width - LABEL_EDGE - width);
    top = Math.min(Math.max(top, LABEL_EDGE + rise), state.height - LABEL_EDGE - height);
    caption.node.style.transform = `translate3d(${left.toFixed(1)}px, ${top.toFixed(1)}px, 0)`;
  }

  function say(text, anchor = null) {
    if (state.destroyed) {
      return;
    }
    removeCaption();
    const node = document.createElement('div');
    node.className = still ? 'scene-say scene-say--still' : 'scene-say';
    node.setAttribute('aria-hidden', 'true');
    const inner = document.createElement('span');
    inner.className = 'scene-say__text';
    inner.textContent = String(text ?? '');
    node.append(inner);
    labelLayer.append(node);
    caption = { node, anchor };
    placeCaption();
    if (still) {
      // Stillbilleder er faste: teksten bliver stående, til den afløses.
      return;
    }
    const current = caption;
    const finish = () => {
      if (caption === current) {
        removeCaption();
      }
    };
    inner.addEventListener('animationend', finish, { once: true });
    // Sikkerhedsnet, hvis animationen aldrig kører (fx skjult container).
    captionTimer = setTimeout(finish, CAPTION_SECONDS * 1000 + 400);
    requestFrame();
  }

  // --- Løkken ----------------------------------------------------------------

  function canRender() {
    return !state.destroyed && !state.contextLost && state.width > 0 && state.height > 0;
  }

  function loopActive() {
    return live && canRender() && !state.paused && !state.documentHidden && state.onScreen;
  }

  function requestFrame() {
    if (canRender()) {
      loop.request();
    }
  }

  function advance(dt) {
    if (live) {
      state.time += dt;
    }
    shared.timeUniform.value = state.time;

    if (state.flight) {
      state.flight.elapsed += dt;
      const t = Math.min(1, state.flight.elapsed / state.flight.duration);
      state.displayShare = state.flight.from + (state.flight.to - state.flight.from) * easeInOut(t);
      if (t >= 1) {
        finishFlight();
      }
    }
    if (state.ride) {
      advanceRide(dt);
    }
    if (state.boostHold > 0) {
      state.boostHold = Math.max(0, state.boostHold - dt);
    } else {
      state.boost = Math.max(0, state.boost - dt * 2.2);
    }
    state.kick = Math.max(0, state.kick - dt * 1.9);

    updateCamera(dt);
    updateRocket(dt);
    updatePlanets(dt);
    const glint = state.ride && !state.ride.ending ? state.ride.plan.travelShare(state.ride.elapsed) : null;
    routeVisuals.update(state.displayShare, state.time, rocketShareOf(state.displayShare), glint ?? -1);
    clearFloaters(dt);
    sky.update(state.time);
    effects.update(dt, camera);
  }

  function render() {
    renderer.render(scene, camera);
    updateLabels();
    if (!live) {
      // Stillbilleder tegnes kun én gang: står en bog eller sten oven i en label, tegnes der om uden den.
      const before = sky.floaters.map((floater) => floater.hidden).join();
      clearFloaters(0);
      if (sky.floaters.map((floater) => floater.hidden).join() !== before) {
        sky.update(state.time);
        renderer.render(scene, camera);
      }
    }
    if (!state.ready) {
      settleReady(true);
    }
  }

  function settleReady(drawn) {
    state.ready = true;
    resolveReady(drawn);
    container.dispatchEvent(new CustomEvent('scene:ready', { detail: { drawn } }));
  }

  // --- Flyveturen --------------------------------------------------------------

  function advanceRide(dt) {
    const ride = state.ride;
    if (ride.ending) {
      ride.ending.elapsed += dt;
      if (ride.ending.elapsed >= RIDE_RETURN_SECONDS) {
        endRide();
      }
      return;
    }
    const before = ride.elapsed;
    ride.elapsed += dt;
    for (const moment of ride.plan.moments) {
      if (moment.at > before && moment.at <= ride.elapsed) {
        rideMoment(moment);
      }
    }
    if (ride.elapsed >= ride.plan.duration) {
      endRide();
    }
  }

  function rideMoment(moment) {
    if (moment.kind === 'start') {
      pulseLabel(startLabel);
    } else if (moment.kind === 'stop') {
      const { stop } = moment;
      pulseLabel(stop.label);
      stop.party = { elapsed: 0.15 };
      const center = stop.planet.group.position;
      effects.ring(center, { color: '#FFC94D', from: stop.planet.radius, to: stop.planet.radius * 3.4, life: 0.9, strength: 0.8 });
      sparkleAt(center, 70, ['#FFC94D', '#FFE29A', '#FFFFFF'], { speed: [1.6, 3], life: [0.7, 1.2], size: [3, 6], gravity: 0.5, round: true });
      say(`${stop.mark.label} sider ✓`, stop.planet);
    } else if (moment.kind === 'arrive') {
      // Kameraet er helt tæt på: et kort spark og en flamme, der blusser op, men ingen gnistregn i linsen.
      state.boost = 1;
      state.boostHold = 0.4;
      state.kick = 1;
      state.cheer = { elapsed: 0, duration: 1.1 };
      say('Her er vi!');
    } else if (moment.kind === 'prize') {
      state.goalPulse = 1.4;
      pulseLabel(goalLabel);
      effects.ring(goal.group.position, { color: '#C9B4FF', from: goal.radius, to: goal.radius * 3.2, life: 1.1, strength: 0.7 });
      sparkleAt(goal.group.position, 80, ['#C9B4FF', '#FFC94D', '#FFFFFF'], { speed: [2, 3.4], life: [0.8, 1.3], size: [3.5, 6.5], gravity: 0.4, round: true });
    }
  }

  function endRide() {
    const { resolve } = state.ride;
    state.ride = null;
    resolve();
  }

  // Et tryk under turen: kameraet glider roligt hjem fra der, hvor det er, og turen slutter.
  function interruptRide() {
    const ride = state.ride;
    if (!ride || ride.ending) {
      return;
    }
    ride.ending = { from: copyPose(createPose(), ridePose), elapsed: 0 };
    removeCaption();
  }

  // Ét billede. Løkken (createFrameLoop) sørger for det næste, så længe loopActive() gælder.
  function frame(now) {
    if (!canRender()) {
      return;
    }
    const elapsedMs = state.lastFrameTime ? now - state.lastFrameTime : 0;
    const dt = state.lastFrameTime ? Math.min(0.05, elapsedMs / 1000) : 1 / 60;
    state.lastFrameTime = now;
    sampleQuality(elapsedMs);
    advance(live ? dt : 0);
    render();
    if (loopActive()) {
      state.frames += 1;
      if (now - state.fpsWindowStart >= 1000) {
        state.fps = Math.round((state.frames * 1000) / (now - state.fpsWindowStart));
        state.frames = 0;
        state.fpsWindowStart = now;
      }
    } else {
      state.lastFrameTime = 0;
      state.fps = 0;
    }
  }

  // Adaptiv kvalitet: mål de første 2,5 sekunders levende tegning. Er et billede i snit
  // langsommere end 40 ms, skrues der én gang ned, og aldrig op igen.
  function sampleQuality(elapsedMs) {
    const sample = state.qualitySample;
    if (sample.done || elapsedMs <= 0 || elapsedMs > 500) {
      return;
    }
    sample.time += elapsedMs;
    sample.frames += 1;
    if (sample.time < QUALITY_SAMPLE_MS) {
      return;
    }
    sample.done = true;
    if (sample.time / sample.frames > SLOW_FRAME_MS) {
      reduceQuality();
    }
  }

  function reduceQuality() {
    state.qualityReduced = true;
    state.pixelRatioCap = 1;
    renderer.setPixelRatio(1);
    shared.pixelRatioUniform.value = 1;
    if (state.width > 0 && state.height > 0) {
      renderer.setSize(state.width, state.height, false);
    }
    sky.reduce();
  }

  function wake() {
    if (loopActive()) {
      state.fpsWindowStart = performance.now();
      state.frames = 0;
    } else {
      // Kan løkken ikke køre, må ingen flyvning hænge og vente på den. Flyveturen står
      // derimod bare stille på pause og fortsætter, når scenen kan ses igen.
      finishFlight();
    }
    requestFrame();
  }

  function finishFlight() {
    if (!state.flight) {
      return;
    }
    const { resolve, to } = state.flight;
    state.displayShare = to;
    state.flight = null;
    resolve();
  }

  function finishTransients() {
    finishFlight();
    if (state.ride) {
      endRide();
    }
  }

  // Simulerer effekter et fast stykke tid frem, så still/reduced får et deterministisk øjebliksbillede.
  function snapshotEffects(seconds) {
    const steps = Math.round(seconds * 60);
    for (let i = 0; i < steps; i += 1) {
      effects.update(1 / 60, camera);
    }
    if (still) {
      return;
    }
    clearTimeout(clearTimer);
    clearTimer = setTimeout(() => {
      effects.clear();
      for (const stop of stops) {
        stop.party = null;
      }
      advance(0);
      requestFrame();
    }, 1800);
  }

  // --- Størrelse, synlighed og input --------------------------------------------

  function applySize(width, height) {
    const w = Math.round(width);
    const h = Math.round(height);
    if (w === state.width && h === state.height) {
      return;
    }
    state.width = w;
    state.height = h;
    if (w <= 0 || h <= 0) {
      return;
    }
    const ratio = Math.min(window.devicePixelRatio || 1, state.pixelRatioCap);
    renderer.setPixelRatio(ratio);
    shared.pixelRatioUniform.value = ratio;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
    overviewDirty = true;
    state.camInitialized = false;
    if (!live) {
      advance(0);
    }
    wake();
  }

  const resizeObserver = new ResizeObserver((entries) => {
    const entry = entries[entries.length - 1];
    applySize(entry.contentRect.width, entry.contentRect.height);
  });
  resizeObserver.observe(container);

  const intersectionObserver = new IntersectionObserver((entries) => {
    state.onScreen = entries[entries.length - 1].isIntersecting;
    wake();
  });
  intersectionObserver.observe(container);

  function onVisibility() {
    state.documentHidden = document.visibilityState === 'hidden';
    wake();
  }
  document.addEventListener('visibilitychange', onVisibility);

  function rocketHit(clientX, clientY) {
    const rect = container.getBoundingClientRect();
    measureRocket();
    return Math.hypot(clientX - rect.left - rocketBox.x, clientY - rect.top - rocketBox.y) <= rocketBox.radius;
  }

  let pointerStart = null;

  function onPointerMove(event) {
    const rect = container.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) {
      state.pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, ((event.clientY - rect.top) / rect.height) * 2 - 1);
    }
    if (event.pointerType === 'mouse') {
      container.classList.toggle('scene-host--hover', rocketHit(event.clientX, event.clientY));
    }
  }

  function onPointerLeave() {
    state.pointer.set(0, 0);
    container.classList.remove('scene-host--hover');
  }

  function onPointerDown(event) {
    pointerStart = { x: event.clientX, y: event.clientY, time: performance.now() };
  }

  function onPointerUp(event) {
    if (!pointerStart) {
      return;
    }
    const moved = Math.hypot(event.clientX - pointerStart.x, event.clientY - pointerStart.y);
    const quick = performance.now() - pointerStart.time < 700;
    pointerStart = null;
    if (moved < 12 && quick && state.ride) {
      interruptRide();
      return;
    }
    if (moved < 12 && quick && rocketHit(event.clientX, event.clientY)) {
      tapRocket();
      container.dispatchEvent(new CustomEvent('scene:rockettap'));
    }
  }

  // Tastaturets tryk på raketten gør det samme som en finger: under turen slutter det turen.
  function onRocketButton() {
    if (state.ride) {
      interruptRide();
      return;
    }
    tapRocket();
    container.dispatchEvent(new CustomEvent('scene:rockettap'));
  }

  container.addEventListener('pointermove', onPointerMove);
  container.addEventListener('pointerleave', onPointerLeave);
  container.addEventListener('pointerdown', onPointerDown);
  container.addEventListener('pointerup', onPointerUp);
  rocketButton.addEventListener('click', onRocketButton);
  rocketButton.addEventListener('focus', requestFrame);

  function onContextLost(event) {
    event.preventDefault();
    state.contextLost = true;
    loop.cancel();
    finishTransients();
  }

  function onContextRestored() {
    state.contextLost = false;
    state.lastFrameTime = 0;
    if (!live) {
      advance(0);
    }
    wake();
  }
  canvas.addEventListener('webglcontextlost', onContextLost);
  canvas.addEventListener('webglcontextrestored', onContextRestored);

  // --- Handlinger ----------------------------------------------------------

  function sparkleAt(origin, count, palette, options = {}) {
    effects.emit({
      origin,
      count,
      speed: options.speed || [1.2, 3.6],
      life: options.life || [0.6, 1.3],
      size: options.size || [3, 7],
      colors: palette,
      gravity: options.gravity ?? 0.4,
      drag: options.drag ?? 1.8,
      round: Boolean(options.round)
    });
  }

  function tapRocket() {
    const origin = rocket.root.position.clone();
    if (live) {
      state.roll = { elapsed: 0, duration: 0.95 };
      sparkleAt(origin, 46, ['#FFFFFF', '#FFC94D', '#BFE3FF', '#FF8E53'], { speed: [1.5, 3.2], life: [0.5, 1.0] });
      wake();
    } else {
      sparkleAt(origin, 30, ['#FFFFFF', '#FFC94D', '#BFE3FF']);
      snapshotEffects(0.35);
      requestFrame();
    }
  }

  function setShare(share, { animate = true } = {}) {
    const target = clamp01(share);
    state.share = target;
    // En ny flyvning overtager en igangværende; den gamle melder sig færdig med det samme.
    if (state.flight) {
      const { resolve } = state.flight;
      state.flight = null;
      resolve();
    }
    if (!animate || !loopActive() || Math.abs(target - state.displayShare) < 1e-5) {
      state.displayShare = target;
      if (!live) {
        advance(0);
      }
      requestFrame();
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const distance = Math.abs(target - state.displayShare);
      state.flight = {
        from: state.displayShare,
        to: target,
        elapsed: 0,
        duration: Math.min(3.2, 1.3 + distance * 9),
        resolve
      };
      wake();
    });
  }

  function setMarks(marks) {
    applyMarks(marks);
    if (!live) {
      advance(0);
    }
    requestFrame();
  }

  function boost() {
    if (live) {
      state.boost = 1;
      state.boostHold = BOOST_HOLD_SECONDS;
      state.boostSparks = 1.1;
      state.kick = 1;
      const nozzle = rocket.body.localToWorld(new THREE.Vector3(rocket.tailOffset, 0, 0));
      sparkleAt(nozzle, 90, ['#FFE29A', '#FFC94D', '#FF8E53', '#FFFFFF'], { speed: [2, 5.5], life: [0.5, 1.1], size: [4, 9] });
      effects.ring(nozzle, { color: '#FFB13B', from: 0.3, to: 2.4, life: 0.7, strength: 0.9 });
      effects.ring(nozzle, { color: '#FFFFFF', from: 0.2, to: 1.6, life: 0.5, delay: 0.12, strength: 0.6 });
      wake();
      return;
    }
    if (still) {
      // Et stillbillede skal være det samme før og efter: ingen forstørret flamme bliver hængende.
      return;
    }
    // Uden bevægelse: et kort, statisk "brøl" i flammen.
    state.boost = 0.8;
    advance(0);
    requestFrame();
    setTimeout(() => {
      if (state.destroyed) {
        return;
      }
      state.boost = 0;
      advance(0);
      requestFrame();
    }, 700);
  }

  function burstAt(origin, palette, { big = false } = {}) {
    const scale = big ? 1.2 : 1;
    sparkleAt(origin, big ? 170 : 140, palette, {
      speed: [2.9 * scale, 3.7 * scale],
      life: [1.3, 2.0],
      size: [6, 11],
      gravity: 1.1,
      drag: 1.3,
      round: true
    });
    sparkleAt(origin, 34, ['#FFFFFF', '#FFF4D6'], { speed: [0.6, 2.4], life: [0.9, 1.6], size: [3, 5], gravity: 0.6, drag: 1.4 });
    effects.ring(origin, { color: palette[0], from: 0.2, to: big ? 2.1 : 1.6, life: 0.45, strength: 0.55 });
  }

  // Fyrværkeriet: salver stiger op og springer ud i en krans rundt om præmieplaneten.
  // delay: sekunder til raketten lander (den første bølge følger landingen).
  function launchFireworks(delay) {
    const shells = planFireworks(goal.group.position, SCREEN_RIGHT, SCREEN_UP, createRandom(4242), FIREWORK_SPREAD);
    for (const shell of shells) {
      effects.schedule(delay + shell.delay, () => {
        effects.launch({
          from: shell.from,
          to: shell.to,
          duration: shell.duration,
          trailColors: shell.finale ? ['#FFE29A', '#FFFFFF'] : ['#FFE29A', '#FFC94D', shell.palette[0]],
          onBurst: (origin) => burstAt(origin, shell.palette, { big: shell.finale })
        });
      });
    }
  }

  // Landingen: guldstøv ved fødderne og en ring af lys hen over planeten.
  function touchdown() {
    const base = goal.group.position.clone().addScaledVector(rocketAnchor(1, tempB).sub(goal.group.position).normalize(), goal.radius);
    effects.ring(base, { color: '#FFFFFF', from: 0.2, to: 1.8, life: 0.6, strength: 0.9 });
    sparkleAt(base, 90, ['#FFE29A', '#FFC94D', '#FFFFFF'], { speed: [1.8, 3.6], life: [0.6, 1.2], size: [4, 8], gravity: 1.4, drag: 1.8 });
    effects.ring(goal.group.position, { color: '#C9B4FF', from: 1.5, to: 6.5, life: 1.4, strength: 0.85 });
    effects.ring(goal.group.position, { color: '#FFC94D', from: 1, to: 5, life: 1.2, delay: 0.2, strength: 0.85 });
    sparkleAt(goal.group.position, 120, ['#FFC94D', '#FFFFFF', '#C9B4FF'], { speed: [2.5, 4.2], life: [1.0, 1.6], size: [4, 8], gravity: 0.8, drag: 1.4 });
  }

  function celebrateGoal() {
    state.goalPulse = 1.2;
    const reached = state.share >= 0.9999;
    if (!live) {
      // Stillbillede: raketten står på planeten midt i festen, med salver sprunget ud og flere på vej op.
      state.goalPulse = 0.6;
      touchdown();
      launchFireworks(-0.95);
      advance(0);
      snapshotEffects(2.4);
      requestFrame();
      return;
    }
    // Raketten skal være fremme, før festen går i gang: er den stadig på vej, venter landingen på den.
    const flightLeft = state.flight ? state.flight.duration - state.flight.elapsed : 0;
    let landsIn = 0.95;
    if (reached && state.dock.level === 1 && !state.dock.anim) {
      startDock('victory');
    } else if (reached && !state.dock.anim) {
      if (flightLeft > 0) {
        state.dock.rest = AUTO_DOCK_DELAY;
      } else {
        startDock('land');
      }
      landsIn = flightLeft + LAND_FLIGHT;
    }
    state.goalShow = { elapsed: Math.min(0, 0.95 - landsIn) };
    effects.schedule(landsIn, touchdown);
    launchFireworks(landsIn - 0.95);
    wake();
  }

  function celebrateMilestone(markShare) {
    let stop = stops.find((entry) => Math.abs(entry.mark.share - markShare) < 1e-4);
    if (!stop && stops.length) {
      stop = stops.reduce((best, entry) => (Math.abs(entry.mark.share - markShare) < Math.abs(best.mark.share - markShare) ? entry : best));
    }
    if (!stop) {
      return;
    }
    const center = stop.planet.group.position.clone();
    const radius = stop.planet.radius;
    effects.ring(center, { color: '#FFC94D', from: radius, to: radius * 5, life: 1.3, strength: 0.95 });
    effects.ring(center, { color: '#FFFFFF', from: radius, to: radius * 3.4, life: 0.9, delay: 0.18, strength: 0.7 });
    effects.ring(center, { color: '#FFD36B', from: radius, to: radius * 4, life: 1.1, delay: 0.5, strength: 0.6 });
    const gold = ['#FFC94D', '#FFE29A', '#FFFFFF', '#FFB238'];
    sparkleAt(center, 190, gold, { speed: [4.2, 5.2], life: [1.8, 2.5], size: [6, 11], gravity: 1.1, drag: 1.5, round: true });
    sparkleAt(center, 90, gold, { speed: [1, 3.2], life: [2.2, 2.9], size: [4, 7.5], gravity: 0.45, drag: 1.2 });
    // En efterglød: en lille hvid salve og en sidste guldring, så fejringen varer ca. 2,5 s.
    effects.schedule(0.8, () => {
      sparkleAt(center, 90, ['#FFFFFF', '#FFE29A'], { speed: [2.6, 3.4], life: [1.1, 1.6], size: [5, 8], gravity: 0.7, drag: 1.6, round: true });
      effects.ring(center, { color: '#FFC94D', from: radius, to: radius * 3.2, life: 0.9, strength: 0.7 });
    });
    if (live) {
      stop.flagAnim = { elapsed: 0 };
      stop.flagGrow = 0;
      stop.flagDrop = 0.9;
      stop.party = { elapsed: 0 };
      state.focus = { planet: stop.planet, elapsed: 0 };
      wake();
    } else {
      stop.flagGrow = 1;
      stop.flagDrop = 0;
      stop.party = { elapsed: 0.6 };
      advance(0);
      snapshotEffects(0.6);
      requestFrame();
    }
  }

  function celebrate(kind, markShare) {
    if (kind === 'goal') {
      celebrateGoal();
    } else if (kind === 'milestone') {
      celebrateMilestone(markShare);
    }
  }

  function ride() {
    if (state.ride) {
      return state.ride.promise;
    }
    if (!loopActive()) {
      return Promise.resolve();
    }
    let resolveRide;
    const promise = new Promise((resolve) => {
      resolveRide = resolve;
    });
    const docked = state.dock.level === 1 && !state.dock.anim;
    const plan = createRidePlan({
      route,
      travelled: state.displayShare,
      rocketShare: docked ? 1 : rocketShareOf(state.displayShare),
      rocketPoint: () => rocket.root.position,
      stops,
      home,
      goal,
      aspect: state.width / state.height
    });
    state.ride = { plan, elapsed: 0, ending: null, resolve: resolveRide, promise };
    wake();
    return promise;
  }

  function setPaused(paused) {
    state.paused = Boolean(paused);
    wake();
  }

  function resize() {
    const rect = container.getBoundingClientRect();
    applySize(rect.width, rect.height);
    requestFrame();
  }

  function quality() {
    return { pixelRatio: renderer.getPixelRatio(), reduced: state.qualityReduced };
  }

  function stats() {
    return {
      drawCalls: renderer.info.render.calls,
      triangles: renderer.info.render.triangles,
      points: renderer.info.render.points,
      fps: loopActive() ? state.fps : 0
    };
  }

  function disposeObject(root, keepShared = true) {
    const sharedTextures = [shared.toonGradient, shared.glowTexture, shared.haloTexture, ...planetTextureList];
    root.traverse((object) => {
      if (object.geometry) {
        object.geometry.dispose();
      }
      if (object.material) {
        const materials = Array.isArray(object.material) ? object.material : [object.material];
        for (const material of materials) {
          for (const value of Object.values(material)) {
            if (value && value.isTexture && !(keepShared && sharedTextures.includes(value))) {
              value.dispose();
            }
          }
          material.dispose();
        }
      }
    });
  }

  function destroy() {
    if (state.destroyed) {
      return;
    }
    finishTransients();
    if (!state.ready) {
      settleReady(false);
    }
    state.destroyed = true;
    loop.cancel();
    clearTimeout(clearTimer);
    resizeObserver.disconnect();
    intersectionObserver.disconnect();
    document.removeEventListener('visibilitychange', onVisibility);
    container.removeEventListener('pointermove', onPointerMove);
    container.removeEventListener('pointerleave', onPointerLeave);
    container.removeEventListener('pointerdown', onPointerDown);
    container.removeEventListener('pointerup', onPointerUp);
    rocketButton.removeEventListener('click', onRocketButton);
    rocketButton.removeEventListener('focus', requestFrame);
    canvas.removeEventListener('webglcontextlost', onContextLost);
    canvas.removeEventListener('webglcontextrestored', onContextRestored);
    disposeObject(scene);
    shared.toonGradient.dispose();
    shared.glowTexture.dispose();
    shared.haloTexture.dispose();
    for (const texture of planetTextureList) {
      texture.dispose();
    }
    removeCaption();
    renderer.dispose();
    // En kontekst, der allerede er tabt, kan ikke tabes igen (three.js advarer så i konsollen).
    if (!state.contextLost) {
      renderer.forceContextLoss();
    }
    container.replaceChildren();
    container.classList.remove('scene-host', 'scene-host--hover', 'scene-host--static');
  }

  // Første mål: brug containerens størrelse med det samme, hvis den allerede har én.
  const initialRect = container.getBoundingClientRect();
  applySize(initialRect.width, initialRect.height);

  function debugLayout() {
    const local = new THREE.Box3();
    const corner = new THREE.Vector3();
    const screen = { left: Infinity, right: -Infinity, top: Infinity, bottom: -Infinity };
    rocket.root.updateMatrixWorld(true);
    rocket.body.traverse((object) => {
      if (!object.isMesh) {
        return;
      }
      object.geometry.computeBoundingBox();
      local.copy(object.geometry.boundingBox);
      for (let i = 0; i < 8; i += 1) {
        corner.set(i & 1 ? local.max.x : local.min.x, i & 2 ? local.max.y : local.min.y, i & 4 ? local.max.z : local.min.z);
        corner.applyMatrix4(object.matrixWorld).project(camera);
        const x = (corner.x * 0.5 + 0.5) * state.width;
        const y = (-corner.y * 0.5 + 0.5) * state.height;
        screen.left = Math.min(screen.left, x);
        screen.right = Math.max(screen.right, x);
        screen.top = Math.min(screen.top, y);
        screen.bottom = Math.max(screen.bottom, y);
      }
    });
    const hostRect = container.getBoundingClientRect();
    const labels = [...labelLayer.children].map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        text: node.textContent,
        hidden: node.classList.contains('is-hidden'),
        left: rect.left - hostRect.left,
        right: rect.right - hostRect.left,
        top: rect.top - hostRect.top,
        bottom: rect.bottom - hostRect.top
      };
    });
    return { width: state.width, height: state.height, mode: state.mode, rocket: screen, labels };
  }

  return {
    [DEBUG_LAYOUT]: debugLayout,
    ready,
    setShare,
    setMarks,
    boost,
    say: (text) => say(text),
    celebrate,
    ride,
    stopRide: interruptRide,
    setPaused,
    resize,
    destroy,
    stats,
    quality
  };
}
