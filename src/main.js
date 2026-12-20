import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import './style.css';

const WORLD_SIZE = 260;
const WORLD_HALF_SIZE = WORLD_SIZE / 2;
const WORLD_PROP_LIMIT = WORLD_HALF_SIZE - 10;

const app = document.querySelector('#app');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb9d8ed);
scene.fog = new THREE.Fog(0xb9d8ed, 380, 720);

const camera = new THREE.PerspectiveCamera(55, 1, 0.1, 800);
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'low-power' });
// Cap internal resolution to avoid excessive fill-rate and memory use on phones.
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.25));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = false;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.domElement.className = 'map-canvas';
renderer.domElement.setAttribute('aria-label', 'Interactive 260 by 260 meter realistic plains biome');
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
  // Broad, shallow landforms with overlapping natural scales.
  const broad = Math.sin(x * 0.010 + Math.sin(z * 0.007) * 0.8) * 2.15
    + Math.cos(z * 0.013 - x * 0.006) * 1.45;
  const medium = Math.sin((x + z * 0.72) * 0.026) * 0.62
    + Math.cos((x * 0.65 - z) * 0.031) * 0.38;
  const fine = Math.sin(x * 0.085 + Math.cos(z * 0.071)) * 0.10
    + Math.cos(z * 0.093 - x * 0.052) * 0.08;
  return 1.1 + broad + medium + fine;
}

