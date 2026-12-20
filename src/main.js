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

function addUv2(geometry) {
  const uv = geometry.attributes.uv;
  if (uv && !geometry.attributes.uv2) geometry.setAttribute('uv2', new THREE.BufferAttribute(uv.array.slice(), 2));
  return geometry;
}
const grassPbr = { normalMap: null, roughnessMap: null, aoMap: null };
const dirtPbr = { normalMap: null, roughnessMap: null, aoMap: null };

function loadGroundPbr(folder, material, fallbackColor, repeatX, repeatY) {
  const loader = new THREE.TextureLoader();
  const base = new URL(`textures/${folder}/albedo.jpg`, document.baseURI).href;
  const loadMap = async (name, colorSpace = THREE.NoColorSpace) => {
    const texture = await loader.loadAsync(new URL(`textures/${folder}/${name}.jpg`, document.baseURI).href);
    texture.colorSpace = colorSpace;
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(repeatX, repeatY);
    texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    texture.magFilter = THREE.LinearFilter;
    return texture;
  };
  return Promise.all([
    loadMap('albedo', THREE.SRGBColorSpace),
    loadMap('normal'),
    loadMap('roughness'),
    loadMap('ao').catch(() => null),
    loadMap('height').catch(() => null),
    loadMap('opacity').catch(() => null)
  ]).then(([albedo, normal, roughness, ao, height, opacity]) => {
    material.map = albedo;
    material.normalMap = normal;
    material.roughnessMap = roughness;
    material.aoMap = ao;
    material.aoMapIntensity = ao ? 0.82 : 0;
    // Use the scanned grayscale height/displacement map for fine surface relief.
    if (height) {
      material.bumpMap = height;
      material.bumpScale = folder === 'grass' ? 0.19 : folder === 'dirt' ? 0.28 : 0.08;
    }
    if (opacity) {
      material.alphaMap = opacity;
      material.alphaTest = 0.38;
      material.transparent = false;
      material.depthWrite = true;
    }
    material.needsUpdate = true;
  }).catch((error) => {
    console.warn(`Could not load ${folder} PBR textures; using procedural fallback.`, error);
  });
}

const groundBaseY = -3.2;
const ground = new THREE.Mesh(
  addUv2(new THREE.BoxGeometry(100, 6.4, 100)),
  new THREE.MeshStandardMaterial({ map: dirtTexture, bumpMap: dirtHeightMap, bumpScale: 0.18, roughness: 1 })
);
ground.position.y = groundBaseY - 3.2;
scene.add(ground);
loadGroundPbr('dirt', ground.material, dirtTexture, 18, 2);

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

const terrainGeometry = addUv2(new THREE.PlaneGeometry(100, 100, 256, 256));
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
  new THREE.MeshStandardMaterial({ map: grassTexture, bumpMap: grassHeightMap, bumpScale: 0.08, vertexColors: true, roughness: 1 })
);
terrain.receiveShadow = true;
scene.add(terrain);
loadGroundPbr('grass', terrain.material, grassTexture, 24, 24);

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
  const walls = new THREE.Mesh(geometry, new THREE.MeshStandardMaterial({ map: dirtTexture, bumpMap: dirtHeightMap, bumpScale: 0.18, roughness: 1, side: THREE.DoubleSide }));
  scene.add(walls);
  loadGroundPbr('dirt', walls.material, dirtTexture, 18, 2);
}
makeTerrainWalls();

// Dense, full-size 3D grass and irregular field stones.
const randomMap = seededRandom(0x6d6170);
const mapObstacles = [];

