import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import './style.css';

let worldSeed = 20261220;
let worldNoiseOffsetX = 0;
let worldNoiseOffsetZ = 0;
let activeWorldName = 'New World';
let worldRoot = null;

const app = document.querySelector('#app');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9bbbd4);
scene.fog = new THREE.Fog(0x9bbbd4, 170, 360);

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
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.domElement.className = 'map-canvas';
renderer.domElement.setAttribute('aria-label', 'Interactive Minecraft-style voxel world');
app.prepend(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xe8f5ff, 0x76634b, 1.65));
const sun = new THREE.DirectionalLight(0xfff3dc, 2.6);
sun.position.set(-45, 80, 35);
sun.castShadow = false;
sun.shadow.mapSize.set(512, 512);
sun.shadow.camera.left = -140;
sun.shadow.camera.right = 140;
sun.shadow.camera.top = 140;
sun.shadow.camera.bottom = -140;
sun.shadow.bias = -0.00025;
scene.add(sun);

// Original VoxelCraft Plains biome: generated locally at runtime, with no external map dependency.
const mapObstacles = [];
let player = null;
const terrainMeshes = [];
let terrainBounds = null;
let mapReady = false;
const terrainRaycaster = new THREE.Raycaster();
const terrainDown = new THREE.Vector3(0, -1, 0);

function plainsHeight(x, z) {
  const sx = x + worldNoiseOffsetX;
  const sz = z + worldNoiseOffsetZ;
  const broad = Math.sin(sx * 0.010 + Math.sin(sz * 0.007) * 0.8) * 2.15
    + Math.cos(sz * 0.013 - sx * 0.006) * 1.45;
  const medium = Math.sin((sx + sz * 0.72) * 0.026) * 0.62
    + Math.cos((sx * 0.65 - sz) * 0.031) * 0.38;
  const fine = Math.sin(sx * 0.085 + Math.cos(sz * 0.071)) * 0.10
    + Math.cos(sz * 0.093 - sx * 0.052) * 0.08;
  return 1.1 + broad + medium + fine;
}