function terrainHeight(x, z) {
  if (!mapReady || terrainMeshes.length === 0 || !terrainBounds) return null;
  terrainRaycaster.set(new THREE.Vector3(x, terrainBounds.max.y + 30, z), terrainDown);
  terrainRaycaster.near = 0;
  terrainRaycaster.far = terrainBounds.max.y - terrainBounds.min.y + 60;
  const hits = terrainRaycaster.intersectObjects(terrainMeshes, false);
  return hits.length && Number.isFinite(hits[0].point.y) ? hits[0].point.y : null;
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function createPlainsGroundTexture() {
  // Mobile-sized continuous natural grass turf; no exposed brown dirt between 3D blades.
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { alpha: false });
  const random = seededRandom(731942);
  ctx.fillStyle = '#526b3d';
  ctx.fillRect(0, 0, size, size);
  const grassTones = ['#607b45', '#49643a', '#71864c', '#3f5b35', '#829052', '#566f3d', '#687d43'];
  // Overlapping fine flecks create a continuous turf surface rather than soil patches.
  for (let i = 0; i < 6500; i++) {
    const x = random() * size, y = random() * size;
    const radius = 1 + random() * 11;
    ctx.globalAlpha = 0.12 + random() * 0.30;
    ctx.fillStyle = grassTones[Math.floor(random() * grassTones.length)];
    ctx.beginPath();
    ctx.ellipse(x, y, radius * (0.35 + random() * 0.8), radius * (0.12 + random() * 0.35), random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  for (let i = 0; i < 22500; i++) {
    const x = random() * size, y = random() * size;
    ctx.globalAlpha = 0.10 + random() * 0.22;
    ctx.fillStyle = random() < 0.55 ? '#a0a36a' : '#293f2b';
    const r = 0.35 + random() * 1.2;
    ctx.fillRect(x, y, r, r * (1.2 + random() * 2.0));
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(52, 52);
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  return texture;
}

function createMossPbrMaps() {
  // Multi-scale, tileable noise produces irregular colonies rather than a repeating green carpet.
  const size = 256;
  const canvases = Array.from({ length: 5 }, () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = size;
    return canvas;
  });
  const [colorCanvas, normalCanvas, roughCanvas, alphaCanvas, heightCanvas] = canvases;
  const contexts = canvases.map(canvas => canvas.getContext('2d'));
  const images = contexts.map(ctx => ctx.createImageData(size, size));
  const heights = new Float32Array(size * size);
  const fract = v => v - Math.floor(v);
  const hash = (x, y, seed) => fract(Math.sin((x + seed * 17.1) * 127.1 + (y - seed * 9.2) * 311.7) * 43758.5453);
  const valueNoise = (x, y, cells, seed) => {
    const gx = x / size * cells, gy = y / size * cells;
    const ix = Math.floor(gx), iy = Math.floor(gy);
    const fx = gx - ix, fy = gy - iy;
    const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
    // Non-periodic lattice noise: the ground texture must not repeat in square tiles.
    const a = hash(ix, iy, seed), b = hash(ix + 1, iy, seed);
    const c = hash(ix, iy + 1, seed), d = hash(ix + 1, iy + 1, seed);
    const ab = a + (b - a) * sx, cd = c + (d - c) * sx;
    return ab + (cd - ab) * sy;
  };
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x, p = i * 4;
      const macro = valueNoise(x, y, 5, 1);
      const meso = valueNoise(x, y, 17, 2);
      const fine = valueNoise(x, y, 63, 3);
      const grain = hash(x, y, 4);
      const colony = macro * 0.58 + meso * 0.29 + fine * 0.13;
      // Sparse broken edges with exposed soil between colonies.
      const coverage = THREE.MathUtils.smoothstep(colony + (fine - 0.5) * 0.10, 0.53, 0.69);
      const height = (macro - 0.5) * 0.75 + (meso - 0.5) * 0.30 + (fine - 0.5) * 0.12;
      heights[i] = height;
      const variation = (fine - 0.5) * 13 + (grain - 0.5) * 5;
      // Grass-matched meadow greens: echo the turf base and blade palette without a yellow-olive cast.
      images[0].data[p] = THREE.MathUtils.clamp(82 + height * 15 + variation, 0, 255);
      images[0].data[p + 1] = THREE.MathUtils.clamp(107 + height * 25 + variation * 1.15, 0, 255);
      images[0].data[p + 2] = THREE.MathUtils.clamp(61 + height * 14 + variation * 0.85, 0, 255);
      images[0].data[p + 3] = 255;
      const alpha = THREE.MathUtils.clamp((coverage - 0.10) * 1.45, 0, 1);
      images[3].data[p] = images[3].data[p + 1] = images[3].data[p + 2] = alpha * 255;
      images[3].data[p + 3] = 255;
      // Dry, matte vegetation response; slightly rougher and more varied like the grass blades.\n      const rough = 224 + (grain - 0.5) * 24 + (fine - 0.5) * 10;
      images[2].data[p] = images[2].data[p + 1] = images[2].data[p + 2] = rough;
      images[2].data[p + 3] = 255;
      // Grayscale height map adds fine raised/recessed moss structure through bump mapping.
      // Fine, soft turf relief rather than chunky, rocky moss bumps.\n      const microHeight = THREE.MathUtils.clamp(128 + height * 78 + (fine - 0.5) * 34 + (grain - 0.5) * 14, 0, 255);
      images[4].data[p] = images[4].data[p + 1] = images[4].data[p + 2] = microHeight;
      images[4].data[p + 3] = 255;
    }
  }
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const i = y * size + x, p = i * 4;
      const left = heights[y * size + Math.max(0, x - 1)];
      const right = heights[y * size + Math.min(size - 1, x + 1)];
      const up = heights[Math.max(0, y - 1) * size + x];
      const down = heights[Math.min(size - 1, y + 1) * size + x];
      const nx = (left - right) * 2.2, ny = (up - down) * 2.2;
      const length = Math.hypot(nx, ny, 1);
      images[1].data[p] = (nx / length * 0.5 + 0.5) * 255;
      images[1].data[p + 1] = (ny / length * 0.5 + 0.5) * 255;
      images[1].data[p + 2] = (1 / length * 0.5 + 0.5) * 255;
      images[1].data[p + 3] = 255;
    }
  }
  contexts.forEach((ctx, i) => ctx.putImageData(images[i], 0, 0));
  const makeTexture = (canvas, colorSpace = THREE.NoColorSpace) => {
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = colorSpace;
    // One continuous 512px field across the whole terrain; no 24x24 repeating grid.
    texture.wrapS = texture.wrapT = THREE.ClampToEdgeWrapping;
    texture.repeat.set(1, 1);
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    return texture;
  };
  return {
    color: makeTexture(colorCanvas, THREE.SRGBColorSpace),
    normal: makeTexture(normalCanvas),
    roughness: makeTexture(roughCanvas),
    alpha: makeTexture(alphaCanvas),
    height: makeTexture(heightCanvas)
  };
}