// Each grass blade is a gently curved, tapered 3D strip with several height segments.
function createGrassBladeGeometry() {
  const vertices = [];
  const uvs = [];
  const indices = [];
  const widths = [0.105, 0.086, 0.055, 0.026, 0];
  const heights = [0, 0.28, 0.56, 0.82, 1];
  for (let i = 0; i < heights.length; i++) {
    const bend = Math.sin(heights[i] * Math.PI * 0.72) * 0.12;
    vertices.push(-widths[i] + bend, heights[i], 0, widths[i] + bend, heights[i], 0);
    uvs.push(0, heights[i], 1, heights[i]);
    if (i < heights.length - 1) {
      const k = i * 2;
      indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2);
    }
  }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(vertices, 3));
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geometry.setIndex(indices);
  geometry.computeVertexNormals();
  return geometry;
}
const grassBladeGeometry = createGrassBladeGeometry();
const grassBladeMaterial = new THREE.MeshStandardMaterial({
  color: 0x78a94b, roughness: 0.94, metalness: 0,
  side: THREE.DoubleSide
});
const grassBladeCapacity = 6000;
const grassBlades = new THREE.InstancedMesh(grassBladeGeometry, grassBladeMaterial, grassBladeCapacity);
grassBlades.instanceMatrix.setUsage(THREE.StaticDrawUsage);
const grassPalette = [0x477b32, 0x5b9139, 0x6e9d42, 0x83a94d, 0x9aad56, 0x3f6c2e];
const grassDummy = new THREE.Object3D();
let grassBladeCount = 0;
for (let clump = 0; clump < 1200; clump++) {
  const x = randomMap() * 94 - 47;
  const z = randomMap() * 94 - 47;
  if (Math.hypot(x, z) < 3.8) continue;
  const baseY = terrainHeight(x, z);
  const bladesInClump = 4 + Math.floor(randomMap() * 3);
  for (let b = 0; b < bladesInClump && grassBladeCount < grassBladeCapacity; b++) {
    const angle = randomMap() * Math.PI * 2;
    const offset = randomMap() * 0.22;
    const height = 0.48 + randomMap() * 0.48;
    grassDummy.position.set(x + Math.cos(angle) * offset, baseY, z + Math.sin(angle) * offset);
    grassDummy.rotation.set((randomMap() - 0.5) * 0.16, angle, (randomMap() - 0.5) * 0.16);
    const width = 0.72 + randomMap() * 0.68;
    grassDummy.scale.set(width, height, width);
    grassDummy.updateMatrix();
    grassBlades.setMatrixAt(grassBladeCount, grassDummy.matrix);
    grassBlades.setColorAt(grassBladeCount, new THREE.Color(grassPalette[Math.floor(randomMap() * grassPalette.length)]));
    grassBladeCount++;
  }
}
grassBlades.count = grassBladeCount;
grassBlades.castShadow = true;
grassBlades.receiveShadow = true;
scene.add(grassBlades);

// Shared, hand-deformed boulder geometry gives every stone a natural uneven silhouette.
const stoneGeometry = new THREE.IcosahedronGeometry(0.48, 1);
const stonePositions = stoneGeometry.attributes.position;
for (let i = 0; i < stonePositions.count; i++) {
  const variation = 0.82 + randomMap() * 0.34;
  stonePositions.setXYZ(
    i,
    stonePositions.getX(i) * variation,
    stonePositions.getY(i) * (0.82 + randomMap() * 0.28),
    stonePositions.getZ(i) * (0.82 + randomMap() * 0.34)
  );
}
stonePositions.needsUpdate = true;
stoneGeometry.computeVertexNormals();

