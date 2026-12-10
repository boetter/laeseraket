import * as THREE from '../../vendor/three/three.module.min.js';

// Toon-materiale med en kølig lilla kantlys-term (fresnel) lagt oven i,
// så formerne får den bløde "ler-legetøj"-glans uden efterbehandling.
export function createToonMaterial(shared, options = {}) {
  const {
    color = '#ffffff',
    map = null,
    bumpMap = null,
    bumpScale = 1,
    emissive = '#000000',
    emissiveIntensity = 1,
    rimColor = '#A88BFF',
    rimStrength = 0.55,
    rimPower = 2.6,
    transparent = false,
    opacity = 1
  } = options;
  const material = new THREE.MeshToonMaterial({
    color,
    map,
    bumpMap,
    bumpScale,
    emissive,
    emissiveIntensity,
    gradientMap: shared.toonGradient,
    transparent,
    opacity
  });
  const rim = {
    uRimColor: { value: new THREE.Color(rimColor) },
    uRimStrength: { value: rimStrength },
    uRimPower: { value: rimPower }
  };
  material.userData.rim = rim;
  material.onBeforeCompile = (shader) => {
    Object.assign(shader.uniforms, rim);
    shader.fragmentShader = shader.fragmentShader
      .replace(
        'void main() {',
        'uniform vec3 uRimColor;\nuniform float uRimStrength;\nuniform float uRimPower;\nvoid main() {'
      )
      .replace(
        '#include <opaque_fragment>',
        [
          'float rimDot = 1.0 - saturate( dot( normal, normalize( vViewPosition ) ) );',
          'outgoingLight += uRimColor * pow( rimDot, uRimPower ) * uRimStrength;',
          '#include <opaque_fragment>'
        ].join('\n')
      );
  };
  material.customProgramCacheKey = () => 'scene-toon-rim';
  return material;
}

export function createGlowMaterial(texture, color, opacity = 1) {
  return new THREE.SpriteMaterial({
    map: texture,
    color,
    transparent: true,
    opacity,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });
}