function addMossGroundCover(world, terrainGeometry, random) {
  const maps = createMossPbrMaps();

  // Use a dedicated copy of the terrain mesh and lift each vertex along its
  // surface normal. A world-Y offset causes gaps/z-fighting on sloped ground.
  const mossGeometry = terrainGeometry.clone();
  const mossPositions = mossGeometry.attributes.position;
  const mossNormals = mossGeometry.attributes.normal;
  for (let i = 0; i < mossPositions.count; i++) {
    mossPositions.setXYZ(
      i,
      mossPositions.getX(i) + mossNormals.getX(i) * 0.018,
      mossPositions.getY(i) + mossNormals.getY(i) * 0.018,
      mossPositions.getZ(i) + mossNormals.getZ(i) * 0.018
    );
  }
  mossPositions.needsUpdate = true;
  mossGeometry.computeBoundingBox();
  mossGeometry.computeBoundingSphere();

  const mossSurface = new THREE.Mesh(mossGeometry, new THREE.MeshStandardMaterial({
    map: maps.color,
    normalMap: maps.normal,
    normalScale: new THREE.Vector2(0.34, 0.34),
    roughnessMap: maps.roughness,
    bumpMap: maps.height,
    bumpScale: 0.018,
    alphaMap: maps.alpha,
    alphaTest: 0.38,
    roughness: 1,
    metalness: 0,
    side: THREE.DoubleSide,
    depthWrite: true,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  }));
  mossSurface.name = 'Terrain-conforming PBR moss ground cover';
  mossSurface.renderOrder = 1;
  world.add(mossSurface);

  // Low, irregular moss cushions are clustered in colonies instead of evenly scattered.
  const geometry = new THREE.SphereGeometry(1, 7, 5);
  const position = geometry.attributes.position;
  for (let i = 0; i < position.count; i++) {
    const n = 0.88 + random() * 0.22;
    position.setXYZ(i, position.getX(i) * n, position.getY(i) * (0.92 + random() * 0.16), position.getZ(i) * n);
  }
  geometry.computeVertexNormals();
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff, roughness: 1, metalness: 0, vertexColors: true
  });
  const count = 1450;
  const cushions = new THREE.InstancedMesh(geometry, material, count);
  cushions.name = 'Clustered low-profile 3D moss colonies';
  const dummy = new THREE.Object3D();
  const palette = [0x607b45, 0x526b3d, 0x71864c, 0x49643a, 0x829052, 0x566f3d];
  const colonies = [];
  for (let i = 0; i < 76; i++) {
    colonies.push({
      x: (random() - 0.5) * (WORLD_SIZE - 12),
      z: (random() - 0.5) * (WORLD_SIZE - 12),
      radius: 1.2 + random() * 5.8
    });
  }
  for (let i = 0; i < count; i++) {
    const colony = colonies[Math.floor(random() * colonies.length)];
    const angle = random() * Math.PI * 2;
    const radius = Math.sqrt(random()) * colony.radius;
    const x = THREE.MathUtils.clamp(colony.x + Math.cos(angle) * radius, -WORLD_PROP_LIMIT, WORLD_PROP_LIMIT);
    const z = THREE.MathUtils.clamp(colony.z + Math.sin(angle) * radius, -WORLD_PROP_LIMIT, WORLD_PROP_LIMIT);
    const scale = 0.13 + random() * 0.28;
    const cushionHeight = scale * (0.12 + random() * 0.12);
    // Keep the bottom of each cushion just above the terrain instead of buried in it.
    dummy.position.set(x, plainsHeight(x, z) + cushionHeight + 0.012, z);
    dummy.scale.set(scale * (0.8 + random() * 1.0), cushionHeight, scale * (0.75 + random() * 1.1));
    dummy.rotation.set((random() - 0.5) * 0.12, random() * Math.PI * 2, (random() - 0.5) * 0.12);
    dummy.updateMatrix();
    cushions.setMatrixAt(i, dummy.matrix);
    const tint = new THREE.Color(palette[Math.floor(random() * palette.length)]);
    tint.multiplyScalar(0.82 + random() * 0.30);
    cushions.setColorAt(i, tint);
  }
  cushions.instanceMatrix.needsUpdate = true;
  if (cushions.instanceColor) cushions.instanceColor.needsUpdate = true;
  cushions.frustumCulled = true;
  world.add(cushions);
}


