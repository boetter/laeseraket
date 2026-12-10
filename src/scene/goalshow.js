// Målet nået: raketten hopper det sidste stykke op på præmieplaneten, lander med et
// squash-and-stretch-hop og bliver stående der, mens et fyrværkeri springer ud rundt om planeten.
import * as THREE from '../../vendor/three/three.module.min.js';

// Landingen: buen op på planeten, og så et par fjedrende hop i landingsbenene.
export const LAND_FLIGHT = 0.9;
export const LAND_SECONDS = 1.6;
// Står raketten allerede på planeten, tager den et sejrshop i stedet.
export const VICTORY_SECONDS = 1.3;
export const GOAL_SHOW_SECONDS = 6.6;
// Når raketten er fremme uden fest (fx målet blev fejret på en anden enhed), lander den selv efter lidt tid.
export const AUTO_DOCK_DELAY = 4;

// Skråt op mod venstre fra planetens midte: raketten står ved siden af flaget og væk fra labelen nedenunder.
const DOCK_NORMAL = new THREE.Vector3(-0.6, 0.78, 0.22).normalize();
// Fra rakettens midte ned til spidsen af finnerne (raketten er 1,9 lang, finnerne stikker 0,36 bagud).
const ROOT_TO_FINS = 1.26;

const easeInOut = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const clamp01 = (t) => Math.min(1, Math.max(0, t));

const tempX = new THREE.Vector3();
const tempY = new THREE.Vector3();
const tempZ = new THREE.Vector3();
const basis = new THREE.Matrix4();

// Hvor og hvordan raketten står parkeret. viewDirection peger fra scenen mod kameraet,
// så koøjet vender ud mod beskueren.
export function dockPlacement(goal, scale, viewDirection, outPosition, outQuaternion) {
  outPosition.copy(goal.group.position).addScaledVector(DOCK_NORMAL, goal.radius + ROOT_TO_FINS * scale);
  tempX.copy(DOCK_NORMAL);
  tempZ.copy(viewDirection).addScaledVector(tempX, -tempX.dot(viewDirection)).normalize();
  tempY.crossVectors(tempZ, tempX);
  basis.makeBasis(tempX, tempY, tempZ);
  outQuaternion.setFromRotationMatrix(basis);
}


// Landingens forløb på tidspunktet t (sekunder): travel 0..1 fra ruten til planeten, arc = ekstra højde,
// squash > 0 trykker raketten sammen på langs (< 0 strækker den), thrust = flammens styrke.
export function landingAt(t) {
  if (t < LAND_FLIGHT) {
    const travel = easeInOut(t / LAND_FLIGHT);
    // Strækket i luften, mest midt i springet.
    return { travel, arc: Math.sin(Math.PI * travel) * 1.5, squash: -0.14 * Math.sin(Math.PI * travel), thrust: 1.6 * (1 - travel * 0.7), hop: 0 };
  }
  const s = clamp01((t - LAND_FLIGHT) / (LAND_SECONDS - LAND_FLIGHT));
  // Mast på ved landingen, fjedrer tilbage og falder til ro.
  const squash = Math.sin(s * Math.PI * 3) * Math.pow(1 - s, 1.6) * 0.34;
  const hop = Math.max(0, -Math.sin(s * Math.PI * 3)) * Math.pow(1 - s, 2) * 0.35;
  return { travel: 1, arc: 0, squash, thrust: 0.5 * (1 - s), hop };
}

// Sejrshoppet: sætter sig, springer op med en skrue om sin egen akse og lander igen.
export function victoryAt(t) {
  const s = t / VICTORY_SECONDS;
  if (s < 0.18) {
    const k = s / 0.18;
    return { squash: 0.22 * Math.sin(k * Math.PI * 0.5), hop: 0, spin: 0, thrust: 0.3 };
  }
  if (s < 0.72) {
    const k = (s - 0.18) / 0.54;
    return { squash: -0.16 * Math.sin(k * Math.PI), hop: Math.sin(k * Math.PI) * 1.15, spin: easeInOut(k) * Math.PI * 2, thrust: 1.4 * (1 - k) };
  }
  const k = clamp01((s - 0.72) / 0.28);
  return { squash: Math.sin(k * Math.PI * 2) * (1 - k) * 0.28, hop: 0, spin: Math.PI * 2, thrust: 0 };
}

// Fyrværkeriets farver: familiens fire farver, guld og hvid.
const FIREWORK_PALETTES = [
  ['#FF7AC3', '#FF7AC3', '#FFB3DD'],
  ['#6FB4FF', '#6FB4FF', '#B5D9FF'],
  ['#FFC94D', '#FFC94D', '#FFE7A3'],
  ['#5CE08A', '#5CE08A', '#B4F2CB'],
  ['#FFD36B', '#FFB238', '#FFF6DA'],
  ['#FF7AC3', '#6FB4FF', '#FFC94D', '#5CE08A', '#FFFFFF']
];

// Salver i bølger rundt om planeten, fra landingen og ca. 6 s frem. Den sidste bølge er finalen i guld.
const WAVES = [
  { at: 0.95, count: 3 },
  { at: 1.9, count: 4 },
  { at: 2.85, count: 4 },
  { at: 3.8, count: 5 },
  { at: 4.75, count: 6, finale: true }
];

// Hver salve: hvor den letter, hvor den springer ud, hvornår og i hvilke farver.
// right/up er skærmens retninger i verden, så kransen ligger pænt rundt om planeten i billedet.
export function planFireworks(center, right, up, random, spread) {
  const shells = [];
  let paletteIndex = 0;
  for (const wave of WAVES) {
    for (let i = 0; i < wave.count; i += 1) {
      // Jævnt fordelt i en bue over og rundt om planeten (fra lidt under vandret til venstre, over toppen, til højre).
      const angle = Math.PI * (-0.12 + 1.24 * ((i + 0.2 + random() * 0.6) / wave.count));
      const reach = spread * (0.78 + random() * 0.42);
      const to = center.clone()
        .addScaledVector(right, -Math.cos(angle) * reach * 1.15)
        .addScaledVector(up, Math.sin(angle) * reach * 0.85 + spread * 0.2);
      to.z += (random() - 0.5) * 2;
      const from = to.clone().addScaledVector(up, -spread * 1.6).addScaledVector(right, (random() - 0.5) * spread * 0.5);
      const palette = wave.finale && i % 2 === 0 ? FIREWORK_PALETTES[4] : FIREWORK_PALETTES[paletteIndex % FIREWORK_PALETTES.length];
      paletteIndex += 1;
      shells.push({ delay: wave.at + random() * 0.35, from, to, palette, finale: Boolean(wave.finale), duration: 0.7 + random() * 0.25 });
    }
  }
  return shells;
}