// A mottled mineral surface texture adds natural color variation to the rock faces.
const rockCanvas = document.createElement('canvas');
rockCanvas.width = rockCanvas.height = 256;
const rockContext = rockCanvas.getContext('2d');
const rockPalette = ['#555750', '#686a63', '#77786f', '#898980', '#4b4e49', '#a09f93'];
rockContext.fillStyle = '#707168';
rockContext.fillRect(0, 0, 256, 256);
for (let i = 0; i < 5200; i++) {
  const radius = 1 + randomMap() * 8;
  rockContext.globalAlpha = 0.12 + randomMap() * 0.24;
  rockContext.fillStyle = rockPalette[Math.floor(randomMap() * rockPalette.length)];
  rockContext.beginPath();
  rockContext.ellipse(randomMap() * 256, randomMap() * 256, radius * 1.5, radius, randomMap() * Math.PI, 0, Math.PI * 2);
  rockContext.fill();
}
rockContext.globalAlpha = 1;
const rockTexture = new THREE.CanvasTexture(rockCanvas);
rockTexture.colorSpace = THREE.SRGBColorSpace;
rockTexture.wrapS = rockTexture.wrapT = THREE.RepeatWrapping;
rockTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
const stoneMaterial = new THREE.MeshStandardMaterial({
  map: rockTexture, color: 0xffffff, roughness: 0.96, metalness: 0
});
const stoneCapacity = 74;
const stones = new THREE.InstancedMesh(stoneGeometry, stoneMaterial, stoneCapacity);
stones.instanceMatrix.setUsage(THREE.StaticDrawUsage);
let stoneCount = 0;
for (let i = 0; i < stoneCapacity; i++) {
  const x = randomMap() * 92 - 46;
  const z = randomMap() * 92 - 46;
  if (Math.hypot(x, z) < 5) continue;
  const size = 0.72 + randomMap() * 0.9;
  const scaleX = size * (0.78 + randomMap() * 0.48);
  const scaleY = size * (0.58 + randomMap() * 0.38);
  const scaleZ = size * (0.78 + randomMap() * 0.5);
  grassDummy.position.set(x, terrainHeight(x, z) + scaleY * 0.34, z);
  mapObstacles.push({ x, z, radius: Math.max(scaleX, scaleZ) * 0.52 + 0.12 });
  grassDummy.rotation.set(randomMap() * 0.42, randomMap() * Math.PI * 2, randomMap() * 0.32);
  grassDummy.scale.set(scaleX, scaleY, scaleZ);
  grassDummy.updateMatrix();
  stones.setMatrixAt(stoneCount++, grassDummy.matrix);
}
stones.count = stoneCount;
stones.castShadow = true;
stones.receiveShadow = true;
scene.add(stones);

const dummy = new THREE.Object3D();

// Realistic woodland trees: tapered trunks, branching limbs, and clustered foliage.
const treeCount = 34;
const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 1 });
const branchMaterial = trunkMaterial;
const leafMaterial = new THREE.MeshStandardMaterial({
  color: 0xffffff, roughness: 0.88, metalness: 0,
  side: THREE.DoubleSide
});
loadGroundPbr('bark', trunkMaterial, null, 1.4, 2.8);
// Clean green leaf geometry avoids dark opaque pixels from the leaf texture atlas.

const trunkGeometry = new THREE.CylinderGeometry(0.105, 0.24, 3.15, 9, 3);
const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, treeCount);
const branchGeometry = new THREE.CylinderGeometry(0.025, 0.095, 1, 6, 1);
const branches = new THREE.InstancedMesh(branchGeometry, branchMaterial, treeCount * 7);
// Alpha-cutout leaf cards show individual leaf silhouettes instead of opaque faceted blobs.
const leafShape = new THREE.Shape();
leafShape.moveTo(0, 0.42);
leafShape.quadraticCurveTo(0.34, 0.22, 0.25, 0);
leafShape.quadraticCurveTo(0.15, -0.25, 0, -0.42);
leafShape.quadraticCurveTo(-0.15, -0.25, -0.25, 0);
leafShape.quadraticCurveTo(-0.34, 0.22, 0, 0.42);
const foliageGeometry = new THREE.ShapeGeometry(leafShape, 5);
foliageGeometry.computeVertexNormals();
const foliageMaterial = new THREE.MeshStandardMaterial({
  color: 0x4f8a32, roughness: 0.86, metalness: 0,
  side: THREE.DoubleSide, emissive: 0x102b08, emissiveIntensity: 0.12
});
const foliage = new THREE.InstancedMesh(foliageGeometry, foliageMaterial, treeCount * 72);
foliage.instanceMatrix.setUsage(THREE.StaticDrawUsage);
const branchStart = new THREE.Vector3();
const branchEnd = new THREE.Vector3();
const branchDirection = new THREE.Vector3();
const branchMid = new THREE.Vector3();
const upAxis = new THREE.Vector3(0, 1, 0);
let branchCount = 0;
let foliageCount = 0;
let treesPlaced = 0;