function createGrassTuftGeometry() {
  // Three crossed, gently curved low-poly blades form one compact instanced tuft.
  const positions = [];
  const uvs = [];
  const indices = [];
  for (let blade = 0; blade < 3; blade++) {
    const angle = blade * Math.PI / 3;
    const dx = Math.cos(angle), dz = Math.sin(angle);
    const px = -dz, pz = dx;
    const base = positions.length / 3;
    const height = 0.22 + (blade % 2) * 0.035;
    const widths = [0.040, 0.031, 0.016, 0.001];
    for (let segment = 0; segment <= 3; segment++) {
      const t = segment / 3;
      const bend = t * t * 0.055;
      const centerX = dx * bend;
      const centerZ = dz * bend;
      const half = widths[segment];
      const y = height * t;
      positions.push(centerX - px * half, y, centerZ - pz * half);
      positions.push(centerX + px * half, y, centerZ + pz * half);
      uvs.push(0, t, 1, t);
      if (segment < 3) {
        const a = base + segment * 2;
        indices.push(a, a + 1, a + 2, a + 1, a + 3, a + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}

function addGrassGroundCover(world, random) {
  // One draw call for 4,200 tufts; deliberately low-poly and mobile-friendly.
  const count = 4200;
  const geometry = createGrassTuftGeometry();
  const material = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
    side: THREE.DoubleSide
  });
  const grass = new THREE.InstancedMesh(geometry, material, count);
  grass.name = 'Mobile optimized 3D grass ground cover';
  const dummy = new THREE.Object3D();
  const palette = [0x526c36, 0x607a3d, 0x718348, 0x465f32, 0x82904d, 0x586f39];
  for (let i = 0; i < count; i++) {
    const x = (random() - 0.5) * (WORLD_SIZE - 14);
    const z = (random() - 0.5) * (WORLD_SIZE - 14);
    const heightScale = 0.48 + random() * 0.9;
    const widthScale = 0.62 + random() * 0.72;
    dummy.position.set(x, plainsHeight(x, z) + 0.035, z);
    dummy.scale.set(widthScale, heightScale, widthScale);
    dummy.rotation.set(0, random() * Math.PI * 2, 0);
    dummy.updateMatrix();
    grass.setMatrixAt(i, dummy.matrix);
    const tint = new THREE.Color(palette[Math.floor(random() * palette.length)]);
    tint.multiplyScalar(0.78 + random() * 0.38);
    grass.setColorAt(i, tint);
  }
  grass.instanceMatrix.needsUpdate = true;
  if (grass.instanceColor) grass.instanceColor.needsUpdate = true;
  grass.frustumCulled = true;
  world.add(grass);
}

async function loadPlainsBiome() {
  const status = document.querySelector('.map-status');
  try {
    if (status) status.textContent = 'Generating plains biome…';
    const world = new THREE.Group();
    world.name = 'VoxelCraft Plains • original procedural world';
    // Shared transform helper used for every instanced terrain prop.
    const dummy = new THREE.Object3D();
    // Deterministic world RNG shared by trees and stones.
    const random = seededRandom(20261220);
    const segments = 160;
    const halfSize = WORLD_HALF_SIZE;
    const positions = [];
    const uvs = [];
    const colors = [];
    const indices = [];
    const color = new THREE.Color();
    for (let iz = 0; iz <= segments; iz++) {
      const z = -halfSize + (iz / segments) * halfSize * 2;
      for (let ix = 0; ix <= segments; ix++) {
        const x = -halfSize + (ix / segments) * halfSize * 2;
        const y = plainsHeight(x, z);
        positions.push(x, y, z);
        // Explicit UVs are essential: without them Three.js cannot sample the PBR ground maps.
        uvs.push(ix / segments, iz / segments);
        const variation = Math.sin(x * 0.11) * Math.cos(z * 0.09) * 0.025
          + Math.sin((x + z) * 0.19) * 0.012;
        const shade = THREE.MathUtils.clamp(0.985 + variation * 0.35 - Math.max(0, y - 3.0) * 0.003, 0.94, 1.0);
        color.setRGB(shade, shade, shade);
        colors.push(color.r, color.g, color.b);
        if (ix < segments && iz < segments) {
          const a = iz * (segments + 1) + ix;
          const b = a + 1;
          const c = a + segments + 1;
          const d = c + 1;
          indices.push(a, c, b, b, c, d);
        }
      }
    }
    const terrainGeometry = new THREE.BufferGeometry();
    terrainGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    terrainGeometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    terrainGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    terrainGeometry.setIndex(indices);
    terrainGeometry.computeVertexNormals();
    const groundTexture = createPlainsGroundTexture();
    const terrainMaterial = new THREE.MeshStandardMaterial({
      map: groundTexture, bumpMap: groundTexture, bumpScale: 0.035, vertexColors: true, roughness: 1, metalness: 0,
      side: THREE.DoubleSide
    });
    const ground = new THREE.Mesh(terrainGeometry, terrainMaterial);
    ground.name = 'Walkable Plains Terrain Surface';
    ground.receiveShadow = true;
    world.add(ground);
    terrainMeshes.push(ground);

    // Publish the walkable terrain before generating expensive decorative layers.
    // Mobile users see the map first instead of waiting for every texture and instance.
    scene.add(world);
    terrainBounds = new THREE.Box3().setFromObject(ground);
    if (terrainBounds.isEmpty() || terrainBounds.getSize(new THREE.Vector3()).x < WORLD_SIZE - 0.1 || terrainBounds.getSize(new THREE.Vector3()).z < WORLD_SIZE - 0.1) {
      throw new Error('Generated plains terrain failed its 260m footprint validation');
    }
    mapReady = true;
    const initialSpawnY = terrainHeight(0, 0);
    if (Number.isFinite(initialSpawnY)) {
      player.position.set(0, initialSpawnY + 0.18, 0);
      player.visible = true;
      target.set(0, player.position.y + 1.35, 0);
      updateCamera();
    }
    if (status) status.textContent = 'Terrain ready · loading grass and moss…';

    // Give the browser two frames to paint the walkable map before decorative work.
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    addMossGroundCover(world, terrainGeometry, random);
    addGrassGroundCover(world, random);

    // Layered deciduous trees: tapered trunks, visible branches and irregular foliage clusters.
    const treeCount = 42;
    const trunkGeometry = new THREE.CylinderGeometry(0.13, 0.25, 3.15, 7);
    const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x69503a, roughness: 1 });
    const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, treeCount);
    const branchGeometry = new THREE.CylinderGeometry(0.055, 0.105, 1, 5);
    const branchMaterial = new THREE.MeshStandardMaterial({ color: 0x76583d, roughness: 1 });
    const branches = new THREE.InstancedMesh(branchGeometry, branchMaterial, treeCount * 3);
    const crownGeometry = new THREE.SphereGeometry(1, 10, 7);
    const crownMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1, flatShading: true });
    const crowns = new THREE.InstancedMesh(crownGeometry, crownMaterial, treeCount * 7);
    const up = new THREE.Vector3(0, 1, 0);
    const branchDirection = new THREE.Vector3();
    const crownPalette = [0x416b35, 0x527d3d, 0x638a43, 0x73934a, 0x496f36];
    for (let i = 0; i < treeCount; i++) {
      let x = 0, z = 0;
      for (let attempt = 0; attempt < 12; attempt++) {
        x = (random() - 0.5) * (WORLD_SIZE - 20);
        z = (random() - 0.5) * (WORLD_SIZE - 20);
        if (Math.hypot(x, z) > 26) break;
      }
      const y = plainsHeight(x, z);
      const scale = 0.82 + random() * 0.62;
      dummy.position.set(x, y + 1.52 * scale, z);
      dummy.scale.set(scale, scale, scale);
      dummy.rotation.set(0, random() * Math.PI * 2, 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);

      for (let b = 0; b < 3; b++) {
        const angle = (b / 3) * Math.PI * 2 + random() * 0.45;
        const length = (1.05 + random() * 0.5) * scale;
        branchDirection.set(Math.cos(angle) * 0.82, 0.48 + random() * 0.25, Math.sin(angle) * 0.82).normalize();
        const branchMid = new THREE.Vector3(x, y + (2.0 + random() * 0.45) * scale, z)
          .addScaledVector(branchDirection, length * 0.5);
        dummy.position.copy(branchMid);
        dummy.quaternion.setFromUnitVectors(up, branchDirection);
        dummy.scale.set(scale, length, scale);
        dummy.updateMatrix();
        branches.setMatrixAt(i * 3 + b, dummy.matrix);
      }

      const canopy = [
        [0, 3.35, 0, 1.08, 1.0, 1.0],
        [-0.88, 3.05, 0.12, 0.76, 0.82, 0.82],
        [0.82, 3.12, -0.18, 0.80, 0.88, 0.86],
        [0.08, 3.92, 0.10, 0.76, 0.86, 0.78],
        [-0.35, 2.72, -0.62, 0.65, 0.70, 0.76],
        [0.48, 2.78, 0.62, 0.68, 0.74, 0.72],
        [0.12, 3.25, 0.72, 0.58, 0.70, 0.66]
      ];
      canopy.forEach(([ox, oy, oz, sx, sy, sz], layer) => {
        const jitter = 0.88 + random() * 0.24;
        dummy.position.set(x + ox * scale, y + oy * scale, z + oz * scale);
        dummy.scale.set(scale * sx * jitter, scale * sy * jitter, scale * sz * jitter);
        dummy.rotation.set(random() * 0.2, random() * Math.PI * 2, random() * 0.2);
        dummy.updateMatrix();
        const index = i * canopy.length + layer;
        crowns.setMatrixAt(index, dummy.matrix);
        crowns.setColorAt(index, new THREE.Color(crownPalette[Math.floor(random() * crownPalette.length)]));
      });
      mapObstacles.push({ x, z, radius: 1.15 * scale });
    }
    trunks.instanceMatrix.needsUpdate = true;
    branches.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    if (crowns.instanceColor) crowns.instanceColor.needsUpdate = true;
    world.add(trunks, branches, crowns);
    // Small scattered stones, also instanced to avoid hundreds of draw calls.
    const stoneCount = 95;
    const stoneGeometry = new THREE.DodecahedronGeometry(0.55, 0);
    const stoneMaterial = new THREE.MeshStandardMaterial({ color: 0x77796e, roughness: 1, flatShading: true });
    const stones = new THREE.InstancedMesh(stoneGeometry, stoneMaterial, stoneCount);
    for (let i = 0; i < stoneCount; i++) {
      const x = (random() - 0.5) * (WORLD_SIZE - 20);
      const z = (random() - 0.5) * (WORLD_SIZE - 20);
      const scale = 0.35 + random() * 0.9;
      dummy.position.set(x, plainsHeight(x, z) + 0.18 * scale, z);
      dummy.scale.set(scale * 1.3, scale * 0.75, scale);
      dummy.rotation.set(random() * 0.35, random() * Math.PI, random() * 0.35);
      dummy.updateMatrix();
      stones.setMatrixAt(i, dummy.matrix);
    }
    stones.instanceMatrix.needsUpdate = true;
    world.add(stones);

    const spawnCandidates = [{ x: 0, z: 0 }, { x: 8, z: 0 }, { x: -8, z: 0 }, { x: 0, z: 8 }];
    const safeSpawn = spawnCandidates.find(({ x, z }) =>
      mapObstacles.every((obstacle) => {
        const dx = x - obstacle.x;
        const dz = z - obstacle.z;
        const minimum = 0.7 + obstacle.radius;
        return dx * dx + dz * dz >= minimum * minimum;
      }) && Number.isFinite(terrainHeight(x, z))
    );
    if (!safeSpawn) throw new Error('Could not find a safe spawn on the generated plains terrain');
    const spawnY = terrainHeight(safeSpawn.x, safeSpawn.z);
    player.position.set(safeSpawn.x, spawnY + 0.18, safeSpawn.z);
    player.visible = true;
    target.set(player.position.x, player.position.y + 1.35, player.position.z);
    if (status) status.textContent = 'Plains biome ready · continuous grass and moss ground cover';
    updateCamera();
  } catch (error) {
    console.error('Plains biome detail generation failed:', error);
    if (status) status.textContent = mapReady
      ? 'Terrain playable · some details failed to load'
      : 'Map failed: ' + (error?.message || 'unknown generation error');
  }
}

