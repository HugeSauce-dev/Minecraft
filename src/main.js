import * as THREE from 'three';
import './style.css';

const app = document.querySelector('#app');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb9d8ed);
scene.fog = new THREE.Fog(0xb9d8ed, 95, 190);

const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 260);
const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'low-power' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.65));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.domElement.className = 'map-canvas';
renderer.domElement.setAttribute('aria-label', 'Interactive 100 by 100 meter grassland map');
app.prepend(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xe8f5ff, 0x76634b, 1.65));
const sun = new THREE.DirectionalLight(0xfff3dc, 2.6);
sun.position.set(-45, 80, 35);
sun.castShadow = true;
sun.shadow.mapSize.set(1024, 1024);
sun.shadow.camera.left = -65;
sun.shadow.camera.right = 65;
sun.shadow.camera.top = 65;
sun.shadow.camera.bottom = -65;
sun.shadow.bias = -0.00025;
scene.add(sun);

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function makeGroundTexture(kind) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const random = seededRandom(kind === 'grass' ? 0x51a55 : 0xd17a);
  const grassPalette = ['#385f2d','#426d32','#4b7837','#56843c','#628d43','#73994c','#829f55','#304f28'];
  const soilPalette = ['#493326','#573b2a','#65442e','#765037','#805b40','#906849','#62432e','#a07855'];
  ctx.fillStyle = kind === 'grass' ? '#527d39' : '#705039';
  ctx.fillRect(0, 0, size, size);
  // Dense multi-scale mottling gives the surface a natural, non-pixelated color variation.
  for (let i = 0; i < 18000; i++) {
    const x = random() * size, y = random() * size;
    const r = kind === 'grass' ? 0.7 + random() * 4.2 : 0.8 + random() * 5.5;
    const palette = kind === 'grass' ? grassPalette : soilPalette;
    ctx.globalAlpha = 0.08 + random() * 0.2;
    ctx.fillStyle = palette[Math.floor(random() * palette.length)];
    ctx.beginPath();
    ctx.ellipse(x, y, r * (0.65 + random() * 1.2), r, random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  if (kind === 'grass') {
    // Fine, individually curved blades; varied lengths and greens avoid a blocky painted appearance.
    for (let i = 0; i < 8500; i++) {
      const x = random() * size, y = random() * size;
      const h = 2 + random() * 13;
      ctx.globalAlpha = 0.16 + random() * 0.32;
      ctx.strokeStyle = random() > 0.16 ? grassPalette[Math.floor(random() * grassPalette.length)] : '#b6a66b';
      ctx.lineWidth = 0.45 + random() * 1.05;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + (random() - 0.5) * 5, y - h * 0.5, x + (random() - 0.5) * 8, y - h);
      ctx.stroke();
    }
  } else {
    for (let i = 0; i < 1800; i++) {
      const x = random() * size, y = random() * size;
      ctx.globalAlpha = 0.12 + random() * 0.22;
      ctx.strokeStyle = random() > 0.5 ? '#30231c' : '#b38a62';
      ctx.lineWidth = 0.6 + random() * 1.7;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 3 + random() * 22, y + (random() - 0.5) * 4);
      ctx.stroke();
    }
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return texture;
}
const grassTexture = makeGroundTexture('grass');
grassTexture.repeat.set(24, 24);

const dirtTexture = makeGroundTexture('dirt');
dirtTexture.repeat.set(18, 2);