for (let i = 0; i < treeCount; i++) {
  const x = randomMap() * 88 - 44;
  const z = randomMap() * 88 - 44;
  if (Math.hypot(x, z) < 12) continue;
  const base = terrainHeight(x, z);
  const scale = 0.82 + randomMap() * 0.55;
  mapObstacles.push({ x, z, radius: 0.42 * scale });
  const yawTree = randomMap() * Math.PI * 2;

  dummy.position.set(x, base + 1.575 * scale, z);
  dummy.rotation.set(0, yawTree, 0);
  dummy.scale.set(scale, scale, scale);
  dummy.updateMatrix();
  trunks.setMatrixAt(treesPlaced, dummy.matrix);

  // Branches grow diagonally from several heights around the trunk.
  for (let b = 0; b < 7; b++) {
    const angle = yawTree + b * (Math.PI * 2 / 7) + (randomMap() - 0.5) * 0.35;
    const height = (1.05 + (b % 3) * 0.48) * scale;
    const length = (0.9 - (b % 3) * 0.12) * scale;
    branchStart.set(x, base + height, z);
    branchEnd.set(
      x + Math.cos(angle) * length,
      base + height + (0.65 + randomMap() * 0.28) * scale,
      z + Math.sin(angle) * length
    );
    branchDirection.subVectors(branchEnd, branchStart);
    const branchLength = branchDirection.length();
    branchMid.addVectors(branchStart, branchEnd).multiplyScalar(0.5);
    dummy.position.copy(branchMid);
    dummy.quaternion.setFromUnitVectors(upAxis, branchDirection.normalize());
    dummy.scale.set(1, branchLength, 1);
    dummy.updateMatrix();
    branches.setMatrixAt(branchCount++, dummy.matrix);
  }

  // Broad clusters of individually shaped green leaves create a full, readable canopy.
  for (let c = 0; c < 6; c++) {
    const angle = yawTree + c * (Math.PI * 2 / 6);
    const ring = c < 4 ? 0.72 : 0.34;
    const crownY = c < 4 ? 2.62 + (randomMap() - 0.5) * 0.5 : 3.22 + (randomMap() - 0.5) * 0.36;
    const radius = (0.92 + randomMap() * 0.28) * scale;
    const center = new THREE.Vector3(
      x + Math.cos(angle) * ring * scale,
      base + crownY * scale,
      z + Math.sin(angle) * ring * scale
    );
    for (let leaf = 0; leaf < 12; leaf++) {
      const leafAngle = randomMap() * Math.PI * 2;
      const spread = randomMap() * radius * 0.62;
      dummy.position.set(
        center.x + Math.cos(leafAngle) * spread,
        center.y + (randomMap() - 0.5) * radius * 0.7,
        center.z + Math.sin(leafAngle) * spread
      );
      dummy.rotation.set(
        (randomMap() - 0.5) * 1.0,
        leafAngle + (randomMap() - 0.5) * 0.8,
        (randomMap() - 0.5) * 0.85
      );
      const leafScale = 0.72 + randomMap() * 0.58;
      dummy.scale.set(radius * 0.68 * leafScale, radius * 0.82 * leafScale, 1);
      dummy.updateMatrix();
      foliage.setMatrixAt(foliageCount, dummy.matrix);
      const shade = 0.78 + randomMap() * 0.38;
      foliage.setColorAt(foliageCount, new THREE.Color(0.62 * shade, 0.92 * shade, 0.42 * shade));
      foliageCount++;
    }
  }
  treesPlaced++;
}
trunks.count = treesPlaced;
branches.count = branchCount;
foliage.count = foliageCount;
trunks.castShadow = branches.castShadow = foliage.castShadow = true;
trunks.receiveShadow = branches.receiveShadow = foliage.receiveShadow = true;
scene.add(trunks, branches, foliage);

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
    const nextX = THREE.MathUtils.clamp(player.position.x + (moveX / magnitude) * speed * delta, -48, 48);
    const nextZ = THREE.MathUtils.clamp(player.position.z + (moveZ / magnitude) * speed * delta, -48, 48);
    // Resolve each axis separately so the player can slide along tree trunks and rocks.
    if (canOccupyMapPosition(nextX, player.position.z)) player.position.x = nextX;
    if (canOccupyMapPosition(player.position.x, nextZ)) player.position.z = nextZ;
    player.rotation.y = Math.atan2(moveX, moveZ);
  }
  player.position.y = terrainHeight(player.position.x, player.position.z);
  target.set(player.position.x, player.position.y + 1.35, player.position.z);
  updateCamera();
  renderer.render(scene, camera);
}
animate();
