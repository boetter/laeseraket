// Kamera-indramning: finder det mål og den afstand, der får en liste af
// punkter (med radius) til at fylde billedet med de ønskede pixelmarginer.
import * as THREE from '../../vendor/three/three.module.min.js';

const WORLD_UP = new THREE.Vector3(0, 1, 0);

export function viewDirection(elevationDeg, azimuthDeg) {
  const elevation = THREE.MathUtils.degToRad(elevationDeg);
  const azimuth = THREE.MathUtils.degToRad(azimuthDeg);
  return new THREE.Vector3(
    Math.sin(azimuth) * Math.cos(elevation),
    Math.sin(elevation),
    Math.cos(azimuth) * Math.cos(elevation)
  ).normalize();
}

function basisFor(direction) {
  const forward = direction.clone().negate();
  const right = new THREE.Vector3().crossVectors(forward, WORLD_UP).normalize();
  const up = new THREE.Vector3().crossVectors(right, forward).normalize();
  return { forward, right, up };
}

function measure(points, target, distance, direction, basis, tanV, tanH) {
  const camera = target.clone().addScaledVector(direction, distance);
  const rel = new THREE.Vector3();
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const item of points) {
    rel.subVectors(item.point, camera);
    const depth = Math.max(0.05, rel.dot(basis.forward));
    const x = rel.dot(basis.right) / (depth * tanH);
    const y = rel.dot(basis.up) / (depth * tanV);
    const rx = item.radius / (depth * tanH);
    const ry = item.radius / (depth * tanV);
    // radiusBelow: ekstra plads nedad i verdensenheder (fx rakettens finner og flamme).
    const ryBelow = (item.radiusBelow ?? item.radius) / (depth * tanV);
    minX = Math.min(minX, x - rx);
    maxX = Math.max(maxX, x + rx);
    minY = Math.min(minY, y - ryBelow - (item.below || 0));
    maxY = Math.max(maxY, y + ry + (item.above || 0));
  }
  return { minX, maxX, minY, maxY };
}

// Returnerer { target, distance, pixelsPerUnit } for et perspektivkamera.
export function fitView({ points, direction, fov, width, height, margins, minDistance = 4, maxPixelsPerUnit = Infinity }) {
  const aspect = width / height;
  const tanV = Math.tan(THREE.MathUtils.degToRad(fov) / 2);
  const tanH = tanV * aspect;
  const basis = basisFor(direction);
  const availLeft = -1 + (2 * margins.left) / width;
  const availRight = 1 - (2 * margins.right) / width;
  const availBottom = -1 + (2 * margins.bottom) / height;
  const availTop = 1 - (2 * margins.top) / height;
  const target = new THREE.Vector3();
  for (const item of points) {
    target.add(item.point);
  }
  target.divideScalar(points.length);

  let distance = 30;
  for (let round = 0; round < 5; round += 1) {
    let low = minDistance;
    let high = 400;
    for (let step = 0; step < 32; step += 1) {
      const middle = (low + high) / 2;
      const box = measure(points, target, middle, direction, basis, tanV, tanH);
      const fits = box.maxX - box.minX <= availRight - availLeft && box.maxY - box.minY <= availTop - availBottom;
      if (fits) {
        high = middle;
      } else {
        low = middle;
      }
    }
    distance = high;
    const box = measure(points, target, distance, direction, basis, tanV, tanH);
    const offsetX = (box.minX + box.maxX) / 2 - (availLeft + availRight) / 2;
    const offsetY = (box.minY + box.maxY) / 2 - (availBottom + availTop) / 2;
    target.addScaledVector(basis.right, offsetX * distance * tanH);
    target.addScaledVector(basis.up, offsetY * distance * tanV);
  }
  // Et loft over zoomet, så et lille vindue ikke bliver en nærbillede-karikatur.
  const closest = height / 2 / (maxPixelsPerUnit * tanV);
  if (distance < closest) {
    distance = closest;
  }
  const pixelsPerUnit = height / 2 / (distance * tanV);
  return { target, distance, pixelsPerUnit };
}