// Procedural surface relief maps add real light response instead of relying on color alone.
function makeHeightTexture(kind) {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const random = seededRandom(kind === 'grass' ? 0x81bada : 0x51ed);
  ctx.fillStyle = '#858585';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 15000; i++) {
    const v = Math.floor(75 + random() * 110);
    ctx.fillStyle = `rgb(${v},${v},${v})`;
    const r = 0.5 + random() * (kind === 'grass' ? 2.8 : 4.5);
    ctx.beginPath();
    ctx.ellipse(random() * size, random() * size, r, r * (0.5 + random()), random() * 3, 0, Math.PI * 2);
    ctx.fill();
  }
  if (kind === 'grass') {
    for (let i = 0; i < 11000; i++) {
      const x = random() * size, y = random() * size, h = 2 + random() * 12;
      const v = Math.floor(115 + random() * 115);
      ctx.strokeStyle = `rgb(${v},${v},${v})`;
      ctx.lineWidth = 0.5 + random();
      ctx.beginPath(); ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + (random() - 0.5) * 5, y - h * 0.5, x + (random() - 0.5) * 7, y - h);
      ctx.stroke();
    }
  } else {
    for (let i = 0; i < 2400; i++) {
      const x = random() * size, y = random() * size;
      ctx.strokeStyle = random() > 0.5 ? '#555' : '#c0c0c0';
      ctx.lineWidth = 0.5 + random() * 2;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + random() * 18, y + (random() - 0.5) * 3); ctx.stroke();
    }
  }
  const map = new THREE.CanvasTexture(canvas);
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.copy(kind === 'grass' ? grassTexture.repeat : dirtTexture.repeat);
  map.minFilter = THREE.LinearMipmapLinearFilter;
  map.generateMipmaps = true;
  map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return map;
}
const grassHeightMap = makeHeightTexture('grass');
const dirtHeightMap = makeHeightTexture('dirt');

// Build lightweight PBR data maps from the surface height fields. Albedo stays
// sRGB; normal, roughness and AO maps are linear data textures.
function makePbrMaps(heightTexture, kind) {
  const source = heightTexture.image;
  const size = source.width;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(source, 0, 0);
  const pixels = ctx.getImageData(0, 0, size, size);
  const normalPixels = ctx.createImageData(size, size);
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = roughCanvas.height = size;
  const roughCtx = roughCanvas.getContext('2d');
  const roughPixels = roughCtx.createImageData(size, size);
  const aoCanvas = document.createElement('canvas');
  aoCanvas.width = aoCanvas.height = size;
  const aoCtx = aoCanvas.getContext('2d');
  const aoPixels = aoCtx.createImageData(size, size);
  const strength = kind === 'grass' ? 2.2 : 1.55;
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const i = (y * size + x) * 4;
    const left = pixels.data[(y * size + (x + size - 1) % size) * 4];
    const right = pixels.data[(y * size + (x + 1) % size) * 4];
    const up = pixels.data[(((y + size - 1) % size) * size + x) * 4];
    const down = pixels.data[(((y + 1) % size) * size + x) * 4];
    let nx = (left - right) / 255 * strength;
    let ny = (up - down) / 255 * strength;
    const inv = 1 / Math.hypot(nx, ny, 1);
    normalPixels.data[i] = (nx * inv * 0.5 + 0.5) * 255;
    normalPixels.data[i + 1] = (ny * inv * 0.5 + 0.5) * 255;
    normalPixels.data[i + 2] = (inv * 0.5 + 0.5) * 255;
    normalPixels.data[i + 3] = 255;
    const h = pixels.data[i] / 255;
    const rough = kind === 'grass' ? 0.88 + h * 0.1 : 0.78 + h * 0.18;
    for (let c = 0; c < 3; c++) roughPixels.data[i + c] = rough * 255;
    roughPixels.data[i + 3] = 255;
    const ao = 0.78 + h * 0.2;
    for (let c = 0; c < 3; c++) aoPixels.data[i + c] = ao * 255;
    aoPixels.data[i + 3] = 255;
  }
  normalPixels.data.set(normalPixels.data);
  ctx.putImageData(normalPixels, 0, 0);
  const normalMap = new THREE.CanvasTexture(canvas);
  normalMap.wrapS = normalMap.wrapT = THREE.RepeatWrapping;
  normalMap.repeat.copy(heightTexture.repeat);
  normalMap.minFilter = THREE.LinearMipmapLinearFilter;
  normalMap.generateMipmaps = true;
  roughCtx.putImageData(roughPixels, 0, 0);
  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.wrapS = roughnessMap.wrapT = THREE.RepeatWrapping;
  roughnessMap.repeat.copy(heightTexture.repeat);
  roughnessMap.minFilter = THREE.LinearMipmapLinearFilter;
  roughnessMap.generateMipmaps = true;
  aoCtx.putImageData(aoPixels, 0, 0);
  const aoMap = new THREE.CanvasTexture(aoCanvas);
  aoMap.wrapS = aoMap.wrapT = THREE.RepeatWrapping;
  aoMap.repeat.copy(heightTexture.repeat);
  aoMap.minFilter = THREE.LinearMipmapLinearFilter;
  aoMap.generateMipmaps = true;
  const anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  for (const map of [normalMap, roughnessMap, aoMap]) map.anisotropy = anisotropy;
  return { normalMap, roughnessMap, aoMap };
}
function addUv2(geometry) {
  const uv = geometry.attributes.uv;
  if (uv && !geometry.attributes.uv2) geometry.setAttribute('uv2', new THREE.BufferAttribute(uv.array.slice(), 2));
  return geometry;
}
const grassPbr = makePbrMaps(grassHeightMap, 'grass');
const dirtPbr = makePbrMaps(dirtHeightMap, 'dirt');

function makeBarkTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 512;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#60402b'; ctx.fillRect(0, 0, 256, 512);
  const random = seededRandom(0xb4a4);
  for (let i = 0; i < 180; i++) {
    const x = random() * 256;
    ctx.strokeStyle = random() > 0.5 ? '#38271e' : '#8a6241';
    ctx.globalAlpha = 0.18 + random() * 0.42;
    ctx.lineWidth = 1 + random() * 5;
    ctx.beginPath(); ctx.moveTo(x, 0);
    ctx.bezierCurveTo(x + (random() - 0.5) * 24, 160, x + (random() - 0.5) * 24, 350, x + (random() - 0.5) * 18, 512);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(1, 2);
  map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return map;
}
const barkTexture = makeBarkTexture();

function makeFoliageTexture() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#456b32'; ctx.fillRect(0, 0, 256, 256);
  const random = seededRandom(0x1eaf);
  const palette = ['#31572b','#3f6b32','#527d3a','#648d43','#78994d','#8aa65a'];
  for (let i = 0; i < 2600; i++) {
    ctx.globalAlpha = 0.35 + random() * 0.55;
    ctx.fillStyle = palette[Math.floor(random() * palette.length)];
    const x = random() * 256, y = random() * 256, r = 1.5 + random() * 5;
    ctx.beginPath(); ctx.ellipse(x, y, r * 1.3, r, random() * 3, 0, Math.PI * 2); ctx.fill();
  }
  ctx.globalAlpha = 1;
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.wrapS = map.wrapT = THREE.RepeatWrapping;
  map.repeat.set(2, 2);
  map.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  return map;
}
const foliageTexture = makeFoliageTexture();


const groundBaseY = -3.2;
const ground = new THREE.Mesh(
  addUv2(new THREE.BoxGeometry(100, 6.4, 100)),
  new THREE.MeshStandardMaterial({ map: dirtTexture, normalMap: dirtPbr.normalMap, roughnessMap: dirtPbr.roughnessMap, aoMap: dirtPbr.aoMap, aoMapIntensity: 0.55, roughness: 1 })
);
ground.position.y = groundBaseY - 3.2;
scene.add(ground);

