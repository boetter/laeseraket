// "Flyv med": en lille film i fem dele. Kameraet glider ud til Start, flyver hele den fløjne
// strækning forbi hvert nået stoppested, når frem til raketten, kigger frem mod præmien og
// vender så hjem til den normale indramning.
//
// Planen er en ren funktion af tiden, så turen kan sættes på pause, fortsættes og afbrydes
// midt i det hele uden at hoppe. Hver del glider blødt over i den næste: den starter fra
// forrige dels slutbillede og bløder sig ind i sit eget.
import * as THREE from '../../vendor/three/three.module.min.js';

const TO_START = 0.8;
const BLEND = 0.55;
const ARRIVE = BLEND + 0.8;
const LOOK_AHEAD = 1.5;
const PRIZE = BLEND + 0.8;
const RETURN = 1.0;
const TRAVEL_MIN = 3;
const TRAVEL_MAX = 5;
// Ruten er cirka 25 enheder lang; en hel rejse fra 0 får de fulde 5 s, en kort mindst 3 s.
const TRAVEL_PER_SHARE = 2;
// Kameraet ser rejsen med vandret synsvinkel omkring 74 grader, uanset om vinduet er bredt eller smalt.
const RIDE_HFOV = 74;
const RIDE_VFOV_RANGE = [30, 52];
const WORLD_UP = new THREE.Vector3(0, 1, 0);

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeSine = (t) => 0.5 - 0.5 * Math.cos(Math.PI * Math.min(1, Math.max(0, t)));

function rideFov(aspect) {
  const tanH = Math.tan(THREE.MathUtils.degToRad(RIDE_HFOV / 2));
  const fov = THREE.MathUtils.radToDeg(2 * Math.atan(tanH / Math.max(0.3, aspect)));
  return Math.min(RIDE_VFOV_RANGE[1], Math.max(RIDE_VFOV_RANGE[0], fov));
}

export function createPose() {
  return { eye: new THREE.Vector3(), look: new THREE.Vector3(), fov: 30 };
}

export function copyPose(target, source) {
  target.eye.copy(source.eye);
  target.look.copy(source.look);
  target.fov = source.fov;
  return target;
}

function mixPose(target, from, to, weight) {
  target.eye.lerpVectors(from.eye, to.eye, weight);
  target.look.lerpVectors(from.look, to.look, weight);
  target.fov = from.fov + (to.fov - from.fov) * weight;
  return target;
}

// Ruteretningen glattet over et stykke, så kameraet drejer roligt og aldrig rykker i svingene.
function smoothTangent(route, u, target) {
  const a = route.pointAt(Math.max(0, u - 0.05));
  const b = route.pointAt(Math.min(1, u + 0.05));
  target.subVectors(b, a);
  target.y *= 0.3;
  return target.normalize();
}

// Vandret normal, der altid peger ud mod beskueren (ruten bevæger sig hele tiden mod +x).
function sideOf(tangent, target) {
  return target.set(-tangent.z, 0, tangent.x).normalize();
}