// Original generated biome: no external map download, license dependency, or remote asset URL.
// Simple, readable block-style explorer.
player = new THREE.Group();
const skin = new THREE.MeshLambertMaterial({ color: 0xd6a477 });
const shirt = new THREE.MeshLambertMaterial({ color: 0x3d78b5 });
const pants = new THREE.MeshLambertMaterial({ color: 0x34465e });
const boots = new THREE.MeshLambertMaterial({ color: 0x493a2e });
function playerPart(w, h, d, material, x, y, z) {
  const part = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), material);
  part.position.set(x, y, z);
  player.add(part);
  return part;
}
playerPart(0.72, 0.85, 0.38, shirt, 0, 1.15, 0);
playerPart(0.48, 0.48, 0.44, skin, 0, 1.86, 0);
playerPart(0.22, 0.72, 0.25, skin, -0.49, 1.18, 0);
playerPart(0.22, 0.72, 0.25, skin, 0.49, 1.18, 0);
playerPart(0.28, 0.78, 0.3, pants, -0.2, 0.38, 0);
playerPart(0.28, 0.78, 0.3, pants, 0.2, 0.38, 0);
playerPart(0.3, 0.16, 0.38, boots, -0.2, 0.08, 0.04);
playerPart(0.3, 0.16, 0.38, boots, 0.2, 0.08, 0.04);
player.position.set(0, 0, 0);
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