// Seeded, smooth value noise creates irregular hills without the repeating wave pattern.
function hashGrid(x, z, seed = 0) {
  let h = Math.imul(x, 374761393) + Math.imul(z, 668265263) + Math.imul(seed, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295;
}
function smoothNoise(x, z, seed) {
  const ix = Math.floor(x);
  const iz = Math.floor(z);
  const fx = x - ix;
  const fz = z - iz;
  const sx = fx * fx * (3 - 2 * fx);
  const sz = fz * fz * (3 - 2 * fz);
  const a = hashGrid(ix, iz, seed);
  const b = hashGrid(ix + 1, iz, seed);
  const c = hashGrid(ix, iz + 1, seed);
  const d = hashGrid(ix + 1, iz + 1, seed);
  const top = THREE.MathUtils.lerp(a, b, sx);
  const bottom = THREE.MathUtils.lerp(c, d, sx);
  return (THREE.MathUtils.lerp(top, bottom, sz) - 0.5) * 2;
}
function terrainHeight(x, z) {
  const broad = smoothNoise(x * 0.018, z * 0.018, 11) * 0.95;
  const hills = smoothNoise(x * 0.047, z * 0.047, 23) * 0.32;
  const undulation = smoothNoise(x * 0.12, z * 0.12, 37) * 0.105;
  const fine = smoothNoise(x * 0.28, z * 0.28, 51) * 0.025;
  return 1.45 + broad + hills + undulation + fine;
}

const terrainGeometry = addUv2(new THREE.PlaneGeometry(100, 100, 192, 192));
terrainGeometry.rotateX(-Math.PI / 2);
const positions = terrainGeometry.attributes.position;
const terrainColors = [];
for (let i = 0; i < positions.count; i++) {
  const x = positions.getX(i);
  const z = positions.getZ(i);
  const height = terrainHeight(x, z);
  positions.setY(i, height);
  const elevationTint = THREE.MathUtils.clamp((height - 1.2) * 0.055, -0.055, 0.07);
  terrainColors.push(0.96 + elevationTint, 0.98 + elevationTint * 0.65, 0.91 + elevationTint * 0.35);
}
positions.needsUpdate = true;
terrainGeometry.setAttribute('color', new THREE.Float32BufferAttribute(terrainColors, 3));
terrainGeometry.computeVertexNormals();

const terrain = new THREE.Mesh(
  terrainGeometry,
  new THREE.MeshStandardMaterial({ map: grassTexture, normalMap: grassPbr.normalMap, roughnessMap: grassPbr.roughnessMap, aoMap: grassPbr.aoMap, aoMapIntensity: 0.5, vertexColors: true, roughness: 1 })
);
terrain.receiveShadow = true;
scene.add(terrain);

// Close the terrain sides down to the soil base so the land is a solid, continuous chunk.
function makeTerrainWalls() {
  const vertices = [];
  const uvs = [];
  const indices = [];
  const steps = 160;
  const edgePoints = [];
  for (let i = 0; i <= steps; i++) edgePoints.push(-50 + (100 * i) / steps);
  const edges = [
    edgePoints.map(v => [v, -50, 1, 0]),
    edgePoints.map(v => [50, v, 0, 1]),
    edgePoints.slice().reverse().map(v => [v, 50, -1, 0]),
    edgePoints.slice().reverse().map(v => [-50, v, 0, -1])
  ];
  for (const edge of edges) {
    for (let i = 0; i < edge.length; i++) {
      const [x, z, nx, nz] = edge[i];
      const top = terrainHeight(x, z);
      const outward = 0.025;
      vertices.push(x + nx * outward, top, z + nz * outward);
      vertices.push(x + nx * outward, groundBaseY, z + nz * outward);
      uvs.push(i / 8, 0, i / 8, (top - groundBaseY) / 3);
      if (i < edge.length - 1) {
        const k = (vertices.length / 3) - 2;
        indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
      }
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  addUv2(geometry);
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  const walls = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: dirtTexture, normalMap: dirtPbr.normalMap, roughnessMap: dirtPbr.roughnessMap, aoMap: dirtPbr.aoMap, aoMapIntensity: 0.55, roughness: 1, side: THREE.DoubleSide }));
  scene.add(walls);
}
makeTerrainWalls();

