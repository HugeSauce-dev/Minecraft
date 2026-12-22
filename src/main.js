import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import './style.css';

let worldSeed = 20261220;
let activeWorldName = 'New World';
let worldRoot = null;

const app = document.querySelector('#app');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9bbbd4);
// Fade the finite streamed chunk ring into the sky instead of exposing a hard terrain edge.
scene.fog = new THREE.Fog(0x9bbbd4, 38, 105);

// Lightweight procedural sky dome with a blue zenith, bright horizon and soft sun glow.
const skyMaterial = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    sunDirection: { value: new THREE.Vector3(-0.42, 0.72, 0.38).normalize() }
  },
  vertexShader: `
    varying vec3 vSkyDirection;
    void main() {
      vec4 worldPosition = modelMatrix * vec4(position, 1.0);
      vSkyDirection = normalize(worldPosition.xyz - cameraPosition);
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: `
    uniform vec3 sunDirection;
    varying vec3 vSkyDirection;
    void main() {
      vec3 direction = normalize(vSkyDirection);
      float height = clamp(direction.y * 0.5 + 0.5, 0.0, 1.0);
      vec3 horizon = vec3(0.78, 0.83, 0.84);
      vec3 zenith = vec3(0.12, 0.34, 0.58);
      vec3 sky = mix(horizon, zenith, pow(height, 0.72));
      float sunDot = max(dot(direction, normalize(sunDirection)), 0.0);
      float glow = pow(sunDot, 9.0) * 0.30 + pow(sunDot, 48.0) * 0.48;
      float disc = smoothstep(0.99925, 0.99975, sunDot);
      sky = mix(sky, vec3(1.0, 0.88, 0.66), glow);
      sky = mix(sky, vec3(1.0, 0.96, 0.83), disc);
      gl_FragColor = vec4(sky, 1.0);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
    }
  `
});
const skyDome = new THREE.Mesh(new THREE.SphereGeometry(700, 32, 20), skyMaterial);
skyDome.name = 'Procedural blue daytime sky';
skyDome.frustumCulled = false;
skyDome.renderOrder = -1000;
scene.add(skyDome);

const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 1200);
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'low-power' });
// Cap internal resolution to avoid excessive fill-rate and memory use on phones.
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = false;
renderer.domElement.className = 'map-canvas';
renderer.domElement.setAttribute('aria-label', 'Interactive Minecraft-style voxel world');
app.prepend(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xe8f5ff, 0x76634b, 1.65));
const sun = new THREE.DirectionalLight(0xfff3dc, 2.6);
sun.position.set(-45, 80, 35);
sun.castShadow = false;
scene.add(sun);

// Original VoxelCraft Plains biome: generated locally at runtime, with no external map dependency.
let player = null;
let mapReady = false;
function terrainHeight(x, z) {
  if (!mapReady) return null;
  // Sample the same continuous height field used by the terrain mesh.
  return voxelTerrainHeight(x, z);
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function createPlainsGroundTextures(seed = 731942) {
  // Seamless, seed-driven meadow PBR maps. A 320px atlas cuts mobile CPU work
  // and texture memory while retaining enough detail at normal play distance.
  const size = 320;
  const random = seededRandom(seed >>> 0);
  const colorCanvas = document.createElement('canvas');
  const roughnessCanvas = document.createElement('canvas');
  const normalCanvas = document.createElement('canvas');
  for (const canvas of [colorCanvas, roughnessCanvas, normalCanvas]) {
    canvas.width = canvas.height = size;
  }
  const colorCtx = colorCanvas.getContext('2d', { alpha: false });
  const roughnessCtx = roughnessCanvas.getContext('2d', { alpha: false });
  const normalCtx = normalCanvas.getContext('2d', { alpha: false });
  const colorData = colorCtx.createImageData(size, size);
  const roughnessData = roughnessCtx.createImageData(size, size);
  const normalData = normalCtx.createImageData(size, size);
  const heights = new Float32Array(size * size);

  // Aperiodic-looking, seamless Fourier noise: integer-frequency waves repeat
  // only at the texture boundary, avoiding the square lattice of value-noise grids.
  const waves = [];
  for (let band = 0; band < 4; band++) {
    const count = [5, 7, 9, 11][band];
    const minFreq = [1, 3, 8, 18][band];
    const maxFreq = [4, 10, 22, 58][band];
    for (let i = 0; i < count; i++) {
      let kx = 1 + Math.floor(random() * maxFreq);
      let ky = 1 + Math.floor(random() * maxFreq);
      if (random() < 0.5) kx = -kx;
      if (random() < 0.5) ky = -ky;
      const magnitude = Math.hypot(kx, ky);
      if (magnitude < minFreq) { kx *= 2; ky *= 2; }
      waves.push({ kx, ky, phase: random() * Math.PI * 2,
        amplitude: [1.0, 0.52, 0.24, 0.11][band] / Math.sqrt(count) });
    }
  }
  const noiseAt = (u, v, warp = false) => {
    let value = 0;
    for (const wave of waves) {
      const phase = Math.PI * 2 * (wave.kx * u + wave.ky * v) + wave.phase;
      value += Math.sin(phase) * wave.amplitude;
    }
    return value;
  };
  const sampleHeight = (u, v) => {
    // Warp coordinates with broad seamless waves to break up directional patterns.
    const wx = noiseAt(u, v) * 0.026;
    const wy = noiseAt(v + 0.173, u + 0.319) * 0.026;
    return noiseAt(u + wx, v + wy);
  };

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size, v = y / size;
      const broad = sampleHeight(u, v);
      const medium = noiseAt(u * 2 + 0.137, v * 2 + 0.271);
      const fine = noiseAt(u * 4 + 0.391, v * 4 + 0.113);
      const grain = noiseAt(u * 8 + 0.217, v * 8 + 0.457);
      const height = 128 + broad * 29 + medium * 12 + fine * 5.5 + grain * 2.5;
      const index = y * size + x;
      heights[index] = height;
      const variation = broad * 32 + medium * 15 + fine * 8 + grain * 3.8;
      const p = index * 4;
      // Variegated meadow greens with subdued olive and straw undertones.
      colorData.data[p] = THREE.MathUtils.clamp(79 + variation * 0.95, 0, 255);
      colorData.data[p + 1] = THREE.MathUtils.clamp(107 + variation * 1.12, 0, 255);
      colorData.data[p + 2] = THREE.MathUtils.clamp(51 + variation * 0.62, 0, 255);
      colorData.data[p + 3] = 255;
      const rough = Math.round(226 + broad * 11 + medium * 7 + grain * 4);
      roughnessData.data[p] = rough;
      roughnessData.data[p + 1] = rough;
      roughnessData.data[p + 2] = rough;
      roughnessData.data[p + 3] = 255;
    }
  }
  colorCtx.putImageData(colorData, 0, 0);
  roughnessCtx.putImageData(roughnessData, 0, 0);

  // Fine individual blades are drawn with wrapped copies at all tile edges.
  const bladeColors = ['rgba(28,57,24,0.42)', 'rgba(139,157,72,0.48)',
    'rgba(183,166,99,0.30)', 'rgba(55,86,34,0.46)', 'rgba(105,128,53,0.34)'];
  for (let i = 0; i < 2800; i++) {
    const x = random() * size, y = random() * size;
    const length = 2.5 + random() * 7.5;
    const angle = -1.1 + random() * 2.2;
    const x2 = x + Math.sin(angle) * length;
    const y2 = y - Math.cos(angle) * length;
    const minX = Math.min(x, x2), maxX = Math.max(x, x2);
    const minY = Math.min(y, y2), maxY = Math.max(y, y2);
    const shiftsX = [0], shiftsY = [0];
    if (minX < 2) shiftsX.push(size);
    if (maxX > size - 2) shiftsX.push(-size);
    if (minY < 2) shiftsY.push(size);
    if (maxY > size - 2) shiftsY.push(-size);
    colorCtx.strokeStyle = bladeColors[Math.floor(random() * bladeColors.length)];
    colorCtx.lineWidth = 0.55 + random() * 0.8;
    colorCtx.lineCap = 'round';
    for (const sx of shiftsX) for (const sy of shiftsY) {
      colorCtx.beginPath();
      colorCtx.moveTo(x + sx, y + sy);
      colorCtx.quadraticCurveTo(x + sx + Math.sin(angle) * length * 0.45 - 0.8,
        y + sy - length * 0.55, x2 + sx, y2 + sy);
      colorCtx.stroke();
    }
  }

  // Derive a tangent-space normal map from the same seamless height field.
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const left = heights[y * size + (x + size - 1) % size];
      const right = heights[y * size + (x + 1) % size];
      const up = heights[((y + size - 1) % size) * size + x];
      const down = heights[((y + 1) % size) * size + x];
      const dx = (right - left) * 2.4;
      const dy = (down - up) * 2.4;
      const length = Math.hypot(dx, dy, 25) || 1;
      const p = (y * size + x) * 4;
      normalData.data[p] = Math.round(128 - dx / length * 127);
      normalData.data[p + 1] = Math.round(128 - dy / length * 127);
      normalData.data[p + 2] = Math.round(128 + 30 / length * 127);
      normalData.data[p + 3] = 255;
    }
  }
  normalCtx.putImageData(normalData, 0, 0);

  const makeTexture = (canvas, colorSpace = THREE.NoColorSpace) => {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = colorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(1, 1);
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    return texture;
  };
  return {
    colorTexture: makeTexture(colorCanvas, THREE.SRGBColorSpace),
    normalTexture: makeTexture(normalCanvas),
    roughnessTexture: makeTexture(roughnessCanvas)
  };
}
function createGrassTuftGeometry() {
  // Low, spreading meadow carpet: short curved blades plus tiny three-leaf
  // clover rosettes. The broad footprint hides soil without tall spiky tufts.
  const positions = [], uvs = [], colors = [], indices = [];
  const bladeColors = [0x647d3c, 0x78904a, 0x526c35, 0x82964b,
    0x5c7838, 0x718844, 0x8b9950, 0x58743a, 0x6d8540];
  for (let blade = 0; blade < 12; blade++) {
    const angle = blade * 2.399963 + Math.sin(blade * 4.17) * 0.24;
    const dx = Math.cos(angle), dz = Math.sin(angle);
    const px = -dz, pz = dx;
    const base = positions.length / 3;
    const rootRadius = 0.035 + (blade % 4) * 0.018;
    const rootX = dx * rootRadius, rootZ = dz * rootRadius;
    const height = 0.075 + ((blade * 7) % 7) * 0.009;
    const width = 0.022 + (blade % 4) * 0.005;
    const bendDirection = 0.035 + (blade % 3) * 0.012;
    const bladeColor = new THREE.Color(bladeColors[blade % bladeColors.length]);
    for (let segment = 0; segment <= 3; segment++) {
      const t = segment / 3;
      const bend = t * t * bendDirection;
      const sideSway = Math.sin(t * Math.PI) * ((blade % 2) ? 0.014 : -0.012);
      const centerX = rootX + dx * bend + px * sideSway;
      const centerZ = rootZ + dz * bend + pz * sideSway;
      const half = width * Math.pow(1 - t, 0.78) + 0.0008;
      const shade = 0.76 + t * 0.26 + (blade % 2) * 0.025;
      positions.push(centerX - px * half, height * t, centerZ - pz * half);
      positions.push(centerX + px * half, height * t, centerZ + pz * half);
      uvs.push(0, t, 1, t);
      colors.push(bladeColor.r * shade, bladeColor.g * shade, bladeColor.b * shade);
      colors.push(bladeColor.r * shade, bladeColor.g * shade, bladeColor.b * shade);
      if (segment < 3) {
        const v = base + segment * 2;
        indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
  }

  // Three small, slightly cupped leaflets make each clump read as mixed grass
  // and clover when viewed from above; they remain genuine low-poly 3D leaves.
  const cloverColors = [0x6f9144, 0x82a34e, 0x587b38, 0x78984a];
  for (let leaf = 0; leaf < 3; leaf++) {
    const angle = leaf * (Math.PI * 2 / 3) + 0.28;
    const dx = Math.cos(angle), dz = Math.sin(angle);
    const px = -dz, pz = dx;
    const base = positions.length / 3;
    const startX = dx * 0.025, startZ = dz * 0.025;
    const length = 0.095 + (leaf % 2) * 0.012;
    const halfWidth = 0.026 + (leaf % 2) * 0.003;
    const leafColor = new THREE.Color(cloverColors[leaf]);
    for (let segment = 0; segment <= 3; segment++) {
      const t = segment / 3;
      const centerX = startX + dx * length * t;
      const centerZ = startZ + dz * length * t;
      const profile = Math.sin(Math.PI * t) * halfWidth;
      const lift = 0.009 + Math.sin(Math.PI * t) * 0.009;
      const shade = 0.88 + t * 0.12;
      positions.push(centerX - px * profile, lift, centerZ - pz * profile);
      positions.push(centerX + px * profile, lift + 0.002, centerZ + pz * profile);
      uvs.push(0, t, 1, t);
      colors.push(leafColor.r * shade, leafColor.g * shade, leafColor.b * shade);
      colors.push(leafColor.r * shade, leafColor.g * shade, leafColor.b * shade);
      if (segment < 3) {
        const v = base + segment * 2;
        indices.push(v, v + 1, v + 2, v + 1, v + 3, v + 2);
      }
    }
  }

  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  return geometry;
}

function terrainHash(ix, iz, salt = 0) {
  let h = (worldSeed ^ Math.imul(ix, 374761393) ^ Math.imul(iz, 668265263)
    ^ Math.imul(salt + 1, 1442695041)) >>> 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = (h ^ (h >>> 16)) >>> 0;
  return h / 4294967295 * 2 - 1;
}
function terrainNoise(x, z, salt = 0) {
  const ix = Math.floor(x), iz = Math.floor(z);
  const fx0 = x - ix, fz0 = z - iz;
  const fx = fx0 * fx0 * (3 - 2 * fx0);
  const fz = fz0 * fz0 * (3 - 2 * fz0);
  const a = terrainHash(ix, iz, salt);
  const b = terrainHash(ix + 1, iz, salt);
  const c = terrainHash(ix, iz + 1, salt);
  const d = terrainHash(ix + 1, iz + 1, salt);
  const top = THREE.MathUtils.lerp(a, b, fx);
  const bottom = THREE.MathUtils.lerp(c, d, fx);
  return THREE.MathUtils.lerp(top, bottom, fz);
}
function voxelTerrainHeight(x, z) {
  // Gently rolling survival terrain with occasional low ridges and broad
  // shallow valleys. Keep all sampling in world space for seamless chunks.
  const warpX = terrainNoise(x * 0.0048, z * 0.0048, 11) * 14;
  const warpZ = terrainNoise(x * 0.0048 + 37.4, z * 0.0048 - 19.2, 17) * 14;
  const wx = x + warpX, wz = z + warpZ;
  const continent = terrainNoise(wx * 0.0032, wz * 0.0032, 23);
  const foothills = terrainNoise(wx * 0.009, wz * 0.009, 29);
  const hills = terrainNoise(wx * 0.024, wz * 0.024, 31);
  const ridgeField = terrainNoise(wx * 0.0065, wz * 0.0065, 59);
  const ridgeDetail = terrainNoise(wx * 0.015, wz * 0.015, 61);
  const valleyField = terrainNoise(wx * 0.008, wz * 0.008, 67);
  const detail = terrainNoise(x * 0.09, z * 0.09, 43);
  const mountainMask = THREE.MathUtils.smoothstep(continent + foothills * 0.2, 0.12, 0.72);
  const ridges = Math.pow(1 - Math.abs(ridgeField), 2) * 0.72
    + Math.pow(1 - Math.abs(ridgeDetail), 3) * 0.28;
  const valleyCut = Math.pow(Math.max(0, 0.22 - Math.abs(valleyField)), 2) * 18;
  const broadLand = continent * 3.2 + foothills * 2.1;
  const mountainRelief = mountainMask * (ridges * 7 + hills * 1.8);
  const rollingRelief = hills * 1.5 + detail * 0.16;
  return Math.max(8, 17 + broadLand + mountainRelief + rollingRelief - valleyCut);
}
function voxelTerrainSlope(x, z) {
  const step = 0.75;
  const dx = (voxelTerrainHeight(x + step, z) - voxelTerrainHeight(x - step, z)) / (2 * step);
  const dz = (voxelTerrainHeight(x, z + step) - voxelTerrainHeight(x, z - step)) / (2 * step);
  return Math.hypot(dx, dz);
}
function voxelTerrainNormal(x, z) {
  const step = 0.5;
  const dx = voxelTerrainHeight(x + step, z) - voxelTerrainHeight(x - step, z);
  const dz = voxelTerrainHeight(x, z + step) - voxelTerrainHeight(x, z - step);
  return new THREE.Vector3(-dx, step * 2, -dz).normalize();
}

const VOXEL_CHUNK_SIZE = 16;
const VOXEL_RENDER_RADIUS = 3;
const VOXEL_KEEP_RADIUS = 4;
const voxelChunks = new Map();
const voxelChunkQueue = [];
let lastChunkCenterKey = '';
let voxelGroundTextureSeed = worldSeed;
let voxelGroundTextures = createPlainsGroundTextures(worldSeed ^ 0x6d2b79f5);
const voxelTerrainMaterial = new THREE.MeshStandardMaterial({
  map: voxelGroundTextures.colorTexture,
  normalMap: voxelGroundTextures.normalTexture,
  normalScale: new THREE.Vector2(0.88, 0.88),
  roughnessMap: voxelGroundTextures.roughnessTexture,
  roughness: 1,
  vertexColors: true,
  metalness: 0,
  flatShading: false,
  side: THREE.DoubleSide
});
function updateVoxelGroundTextures(seed) {
  if (seed === voxelGroundTextureSeed) return;
  voxelGroundTextureSeed = seed;
  // The photorealistic CC0 meadow maps are shared by every seed. Until those
  // maps finish loading, regenerate the existing lightweight procedural fallback.
  if (photoGroundTexturesLoaded) return;
  const next = createPlainsGroundTextures((seed ^ 0x6d2b79f5) >>> 0);
  const previous = voxelGroundTextures;
  voxelGroundTextures = next;
  voxelTerrainMaterial.map = next.colorTexture;
  voxelTerrainMaterial.normalMap = next.normalTexture;
  voxelTerrainMaterial.roughnessMap = next.roughnessTexture;
  voxelTerrainMaterial.needsUpdate = true;
  for (const texture of Object.values(previous)) texture.dispose();
}

// Photorealistic seamless wild-meadow PBR maps. Load each channel separately:
// one unavailable CDN file must not prevent the other working maps from applying.
let photoGroundTexturesLoaded = false;
const groundTextureLoader = new THREE.TextureLoader();
const photoGroundTextureUrls = {
  color: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_mud/brown_mud_diff_1k.jpg',
  normal: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_mud/brown_mud_nor_gl_1k.jpg',
  roughness: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_mud/brown_mud_rough_1k.jpg',
  displacement: 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/brown_mud/brown_mud_disp_1k.jpg'
};
function applyPhotoGroundMap(channel, colorSpace) {
  groundTextureLoader.load(photoGroundTextureUrls[channel], texture => {
    texture.colorSpace = colorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    // Terrain UVs are already in world meters (/3.2), so a 1:1 repeat here
    // preserves the same texture scale across chunk boundaries.
    texture.repeat.set(1, 1);
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    const property = channel === 'color' ? 'map'
      : channel === 'normal' ? 'normalMap'
      : channel === 'roughness' ? 'roughnessMap' : 'bumpMap';
    const previous = voxelTerrainMaterial[property];
    voxelTerrainMaterial[property] = texture;
    if (channel === 'color') {
      photoGroundTexturesLoaded = true;
      voxelGroundTextures.colorTexture = texture;
    } else if (channel === 'normal') {
      voxelGroundTextures.normalTexture = texture;
    } else if (channel === 'roughness') {
      voxelGroundTextures.roughnessTexture = texture;
    }
    // A gentler normal strength keeps the meadow micro-detail from looking
    // embossed on mobile displays while retaining visible surface texture.
    if (channel === 'normal') voxelTerrainMaterial.normalScale.set(1.35, 1.35);
    if (channel === 'displacement') voxelTerrainMaterial.bumpScale = 0.075;
    voxelTerrainMaterial.needsUpdate = true;
    if (previous && previous !== texture) previous.dispose();
  }, undefined, error => {
    console.warn('Meadow ' + channel + ' map failed; using its procedural fallback.', error);
  });
}
applyPhotoGroundMap('color', THREE.SRGBColorSpace);
applyPhotoGroundMap('normal', THREE.NoColorSpace);
applyPhotoGroundMap('roughness', THREE.NoColorSpace);
applyPhotoGroundMap('displacement', THREE.NoColorSpace);
// Meadow grass asset: CC0 GLB, 288 triangles, loaded once and instanced per chunk.
const MEADOW_GRASS_MODEL_URL = 'https://cdn.3dassets.dev/assets/28386/v1/model.glb';
const fallbackGrassGeometry = createGrassTuftGeometry();
function createGrassPbrMaps() {
  // Small seamless blade atlas: albedo variation, fine raised veins, and
  // high-roughness response. Every instanced blade uses real 3D geometry;
  // these maps add material-scale detail without expensive per-blade meshes.
  const size = 128;
  const colorCanvas = document.createElement('canvas');
  const normalCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  for (const canvas of [colorCanvas, normalCanvas, roughCanvas]) {
    canvas.width = canvas.height = size;
  }
  const color = colorCanvas.getContext('2d');
  const normal = normalCanvas.getContext('2d');
  const rough = roughCanvas.getContext('2d');
  const gradient = color.createLinearGradient(0, 0, size, 0);
  gradient.addColorStop(0, '#344b25');
  gradient.addColorStop(0.18, '#617d36');
  gradient.addColorStop(0.48, '#8da34b');
  gradient.addColorStop(0.72, '#587333');
  gradient.addColorStop(1, '#293f20');
  color.fillStyle = gradient;
  color.fillRect(0, 0, size, size);
  const light = color.createLinearGradient(0, 0, 0, size);
  light.addColorStop(0, 'rgba(190,190,112,0.12)');
  light.addColorStop(0.42, 'rgba(255,255,190,0.02)');
  light.addColorStop(1, 'rgba(12,28,10,0.30)');
  color.fillStyle = light;
  color.fillRect(0, 0, size, size);
  // Fine longitudinal veins and subtle irregular fibers.
  for (let i = 0; i < 34; i++) {
    const x = 4 + Math.random() * (size - 8);
    color.strokeStyle = i % 3 === 0 ? 'rgba(190,190,112,0.20)' : 'rgba(20,39,15,0.16)';
    color.lineWidth = 0.45 + Math.random() * 0.8;
    color.beginPath();
    color.moveTo(x, size);
    color.quadraticCurveTo(x + (Math.random() - 0.5) * 12, size * 0.48,
      x + (Math.random() - 0.5) * 5, 0);
    color.stroke();
  }
  normal.fillStyle = 'rgb(128,128,255)';
  normal.fillRect(0, 0, size, size);
  for (let i = 0; i < 42; i++) {
    const x = 3 + Math.random() * (size - 6);
    normal.strokeStyle = i % 2 ? 'rgb(116,139,248)' : 'rgb(140,117,248)';
    normal.lineWidth = 1 + Math.random() * 1.2;
    normal.beginPath();
    normal.moveTo(x, size);
    normal.quadraticCurveTo(x + (Math.random() - 0.5) * 10, size * 0.5, x, 0);
    normal.stroke();
  }
  rough.fillStyle = 'rgb(232,232,232)';
  rough.fillRect(0, 0, size, size);
  for (let i = 0; i < 700; i++) {
    const value = 205 + Math.floor(Math.random() * 46);
    rough.fillStyle = `rgb(${value},${value},${value})`;
    rough.fillRect(Math.random() * size, Math.random() * size, 1, 1);
  }
  const texture = (canvas, colorSpace = THREE.NoColorSpace) => {
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = colorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    return map;
  };
  return {
    map: texture(colorCanvas, THREE.SRGBColorSpace),
    normalMap: texture(normalCanvas),
    roughnessMap: texture(roughCanvas)
  };
}
const grassPbrMaps = createGrassPbrMaps();

// A continuous, tileable low-grass carpet sits directly over the dirt terrain.
// This hides the brown base between 3D tufts instead of relying on sparse clumps
// to cover every square meter. Separate maps provide albedo, surface relief,
// and roughness while keeping one shared material across streamed chunks.
function createGrassCarpetMaps() {
  const size = 512;
  const colorCanvas = document.createElement('canvas');
  const normalCanvas = document.createElement('canvas');
  const roughCanvas = document.createElement('canvas');
  for (const canvas of [colorCanvas, normalCanvas, roughCanvas]) {
    canvas.width = canvas.height = size;
  }
  const color = colorCanvas.getContext('2d');
  const normal = normalCanvas.getContext('2d');
  const rough = roughCanvas.getContext('2d');
  color.fillStyle = '#527638';
  color.fillRect(0, 0, size, size);
  normal.fillStyle = 'rgb(128,128,255)';
  normal.fillRect(0, 0, size, size);
  rough.fillStyle = 'rgb(238,238,238)';
  rough.fillRect(0, 0, size, size);
  // Dense, short interwoven fibers and tiny clover-like leaf flecks.
  for (let i = 0; i < 15000; i++) {
    const x = Math.random() * size, y = Math.random() * size;
    const length = 2 + Math.random() * 7;
    const hue = 76 + Math.floor(Math.random() * 34);
    const light = 27 + Math.floor(Math.random() * 19);
    color.strokeStyle = 'hsla(' + hue + ',38%,' + light + '%,'
      + (0.18 + Math.random() * 0.38) + ')';
    color.lineWidth = 0.6 + Math.random() * 1.2;
    color.beginPath();
    color.moveTo(x, y);
    color.quadraticCurveTo(x + (Math.random() - 0.5) * 3, y - length * 0.55,
      x + (Math.random() - 0.5) * 5, y - length);
    color.stroke();
    const relief = 112 + Math.floor(Math.random() * 32);
    normal.strokeStyle = 'rgb(' + relief + ',' + (256 - relief) + ',246)';
    normal.lineWidth = 1;
    normal.beginPath();
    normal.moveTo(x, y);
    normal.lineTo(x + (Math.random() - 0.5) * 2, y - length);
    normal.stroke();
    const rv = 205 + Math.floor(Math.random() * 45);
    rough.fillStyle = 'rgb(' + rv + ',' + rv + ',' + rv + ')';
    rough.fillRect(x, y, 1, 2);
  }
  for (let i = 0; i < 850; i++) {
    const x = Math.random() * size, y = Math.random() * size;
    const radius = 1.5 + Math.random() * 3.5;
    color.fillStyle = ['#72964a','#83a453','#63883e','#91a95a'][i % 4];
    color.beginPath();
    color.ellipse(x, y, radius, radius * 0.58, Math.random() * Math.PI, 0, Math.PI * 2);
    color.fill();
    color.beginPath();
    color.ellipse(x + radius * 0.7, y - radius * 0.18, radius * 0.72,
      radius * 0.48, Math.random() * Math.PI, 0, Math.PI * 2);
    color.fill();
  }
  const makeTexture = (canvas, colorSpace = THREE.NoColorSpace) => {
    const map = new THREE.CanvasTexture(canvas);
    map.colorSpace = colorSpace;
    map.wrapS = map.wrapT = THREE.RepeatWrapping;
    map.repeat.set(1, 1);
    map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    map.generateMipmaps = true;
    map.minFilter = THREE.LinearMipmapLinearFilter;
    map.magFilter = THREE.LinearFilter;
    return map;
  };
  return {
    map: makeTexture(colorCanvas, THREE.SRGBColorSpace),
    normalMap: makeTexture(normalCanvas),
    roughnessMap: makeTexture(roughCanvas)
  };
}
const grassCarpetMaps = createGrassCarpetMaps();
const grassCarpetMaterial = new THREE.MeshStandardMaterial({
  map: grassCarpetMaps.map,
  normalMap: grassCarpetMaps.normalMap,
  normalScale: new THREE.Vector2(0.38, 0.38),
  roughnessMap: grassCarpetMaps.roughnessMap,
  roughness: 1,
  metalness: 0,
  color: 0xffffff,
  side: THREE.DoubleSide,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -1
});
function createGrassCarpetForChunk(chunk, terrainGeometry) {
  const geometry = terrainGeometry.clone();
  const positions = geometry.getAttribute('position');
  const colors = [];
  const indices = [];
  const greenA = new THREE.Color(0xffffff);
  const greenB = new THREE.Color(0xd8e7c2);
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), z = positions.getZ(i);
    const slope = voxelTerrainSlope(x, z);
    const variation = THREE.MathUtils.clamp((slope - 0.42) * 0.45, 0, 0.22);
    const tint = greenA.clone().lerp(greenB, variation);
    colors.push(tint.r, tint.g, tint.b);
    positions.setY(i, positions.getY(i) + 0.018);
  }
  const sourceIndex = terrainGeometry.getIndex();
  const vertexSlopes = Array.from({length:positions.count}, (_, i) =>
    voxelTerrainSlope(positions.getX(i), positions.getZ(i)));
  for (let i = 0; i < sourceIndex.count; i += 3) {
    const a = sourceIndex.getX(i), b = sourceIndex.getX(i + 1), c = sourceIndex.getX(i + 2);
    if ((vertexSlopes[a] + vertexSlopes[b] + vertexSlopes[c]) / 3 < 0.94) {
      indices.push(a, b, c);
    }
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  geometry.computeBoundingSphere();
  const carpet = new THREE.Mesh(geometry, grassCarpetMaterial);
  carpet.name = 'Continuous low meadow carpet · ' + voxelChunkKey(chunk.cx, chunk.cz);
  carpet.frustumCulled = true;
  chunk.grassCarpet = carpet;
  chunk.meshes.push(carpet);
  worldRoot.add(carpet);
}

const fallbackGrassMaterial = new THREE.MeshStandardMaterial({
  color: 0xffffff, vertexColors: true,
  map: grassPbrMaps.map, normalMap: grassPbrMaps.normalMap,
  normalScale: new THREE.Vector2(0.55, 0.55),
  roughnessMap: grassPbrMaps.roughnessMap, roughness: 1, metalness: 0,
  side: THREE.DoubleSide
});
let meadowGrassGeometry = null;
let meadowGrassMaterial = null;
const meadowGrassLoader = new GLTFLoader();
meadowGrassLoader.load(MEADOW_GRASS_MODEL_URL, (gltf) => {
  let sourceMesh = null;
  gltf.scene.traverse((object) => {
    if (!sourceMesh && object.isMesh) sourceMesh = object;
  });
  if (!sourceMesh) {
    console.warn('Meadow grass GLB loaded without a mesh; using fallback grass.');
    return;
  }
  // Bake the GLB node transforms into a centered, ground-aligned shared geometry.
  // This keeps instanced copies correctly placed even if the source mesh is nested.
  sourceMesh.updateWorldMatrix(true, false);
  meadowGrassGeometry = sourceMesh.geometry.clone();
  meadowGrassGeometry.applyMatrix4(sourceMesh.matrixWorld);
  meadowGrassGeometry.computeBoundingBox();
  const meadowBounds = meadowGrassGeometry.boundingBox;
  meadowGrassGeometry.translate(
    -(meadowBounds.min.x + meadowBounds.max.x) * 0.5,
    -meadowBounds.min.y,
    -(meadowBounds.min.z + meadowBounds.max.z) * 0.5
  );
  meadowGrassGeometry.computeBoundingBox();
  meadowGrassGeometry.computeBoundingSphere();
  meadowGrassMaterial = sourceMesh.material;
  if (Array.isArray(meadowGrassMaterial)) meadowGrassMaterial = meadowGrassMaterial[0];
  meadowGrassMaterial.side = THREE.DoubleSide;
  meadowGrassMaterial.needsUpdate = true;
  for (const chunk of voxelChunks.values()) {
    if (chunk.grass) {
      worldRoot.remove(chunk.grass);
      const grassIndex = chunk.meshes.indexOf(chunk.grass);
      if (grassIndex >= 0) chunk.meshes.splice(grassIndex, 1);
      chunk.grass = null;
    }
    addMeadowGrassToChunk(chunk);
  }
}, undefined, (error) => {
  console.warn('Meadow grass model could not be loaded; using fallback grass.', error);
});
function addMeadowGrassToChunk(chunk) {
  if (!worldRoot || chunk.grass) return;
  // Use the purpose-built multi-blade tuft for every instance so the carpet
  // remains dense and consistent even if the optional external GLB is slow.
  const useModel = false;
  const geometry = fallbackGrassGeometry;
  const material = fallbackGrassMaterial;
  // Seeded blue-noise-like placement removes the old visible 14x14 rows.
  // Mild broad density fields form irregular meadow patches without empty chunk seams.
  // Dense overlapping meadow coverage: enough clumps to hide the brown soil
  // between blades while keeping instancing practical for mobile GPUs.
  const grassCount = 1650;
  const grass = new THREE.InstancedMesh(geometry, material, grassCount);
  grass.name = (useModel ? 'CC0 meadow grass model · ' : 'Fallback 3D grass · ')
    + voxelChunkKey(chunk.cx, chunk.cz);
  grass.frustumCulled = true;
  grass.castShadow = false;
  grass.receiveShadow = false;
  const random = voxelChunkRandom(chunk.cx + 104729, chunk.cz - 130363);
  const dummy = new THREE.Object3D();
  const cellSize = 0.18;
  const grid = new Map();
  const accepted = [];
  const minDistanceSq = 0.009;
  let attempts = 0;
  while (accepted.length < grassCount && attempts < grassCount * 12) {
    attempts++;
    const localX = 0.12 + random() * (VOXEL_CHUNK_SIZE - 0.24);
    const localZ = 0.12 + random() * (VOXEL_CHUNK_SIZE - 0.24);
    const gx = chunk.cx * VOXEL_CHUNK_SIZE + localX;
    const gz = chunk.cz * VOXEL_CHUNK_SIZE + localZ;
    const broad = Math.sin(gx * 0.19 + Math.sin(gz * 0.11) * 1.6)
      * Math.cos(gz * 0.17 - Math.sin(gx * 0.09) * 1.3);
    const fine = Math.sin(gx * 0.43 + gz * 0.31) * Math.cos(gz * 0.37 - gx * 0.23);
    const patchDensity = 0.985 + broad * 0.01 + fine * 0.005;
    if (random() > patchDensity) continue;
    const cellX = Math.floor(localX / cellSize), cellZ = Math.floor(localZ / cellSize);
    let crowded = false;
    for (let oz = -1; oz <= 1 && !crowded; oz++) {
      for (let ox = -1; ox <= 1 && !crowded; ox++) {
        const nearby = grid.get((cellX + ox) + ',' + (cellZ + oz));
        if (!nearby) continue;
        for (const point of nearby) {
          const dx = localX - point.x, dz = localZ - point.z;
          if (dx * dx + dz * dz < minDistanceSq) { crowded = true; break; }
        }
      }
    }
    if (crowded) continue;
    const bucketKey = cellX + ',' + cellZ;
    if (!grid.has(bucketKey)) grid.set(bucketKey, []);
    grid.get(bucketKey).push({x:localX,z:localZ});
    accepted.push({x:gx,z:gz});
  }
  let placed = 0;
  for (const point of accepted) {
      const gx = point.x, gz = point.z;
      const slope = voxelTerrainSlope(gx, gz);
      // Meadow grass naturally thins out on steep rock faces and escarpments.
      if (slope > 0.92) continue;
      const scale = 1.12 + random() * 0.48;
      const heightScale = 0.92 + random() * 0.22;
      dummy.position.set(gx, voxelTerrainHeight(gx, gz) + 0.008, gz);
      dummy.scale.set(scale, scale * heightScale, scale);
      const normal = voxelTerrainNormal(gx, gz);
      const align = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), normal);
      const yaw = new THREE.Quaternion().setFromAxisAngle(normal, random() * Math.PI * 2);
      dummy.quaternion.copy(yaw).multiply(align);
      dummy.rotateX((random() - 0.5) * 0.10);
      dummy.updateMatrix();
      grass.setMatrixAt(placed, dummy.matrix);
      if (useModel) {
        const tint = new THREE.Color().setRGB(
          0.84 + random() * 0.20,
          0.88 + random() * 0.18,
          0.78 + random() * 0.20
        );
        grass.setColorAt(placed, tint);
      }
      placed++;
  }
  grass.count = placed;
  grass.instanceMatrix.needsUpdate = true;
  if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
  chunk.grass = grass;
  chunk.meshes.push(grass);
  worldRoot.add(grass);
}
function voxelChunkKey(cx, cz) { return cx + ',' + cz; }
function voxelChunkRandom(cx, cz) {
  const mixed = (worldSeed ^ Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) >>> 0;
  return seededRandom(mixed);
}

const treeTrunkGeometry = new THREE.CylinderGeometry(0.16,0.27,1,7);
const treeCanopyGeometry = new THREE.IcosahedronGeometry(1,1);
const shrubGeometry = new THREE.IcosahedronGeometry(1,1);
const rockGeometry = new THREE.DodecahedronGeometry(1,0);
// Procedural, tileable surface maps give the shared low-poly assets real material
// detail without downloading large texture packs or increasing draw calls.
function makeSurfaceMap(seed, pattern = 'stone', bump = false) {
  const size = 192, canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const random = seededRandom(seed >>> 0);
  const image = ctx.createImageData(size, size);
  const base = pattern === 'bark' ? 190 : pattern === 'foliage' ? 205
    : pattern === 'leather' ? 196 : pattern === 'skin' ? 218
    : pattern === 'metal' ? 220 : 202;
  for (let i = 0; i < size * size; i++) {
    const n = (random() - 0.5) * (pattern === 'stone' ? 76 : 42);
    const value = THREE.MathUtils.clamp(base + n, 0, 255);
    const p = i * 4;
    image.data[p] = value;
    image.data[p + 1] = value;
    image.data[p + 2] = value;
    image.data[p + 3] = 255;
  }
  ctx.putImageData(image, 0, 0);
  // Directional grain for bark/leather; broken mottling for stone and foliage.
  const count = pattern === 'bark' ? 180 : pattern === 'stone' ? 250 : 420;
  for (let i = 0; i < count; i++) {
    const x = random() * size, y = random() * size;
    const alpha = 0.035 + random() * 0.12;
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = random() > 0.5 ? '#ffffff' : '#171717';
    ctx.lineWidth = pattern === 'bark' ? 0.5 + random() * 2 : 0.4 + random() * 1.5;
    ctx.beginPath();
    if (pattern === 'bark' || pattern === 'leather') {
      ctx.moveTo(x, y); ctx.lineTo(x + (random() - 0.5) * 3, y + 4 + random() * 25);
    } else {
      ctx.ellipse(x, y, 1 + random() * 5, 1 + random() * 3, random() * 3.14, 0, Math.PI * 2);
    }
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = bump ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(pattern === 'bark' ? 1.2 : 1.6, pattern === 'bark' ? 2.4 : 1.6);
  texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}
function addSurfaceDetail(material, seed, pattern, bumpScale = 0.035) {
  material.map = makeSurfaceMap(seed, pattern, false);
  material.bumpMap = makeSurfaceMap(seed ^ 0x5f3759df, pattern, true);
  material.bumpScale = bumpScale;
  material.needsUpdate = true;
  return material;
}
const trunkMaterial = addSurfaceDetail(new THREE.MeshStandardMaterial({color:0x59432d,roughness:0.96}), 1401, 'bark', 0.075);
const canopyMaterial = addSurfaceDetail(new THREE.MeshStandardMaterial({color:0x587342,roughness:0.94,flatShading:false}), 1402, 'foliage', 0.025);
const shrubMaterial = addSurfaceDetail(new THREE.MeshStandardMaterial({color:0x526d3c,roughness:0.96,flatShading:false}), 1403, 'foliage', 0.025);
const rockMaterial = addSurfaceDetail(new THREE.MeshStandardMaterial({color:0x77766d,roughness:0.98,flatShading:false}), 1404, 'stone', 0.085);
const flowerMaterial = addSurfaceDetail(new THREE.MeshStandardMaterial({color:0xd6c58a,roughness:0.9}), 1405, 'foliage', 0.012);

// CC0 textured GLB assets. Models are normalized to game scale once, then
// rendered as InstancedMeshes so chunk streaming does not create one draw call per tree.
const NATURE_MODEL_URLS = {
  broadleaf: 'https://cdn.mint.gg/owned-artifacts/b2ddb3131500cb1d50e25af4765c1044f1cbfa311e995df26b5e2529f703a194',
  pine: 'https://cdn.mint.gg/owned-artifacts/5f06200f17281ac0475fd60fbad5f6baab6b8351a1c314726103f5cf27a1a034',
  rock: 'https://mint.gg/examples/library-imports/weathered-boulder.glb',
  shrub: 'https://tevy.dev/models/bilberry-bush/v1/lod1.glb',
  fern: 'https://tevy.dev/models/bracken-fern/v1/lod1.glb',
  groundcover: 'https://tevy.dev/models/wildflower-patch/v1/lod1.glb'
};
const natureModelLoader = new GLTFLoader();
const realisticTreeModels = [];
let realisticRockModel = null;
let realisticShrubModel = null;
let realisticFernModel = null;
let realisticGroundcoverModel = null;

function prepareNatureModel(gltf, targetHeight, doubleSided = false) {
  gltf.scene.updateMatrixWorld(true);
  let sourceMesh = null;
  gltf.scene.traverse((node) => {
    if (!sourceMesh && node.isMesh && node.geometry) sourceMesh = node;
  });
  if (!sourceMesh) throw new Error('Nature GLB contains no mesh');
  const geometry = sourceMesh.geometry.clone();
  geometry.applyMatrix4(sourceMesh.matrixWorld);
  geometry.computeBoundingBox();
  const bounds = geometry.boundingBox;
  const height = Math.max(0.001, bounds.max.y - bounds.min.y);
  const scale = targetHeight / height;
  geometry.translate(
    -(bounds.min.x + bounds.max.x) * 0.5,
    -bounds.min.y,
    -(bounds.min.z + bounds.max.z) * 0.5
  );
  geometry.scale(scale, scale, scale);
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  const material = (Array.isArray(sourceMesh.material) ? sourceMesh.material[0] : sourceMesh.material).clone();
  if (doubleSided) material.side = THREE.DoubleSide;
  for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap']) {
    const map = material[key];
    if (map) {
      map.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
      map.generateMipmaps = true;
      map.needsUpdate = true;
    }
  }
  material.needsUpdate = true;
  return { geometry, material };
}

function refreshNatureAssetInstances() {
  for (const chunk of voxelChunks.values()) {
    for (const mesh of [...(chunk.treeMeshes || []), ...(chunk.rockMeshes || []), ...(chunk.undergrowthMeshes || [])]) {
      worldRoot.remove(mesh);
      const sharedGeometry = [meadowGrassGeometry,fallbackGrassGeometry,treeTrunkGeometry,treeCanopyGeometry,shrubGeometry,rockGeometry,
        ...realisticTreeModels.map(model=>model&&model.geometry),realisticRockModel&&realisticRockModel.geometry,
        realisticShrubModel&&realisticShrubModel.geometry,realisticFernModel&&realisticFernModel.geometry,realisticGroundcoverModel&&realisticGroundcoverModel.geometry];
      if (mesh.geometry && !sharedGeometry.includes(mesh.geometry)) mesh.geometry.dispose();
    }
    chunk.meshes = chunk.meshes.filter(mesh =>
      !(chunk.treeMeshes || []).includes(mesh) && !(chunk.rockMeshes || []).includes(mesh) && !(chunk.undergrowthMeshes || []).includes(mesh)
    );
    chunk.treeMeshes = [];
    chunk.rockMeshes = [];
    chunk.undergrowthMeshes = [];
    addTreeModelsToChunk(chunk);
    addRockModelsToChunk(chunk);
    addUndergrowthModelsToChunk(chunk);
  }
}

function addFallbackTreeMeshes(chunk, placements) {
  if (!placements.length) return;
  const trunk = new THREE.InstancedMesh(treeTrunkGeometry, trunkMaterial, placements.length);
  const canopy = new THREE.InstancedMesh(treeCanopyGeometry, canopyMaterial, placements.length * 3);
  const dummy = new THREE.Object3D();
  placements.forEach((p, index) => {
    const h = 5.4 + p.scale * 1.2;
    dummy.position.set(p.x, p.y + h * 0.5, p.z);
    dummy.scale.set(0.9, h, 0.9);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.updateMatrix();
    trunk.setMatrixAt(index, dummy.matrix);
    for (let layer = 0; layer < 3; layer++) {
      const crown = 1.9 - layer * 0.18;
      dummy.position.set(p.x, p.y + h * 0.68 + layer * 0.72, p.z);
      dummy.scale.set(crown, crown * 0.88, crown);
      dummy.rotation.set(0, p.yaw + layer * 0.7, 0);
      dummy.updateMatrix();
      canopy.setMatrixAt(index * 3 + layer, dummy.matrix);
    }
  });
  trunk.instanceMatrix.needsUpdate = true;
  canopy.instanceMatrix.needsUpdate = true;
  trunk.name = 'Low-detail distant tree instances';
  canopy.name = 'Low-detail distant canopy instances';
  chunk.treeMeshes.push(trunk, canopy);
  chunk.meshes.push(trunk, canopy);
  worldRoot.add(trunk, canopy);
}

function addTreeModelsToChunk(chunk) {
  const placements = chunk.treePlacements || [];
  const available = realisticTreeModels.map((model, index) => ({model,index})).filter(entry => entry.model);
  if (available.length && placements.length) {
    const p = placements[0];
    const choice = available[Math.min(available.length - 1, Math.floor(p.variant * available.length))];
    const mesh = new THREE.InstancedMesh(choice.model.geometry, choice.model.material, 1);
    const dummy = new THREE.Object3D();
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(0, p.yaw, 0);
    dummy.scale.setScalar(p.scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(0, dummy.matrix);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = true;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.name = choice.index === 0 ? 'Realistic broadleaf tree' : 'Realistic pine tree';
    chunk.treeMeshes.push(mesh);
    chunk.meshes.push(mesh);
    worldRoot.add(mesh);
    // Keep a few inexpensive silhouettes to maintain natural forest density.
    addFallbackTreeMeshes(chunk, placements.slice(1));
    return;
  }
  addFallbackTreeMeshes(chunk, placements);
}

function addRockModelsToChunk(chunk) {
  const placements = chunk.rockPlacements || [];
  if (realisticRockModel && placements.length) {
    const p = placements[0];
    const mesh = new THREE.InstancedMesh(realisticRockModel.geometry, realisticRockModel.material, 1);
    const dummy = new THREE.Object3D();
    dummy.position.set(p.x, p.y, p.z);
    dummy.rotation.set(p.rx, p.yaw, p.rz);
    dummy.scale.setScalar(p.scale);
    dummy.updateMatrix();
    mesh.setMatrixAt(0, dummy.matrix);
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = true;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.name = 'Realistic weathered boulder instance';
    chunk.rockMeshes.push(mesh);
    chunk.meshes.push(mesh);
    worldRoot.add(mesh);
    return;
  }
  const rock = new THREE.InstancedMesh(rockGeometry, rockMaterial, placements.length);
  const dummy = new THREE.Object3D();
  placements.forEach((p, index) => {
    dummy.position.set(p.x, p.y, p.z);
    dummy.scale.set(p.scale * 1.25, p.scale * 0.72, p.scale);
    dummy.rotation.set(p.rx, p.yaw, p.rz);
    dummy.updateMatrix();
    rock.setMatrixAt(index, dummy.matrix);
  });
  rock.instanceMatrix.needsUpdate = true;
  rock.name = 'Temporary rock instances';
  chunk.rockMeshes.push(rock);
  chunk.meshes.push(rock);
  worldRoot.add(rock);
}

function addUndergrowthModelsToChunk(chunk) {
  const dummy = new THREE.Object3D();
  const addInstances = (model, placements, name, target) => {
    if (!model || !placements.length) return false;
    const mesh = new THREE.InstancedMesh(model.geometry, model.material, placements.length);
    placements.forEach((p, index) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.setScalar(p.scale);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.frustumCulled = true;
    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.name = name;
    target.push(mesh);
    chunk.meshes.push(mesh);
    worldRoot.add(mesh);
    return true;
  };
  if (!addInstances(realisticShrubModel, chunk.shrubPlacements || [], 'Realistic bilberry shrub instances', chunk.undergrowthMeshes)) {
    const shrub = new THREE.InstancedMesh(shrubGeometry, shrubMaterial, (chunk.shrubPlacements || []).length);
    (chunk.shrubPlacements || []).forEach((p, i) => {
      dummy.position.set(p.x, p.y + 0.32, p.z);
      dummy.scale.set(p.scale, p.scale * 0.75, p.scale);
      dummy.rotation.y = p.yaw;
      dummy.updateMatrix();
      shrub.setMatrixAt(i, dummy.matrix);
    });
    shrub.instanceMatrix.needsUpdate = true;
    chunk.undergrowthMeshes.push(shrub); chunk.meshes.push(shrub); worldRoot.add(shrub);
  }
  if (!addInstances(realisticFernModel, chunk.fernPlacements || [], 'Realistic bracken fern instances', chunk.undergrowthMeshes)) {
    const fern = new THREE.InstancedMesh(fallbackGrassGeometry, fallbackGrassMaterial, (chunk.fernPlacements || []).length);
    (chunk.fernPlacements || []).forEach((p, i) => {
      dummy.position.set(p.x, p.y, p.z);
      dummy.scale.set(p.scale, p.scale * 2.5, p.scale);
      dummy.rotation.y = p.yaw;
      dummy.updateMatrix();
      fern.setMatrixAt(i, dummy.matrix);
    });
    fern.instanceMatrix.needsUpdate = true;
    chunk.undergrowthMeshes.push(fern); chunk.meshes.push(fern); worldRoot.add(fern);
  }
  if (!addInstances(realisticGroundcoverModel, chunk.groundcoverPlacements || [], 'Realistic wildflower groundcover instances', chunk.undergrowthMeshes)) {
    const flower = new THREE.InstancedMesh(new THREE.SphereGeometry(0.055,5,4), flowerMaterial, (chunk.groundcoverPlacements || []).length);
    (chunk.groundcoverPlacements || []).forEach((p, i) => {
      dummy.position.set(p.x, p.y + 0.12, p.z);
      dummy.scale.setScalar(p.scale);
      dummy.rotation.y = p.yaw;
      dummy.updateMatrix();
      flower.setMatrixAt(i, dummy.matrix);
    });
    flower.instanceMatrix.needsUpdate = true;
    chunk.undergrowthMeshes.push(flower); chunk.meshes.push(flower); worldRoot.add(flower);
  }
}

function loadNatureModels() {
  const treeSources = [
    { url: NATURE_MODEL_URLS.broadleaf, height: 6.8 },
    { url: NATURE_MODEL_URLS.pine, height: 7.1 }
  ];
  treeSources.forEach((source, index) => {
    natureModelLoader.load(source.url, (gltf) => {
      try {
        realisticTreeModels[index] = prepareNatureModel(gltf, source.height, true);
        refreshNatureAssetInstances();
      } catch (error) {
        console.warn('Could not prepare realistic tree model.', error);
      }
    }, undefined, (error) => console.warn('Realistic tree model failed to load; keeping fallback.', error));
  });
  const undergrowthSources = [
    {key:'shrub',url:NATURE_MODEL_URLS.shrub,height:0.78},
    {key:'fern',url:NATURE_MODEL_URLS.fern,height:0.95},
    {key:'groundcover',url:NATURE_MODEL_URLS.groundcover,height:0.55}
  ];
  undergrowthSources.forEach(source => {
    natureModelLoader.load(source.url, (gltf) => {
      try {
        const model = prepareNatureModel(gltf, source.height, true);
        if (source.key === 'shrub') realisticShrubModel = model;
        else if (source.key === 'fern') realisticFernModel = model;
        else realisticGroundcoverModel = model;
        refreshNatureAssetInstances();
      } catch (error) { console.warn('Could not prepare ' + source.key + ' model.', error); }
    }, undefined, (error) => console.warn(source.key + ' model failed to load; keeping fallback.', error));
  });
  natureModelLoader.load(NATURE_MODEL_URLS.rock, (gltf) => {
    try {
      realisticRockModel = prepareNatureModel(gltf, 1.05, false);
      refreshNatureAssetInstances();
    } catch (error) {
      console.warn('Could not prepare realistic rock model.', error);
    }
  }, undefined, (error) => console.warn('Realistic rock model failed to load; keeping fallback.', error));
}
// Asset loading is intentionally asynchronous; streamed chunks use compact LOD until each GLB is ready.
// LOD1 plant meshes are used for shrubs, ferns, and meadow flowers to bound phone GPU cost.
loadNatureModels();


function addNatureToChunk(chunk) {
  if(!worldRoot||chunk.natureAdded)return;
  chunk.natureAdded=true;
  const random=voxelChunkRandom(chunk.cx+271,chunk.cz-811);
  const dummy=new THREE.Object3D(),x0=chunk.cx*VOXEL_CHUNK_SIZE,z0=chunk.cz*VOXEL_CHUNK_SIZE;
  const treePlacements=[];
  const rockPlacements=[];
  const shrubPlacements=[];
  const fernPlacements=[];
  const groundcoverPlacements=[];
  for(let i=0;i<36&&treePlacements.length<4;i++){
    const x=x0+1+random()*14,z=z0+1+random()*14;
    if(voxelTerrainSlope(x,z)>0.68)continue;
    treePlacements.push({x,y:voxelTerrainHeight(x,z),z,scale:0.86+random()*0.34,yaw:random()*Math.PI*2,variant:random()});
  }
  for(let i=0;i<42&&shrubPlacements.length<3;i++){
    const x=x0+random()*16,z=z0+random()*16;
    
    shrubPlacements.push({x,y:voxelTerrainHeight(x,z),z,scale:0.82+random()*0.45,yaw:random()*Math.PI*2});
  }
  for(let i=0;i<27&&rockPlacements.length<3;i++){
    const x=x0+random()*16,z=z0+random()*16;
    const size=0.22+random()*0.65;
    rockPlacements.push({x,y:voxelTerrainHeight(x,z),z,scale:0.45+random()*0.65,rx:random()*0.5,yaw:random()*Math.PI*2,rz:random()*0.4});
  }
  for(let i=0;i<54&&fernPlacements.length<3;i++){
    const x=x0+random()*16,z=z0+random()*16;
    fernPlacements.push({x,y:voxelTerrainHeight(x,z),z,scale:0.8+random()*0.55,yaw:random()*Math.PI*2});
  }
  for(let i=0;i<36&&groundcoverPlacements.length<4;i++){
    const x=x0+random()*16,z=z0+random()*16;
    groundcoverPlacements.push({x,y:voxelTerrainHeight(x,z),z,scale:0.65+random()*0.45,yaw:random()*Math.PI*2});
  }
  chunk.treePlacements=treePlacements;
  chunk.rockPlacements=rockPlacements;
  chunk.shrubPlacements=shrubPlacements;
  chunk.fernPlacements=fernPlacements;
  chunk.groundcoverPlacements=groundcoverPlacements;
  chunk.treeMeshes=[];
  chunk.rockMeshes=[];
  chunk.undergrowthMeshes=[];
  addTreeModelsToChunk(chunk);
  addRockModelsToChunk(chunk);
  addUndergrowthModelsToChunk(chunk);
}

function buildVoxelChunk(cx, cz) {
  const key = voxelChunkKey(cx, cz);
  if (voxelChunks.has(key) || !worldRoot) return;
  const size = VOXEL_CHUNK_SIZE;
  const x0 = cx * size, z0 = cz * size;
  // 1m shared heightfield vertices keep streamed chunks seam-free. Vertex
  // colors blend meadow, exposed soil and stone from local slope/elevation.
  const segments = VOXEL_CHUNK_SIZE;
  const pos = [], col = [], uv = [], idx = [];
  const grassTint = new THREE.Color(0xffffff);
  const soilTint = new THREE.Color(0x9b805d);
  const rockTint = new THREE.Color(0x77766f);
  for (let iz = 0; iz <= segments; iz++) {
    for (let ix = 0; ix <= segments; ix++) {
      const x = x0 + ix, z = z0 + iz;
      const y = voxelTerrainHeight(x, z);
      const slope = voxelTerrainSlope(x, z);
      const rockBlend = THREE.MathUtils.smoothstep(slope, 0.48, 1.18)
        * 0.82 + THREE.MathUtils.smoothstep(y, 34, 55) * 0.38;
      // The former path's warm brown soil tint now covers the whole terrain.
      const dirtNoise = terrainNoise(x * 0.042, z * 0.042, 71) * 0.7
        + terrainNoise(x * 0.13, z * 0.13, 73) * 0.3;
      const dirtTint = soilTint.clone().multiply(new THREE.Color().setRGB(
        0.96 + dirtNoise * 0.055,
        0.96 + dirtNoise * 0.05,
        0.94 + dirtNoise * 0.045
      ));
      const vertexColor = dirtTint.lerp(rockTint, Math.min(0.94, rockBlend));
      pos.push(x, y, z);
      col.push(vertexColor.r, vertexColor.g, vertexColor.b);
      uv.push(x / 1.3, z / 1.3);
    }
  }
  const row = segments + 1;
  for (let iz = 0; iz < segments; iz++) {
    for (let ix = 0; ix < segments; ix++) {
      const a = iz * row + ix;
      const b = a + row;
      const c = b + 1;
      const d = a + 1;
      idx.push(a, b, c, a, c, d);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, voxelTerrainMaterial);
  mesh.name = 'Voxel terrain chunk ' + key;
  worldRoot.add(mesh);

  const chunk = {cx, cz, meshes:[mesh], grass:null, grassCarpet:null};
  voxelChunks.set(key, chunk);
  createGrassCarpetForChunk(chunk, geometry);
  addMeadowGrassToChunk(chunk);
  addNatureToChunk(chunk);
}

function disposeVoxelChunk(chunk) {
  const shared = [meadowGrassGeometry,fallbackGrassGeometry,treeTrunkGeometry,treeCanopyGeometry,shrubGeometry,rockGeometry,...realisticTreeModels.map(model=>model&&model.geometry),realisticRockModel&&realisticRockModel.geometry,realisticShrubModel&&realisticShrubModel.geometry,realisticFernModel&&realisticFernModel.geometry,realisticGroundcoverModel&&realisticGroundcoverModel.geometry];
  for(const mesh of chunk.meshes) {
    if(mesh.geometry && !shared.includes(mesh.geometry)) mesh.geometry.dispose();
  }
}
function updateVoxelChunks() {
  if (!worldRoot || !player) return;
  const cx = Math.floor(player.position.x / VOXEL_CHUNK_SIZE);
  const cz = Math.floor(player.position.z / VOXEL_CHUNK_SIZE);
  const centerKey = voxelChunkKey(cx, cz);

  // Only rebuild the desired queue when the player enters a different chunk.
  // This avoids sorting and scanning the queue on every rendered frame.
  const centerChanged = centerKey !== lastChunkCenterKey;
  if (centerChanged) {
    lastChunkCenterKey = centerKey;
    for (let i=voxelChunkQueue.length-1;i>=0;i--) {
      const item=voxelChunkQueue[i];
      if(Math.abs(item.cx-cx)>VOXEL_KEEP_RADIUS || Math.abs(item.cz-cz)>VOXEL_KEEP_RADIUS) {
        voxelChunkQueue.splice(i,1);
      }
    }
    const missing=[];
    for(let dz=-VOXEL_RENDER_RADIUS;dz<=VOXEL_RENDER_RADIUS;dz++) {
      for(let dx=-VOXEL_RENDER_RADIUS;dx<=VOXEL_RENDER_RADIUS;dx++) {
        const nx=cx+dx,nz=cz+dz,key=voxelChunkKey(nx,nz);
        if(!voxelChunks.has(key) && !voxelChunkQueue.some(item=>item.key===key)) {
          missing.push({cx:nx,cz:nz,key,distance:Math.max(Math.abs(dx),Math.abs(dz))});
        }
      }
    }
    missing.sort((a,b)=>a.distance-b.distance);
    voxelChunkQueue.push(...missing);
  }

  for(const [key,chunk] of voxelChunks) {
    if(Math.abs(chunk.cx-cx)>VOXEL_KEEP_RADIUS || Math.abs(chunk.cz-cz)>VOXEL_KEEP_RADIUS) {
      worldRoot.remove(...chunk.meshes);
      disposeVoxelChunk(chunk);
      voxelChunks.delete(key);
    }
  }

  // One chunk per animation frame spreads generation cost across frames.
  if(voxelChunkQueue.length) {
    const next=voxelChunkQueue.shift();
    if(!voxelChunks.has(next.key) &&
       Math.abs(next.cx-cx)<=VOXEL_KEEP_RADIUS &&
       Math.abs(next.cz-cz)<=VOXEL_KEEP_RADIUS) {
      buildVoxelChunk(next.cx,next.cz);
    }
  }
  if(!mapReady && voxelChunks.has(centerKey)) {
    mapReady=true;
    player.visible=!firstPerson;
    const worldTitle=document.querySelector('.world-title');
    if(worldTitle) worldTitle.textContent=activeWorldName;
    const status=document.querySelector('.map-status');
    if(status) status.textContent='World ready · seed '+worldSeed+' · loading nearby chunks';
  }
}
function loadVoxelWorld(seed = worldSeed, worldName = activeWorldName) {
  const status=document.querySelector('.map-status');
  worldSeed=Number.isFinite(seed)?(seed>>>0):20261220;
  activeWorldName=(worldName||'New World').trim().slice(0,28)||'New World';
  if(worldRoot) {
    scene.remove(worldRoot);
    for(const chunk of voxelChunks.values()) {
      for(const mesh of chunk.meshes) {
        if(mesh.geometry && ![meadowGrassGeometry,fallbackGrassGeometry,treeTrunkGeometry,treeCanopyGeometry,shrubGeometry,rockGeometry,...realisticTreeModels.map(model=>model&&model.geometry),realisticRockModel&&realisticRockModel.geometry].includes(mesh.geometry)) mesh.geometry.dispose();
      }
    }
  }
  updateVoxelGroundTextures(worldSeed);
  worldRoot = new THREE.Group();
  worldRoot.name = 'Seeded natural survival world';
  scene.add(worldRoot);
  voxelChunks.clear();
  voxelChunkQueue.length=0;
  lastChunkCenterKey='';
  mapReady=false;
  player.position.set(0.5,voxelTerrainHeight(0.5,0.5),0.5);
  player.visible=false;
  target.set(player.position.x,player.position.y+1.35,player.position.z);
  const title=document.querySelector('.world-title');
  if(title) title.textContent=activeWorldName;
  if(status) status.textContent='Generating spawn chunks · natural survival biome';
}

// Detailed, mobile-optimized human character with layered outdoor clothing and equipment.
player = new THREE.Group();
player.name = 'Detailed realistic plains explorer';

function makeFabricTexture(base, seed = 1) {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const random = seededRandom(seed);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, size, size);
  // Fine irregular fibers and subtle woven crosshatch keep fabric from looking like flat plastic.
  for (let i = 0; i < 12500; i++) {
    const x = random() * size, y = random() * size;
    const light = random() > 0.5;
    ctx.globalAlpha = 0.035 + random() * 0.10;
    ctx.strokeStyle = light ? '#ffffff' : '#101510';
    ctx.lineWidth = 0.35 + random() * 0.65;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + (random() - 0.5) * 2.2, y + 1.2 + random() * 3.5);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(1.4, 1.4);
  texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return texture;
}
function cloth(color, seed) {
  return new THREE.MeshStandardMaterial({
    color, map: makeFabricTexture(color, seed), roughness: 0.96, metalness: 0
  });
}
const skinMat = addSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0xb98260, roughness: 0.82 }), 2401, 'skin', 0.012);
const skinLightMat = addSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0xc99572, roughness: 0.84 }), 2402, 'skin', 0.01);
const skinShadowMat = addSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x966448, roughness: 0.9 }), 2403, 'skin', 0.012);
const hairMat = addSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x211c19, roughness: 0.94 }), 2404, 'leather', 0.025);
const hairLightMat = addSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x332820, roughness: 0.92 }), 2405, 'leather', 0.02);
const jacketMat = cloth('#3d5141', 4102);
const jacketPanelMat = cloth('#52634e', 4103);
const shirtMat = cloth('#77796b', 4104);
const pantsMat = cloth('#343b3b', 4105);
const darkClothMat = cloth('#252d2a', 4106);
const bootMat = addSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x302a24, roughness: 0.94 }), 2410, 'leather', 0.035);
const soleMat = addSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x171918, roughness: 0.98 }), 2411, 'leather', 0.025);
const leatherMat = addSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x55402d, roughness: 0.88 }), 2412, 'leather', 0.04);
const metalMat = addSurfaceDetail(new THREE.MeshStandardMaterial({ color: 0x777b73, roughness: 0.42, metalness: 0.58 }), 2413, 'metal', 0.008);
const eyeMat = new THREE.MeshStandardMaterial({ color: 0x211d19, roughness: 0.42 });
const whiteMat = new THREE.MeshStandardMaterial({ color: 0xd6cfc0, roughness: 0.75 });
const detailMat = new THREE.MeshStandardMaterial({ color: 0x9b8d70, roughness: 0.7 });

function characterMesh(geometry, material, parent, x, y, z, sx = 1, sy = 1, sz = 1) {
  const mesh = new THREE.Mesh(geometry, material);
  mesh.position.set(x, y, z);
  mesh.scale.set(sx, sy, sz);
  mesh.castShadow = false;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}
function seam(parent, x1, y1, z1, x2, y2, z2, radius = 0.006, material = detailMat) {
  const a = new THREE.Vector3(x1, y1, z1);
  const b = new THREE.Vector3(x2, y2, z2);
  const direction = new THREE.Vector3().subVectors(b, a);
  const mesh = characterMesh(new THREE.CylinderGeometry(radius, radius, direction.length(), 5), material,
    parent, (x1 + x2) / 2, (y1 + y2) / 2, (z1 + z2) / 2);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), direction.normalize());
  return mesh;
}

// Torso: tapered layered jacket, shirt opening, collar, hem and reinforced panels.
characterMesh(new THREE.CapsuleGeometry(0.245, 0.48, 8, 16), jacketMat, player, 0, 1.20, 0, 1.08, 1, 0.78);
characterMesh(new THREE.SphereGeometry(0.255, 16, 12), jacketPanelMat, player, 0, 1.34, 0.005, 1.02, 0.55, 0.79);
characterMesh(new THREE.CapsuleGeometry(0.105, 0.20, 6, 12), shirtMat, player, 0, 1.49, 0.018, 1, 1, 0.8);
characterMesh(new THREE.CylinderGeometry(0.245, 0.255, 0.095, 16), darkClothMat, player, 0, 0.91, 0, 1, 1, 0.78);
characterMesh(new THREE.BoxGeometry(0.025, 0.43, 0.012), darkClothMat, player, 0, 1.20, 0.197);
for (const side of [-1, 1]) {
  characterMesh(new THREE.BoxGeometry(0.105, 0.24, 0.018), jacketPanelMat, player, side * 0.145, 1.18, 0.19);
  characterMesh(new THREE.BoxGeometry(0.105, 0.105, 0.035), jacketMat, player, side * 0.17, 1.22, 0.207);
  seam(player, side * 0.21, 1.39, 0.15, side * 0.21, 1.03, 0.15, 0.005, detailMat);
}
// Collar folds and zipper hardware.
characterMesh(new THREE.ConeGeometry(0.105, 0.18, 4), jacketPanelMat, player, -0.075, 1.52, 0.12, 0.72, 1, 0.5);
characterMesh(new THREE.ConeGeometry(0.105, 0.18, 4), jacketPanelMat, player, 0.075, 1.52, 0.12, 0.72, 1, 0.5);
for (let i = 0; i < 5; i++) {
  characterMesh(new THREE.SphereGeometry(0.009, 6, 5), metalMat, player, 0.018, 1.36 - i * 0.075, 0.208);
}

// Neck and head with sculpted facial planes.
characterMesh(new THREE.CylinderGeometry(0.075, 0.09, 0.16, 12), skinMat, player, 0, 1.59, 0.005);
const head = new THREE.Group();
head.position.set(0, 1.82, 0.025);
player.add(head);
characterMesh(new THREE.SphereGeometry(0.195, 24, 20), skinLightMat, head, 0, 0, 0, 0.88, 1.12, 0.91);
characterMesh(new THREE.SphereGeometry(0.095, 16, 12), skinMat, head, 0, -0.105, 0.105, 0.9, 0.62, 0.72);
// Hair cap and irregular swept locks.
characterMesh(new THREE.SphereGeometry(0.198, 20, 14, 0, Math.PI * 2, 0, Math.PI * 0.53), hairMat, head, 0, 0.078, -0.012, 1, 0.82, 1.03);
characterMesh(new THREE.SphereGeometry(0.115, 12, 9), hairLightMat, head, -0.105, 0.105, 0.055, 0.75, 0.55, 0.75);
characterMesh(new THREE.SphereGeometry(0.12, 12, 9), hairMat, head, 0.055, 0.12, 0.065, 0.8, 0.5, 0.72);
characterMesh(new THREE.BoxGeometry(0.28, 0.045, 0.08), hairMat, head, 0, 0.085, 0.158);
for (const side of [-1, 1]) {
  characterMesh(new THREE.SphereGeometry(0.036, 12, 10), skinMat, head, side * 0.177, -0.025, 0.005, 0.72, 1, 0.72);
  characterMesh(new THREE.SphereGeometry(0.024, 10, 8), skinShadowMat, head, side * 0.179, -0.025, 0.023, 0.65, 0.8, 0.5);
  // Eye socket, eyeball, iris and brow.
  characterMesh(new THREE.SphereGeometry(0.027, 12, 8), skinShadowMat, head, side * 0.071, 0.018, 0.158, 1.2, 0.78, 0.45);
  characterMesh(new THREE.SphereGeometry(0.017, 10, 8), whiteMat, head, side * 0.071, 0.018, 0.172, 1, 0.85, 0.5);
  characterMesh(new THREE.SphereGeometry(0.009, 8, 6), eyeMat, head, side * 0.071, 0.018, 0.18, 1, 1, 0.45);
  characterMesh(new THREE.CapsuleGeometry(0.009, 0.035, 3, 6), hairMat, head, side * 0.071, 0.052, 0.166, 1, 1, 0.55);
}
characterMesh(new THREE.CapsuleGeometry(0.019, 0.048, 4, 8), skinMat, head, 0, -0.025, 0.177, 0.7, 1, 0.7);
characterMesh(new THREE.SphereGeometry(0.012, 8, 6), skinShadowMat, head, 0, -0.055, 0.181, 1, 0.7, 0.6);
characterMesh(new THREE.CapsuleGeometry(0.008, 0.035, 3, 6), skinShadowMat, head, 0, -0.105, 0.157, 1, 0.55, 0.5);

// Backpack, shoulder straps, side pouches and buckles.
characterMesh(new THREE.BoxGeometry(0.34, 0.46, 0.18), darkClothMat, player, 0, 1.22, -0.245);
characterMesh(new THREE.BoxGeometry(0.28, 0.19, 0.08), jacketMat, player, 0, 1.04, -0.34);
characterMesh(new THREE.BoxGeometry(0.22, 0.10, 0.09), jacketPanelMat, player, 0, 1.48, -0.25);
for (const side of [-1, 1]) {
  const strap = characterMesh(new THREE.CapsuleGeometry(0.027, 0.40, 4, 8), leatherMat, player, side * 0.19, 1.23, 0.16);
  strap.rotation.z = side * -0.12;
  characterMesh(new THREE.BoxGeometry(0.045, 0.065, 0.022), metalMat, player, side * 0.19, 1.19, 0.19);
  characterMesh(new THREE.BoxGeometry(0.11, 0.17, 0.11), darkClothMat, player, side * 0.22, 1.10, -0.21);
  characterMesh(new THREE.BoxGeometry(0.10, 0.025, 0.012), detailMat, player, side * 0.22, 1.12, -0.15);
}

// Articulated sleeves, forearms, gloves, cargo trousers and detailed boots.
const armPivots = [];
const elbowPivots = [];
const legPivots = [];
const kneePivots = [];
for (const side of [-1, 1]) {
  const arm = new THREE.Group();
  arm.position.set(side * 0.29, 1.43, 0.005);
  player.add(arm);
  characterMesh(new THREE.SphereGeometry(0.125, 16, 12), jacketMat, arm, 0, -0.06, 0, 0.98, 1.05, 0.9);
  characterMesh(new THREE.CapsuleGeometry(0.09, 0.31, 7, 12), jacketMat, arm, 0, -0.29, 0, 1, 1, 0.9);
  // Forearm and glove rotate independently at the elbow for a more human gait.
  const elbow = new THREE.Group();
  elbow.position.set(0, -0.47, 0);
  arm.add(elbow);
  characterMesh(new THREE.CapsuleGeometry(0.076, 0.29, 7, 12), jacketPanelMat, elbow, 0, -0.15, 0.005, 1, 1, 0.92);
  characterMesh(new THREE.CylinderGeometry(0.079, 0.079, 0.065, 12), darkClothMat, elbow, 0, -0.30, 0.005);
  characterMesh(new THREE.CapsuleGeometry(0.063, 0.09, 5, 10), leatherMat, elbow, 0, -0.39, 0.02, 1, 1, 0.8);
  // Elbow reinforcement and sleeve pocket.
  characterMesh(new THREE.SphereGeometry(0.085, 12, 9), jacketPanelMat, arm, 0, -0.43, -0.045, 0.9, 0.7, 0.45);
  characterMesh(new THREE.BoxGeometry(0.075, 0.10, 0.018), darkClothMat, arm, side * -0.045, -0.22, 0.082);
  characterMesh(new THREE.BoxGeometry(0.055, 0.012, 0.012), detailMat, arm, side * -0.045, -0.19, 0.094);
  armPivots.push(arm);
  elbowPivots.push(elbow);

  const leg = new THREE.Group();
  leg.position.set(side * 0.145, 1.04, 0);
  player.add(leg);
  characterMesh(new THREE.CapsuleGeometry(0.112, 0.37, 8, 12), pantsMat, leg, 0, -0.23, 0, 1.05, 1, 0.95);
  // Lower leg, ankle and boot pivot independently to create a visible knee bend.
  const knee = new THREE.Group();
  knee.position.set(0, -0.43, 0);
  leg.add(knee);
  characterMesh(new THREE.CapsuleGeometry(0.086, 0.35, 8, 12), pantsMat, knee, 0, -0.19, 0.008, 1, 1, 0.94);
  // Cargo pocket, flap, stitching and knee pad.
  characterMesh(new THREE.BoxGeometry(0.15, 0.18, 0.035), darkClothMat, leg, side * 0.045, -0.31, 0.092);
  characterMesh(new THREE.BoxGeometry(0.155, 0.045, 0.045), jacketPanelMat, leg, side * 0.045, -0.23, 0.105);
  characterMesh(new THREE.SphereGeometry(0.09, 12, 8), darkClothMat, knee, 0, -0.12, 0.075, 0.95, 0.75, 0.35);
  characterMesh(new THREE.CylinderGeometry(0.093, 0.096, 0.065, 12), leatherMat, knee, 0, -0.35, 0.01);
  // Boot upper, toe cap, sole and visible laces.
  characterMesh(new THREE.BoxGeometry(0.19, 0.19, 0.30), bootMat, knee, 0, -0.48, 0.045);
  characterMesh(new THREE.SphereGeometry(0.105, 12, 9), leatherMat, knee, 0, -0.46, 0.16, 0.95, 0.72, 1.15);
  characterMesh(new THREE.BoxGeometry(0.205, 0.038, 0.34), soleMat, knee, 0, -0.585, 0.055);
  for (let lace = 0; lace < 4; lace++) {
    seam(knee, -0.045, -0.41 - lace * 0.027, 0.19, 0.045, -0.41 - lace * 0.027, 0.19, 0.006, detailMat);
  }
  legPivots.push(leg);
  kneePivots.push(knee);
}
player.position.set(0, 0, 0);

// Merge static sibling meshes by material inside each articulated body section.
// Limb pivots remain separate, but dozens of tiny detail meshes become only a
// handful of draw calls per moving section on mobile GPUs.
function mergeCharacterMeshes(parent) {
  for (const child of [...parent.children]) {
    if (child.isGroup) mergeCharacterMeshes(child);
  }
  const batches = new Map();
  for (const child of [...parent.children]) {
    if (!child.isMesh || child.isInstancedMesh || child.isSkinnedMesh) continue;
    child.updateMatrix();
    if (!batches.has(child.material)) batches.set(child.material, []);
    const geometry = child.geometry.clone();
    geometry.applyMatrix4(child.matrix);
    if (!geometry.getAttribute('normal')) geometry.computeVertexNormals();
    batches.get(child.material).push({ mesh: child, geometry });
  }
  for (const [material, items] of batches) {
    if (items.length < 2) {
      for (const item of items) item.geometry.dispose();
      continue;
    }
    const merged = mergeGeometries(items.map(item => item.geometry), false);
    for (const item of items) {
      parent.remove(item.mesh);
      item.mesh.geometry.dispose();
      item.geometry.dispose();
    }
    if (!merged) continue;
    merged.computeBoundingSphere();
    const combined = new THREE.Mesh(merged, material);
    combined.name = 'Merged character section';
    combined.castShadow = false;
    combined.receiveShadow = true;
    parent.add(combined);
  }
}
mergeCharacterMeshes(player);
player.visible = false;
scene.add(player);

const moveInput = { x: 0, y: 0 };
const joystick = document.querySelector('.joystick');
const stick = document.querySelector('.joystick-stick');
let joystickPointer = null;
function updateJoystick(event) {
  const rect = joystick.getBoundingClientRect();
  const dx = event.clientX - (rect.left + rect.width / 2);
  const dy = event.clientY - (rect.top + rect.height / 2);
  const limit = rect.width * 0.32;
  const length = Math.hypot(dx, dy) || 1;
  const scale = Math.min(1, limit / length);
  moveInput.x = (dx * scale) / limit;
  moveInput.y = (dy * scale) / limit;
  stick.style.transform = `translate(${dx * scale}px, ${dy * scale}px)`;
}
joystick.addEventListener('pointerdown', (event) => {
  event.preventDefault();
  event.stopPropagation();
  joystickPointer = event.pointerId;
  joystick.setPointerCapture(event.pointerId);
  updateJoystick(event);
});
joystick.addEventListener('pointermove', (event) => {
  if (event.pointerId === joystickPointer) updateJoystick(event);
});
function stopJoystick(event) {
  if (event.pointerId !== joystickPointer) return;
  joystickPointer = null;
  moveInput.x = moveInput.y = 0;
  stick.style.transform = 'translate(0, 0)';
}
joystick.addEventListener('pointerup', stopJoystick);
joystick.addEventListener('pointercancel', stopJoystick);

const target = new THREE.Vector3(0, 1.35, 0);
let yaw = Math.PI;
let pitch = 0.28;
let distance = 10.5;
let firstPerson = false;
const viewToggle = document.querySelector('.view-toggle');

function updateCamera() {
  if (firstPerson) {
    camera.position.set(player.position.x, player.position.y + 1.58, player.position.z);
    const direction = new THREE.Vector3(
      -Math.sin(yaw) * Math.cos(pitch),
      -Math.sin(pitch),
      -Math.cos(yaw) * Math.cos(pitch)
    );
    camera.lookAt(camera.position.clone().add(direction));
  } else {
    const horizontal = Math.cos(pitch) * distance;
    camera.position.set(
      target.x + Math.sin(yaw) * horizontal,
      target.y + Math.sin(pitch) * distance,
      target.z + Math.cos(yaw) * horizontal
    );
    camera.lookAt(target);
  }
}

viewToggle.addEventListener('click', () => {
  firstPerson = !firstPerson;
  player.visible = !firstPerson;
  viewToggle.textContent = firstPerson ? 'Third person' : 'First person';
  document.querySelector('.map-crosshair').classList.toggle('is-visible', firstPerson);
  updateCamera();
});
updateCamera();

// Minecraft-style world creation: the seed is the world's reproducible generation key.
const worldMenu = document.querySelector('.world-creation');
const seedInput = document.querySelector('#world-seed');
const nameInput = document.querySelector('#world-name');
const createWorldButton = document.querySelector('.create-world');
const newWorldButton = document.querySelector('.new-world-toggle');
function randomWorldSeed() { return Math.floor(Math.random() * 2147483647) + 1; }
document.querySelector('.random-seed')?.addEventListener('click', () => {
  if (seedInput) seedInput.value = String(randomWorldSeed());
});
function createSelectedWorld() {
  const parsedSeed = Number.parseInt(seedInput?.value ?? '', 10);
  const selectedSeed = Number.isFinite(parsedSeed) ? (parsedSeed >>> 0) : randomWorldSeed();
  const selectedName = nameInput?.value || 'New World';
  if (seedInput) seedInput.value = String(selectedSeed);
  worldMenu?.classList.remove('is-open');
  loadVoxelWorld(selectedSeed, selectedName);
}
createWorldButton?.addEventListener('click', createSelectedWorld);
newWorldButton?.addEventListener('click', () => {
  if (seedInput) seedInput.value = String(randomWorldSeed());
  if (nameInput) nameInput.value = 'New World';
  worldMenu?.classList.add('is-open');
});

const pointers = new Map();
let lastPinch = 0;

renderer.domElement.addEventListener('pointerdown', (event) => {
  renderer.domElement.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  if (pointers.size === 2) {
    const pts = [...pointers.values()];
    lastPinch = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
  }
});

renderer.domElement.addEventListener('pointermove', (event) => {
  if (!pointers.has(event.pointerId)) return;
  const previous = pointers.get(event.pointerId);
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });

  if (pointers.size >= 2) {
    const pts = [...pointers.values()];
    const pinch = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    if (lastPinch > 0) distance = THREE.MathUtils.clamp(distance * (lastPinch / pinch), 6, 70);
    lastPinch = pinch;
  } else {
    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
    yaw -= dx * 0.006;
    pitch = THREE.MathUtils.clamp(pitch + dy * 0.004, firstPerson ? -1.15 : 0.08, firstPerson ? 1.15 : 0.85);
  }
  updateCamera();
});

function releasePointer(event) {
  pointers.delete(event.pointerId);
  if (pointers.size < 2) lastPinch = 0;
}
renderer.domElement.addEventListener('pointerup', releasePointer);
renderer.domElement.addEventListener('pointercancel', releasePointer);

function resize() {
  const width = app.clientWidth;
  const height = app.clientHeight;
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  renderer.setSize(width, height, false);
}
window.addEventListener('resize', resize);
resize();

let previousFrame = 0;
let gaitPhase = 0;
let gaitBlend = 0;
let bodyBob = 0;
function animate(time = 0) {
  requestAnimationFrame(animate);
  const delta = Math.min((time - previousFrame) / 1000 || 0, 0.05);
  previousFrame = time;
  const moveLength = mapReady ? Math.hypot(moveInput.x, moveInput.y) : 0;
  const moving = moveLength > 0.08;
  const moveAmount = moving ? Math.min(1, moveLength) : 0;
  // Advance the gait by distance travelled, not wall-clock time, so the feet
  // don't skate when the joystick is only slightly pushed.
  gaitPhase += delta * (moving ? 7.2 + moveAmount * 2.0 : 0);
  const blendTarget = moving ? moveAmount : 0;
  gaitBlend = THREE.MathUtils.damp(gaitBlend, blendTarget, 10, delta);
  const stride = Math.sin(gaitPhase);
  const oppositeStride = Math.sin(gaitPhase + Math.PI);
  const doubleStep = Math.abs(Math.cos(gaitPhase * 2));
  const idleBreath = Math.sin(time * 0.0018) * 0.004;
  bodyBob = THREE.MathUtils.damp(bodyBob, moving ? doubleStep * 0.035 * gaitBlend : 0, 12, delta);

  // Opposing arm/leg swing, softer at low speed, with a small natural arm lag.
  legPivots.forEach((limb, index) => {
    const phase = index === 0 ? stride : oppositeStride;
    limb.rotation.x = phase * 0.48 * gaitBlend;
    limb.rotation.z = (index === 0 ? -1 : 1) * 0.012 * gaitBlend;
  });
  armPivots.forEach((limb, index) => {
    const phase = index === 0 ? oppositeStride : stride;
    limb.rotation.x = phase * 0.34 * gaitBlend - 0.035;
    limb.rotation.z = (index === 0 ? -1 : 1) * (0.025 + gaitBlend * 0.025);
  });
  elbowPivots.forEach((limb, index) => {
    const phase = index === 0 ? stride : oppositeStride;
    limb.rotation.x = -0.12 + Math.max(0, phase) * 0.22 * gaitBlend;
  });
  kneePivots.forEach((limb, index) => {
    const phase = index === 0 ? stride : oppositeStride;
    limb.rotation.x = Math.max(0, phase) * 0.42 * gaitBlend;
  });
  head.rotation.x = -0.025 + Math.sin(gaitPhase * 2) * 0.012 * gaitBlend;
  head.rotation.z = Math.sin(gaitPhase) * 0.018 * gaitBlend;

  let desiredFacing = player.rotation.y;
  if (moving) {
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const moveX = rightX * moveInput.x + forwardX * -moveInput.y;
    const moveZ = rightZ * moveInput.x + forwardZ * -moveInput.y;
    const magnitude = Math.hypot(moveX, moveZ) || 1;
    const speed = 4.4 * Math.min(1, moveLength);
    const nextX = player.position.x + (moveX / magnitude) * speed * delta;
    const nextZ = player.position.z + (moveZ / magnitude) * speed * delta;
    const currentGround=voxelTerrainHeight(player.position.x,player.position.z);
    const nextGround=voxelTerrainHeight(nextX,nextZ);
    if(Math.abs(nextGround-currentGround)<0.72) {
      player.position.x=nextX;
      player.position.z=nextZ;
      player.position.y=nextGround;
    }
    desiredFacing = Math.atan2(moveX, moveZ);
  }
  // Smooth turns instead of snapping the whole character to a new heading.
  const turnDelta = Math.atan2(Math.sin(desiredFacing - player.rotation.y), Math.cos(desiredFacing - player.rotation.y));
  player.rotation.y += turnDelta * (1 - Math.exp(-12 * delta));

  updateVoxelChunks();
  if (mapReady) {
    player.position.y = voxelTerrainHeight(player.position.x,player.position.z) + bodyBob + idleBreath;
    target.set(player.position.x, player.position.y + 1.35, player.position.z);
    updateCamera();
  }
  renderer.render(scene, camera);
}
animate();
