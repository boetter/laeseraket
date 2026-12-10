// Procedurale teksturer: alt tegnes på canvas med seedet tilfældighed,
// så samme seed altid giver præcis samme billede (vigtigt for still-tilstand).
import * as THREE from '../../vendor/three/three.module.min.js';

export function createRandom(seed) {
  let state = seed >>> 0;
  return function random() {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// Simpel 3D-værdistøj. Vi sampler den på kuglens overflade, så teksturen
// hverken får en søm ved datolinjen eller bliver klemt ved polerne.
export function createNoise(random) {
  const size = 256;
  const values = new Float32Array(size);
  const perm = new Uint8Array(size * 2);
  for (let i = 0; i < size; i += 1) {
    values[i] = random();
    perm[i] = i;
  }
  for (let i = size - 1; i > 0; i -= 1) {
    const j = Math.floor(random() * (i + 1));
    const swap = perm[i];
    perm[i] = perm[j];
    perm[j] = swap;
  }
  for (let i = 0; i < size; i += 1) {
    perm[i + size] = perm[i];
  }

  const hash = (x, y, z) => values[perm[perm[perm[x & 255] + (y & 255)] + (z & 255)]];
  const fade = (t) => t * t * (3 - 2 * t);
  const lerp = (a, b, t) => a + (b - a) * t;

  return function noise(x, y, z) {
    const xi = Math.floor(x);
    const yi = Math.floor(y);
    const zi = Math.floor(z);
    const xf = fade(x - xi);
    const yf = fade(y - yi);
    const zf = fade(z - zi);
    const x00 = lerp(hash(xi, yi, zi), hash(xi + 1, yi, zi), xf);
    const x10 = lerp(hash(xi, yi + 1, zi), hash(xi + 1, yi + 1, zi), xf);
    const x01 = lerp(hash(xi, yi, zi + 1), hash(xi + 1, yi, zi + 1), xf);
    const x11 = lerp(hash(xi, yi + 1, zi + 1), hash(xi + 1, yi + 1, zi + 1), xf);
    return lerp(lerp(x00, x10, yf), lerp(x01, x11, yf), zf);
  };
}

export function fbm(noise, x, y, z, octaves = 4) {
  let sum = 0;
  let amplitude = 0.5;
  let frequency = 1;
  let norm = 0;
  for (let i = 0; i < octaves; i += 1) {
    sum += noise(x * frequency + i * 17.1, y * frequency, z * frequency) * amplitude;
    norm += amplitude;
    amplitude *= 0.5;
    frequency *= 2;
  }
  return sum / norm;
}

export function hexToRgb(hex) {
  const value = parseInt(hex.replace('#', ''), 16);
  return [(value >> 16) & 255, (value >> 8) & 255, value & 255];
}

export function mixRgb(a, b, t) {
  const k = Math.min(1, Math.max(0, t));
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
}

export function smoothstep(edge0, edge1, x) {
  const t = Math.min(1, Math.max(0, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

function makeCanvas(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  return canvas;
}

function toTexture(canvas, { srgb = true } = {}) {
  const texture = new THREE.CanvasTexture(canvas);
  if (srgb) {
    texture.colorSpace = THREE.SRGBColorSpace;
  }
  texture.anisotropy = 4;
  texture.needsUpdate = true;
  return texture;
}

// Giver browseren lov at male og reagere mellem tunge trin. MessageChannel
// bruges frem for setTimeout, fordi den ikke bremses ned til 4 ms eller mere.
export function nextMacrotask() {
  return new Promise((resolve) => {
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      channel.port1.close();
      resolve();
    };
    channel.port2.postMessage(0);
  });
}

// Højst så mange millisekunder ad gangen, før tegningen holder en pause.
const SLICE_MS = 12;
let sliceStart = 0;

async function yieldIfDue() {
  if (performance.now() - sliceStart > SLICE_MS) {
    await nextMacrotask();
    sliceStart = performance.now();
  }
}

// Maler en ækvirektangulær kugletekstur. shade(x, y, z) returnerer [r, g, b, a?].
// Tegningen deles op i små bidder, men resultatet er det samme pixel for pixel.
export async function paintSphere(width, height, shade) {
  sliceStart = performance.now();
  const canvas = makeCanvas(width, height);
  const context = canvas.getContext('2d');
  const image = context.createImageData(width, height);
  const data = image.data;
  for (let row = 0; row < height; row += 1) {
    await yieldIfDue();
    const lat = (0.5 - (row + 0.5) / height) * Math.PI;
    const cosLat = Math.cos(lat);
    const y = Math.sin(lat);
    for (let col = 0; col < width; col += 1) {
      const lon = ((col + 0.5) / width) * Math.PI * 2;
      const x = -Math.cos(lon) * cosLat;
      const z = Math.sin(lon) * cosLat;
      const color = shade(x, y, z);
      const offset = (row * width + col) * 4;
      data[offset] = color[0];
      data[offset + 1] = color[1];
      data[offset + 2] = color[2];
      data[offset + 3] = color.length > 3 ? color[3] : 255;
    }
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

export async function makePlanetTextures(kind, seed) {
  const random = createRandom(seed);
  const noise = createNoise(random);
  const painters = {
    home: paintHome,
    moon: paintMoon,
    rust: paintRust,
    ice: paintIce,
    goal: paintGoal
  };
  return painters[kind](noise, random);
}

async function paintHome(noise) {
  const deep = hexToRgb('#1F5FB8');
  const ocean = hexToRgb('#3C93E8');
  const shallow = hexToRgb('#6FC6F2');
  const grass = hexToRgb('#7DE8A4');
  const forest = hexToRgb('#2E9E6B');
  const dark = hexToRgb('#1C5E45');
  const snow = hexToRgb('#F2FAFF');
  const map = await paintSphere(512, 256, (x, y, z) => {
    const land = fbm(noise, x * 1.6 + 3, y * 1.6, z * 1.6, 5);
    const detail = fbm(noise, x * 5, y * 5 + 9, z * 5, 3);
    let color;
    if (land > 0.53) {
      const height = smoothstep(0.53, 0.7, land);
      color = mixRgb(grass, forest, height * 0.8 + detail * 0.35);
      color = mixRgb(color, dark, smoothstep(0.66, 0.78, land + detail * 0.1));
    } else {
      color = mixRgb(deep, ocean, smoothstep(0.3, 0.5, land));
      color = mixRgb(color, shallow, smoothstep(0.49, 0.53, land) * 0.8);
    }
    const polar = smoothstep(0.8, 0.9, Math.abs(y) + detail * 0.12);
    return mixRgb(color, snow, polar);
  });
  const clouds = await paintSphere(512, 256, (x, y, z) => {
    const swirl = fbm(noise, x * 2.4 + 40, y * 4.5, z * 2.4, 5);
    const alpha = smoothstep(0.6, 0.72, swirl) * 200;
    return [255, 255, 255, alpha];
  });
  return { map: toTexture(map), clouds: toTexture(clouds) };
}

async function paintMoon(noise, random) {
  const base = hexToRgb('#ECE6D6');
  const grey = hexToRgb('#B9B4C9');
  const floor = hexToRgb('#A39CB5');
  const rim = hexToRgb('#FFFBF0');
  const craters = [];
  for (let i = 0; i < 34; i += 1) {
    const u = random() * 2 - 1;
    const angle = random() * Math.PI * 2;
    const s = Math.sqrt(1 - u * u);
    const size = i < 6 ? 0.22 + random() * 0.14 : 0.05 + random() * 0.11;
    craters.push({ x: s * Math.cos(angle), y: u, z: s * Math.sin(angle), size });
  }
  const bump = makeCanvas(256, 128);
  const bumpContext = bump.getContext('2d');
  const bumpImage = bumpContext.createImageData(256, 128);
  const heights = new Float32Array(512 * 256);
  let index = 0;
  const map = await paintSphere(512, 256, (x, y, z) => {
    let color = mixRgb(base, grey, fbm(noise, x * 3, y * 3, z * 3, 4) * 1.4 - 0.25);
    let height = 0.5;
    for (const crater of craters) {
      const dx = x - crater.x;
      const dy = y - crater.y;
      const dz = z - crater.z;
      const distance = Math.sqrt(dx * dx + dy * dy + dz * dz) / crater.size;
      if (distance < 1.25) {
        const inner = 1 - smoothstep(0.7, 0.95, distance);
        const ring = smoothstep(0.8, 0.98, distance) * (1 - smoothstep(1.0, 1.25, distance));
        color = mixRgb(color, floor, inner * 0.75);
        color = mixRgb(color, rim, ring * 0.7);
        height = height - inner * 0.35 + ring * 0.3;
      }
    }
    heights[index] = height;
    index += 1;
    return color;
  });
  for (let row = 0; row < 128; row += 1) {
    for (let col = 0; col < 256; col += 1) {
      const value = heights[row * 2 * 512 + col * 2];
      const offset = (row * 256 + col) * 4;
      const level = Math.max(0, Math.min(255, value * 255));
      bumpImage.data[offset] = level;
      bumpImage.data[offset + 1] = level;
      bumpImage.data[offset + 2] = level;
      bumpImage.data[offset + 3] = 255;
    }
  }
  bumpContext.putImageData(bumpImage, 0, 0);
  return { map: toTexture(map), bump: toTexture(bump, { srgb: false }) };
}

async function paintRust(noise) {
  const light = hexToRgb('#F0905A');
  const mid = hexToRgb('#D4602F');
  const deep = hexToRgb('#9A3A1F');
  const spot = hexToRgb('#6E2615');
  const cap = hexToRgb('#FFE6D6');
  const map = await paintSphere(512, 256, (x, y, z) => {
    const ground = fbm(noise, x * 2.2, y * 2.2, z * 2.2, 5);
    const spots = fbm(noise, x * 4 + 20, y * 4, z * 4, 4);
    let color = mixRgb(light, mid, smoothstep(0.35, 0.55, ground));
    color = mixRgb(color, deep, smoothstep(0.55, 0.7, ground) * 0.8);
    color = mixRgb(color, spot, smoothstep(0.6, 0.66, spots) * 0.85);
    const polar = smoothstep(0.88, 0.94, y + ground * 0.08);
    return mixRgb(color, cap, polar);
  });
  return { map: toTexture(map) };
}

async function paintIce(noise) {
  const palette = ['#E9FDFF', '#9CE6F6', '#5CC4E4', '#BDF3FF', '#3FA2CF', '#D6FAFF'].map(hexToRgb);
  const map = await paintSphere(512, 256, (x, y, z) => {
    const lon = Math.atan2(z, x);
    const warp = fbm(noise, x * 2, y * 2, z * 2, 4);
    const band = y * 4.2 + warp * 1.6 + Math.sin(lon * 2 + y * 3) * 0.25;
    const position = ((band % palette.length) + palette.length) % palette.length;
    const lower = Math.floor(position);
    const upper = (lower + 1) % palette.length;
    const blend = smoothstep(0.25, 0.75, position - lower);
    const sparkle = fbm(noise, x * 9, y * 9, z * 9, 2);
    return mixRgb(mixRgb(palette[lower], palette[upper], blend), [255, 255, 255], smoothstep(0.62, 0.72, sparkle) * 0.5);
  });
  return { map: toTexture(map) };
}

async function paintGoal(noise) {
  const palette = ['#C6B0FF', '#9A7DFF', '#7C5CFF', '#B79CFF', '#5B40CC', '#8E6EFF', '#4630A8'].map(hexToRgb);
  const storm = hexToRgb('#FF9CD8');
  const stormCore = hexToRgb('#FFE2F3');
  const map = await paintSphere(512, 256, (x, y, z) => {
    const warp = fbm(noise, x * 1.8, y * 1.8, z * 1.8, 4);
    const band = y * 5.5 + warp * 1.3;
    const position = ((band % palette.length) + palette.length) % palette.length;
    const lower = Math.floor(position);
    const upper = (lower + 1) % palette.length;
    let color = mixRgb(palette[lower], palette[upper], smoothstep(0.2, 0.8, position - lower));
    // En lille lyserød stormhvirvel, som et opdagelses-øje på præmieplaneten.
    const sx = x - 0.62;
    const sy = (y + 0.28) * 1.7;
    const sz = z - 0.55;
    const stormDistance = Math.sqrt(sx * sx + sy * sy + sz * sz);
    color = mixRgb(color, storm, 1 - smoothstep(0.12, 0.2, stormDistance + warp * 0.05));
    color = mixRgb(color, stormCore, 1 - smoothstep(0.03, 0.08, stormDistance));
    return color;
  });
  return { map: toTexture(map) };
}

// Ringtekstur: bånd langs radius (u = 0 inderst, 1 yderst).
export function makeRingTexture(seed) {
  const random = createRandom(seed);
  const canvas = makeCanvas(256, 4);
  const context = canvas.getContext('2d');
  const image = context.createImageData(256, 4);
  for (let col = 0; col < 256; col += 1) {
    const u = col / 255;
    const edge = smoothstep(0, 0.08, u) * (1 - smoothstep(0.9, 1, u));
    const bands = 0.55 + 0.45 * Math.sin(u * 38 + random() * 0.6) * Math.sin(u * 11);
    const gap = 1 - (1 - smoothstep(0.01, 0.025, Math.abs(u - 0.64))) * 0.6;
    const alpha = edge * gap * (0.55 + bands * 0.45);
    const tint = mixRgb(hexToRgb('#FFE9B0'), hexToRgb('#E2D6FF'), smoothstep(0.1, 0.8, u));
    for (let row = 0; row < 4; row += 1) {
      const offset = (row * 256 + col) * 4;
      image.data[offset] = tint[0];
      image.data[offset + 1] = tint[1];
      image.data[offset + 2] = tint[2];
      image.data[offset + 3] = alpha * 255;
    }
  }
  context.putImageData(image, 0, 0);
  return toTexture(canvas);
}

// Blød, rund glød til additive sprites.
export function makeGlowTexture() {
  const canvas = makeCanvas(128, 128);
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(64, 64, 0, 64, 64, 64);
  gradient.addColorStop(0, 'rgba(255,255,255,1)');
  gradient.addColorStop(0.22, 'rgba(255,255,255,0.55)');
  gradient.addColorStop(0.5, 'rgba(255,255,255,0.16)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 128, 128);
  return toTexture(canvas);
}

// Glorie: en lysende ring med blød inder- og yderkant.
export function makeHaloTexture() {
  const canvas = makeCanvas(256, 256);
  const context = canvas.getContext('2d');
  const gradient = context.createRadialGradient(128, 128, 0, 128, 128, 128);
  gradient.addColorStop(0, 'rgba(255,255,255,0)');
  gradient.addColorStop(0.62, 'rgba(255,255,255,0)');
  gradient.addColorStop(0.74, 'rgba(255,255,255,0.9)');
  gradient.addColorStop(0.8, 'rgba(255,255,255,0.35)');
  gradient.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = gradient;
  context.fillRect(0, 0, 256, 256);
  return toTexture(canvas);
}

export function makeNebulaTexture(seed) {
  const random = createRandom(seed);
  const noise = createNoise(random);
  const size = 256;
  const canvas = makeCanvas(size, size);
  const context = canvas.getContext('2d');
  const image = context.createImageData(size, size);
  for (let row = 0; row < size; row += 1) {
    for (let col = 0; col < size; col += 1) {
      const u = col / size - 0.5;
      const v = row / size - 0.5;
      const radius = Math.sqrt(u * u * 1.0 + v * v * 1.8) * 2;
      const cloud = fbm(noise, u * 3.2, v * 3.2, 0.5, 5);
      const alpha = Math.max(0, (1 - smoothstep(0.25, 1, radius)) * smoothstep(0.32, 0.7, cloud));
      const offset = (row * size + col) * 4;
      image.data[offset] = 255;
      image.data[offset + 1] = 255;
      image.data[offset + 2] = 255;
      image.data[offset + 3] = alpha * 255;
    }
  }
  context.putImageData(image, 0, 0);
  return toTexture(canvas);
}

// Trappe-gradient til toon-skygger: fire bløde trin giver et ler-agtigt look.
export function makeToonGradient() {
  const levels = new Uint8Array([70, 140, 200, 245, 255]);
  const texture = new THREE.DataTexture(levels, levels.length, 1, THREE.RedFormat);
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.needsUpdate = true;
  return texture;
}