// Lightly scattered grass clumps and stones break up the empty, procedural surface.
const randomMap = seededRandom(0x6d6170);
const bladeGeometry = new THREE.BufferGeometry();
bladeGeometry.setAttribute('position', new THREE.Float32BufferAttribute([
  -0.055, 0, 0, 0.055, 0, 0, 0.005, 0.34, 0,
  0, 0, -0.045, 0, 0, 0.045, 0.015, 0.29, 0,
  -0.035, 0, 0.015, 0.045, 0, 0.015, 0.005, 0.25, -0.015
], 3));
bladeGeometry.computeVertexNormals();
const grassClumps = new THREE.InstancedMesh(
  bladeGeometry,
  new THREE.MeshLambertMaterial({ color: 0x73964a, side: THREE.DoubleSide }),
  520
);
const dummy = new THREE.Object3D();
let grassCount = 0;
for (let i = 0; i < 520; i++) {
  const x = randomMap() * 92 - 46;
  const z = randomMap() * 92 - 46;
  if (Math.hypot(x, z) < 4) continue;
  dummy.position.set(x, terrainHeight(x, z), z);
  dummy.rotation.y = randomMap() * Math.PI * 2;
  const scale = 0.55 + randomMap() * 0.9;
  dummy.scale.setScalar(scale);
  dummy.updateMatrix();
  grassClumps.setMatrixAt(grassCount++, dummy.matrix);
}
grassClumps.count = grassCount;
scene.add(grassClumps);

const stoneGeometry = new THREE.DodecahedronGeometry(0.22, 0);
const stones = new THREE.InstancedMesh(
  stoneGeometry,
  new THREE.MeshStandardMaterial({ color: 0x88877d, roughness: 0.92, metalness: 0 }),
  58
);
let stoneCount = 0;
for (let i = 0; i < 58; i++) {
  const x = randomMap() * 92 - 46;
  const z = randomMap() * 92 - 46;
  if (Math.hypot(x, z) < 5) continue;
  dummy.position.set(x, terrainHeight(x, z) + 0.08, z);
  dummy.rotation.set(randomMap() * 0.6, randomMap() * Math.PI * 2, randomMap() * 0.35);
  dummy.scale.set(0.55 + randomMap() * 1.2, 0.45 + randomMap() * 0.7, 0.5 + randomMap() * 1.1);
  dummy.updateMatrix();
  stones.setMatrixAt(stoneCount++, dummy.matrix);
}
stones.count = stoneCount;
scene.add(stones);

// Small instanced woodland trees add landmarks without creating hundreds of draw calls.
const treeCount = 34;
const trunks = new THREE.InstancedMesh(
  new THREE.CylinderGeometry(0.13, 0.2, 2.35, 8),
  new THREE.MeshStandardMaterial({ map: barkTexture, bumpMap: barkTexture, bumpScale: 0.08, roughness: 1 }),
  treeCount
);
const canopies = new THREE.InstancedMesh(
  new THREE.SphereGeometry(1.18, 10, 8),
  new THREE.MeshStandardMaterial({ map: foliageTexture, roughness: 1 }),
  treeCount
);
const canopyTops = new THREE.InstancedMesh(
  new THREE.SphereGeometry(0.78, 10, 8),
  new THREE.MeshStandardMaterial({ map: foliageTexture, roughness: 1 }),
  treeCount
);
let treesPlaced = 0;
for (let i = 0; i < treeCount; i++) {
  const x = randomMap() * 88 - 44;
  const z = randomMap() * 88 - 44;
  if (Math.hypot(x, z) < 12) continue;
  const base = terrainHeight(x, z);
  const scale = 0.82 + randomMap() * 0.55;
  dummy.position.set(x, base + 1.15 * scale, z);
  dummy.rotation.set(0, randomMap() * Math.PI * 2, 0);
  dummy.scale.set(scale, scale, scale);
  dummy.updateMatrix();
  trunks.setMatrixAt(treesPlaced, dummy.matrix);
  dummy.position.set(x, base + 2.75 * scale, z);
  dummy.scale.set(1.05 * scale, 1.05 * scale, 1.05 * scale);
  dummy.updateMatrix();
  canopies.setMatrixAt(treesPlaced, dummy.matrix);
  canopies.setColorAt(treesPlaced, new THREE.Color().setHSL(0.27 + randomMap() * 0.055, 0.34 + randomMap() * 0.16, 0.31 + randomMap() * 0.1));
  dummy.position.set(x + 0.12 * scale, base + 3.35 * scale, z - 0.06 * scale);
  dummy.scale.set(0.78 * scale, 0.78 * scale, 0.78 * scale);
  dummy.updateMatrix();
  canopyTops.setMatrixAt(treesPlaced, dummy.matrix);
  canopyTops.setColorAt(treesPlaced, new THREE.Color().setHSL(0.27 + randomMap() * 0.05, 0.38, 0.39 + randomMap() * 0.08));
  treesPlaced++;
}
trunks.count = canopies.count = canopyTops.count = treesPlaced;
scene.add(trunks, canopies, canopyTops);