// Load after the camera target and player controls have been initialized.
loadPlainsBiome();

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
function animate(time = 0) {
  requestAnimationFrame(animate);
  const delta = Math.min((time - previousFrame) / 1000 || 0, 0.05);
  previousFrame = time;
  const moveLength = mapReady ? Math.hypot(moveInput.x, moveInput.y) : 0;
  if (moveLength > 0.08) {
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const moveX = rightX * moveInput.x + forwardX * -moveInput.y;
    const moveZ = rightZ * moveInput.x + forwardZ * -moveInput.y;
    const magnitude = Math.hypot(moveX, moveZ) || 1;
    const speed = 5.2 * Math.min(1, moveLength);
    // Keep the player 10 m inside the actual imported terrain footprint.
    // The source map is rectangular (32 × 26 m); do not assume a square world.
    const boundaryX = terrainBounds ? Math.max(0, Math.min(Math.abs(terrainBounds.min.x), Math.abs(terrainBounds.max.x)) - 10) : WORLD_PROP_LIMIT;
    const boundaryZ = terrainBounds ? Math.max(0, Math.min(Math.abs(terrainBounds.min.z), Math.abs(terrainBounds.max.z)) - 10) : WORLD_PROP_LIMIT;
    const nextX = THREE.MathUtils.clamp(player.position.x + (moveX / magnitude) * speed * delta, -boundaryX, boundaryX);
    const nextZ = THREE.MathUtils.clamp(player.position.z + (moveZ / magnitude) * speed * delta, -boundaryZ, boundaryZ);
    // Resolve each axis separately so the player can slide along tree trunks.
    if (canOccupyMapPosition(nextX, player.position.z)) player.position.x = nextX;
    if (canOccupyMapPosition(player.position.x, nextZ)) player.position.z = nextZ;
    player.rotation.y = Math.atan2(moveX, moveZ);
  }
  if (mapReady) {
    const groundY = terrainHeight(player.position.x, player.position.z);
    // Ignore missed samples; never move the player to world Y=0.
    if (Number.isFinite(groundY)) player.position.y = groundY + 0.18;
    target.set(player.position.x, player.position.y + 1.35, player.position.z);
    updateCamera();
  }
  renderer.render(scene, camera);
}
animate();