// travelled: familiens andel (0 = intet læst endnu: så springes selve rejsen over).
// rocketShare: hvor på ruten raketten står (den kan stå et stykke fremme ved Start eller parkeret ved målet).
export function createRidePlan({ route, travelled, rocketShare, rocketPoint, stops, home, goal, aspect }) {
  const fov = rideFov(aspect);
  const tanV = Math.tan(THREE.MathUtils.degToRad(fov / 2));
  const tanH = tanV * aspect;
  const tangent = new THREE.Vector3();
  const side = new THREE.Vector3();
  const offset = new THREE.Vector3();
  const focus = new THREE.Vector3();

  // Et skråt kig bagfra og fra beskuerens side. halfWidth/halfHeight: hvor meget af verden
  // (i enheder omkring fokuspunktet), der mindst skal kunne ses; afstanden følger af vinduets form.
  function orbit(out, point, u, { back, across, up, ahead, halfWidth, halfHeight, lift = 0 }) {
    smoothTangent(route, u, tangent);
    sideOf(tangent, side);
    offset.set(0, 0, 0).addScaledVector(tangent, -back).addScaledVector(side, across).addScaledVector(WORLD_UP, up).normalize();
    const distance = Math.max(halfHeight / tanV, halfWidth / tanH);
    focus.copy(point);
    focus.y += lift;
    out.eye.copy(focus).addScaledVector(offset, distance);
    out.look.copy(focus).addScaledVector(tangent, ahead);
    out.fov = fov;
    return out;
  }

  // Tæt på og mest fra siden: det glødende spor løber tværs gennem billedet, og planeterne
  // suser forbi lige ved siden af. Et kig langs ruten ville gøre alt andet småt og fjernt.
  const chase = (out, u, lift = 0.45) => orbit(out, route.pointAt(u), u, { back: 0.3, across: 1, up: 0.5, ahead: 0.9, halfWidth: 3.4, halfHeight: 2, lift });
  // Fremad-kigget ligger højere og længere ude: det er et overblik, ikke en jagt.
  const scout = (out, u) => orbit(out, route.pointAt(u), u, { back: 0.9, across: 1, up: 0.75, ahead: 2.4, halfWidth: 4.4, halfHeight: 2.6 });

  const startFocus = home.group.position.clone().lerp(route.pointAt(0), 0.45);
  const startPose = (out) => orbit(out, startFocus, 0, { back: 0.35, across: 1, up: 0.42, ahead: 0.4, halfWidth: 4, halfHeight: 2.4 });
  const goalRadius = goal.radius * 2.05;
  // Er målet nået, står raketten på præmieplaneten: så rummer billedet dem begge, og turen slutter dér.
  const docked = rocketShare >= 0.999;
  const dockFocus = new THREE.Vector3();
  const arrivePose = (out) => {
    const point = rocketPoint();
    if (docked) {
      dockFocus.lerpVectors(goal.group.position, point, 0.45);
      return orbit(out, dockFocus, 1, { back: 0.55, across: 1, up: 0.5, ahead: 0, halfWidth: goalRadius * 1.4, halfHeight: goalRadius * 1.05 });
    }
    return orbit(out, point, Math.min(rocketShare, 0.985), { back: 0.5, across: 1, up: 0.45, ahead: 0, halfWidth: 5, halfHeight: 2.8, lift: 0.1 });
  };
  const prizePose = (out) => orbit(out, goal.group.position, 1, { back: 0.55, across: 1, up: 0.5, ahead: 0, halfWidth: goalRadius * 1.45, halfHeight: goalRadius * 0.95, lift: 0.35 });

  const travel = travelled > 0.005 ? Math.min(TRAVEL_MAX, Math.max(TRAVEL_MIN, TRAVEL_MIN + rocketShare * TRAVEL_PER_SHARE)) : 0;
  // Uden en rejse bag sig er der længere at kigge frem, så det kig får lidt mere tid.
  const ahead = rocketShare < 0.985 ? LOOK_AHEAD * (travel ? 1 : 1.5) : 0;
  // Blødere end en kubisk kurve: rejsen kryber ikke de sidste meter frem til raketten.
  const travelU = (t) => rocketShare * easeSine(t);
  const aheadU = (t) => rocketShare + (1 - rocketShare) * easeInOut(t);

  // Delene i rækkefølge. blend: hvor længe delen bruger på at bløde sig ind fra forrige billede.
  const parts = [{ name: 'start', duration: TO_START, blend: TO_START, pose: (out) => startPose(out) }];
  if (travel) {
    // Står raketten oppe på præmieplaneten, løfter kameraet sig hen mod den til sidst på rejsen.
    const climb = (t) => (docked ? 1.6 * easeSine((t - 0.75) / 0.25) : 0);
    parts.push({ name: 'travel', duration: travel, blend: 0.7, pose: (out, t) => chase(out, travelU(t), 0.45 + climb(t)) });
  }
  parts.push({ name: 'arrive', duration: docked ? ARRIVE + PRIZE - BLEND : ARRIVE, blend: BLEND, pose: (out) => arrivePose(out) });
  if (ahead) {
    parts.push({ name: 'ahead', duration: ahead, blend: 0.6, pose: (out, t) => scout(out, aheadU(t)) });
  }
  if (!docked) {
    parts.push({ name: 'prize', duration: PRIZE, blend: BLEND, pose: (out) => prizePose(out) });
  }
  parts.push({ name: 'return', duration: RETURN, blend: RETURN, pose: null });

  let clock = 0;
  for (const part of parts) {
    part.start = clock;
    clock += part.duration;
  }
  const duration = clock;
  const partNamed = (name) => parts.find((part) => part.name === name);

  // Øjeblikke undervejs: Start, hvert nået stoppested, ankomsten ved raketten og præmien.
  const moments = [{ at: 0.35, kind: 'start' }];
  const travelPart = partNamed('travel');
  if (travelPart) {
    for (const stop of stops) {
      if (stop.mark.share > travelled + 1e-4) {
        continue;
      }
      // Hilsenen kommer lidt før punktet når planeten, så den står midt i billedet, mens den læses.
      const target = Math.min(stop.mark.share - 0.02, rocketShare);
      let t = 0;
      while (t < 1 && travelU(t) < target) {
        t += 0.002;
      }
      moments.push({ at: travelPart.start + t * travelPart.duration, kind: 'stop', stop });
    }
  }
  moments.push({ at: partNamed('arrive').start + 0.4, kind: 'arrive' });
  moments.push({ at: docked ? partNamed('arrive').start + 1.1 : partNamed('prize').start + 0.35, kind: 'prize' });
  moments.sort((a, b) => a.at - b.at);

  const from = createPose();
  const own = createPose();

  // base: den normale kameraindstilling lige nu (den følger stadig med, mens turen kører).
  function sample(elapsed, base, out) {
    const time = Math.min(duration, Math.max(0, elapsed));
    let index = parts.findIndex((part) => time < part.start + part.duration);
    if (index < 0) {
      index = parts.length - 1;
    }
    const part = parts[index];
    const t = Math.min(1, (time - part.start) / part.duration);
    if (index === 0) {
      copyPose(from, base);
      // Første glid går i en blød kranbue op og over, i stedet for i en lige linje tæt hen over ruten.
      from.eye.y += Math.sin(Math.PI * easeSine(t)) * 2.2;
    } else {
      const previous = parts[index - 1];
      previous.pose(from, 1);
    }
    if (part.pose) {
      part.pose(own, t);
    } else {
      copyPose(own, base);
    }
    const weight = easeSine((time - part.start) / part.blend);
    return mixPose(out, from, own, weight);
  }

  // Hvor langt kameraet er fra sin normale indstilling (0..1): styrer svæv, parallakse og rakettens fart.
  function presence(elapsed) {
    const last = parts[parts.length - 1];
    const leaving = elapsed < last.start ? 1 : 1 - easeSine((elapsed - last.start) / last.duration);
    return Math.min(easeSine(elapsed / TO_START), leaving);
  }

  // Punktet på ruten, kameraet flyver efter under selve rejsen (null resten af tiden).
  function travelShare(elapsed) {
    if (!travelPart || elapsed < travelPart.start || elapsed > travelPart.start + travelPart.duration) {
      return null;
    }
    return travelU((elapsed - travelPart.start) / travelPart.duration);
  }

  return { duration, moments, sample, presence, travelShare, fov };
}

// Afbrudt tur: fra det billede, kameraet havde, glider det roligt hjem på under et sekund.
export function sampleReturn(from, base, elapsed, seconds, out) {
  return mixPose(out, from, base, easeSine(elapsed / seconds));
}