// Tiny wildflowers in scattered patches provide color while remaining inexpensive to render.
const flowerGeometry = new THREE.ConeGeometry(0.055, 0.2, 4);
const flowers = new THREE.InstancedMesh(
  flowerGeometry,
  new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true }),
  140
);
let flowerCount = 0;
for (let i = 0; i < 140; i++) {
  const x = randomMap() * 90 - 45;
  const z = randomMap() * 90 - 45;
  if (Math.hypot(x, z) < 5) continue;
  dummy.position.set(x, terrainHeight(x, z) + 0.1, z);
  dummy.rotation.set(0, randomMap() * Math.PI * 2, 0);
  const scale = 0.55 + randomMap() * 0.65;
  dummy.scale.set(scale, scale, scale);
  dummy.updateMatrix();
  flowers.setMatrixAt(flowerCount, dummy.matrix);
  const palette = [0xf1df9b, 0xe9a6a2, 0xe8e5d3, 0xd9b4e8];
  flowers.setColorAt(flowerCount, new THREE.Color(palette[Math.floor(randomMap() * palette.length)]));
  flowerCount++;
}
flowers.count = flowerCount;
scene.add(flowers);

// Simple, readable block-style explorer.
const player = new THREE.Group();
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
player.position.set(0, terrainHeight(0, 0), 0);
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

function updateCamera() {
  const horizontal = Math.cos(pitch) * distance;
  camera.position.set(
    target.x + Math.sin(yaw) * horizontal,
    target.y + Math.sin(pitch) * distance,
    target.z + Math.cos(yaw) * horizontal
  );
  camera.lookAt(target);
}
updateCamera();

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
    if (lastPinch > 0) distance = THREE.MathUtils.clamp(distance * (lastPinch / pinch), 6, 22);
    lastPinch = pinch;
  } else {
    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
    yaw -= dx * 0.006;
    pitch = THREE.MathUtils.clamp(pitch + dy * 0.004, 0.08, 0.85);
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
  const moveLength = Math.hypot(moveInput.x, moveInput.y);
  if (moveLength > 0.08) {
    const forwardX = -Math.sin(yaw);
    const forwardZ = -Math.cos(yaw);
    const rightX = Math.cos(yaw);
    const rightZ = -Math.sin(yaw);
    const moveX = rightX * moveInput.x + forwardX * -moveInput.y;
    const moveZ = rightZ * moveInput.x + forwardZ * -moveInput.y;
    const magnitude = Math.hypot(moveX, moveZ) || 1;
    const speed = 5.2 * Math.min(1, moveLength);
    player.position.x = THREE.MathUtils.clamp(player.position.x + (moveX / magnitude) * speed * delta, -48, 48);
    player.position.z = THREE.MathUtils.clamp(player.position.z + (moveZ / magnitude) * speed * delta, -48, 48);
    player.rotation.y = Math.atan2(moveX, moveZ);
  }
  player.position.y = terrainHeight(player.position.x, player.position.z);
  target.set(player.position.x, player.position.y + 1.35, player.position.z);
  updateCamera();
  renderer.render(scene, camera);
}
animate();