function terrainHeight(x, z) {
  if (!mapReady) return null;
  // The collision surface is the exact top face of the generated voxel column.
  return voxelTerrainHeight(Math.floor(x) + 0.5, Math.floor(z) + 0.5) + 1;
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
  // Fuller ground-cover clump: broad, curved 3D blades fan outward from
  // several nearby roots, creating an overlapping meadow silhouette.
  const positions = [], uvs = [], colors = [], indices = [];
  const bladeColors = [0x647d3c, 0x78904a, 0x526c35, 0x82964b,
    0x5c7838, 0x718844, 0x8b9950, 0x58743a, 0x6d8540];
  for (let blade = 0; blade < 8; blade++) {
    const angle = blade * 2.399963 + Math.sin(blade * 4.17) * 0.24;
    const dx = Math.cos(angle), dz = Math.sin(angle);
    const px = -dz, pz = dx;
    const base = positions.length / 3;
    const rootRadius = 0.025 + (blade % 3) * 0.022;
    const rootX = dx * rootRadius, rootZ = dz * rootRadius;
    const height = 0.17 + ((blade * 7) % 5) * 0.027;
    const width = 0.043 + (blade % 3) * 0.009;
    const bendDirection = 0.075 + (blade % 3) * 0.025;
    const bladeColor = new THREE.Color(bladeColors[blade]);
    for (let segment = 0; segment <= 2; segment++) {
      const t = segment / 2;
      const bend = t * t * bendDirection;
      const sideSway = Math.sin(t * Math.PI) * ((blade % 2) ? 0.026 : -0.022);
      const centerX = rootX + dx * bend + px * sideSway;
      const centerZ = rootZ + dz * bend + pz * sideSway;
      const half = width * Math.pow(1 - t, 0.78) + 0.001;
      const shade = 0.72 + t * 0.30 + (blade % 2) * 0.025;
      positions.push(centerX - px * half, height * t, centerZ - pz * half);
      positions.push(centerX + px * half, height * t, centerZ + pz * half);
      uvs.push(0, t, 1, t);
      colors.push(bladeColor.r * shade, bladeColor.g * shade, bladeColor.b * shade);
      colors.push(bladeColor.r * shade, bladeColor.g * shade, bladeColor.b * shade);
      if (segment < 2) {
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

function createMountainRockTextures(seed) {
  // Layered, weathered stone: broad mineral mottling, fractured rock plates,
  // fine grains and branching fissures. Generated locally for offline/mobile play.
  const size = 512;
  const random = seededRandom(seed);
  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = colorCanvas.height = size;
  const ctx = colorCanvas.getContext('2d', { alpha: false });
  const palette = ['#77766f', '#85847b', '#969184', '#696d69', '#777d78',
    '#a29b8d', '#625f59', '#8b8172', '#72716b', '#aaa18f'];
  ctx.fillStyle = '#817e75';
  ctx.fillRect(0, 0, size, size);

  // Broad, overlapping mineral/weathering clouds.
  for (let i = 0; i < 420; i++) {
    const x = random() * size, y = random() * size;
    const radius = 8 + random() * 58;
    const tone = palette[Math.floor(random() * palette.length)];
    const gradient = ctx.createRadialGradient(x, y, 1, x, y, radius);
    gradient.addColorStop(0, tone);
    gradient.addColorStop(1, 'rgba(90,88,80,0)');
    ctx.globalAlpha = 0.12 + random() * 0.22;
    ctx.fillStyle = gradient;
    ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
  }

  // Angular, overlapping rock plates with subtle lighter and darker facets.
  for (let i = 0; i < 780; i++) {
    const x = random() * size, y = random() * size;
    const rx = 5 + random() * 34, ry = 3 + random() * 20;
    const sides = 5 + Math.floor(random() * 4);
    const angle = random() * Math.PI * 2;
    ctx.beginPath();
    for (let p = 0; p < sides; p++) {
      const a = angle + p / sides * Math.PI * 2;
      const wobble = 0.68 + random() * 0.58;
      const px = x + Math.cos(a) * rx * wobble;
      const py = y + Math.sin(a) * ry * wobble;
      if (p === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.globalAlpha = 0.13 + random() * 0.2;
    ctx.fillStyle = palette[Math.floor(random() * palette.length)];
    ctx.fill();
    ctx.globalAlpha = 0.08 + random() * 0.1;
    ctx.strokeStyle = random() > 0.5 ? '#d0c7b5' : '#383a37';
    ctx.lineWidth = 0.5 + random() * 1.4;
    ctx.stroke();
  }

  // Irregular sediment seams and weathered vertical mineral streaks.
  for (let band = 0; band < 34; band++) {
    let y = random() * size;
    ctx.globalAlpha = 0.045 + random() * 0.09;
    ctx.strokeStyle = random() > 0.48 ? '#d4cbb9' : '#343633';
    ctx.lineWidth = 1 + random() * 4;
    ctx.beginPath();
    ctx.moveTo(0, y);
    for (let x = 0; x <= size; x += 16) {
      y += (random() - 0.5) * 5;
      ctx.lineTo(x, y + Math.sin(x * 0.018 + band) * 3);
    }
    ctx.stroke();
  }
  for (let i = 0; i < 95; i++) {
    const x = random() * size, y = random() * size;
    const length = 12 + random() * 90;
    ctx.globalAlpha = 0.035 + random() * 0.07;
    ctx.strokeStyle = random() > 0.5 ? '#d4c9b5' : '#343633';
    ctx.lineWidth = 1 + random() * 5;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.bezierCurveTo(x + (random() - 0.5) * 18, y + length * 0.3,
      x + (random() - 0.5) * 22, y + length * 0.7,
      x + (random() - 0.5) * 14, y + length);
    ctx.stroke();
  }

  // Fine mineral grains, pores and tiny inclusions.
  for (let i = 0; i < 18000; i++) {
    const x = random() * size, y = random() * size;
    ctx.globalAlpha = 0.08 + random() * 0.22;
    ctx.fillStyle = random() > 0.52 ? '#d7cfbd' : '#343936';
    const w = 0.35 + random() * 1.35;
    ctx.fillRect(x, y, w, w * (0.5 + random() * 1.8));
  }
  ctx.globalAlpha = 1;
  const colorTexture = new THREE.CanvasTexture(colorCanvas);
  colorTexture.colorSpace = THREE.SRGBColorSpace;
  colorTexture.wrapS = colorTexture.wrapT = THREE.RepeatWrapping;
  colorTexture.repeat.set(2.2, 1.8);
  colorTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  colorTexture.generateMipmaps = true;

  // Height detail combines coarse fractured plates with fine pitting.
  const bumpCanvas = document.createElement('canvas');
  bumpCanvas.width = bumpCanvas.height = size;
  const bumpCtx = bumpCanvas.getContext('2d', { alpha: false });
  bumpCtx.fillStyle = '#808080';
  bumpCtx.fillRect(0, 0, size, size);
  for (let i = 0; i < 1050; i++) {
    const x = random() * size, y = random() * size;
    const radius = 2 + random() * 24;
    const shade = Math.floor(105 + random() * 65);
    bumpCtx.globalAlpha = 0.18 + random() * 0.34;
    bumpCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    bumpCtx.beginPath();
    bumpCtx.ellipse(x, y, radius, radius * (0.35 + random() * 0.65),
      random() * Math.PI, 0, Math.PI * 2);
    bumpCtx.fill();
  }
  for (let i = 0; i < 12500; i++) {
    const x = random() * size, y = random() * size;
    const shade = Math.floor(75 + random() * 120);
    bumpCtx.globalAlpha = 0.3;
    bumpCtx.fillStyle = `rgb(${shade},${shade},${shade})`;
    const w = 0.5 + random() * 2;
    bumpCtx.fillRect(x, y, w, w * (0.5 + random() * 1.5));
  }
  bumpCtx.globalAlpha = 1;
  const bumpTexture = new THREE.CanvasTexture(bumpCanvas);
  bumpTexture.wrapS = bumpTexture.wrapT = THREE.RepeatWrapping;
  bumpTexture.repeat.copy(colorTexture.repeat);
  bumpTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return { colorTexture, bumpTexture };
}

function addCornerMountains(world) {
  const placement = seededRandom(worldSeed ^ 0x5f3759df);
  const mountainSpecs = [
    { x: -72 - placement() * 18, z: -72 - placement() * 18, radius: 39 + placement() * 10, height: 38 + placement() * 16, seed: (worldSeed ^ 811) >>> 0 },
    { x: 72 + placement() * 18, z: 72 + placement() * 18, radius: 37 + placement() * 10, height: 34 + placement() * 15, seed: (worldSeed ^ 1927) >>> 0 }
  ];
  for (const spec of mountainSpecs) {
    // The terrain mesh is generated directly from plainsHeight(), so sampling
    // that same deterministic function avoids thousands of expensive raycasts
    // against the 51,200-triangle ground mesh during mobile map startup.
    const centerGroundY = plainsHeight(spec.x, spec.z);
    if (!Number.isFinite(centerGroundY)) throw new Error('Mountain base could not sample the walkable ground');
    const random = seededRandom(spec.seed ^ worldSeed);
    const rings = 18;
    const segments = 48;
    const positions = [];
    const uvs = [];
    const colors = [];
    const indices = [];
    const color = new THREE.Color();
    const angular = Array.from({ length: segments }, () => 0.82 + random() * 0.36);
    const phase = random() * Math.PI * 2;
    for (let ring = 0; ring <= rings; ring++) {
      const t = ring / rings;
      const radiusFactor = t;
      for (let segment = 0; segment <= segments; segment++) {
        const angle = (segment / segments) * Math.PI * 2;
        const aIndex = segment % segments;
        const ridge = angular[aIndex];
        const irregularRadius = spec.radius * radiusFactor * (1 + 0.045 * Math.sin(angle * 7 + phase) + 0.025 * Math.cos(angle * 11));
        const x = Math.cos(angle) * irregularRadius;
        const z = Math.sin(angle) * irregularRadius;
        // Ground vertices use this exact height function; matching it keeps
        // the mountain skirt seated on the terrain without costly raycasts.
        const worldX = spec.x + x;
        const worldZ = spec.z + z;
        const terrainOffset = plainsHeight(worldX, worldZ) - centerGroundY;
        const broadPeak = Math.pow(Math.max(0, 1 - t), 1.18) * spec.height;
        const rockyVariation = (Math.sin(angle * 5 + phase) * 2.4
          + Math.cos(angle * 9 - phase) * 1.15) * Math.sin(Math.PI * t) * Math.pow(1 - t, 0.35);
        const cliffSteps = Math.sin(t * 31 + angle * 3) * 0.75 * Math.sin(Math.PI * t);
        const y = terrainOffset + broadPeak * (0.9 + 0.1 * ridge) + rockyVariation + cliffSteps;
        positions.push(x, y, z);
        uvs.push(segment / segments, ring / rings);
        const shade = THREE.MathUtils.clamp(0.72 + (y / spec.height) * 0.22
          + Math.sin(angle * 6 + t * 22) * 0.045, 0.56, 1.0);
        color.setRGB(0.84 * shade, 0.85 * shade, 0.82 * shade);
        colors.push(color.r, color.g, color.b);
        if (ring < rings && segment < segments) {
          const a = ring * (segments + 1) + segment;
          const b = a + segments + 1;
          indices.push(a, b, a + 1, a + 1, b, b + 1);
        }
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    geometry.computeVertexNormals();
    const rockTextures = createMountainRockTextures(spec.seed + 44);
    const rock = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({
      map: rockTextures.colorTexture,
      bumpMap: rockTextures.bumpTexture,
      bumpScale: 0.24,
      color: 0xffffff,
      vertexColors: true,
      roughness: 1,
      metalness: 0,
      flatShading: true,
      side: THREE.DoubleSide
    }));
    rock.name = '3D corner mountain';
    rock.position.set(spec.x, centerGroundY, spec.z);
    rock.castShadow = false;
    rock.receiveShadow = true;
    world.add(rock);
    // Expand the raycast bounds upward to include the mountain peaks; otherwise
    // terrain sampling would begin below the upper slopes and miss them.
    if (terrainBounds) terrainBounds.expandByObject(rock);
    // Register the mountain mesh as walkable terrain so ground-height raycasts
    // follow its real slopes instead of treating the whole peak as a blocked circle.
    terrainMeshes.push(rock);
  }
}
function addGrassGroundCover(world, random) {
  // Dense but single-draw-call grass. Multi-scale clustering creates irregular
  // meadows and small open patches instead of a uniform grid or even scatter.
  const count = 9200;
  const geometry = createGrassTuftGeometry();
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 1,
    metalness: 0,
    side: THREE.DoubleSide
  });
  const grass = new THREE.InstancedMesh(geometry, material, count);
  grass.name = 'Mobile optimized 3D grass ground cover';
  const dummy = new THREE.Object3D();
  const palette = [0x647d3b, 0x718844, 0x80934b, 0x526d34, 0x8b9a52,
    0x5a7438, 0x74864a, 0x465f30, 0x96a45a];
  let placed = 0;
  let attempts = 0;
  while (placed < count && attempts < count * 5) {
    attempts++;
    const x = (random() - 0.5) * (WORLD_SIZE - 14);
    const z = (random() - 0.5) * (WORLD_SIZE - 14);
    // Overlapping low-frequency fields make loose clumps, not obvious circles.
    const broad = Math.sin(x * 0.047 + Math.sin(z * 0.031) * 1.7)
      * Math.cos(z * 0.052 - Math.sin(x * 0.026) * 1.4);
    const fine = Math.sin(x * 0.19 + z * 0.13) * Math.cos(z * 0.17 - x * 0.11);
    const density = 0.48 + broad * 0.22 + fine * 0.09;
    if (random() > density) continue;
    const heightScale = 0.72 + random() * 0.78;
    const widthScale = 0.72 + random() * 0.9;
    dummy.position.set(x, plainsHeight(x, z) + 0.018, z);
    dummy.scale.set(widthScale, heightScale, widthScale);
    dummy.rotation.set((random() - 0.5) * 0.12, random() * Math.PI * 2, (random() - 0.5) * 0.12);
    dummy.updateMatrix();
    grass.setMatrixAt(placed, dummy.matrix);
    const tint = new THREE.Color(palette[Math.floor(random() * palette.length)]);
    tint.multiplyScalar(0.86 + random() * 0.25);
    grass.setColorAt(placed, tint);
    placed++;
  }
  grass.count = placed;
  grass.instanceMatrix.needsUpdate = true;
  if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
  grass.frustumCulled = true;
  world.add(grass);
}

function voxelTerrainHeight(x, z) {
  // Superflat world: every terrain column uses the same fixed block height.
  // Keeping this deterministic height function preserves chunk streaming,
  // collision sampling, and seeded world creation without hills or mountains.
  return 2;
}

const VOXEL_CHUNK_SIZE = 16;
const VOXEL_RENDER_RADIUS = 2;
const VOXEL_KEEP_RADIUS = 3;
const voxelChunks = new Map();
const voxelChunkQueue = [];
let lastChunkCenterKey = '';
let voxelGroundTextureSeed = worldSeed;
let voxelGroundTextures = createPlainsGroundTextures(worldSeed ^ 0x6d2b79f5);
const voxelTerrainMaterial = new THREE.MeshStandardMaterial({
  map: voxelGroundTextures.colorTexture,
  normalMap: voxelGroundTextures.normalTexture,
  normalScale: new THREE.Vector2(0.68, 0.68),
  roughnessMap: voxelGroundTextures.roughnessTexture,
  roughness: 1,
  vertexColors: true,
  metalness: 0,
  flatShading: false,
  side: THREE.DoubleSide
});
function updateVoxelGroundTextures(seed) {
  if (seed === voxelGroundTextureSeed) return;
  const next = createPlainsGroundTextures((seed ^ 0x6d2b79f5) >>> 0);
  const previous = voxelGroundTextures;
  voxelGroundTextures = next;
  voxelGroundTextureSeed = seed;
  voxelTerrainMaterial.map = next.colorTexture;
  voxelTerrainMaterial.normalMap = next.normalTexture;
  voxelTerrainMaterial.roughnessMap = next.roughnessTexture;
  voxelTerrainMaterial.needsUpdate = true;
  for (const texture of Object.values(previous)) texture.dispose();
}
// Meadow grass asset: CC0 GLB, 288 triangles, loaded once and instanced per chunk.
const MEADOW_GRASS_MODEL_URL = 'https://cdn.3dassets.dev/assets/28386/v1/model.glb';
const fallbackGrassGeometry = createGrassTuftGeometry();
const fallbackGrassMaterial = new THREE.MeshStandardMaterial({
  color: 0xffffff, vertexColors: true, roughness: 0.96, metalness: 0,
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
  const useModel = !!meadowGrassGeometry && !!meadowGrassMaterial;
  const geometry = useModel ? meadowGrassGeometry : fallbackGrassGeometry;
  const material = useModel ? meadowGrassMaterial : fallbackGrassMaterial;
  // Seeded blue-noise-like placement removes the old visible 14x14 rows.
  // Mild broad density fields form irregular meadow patches without empty chunk seams.
  const grassCount = 224;
  const grass = new THREE.InstancedMesh(geometry, material, grassCount);
  grass.name = (useModel ? 'CC0 meadow grass model · ' : 'Fallback 3D grass · ')
    + voxelChunkKey(chunk.cx, chunk.cz);
  grass.frustumCulled = true;
  grass.castShadow = false;
  grass.receiveShadow = false;
  const random = voxelChunkRandom(chunk.cx + 104729, chunk.cz - 130363);
  const dummy = new THREE.Object3D();
  const cellSize = 0.42;
  const grid = new Map();
  const accepted = [];
  const minDistanceSq = 0.19;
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
    const patchDensity = 0.78 + broad * 0.13 + fine * 0.06;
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
      const scale = useModel ? 1.65 + random() * 0.88 : 1.0;
      const heightScale = useModel ? 0.68 + random() * 0.66 : 1.0;
      dummy.position.set(gx, 3.006, gz);
      dummy.scale.set(scale, scale * heightScale, scale);
      dummy.rotation.set((random() - 0.5) * 0.16,
        random() * Math.PI * 2, (random() - 0.5) * 0.16);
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
const voxelBlockGeometry = new THREE.BoxGeometry(1,1,1);
const voxelTrunkMaterial = new THREE.MeshStandardMaterial({color:0x76502e,roughness:1,flatShading:true});
const voxelLeafMaterial = new THREE.MeshStandardMaterial({color:0x477b38,roughness:1,flatShading:true});
const voxelStoneMaterial = new THREE.MeshStandardMaterial({color:0x85877f,roughness:1,flatShading:true});

function voxelChunkKey(cx, cz) { return cx + ',' + cz; }
function voxelChunkRandom(cx, cz) {
  const mixed = (worldSeed ^ Math.imul(cx, 73856093) ^ Math.imul(cz, 19349663)) >>> 0;
  return seededRandom(mixed);
}

function buildVoxelChunk(cx, cz) {
  const key = voxelChunkKey(cx, cz);
  if (voxelChunks.has(key) || !worldRoot) return;
  const size = VOXEL_CHUNK_SIZE;
  const x0 = cx * size, z0 = cz * size;
  // The active world is superflat, so one quad is the complete chunk surface.
  // Avoid generating 256 identical block-top quads for every 16×16 chunk.
  const top = voxelTerrainHeight(x0 + 0.5, z0 + 0.5) + 1;
  const pos = [x0,top,z0, x0,top,z0+size, x0+size,top,z0+size, x0+size,top,z0];
  const col = [1,1,1, 1,1,1, 1,1,1, 1,1,1];
  const uv = [x0/12,z0/12, x0/12,(z0+size)/12,
    (x0+size)/12,(z0+size)/12, (x0+size)/12,z0/12];
  const idx = [0,1,2, 0,2,3];
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geometry.setIndex(idx);
  geometry.computeVertexNormals();
  const mesh = new THREE.Mesh(geometry, voxelTerrainMaterial);
  mesh.name = 'Voxel terrain chunk ' + key;
  worldRoot.add(mesh);
  terrainMeshes.push(mesh);

  const chunk = {cx, cz, meshes:[mesh], grass:null};
  voxelChunks.set(key, chunk);
  addMeadowGrassToChunk(chunk);
  terrainBounds = terrainBounds || new THREE.Box3();
  terrainBounds.expandByObject(mesh);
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
      // Terrain geometry is unique to this chunk; block geometry/materials are shared.
      chunk.meshes[0].geometry.dispose();
      const terrainIndex=terrainMeshes.indexOf(chunk.meshes[0]);
      if(terrainIndex>=0) terrainMeshes.splice(terrainIndex,1);
      for(let i=mapObstacles.length-1;i>=0;i--) if(mapObstacles[i].key===key) mapObstacles.splice(i,1);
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
  // Regenerate deterministic ground PBR maps from the selected world seed.
  updateVoxelGroundTextures(worldSeed);
  if(worldRoot) {
    scene.remove(worldRoot);
    for(const chunk of voxelChunks.values()) chunk.meshes[0].geometry.dispose();
  }
  worldRoot=new THREE.Group();
  worldRoot.name='Infinite seeded Minecraft-style voxel world · '+activeWorldName;
  scene.add(worldRoot);
  voxelChunks.clear();
  voxelChunkQueue.length=0;
  lastChunkCenterKey='';
  terrainMeshes.length=0;
  mapObstacles.length=0;
  terrainBounds=null;
  mapReady=false;
  player.visible=false;
  player.position.set(0.5,voxelTerrainHeight(0.5,0.5),0.5);
  target.set(player.position.x,player.position.y+1.35,player.position.z);
  const title=document.querySelector('.world-title');
  if(title) title.textContent=activeWorldName;
  if(status) status.textContent='Generating spawn chunks…';
  updateVoxelChunks(true);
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
const skinMat = new THREE.MeshStandardMaterial({ color: 0xb98260, roughness: 0.78 });
const skinLightMat = new THREE.MeshStandardMaterial({ color: 0xc99572, roughness: 0.8 });
const skinShadowMat = new THREE.MeshStandardMaterial({ color: 0x966448, roughness: 0.9 });
const hairMat = new THREE.MeshStandardMaterial({ color: 0x211c19, roughness: 0.92 });
const hairLightMat = new THREE.MeshStandardMaterial({ color: 0x332820, roughness: 0.9 });
const jacketMat = cloth('#3d5141', 4102);
const jacketPanelMat = cloth('#52634e', 4103);
const shirtMat = cloth('#77796b', 4104);
const pantsMat = cloth('#343b3b', 4105);
const darkClothMat = cloth('#252d2a', 4106);
const bootMat = new THREE.MeshStandardMaterial({ color: 0x302a24, roughness: 0.92 });
const soleMat = new THREE.MeshStandardMaterial({ color: 0x171918, roughness: 1 });
const leatherMat = new THREE.MeshStandardMaterial({ color: 0x55402d, roughness: 0.84 });
const metalMat = new THREE.MeshStandardMaterial({ color: 0x777b73, roughness: 0.38, metalness: 0.62 });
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

function canOccupyMapPosition(x, z) {
  const playerRadius = 0.38;
  return mapObstacles.every(obstacle => {
    const dx = x - obstacle.x;
    const dz = z - obstacle.z;
    const minimum = playerRadius + obstacle.radius;
    return dx * dx + dz * dz >= minimum * minimum;
  });
}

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
let lastX = 0;
let lastY = 0;
let lastPinch = 0;

renderer.domElement.addEventListener('pointerdown', (event) => {
  renderer.domElement.setPointerCapture(event.pointerId);
  pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
  lastX = event.clientX;
  lastY = event.clientY;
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
    if (canOccupyMapPosition(nextX, player.position.z)) player.position.x = nextX;
    if (canOccupyMapPosition(player.position.x, nextZ)) player.position.z = nextZ;
    desiredFacing = Math.atan2(moveX, moveZ);
  }
  // Smooth turns instead of snapping the whole character to a new heading.
  const turnDelta = Math.atan2(Math.sin(desiredFacing - player.rotation.y), Math.cos(desiredFacing - player.rotation.y));
  player.rotation.y += turnDelta * (1 - Math.exp(-12 * delta));

  if (mapReady) {
    updateVoxelChunks();
    const groundY = terrainHeight(player.position.x, player.position.z);
    if (Number.isFinite(groundY)) {
      // Tiny gait bounce and idle breathing are layered over terrain-following feet.
      player.position.y = groundY - 0.025 + bodyBob + idleBreath;
    }
    target.set(player.position.x, player.position.y + 1.35, player.position.z);
    updateCamera();
  }
  renderer.render(scene, camera);
}
animate();
