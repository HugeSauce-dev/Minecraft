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

// Match the exact triangles used by the rendered terrain grid. Grass placement
// must use this surface height rather than the unsampled analytic height, or
// clumps can float or be buried between terrain vertices.
function plainsSurfaceHeight(x, z) {
  const halfSize = WORLD_HALF_SIZE;
  const segments = 160;
  const gx = THREE.MathUtils.clamp((x + halfSize) / (halfSize * 2) * segments, 0, segments);
  const gz = THREE.MathUtils.clamp((z + halfSize) / (halfSize * 2) * segments, 0, segments);
  const ix = Math.min(segments - 1, Math.floor(gx));
  const iz = Math.min(segments - 1, Math.floor(gz));
  const fx = gx - ix;
  const fz = gz - iz;
  const x0 = -halfSize + ix * (halfSize * 2 / segments);
  const x1 = x0 + halfSize * 2 / segments;
  const z0 = -halfSize + iz * (halfSize * 2 / segments);
  const z1 = z0 + halfSize * 2 / segments;
  const h00 = plainsHeight(x0, z0);
  const h10 = plainsHeight(x1, z0);
  const h01 = plainsHeight(x0, z1);
  const h11 = plainsHeight(x1, z1);
  // The terrain indices split each cell along the h10-to-h01 diagonal.
  if (fx + fz <= 1) return h00 * (1 - fx - fz) + h10 * fx + h01 * fz;
  return h10 * (1 - fz) + h01 * (1 - fx) + h11 * (fx + fz - 1);
}

async function loadPhotorealisticGroundMaps(material) {
  // Poly Haven Grass Ground (CC0), 1K maps. Keep the local procedural texture
  // as an immediate/offline fallback while the scanned PBR maps load.
  const loader = new THREE.TextureLoader();
  const maps = [
    ['map', 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/grass_ground/grass_ground_diff_1k.jpg'],
    ['normalMap', 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/grass_ground/grass_ground_nor_gl_1k.jpg'],
    ['roughnessMap', 'https://dl.polyhaven.org/file/ph-assets/Textures/jpg/1k/grass_ground/grass_ground_rough_1k.jpg']
  ];
  const loaded = await Promise.allSettled(maps.map(async ([kind, url]) => {
    const texture = await loader.loadAsync(url);
    texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
    texture.repeat.set(104, 104);
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    texture.generateMipmaps = true;
    texture.minFilter = THREE.LinearMipmapLinearFilter;
    if (kind === 'map') texture.colorSpace = THREE.SRGBColorSpace;
    material[kind] = texture;
    return texture;
  }));
  const failures = loaded.filter(result => result.status === 'rejected');
  if (failures.length) {
    console.warn('Some scanned ground PBR maps did not load; procedural fallback remains active.', failures);
    return false;
  }
  material.bumpMap = null;
  material.normalScale.set(0.8, 0.8);
  material.roughness = 1;
  material.needsUpdate = true;
  return true;
}

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function createPlainsGroundTexture() {
  // A tiled, multi-scale grassland surface. The texture is generated locally so
  // it has no remote dependency and stays small enough for mobile devices.
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d', { alpha: false });
  const random = seededRandom(731942);
  ctx.fillStyle = '#647b3e';
  ctx.fillRect(0, 0, size, size);

  // Large irregular vegetation and exposed-soil regions.
  const patches = [
    ['#81904c', 0.42], ['#4d6734', 0.34], ['#a49a65', 0.20],
    ['#3d592f', 0.18], ['#b0a575', 0.12], ['#6d8240', 0.38]
  ];
  for (let i = 0; i < 5200; i++) {
    const [tone, alpha] = patches[Math.floor(random() * patches.length)];
    const x = random() * size, y = random() * size;
    const radius = 2 + random() * 30;
    ctx.globalAlpha = alpha * (0.35 + random() * 0.65);
    ctx.fillStyle = tone;
    ctx.beginPath();
    ctx.ellipse(x, y, radius * (0.7 + random() * 1.8), radius * (0.35 + random()), random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine mottling, dry stems, leaf litter and tiny soil grains.
  for (let i = 0; i < 105000; i++) {
    const x = random() * size, y = random() * size;
    const pick = random();
    ctx.globalAlpha = 0.10 + random() * 0.28;
    ctx.strokeStyle = pick < 0.16 ? '#c3ad78' : pick < 0.34 ? '#394d29' : pick < 0.68 ? '#a5b56b' : '#526b35';
    ctx.lineWidth = 0.35 + random() * 0.9;
    const length = 1 + random() * 7;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.quadraticCurveTo(x + (random() - 0.5) * 2, y - length * 0.5, x + (random() - 0.5) * 4, y - length);
    ctx.stroke();
  }
  for (let i = 0; i < 5200; i++) {
    ctx.globalAlpha = 0.16 + random() * 0.34;
    ctx.fillStyle = random() < 0.52 ? '#c1ad7c' : '#343b2b';
    const x = random() * size, y = random() * size;
    const r = 0.35 + random() * 1.6;
    ctx.beginPath();
    ctx.ellipse(x, y, r * (0.7 + random()), r, random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(104, 104);
  texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;

  // Reuse the fine surface grain as subtle micro-relief, not as a deep bump.
  return texture;
}
async function loadPlainsBiome() {
  const status = document.querySelector('.map-status');
  try {
    if (status) status.textContent = 'Generating plains biome…';
    const world = new THREE.Group();
    world.name = 'VoxelCraft Plains • original procedural world';
    // Shared transform helper used for every instanced terrain prop.
    const dummy = new THREE.Object3D();
    // Deterministic world RNG shared by grass, trees, and stones.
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
      map: groundTexture, bumpMap: groundTexture, bumpScale: 0.075, vertexColors: true, roughness: 1, metalness: 0,
      side: THREE.DoubleSide
    });
    loadPhotorealisticGroundMaps(terrainMaterial).then((loaded) => {
      if (loaded) {
        const mapStatus = document.querySelector('.map-status');
        if (mapStatus) mapStatus.textContent = 'Plains biome ready · scanned PBR ground';
      }
    }).catch((error) => console.warn('Scanned ground maps unavailable; using local fallback.', error));
    const ground = new THREE.Mesh(terrainGeometry, terrainMaterial);
    ground.name = 'Walkable Plains Terrain Surface';
    ground.receiveShadow = true;
    world.add(ground);
    terrainMeshes.push(ground);

    // Publish the walkable terrain before waiting for optional remote GLB assets.
    // This lets the renderer show the world immediately, even on slow mobile links.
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

    // Mobile-first procedural 3D grass ground cover.
    // Each instanced tuft contains six curved, tapered blades with vertex
    // shading. One draw call renders the entire layer; no per-frame updates,
    // shadows, transparency sorting, or external downloads are required.
    {
      const bladeVertices = [];
      const bladeColors = [];
      const bladeIndices = [];
      const bladeHeight = 0.68;
      const bladePalette = [0x42652b, 0x628b37, 0x82a94a];
      const pushVertex = (x, y, z, colorHex) => {
        bladeVertices.push(x, y, z);
        const c = new THREE.Color(colorHex);
        bladeColors.push(c.r, c.g, c.b);
      };
      for (let blade = 0; blade < 6; blade++) {
        const angle = blade * Math.PI / 3 + 0.13;
        const forwardX = Math.cos(angle);
        const forwardZ = Math.sin(angle);
        const sideX = -forwardZ;
        const sideZ = forwardX;
        const bend = 0.12 + (blade % 3) * 0.035;
        const base = bladeVertices.length / 3;
        // Broad base, narrowed middle, and a pointed, gently leaning tip.
        const sections = [
          { y: 0, width: 0.070, lean: 0, tone: bladePalette[0] },
          { y: bladeHeight * 0.48, width: 0.043, lean: bend * 0.45, tone: bladePalette[1] },
          { y: bladeHeight, width: 0.002, lean: bend, tone: bladePalette[2] }
        ];
        for (const section of sections) {
          const cx = forwardX * section.lean;
          const cz = forwardZ * section.lean;
          pushVertex(cx - sideX * section.width, section.y, cz - sideZ * section.width, section.tone);
          pushVertex(cx + sideX * section.width, section.y, cz + sideZ * section.width, section.tone);
        }
        bladeIndices.push(
          base, base + 1, base + 2,
          base + 1, base + 3, base + 2,
          base + 2, base + 3, base + 4,
          base + 3, base + 5, base + 4
        );
      }
      const bladeGeometry = new THREE.BufferGeometry();
      bladeGeometry.setAttribute('position', new THREE.Float32BufferAttribute(bladeVertices, 3));
      bladeGeometry.setAttribute('color', new THREE.Float32BufferAttribute(bladeColors, 3));
      bladeGeometry.setIndex(bladeIndices);
      bladeGeometry.computeVertexNormals();
      const bladeMaterial = new THREE.MeshStandardMaterial({
        vertexColors: true,
        side: THREE.DoubleSide,
        roughness: 1,
        metalness: 0
      });
      const tuftCount = 9000;
      const groundCover = new THREE.InstancedMesh(bladeGeometry, bladeMaterial, tuftCount);
      groundCover.frustumCulled = false;
      const tuftColor = new THREE.Color();
      for (let i = 0; i < tuftCount; i++) {
        let x, z;
        if (random() < 0.88) {
          // Concentrate dense, readable grass around the playable area.
          const radius = Math.sqrt(random()) * 38;
          const angle = random() * Math.PI * 2;
          x = Math.cos(angle) * radius;
          z = Math.sin(angle) * radius;
        } else {
          x = (random() - 0.5) * (WORLD_SIZE - 20);
          z = (random() - 0.5) * (WORLD_SIZE - 20);
        }
        const y = plainsSurfaceHeight(x, z);
        dummy.position.set(x, y + 0.012, z);
        const scale = 0.78 + random() * 0.62;
        dummy.scale.set(scale, scale * (0.78 + random() * 0.38), scale);
        dummy.rotation.set(0, random() * Math.PI * 2, 0);
        dummy.updateMatrix();
        groundCover.setMatrixAt(i, dummy.matrix);
        const variation = 0.82 + random() * 0.32;
        tuftColor.setRGB(variation, variation, variation);
        groundCover.setColorAt(i, tuftColor);
      }
      groundCover.instanceMatrix.needsUpdate = true;
      if (groundCover.instanceColor) groundCover.instanceColor.needsUpdate = true;
      groundCover.name = 'Mobile optimized curved 3D grass ground cover';
      world.add(groundCover);
      console.info('Created mobile grass ground cover:', tuftCount, 'tufts, six curved blades per tuft');
    }

    if (status) status.textContent = 'Terrain ready · loading scanned grass…';

    // Real Poly Haven Grass Medium 02 (CC0): five scanned grass clump variants.
    // Dense instancing creates a continuous-looking grassland layer with only
    // five draw calls. Grass remains optional so terrain can still load offline.
    let scannedGrassLoaded = false;
    try {
      if (status) status.textContent = 'Loading scanned 3D grass…';
    const grassAsset = await new GLTFLoader().loadAsync('/models/grass_medium_02.glb');
    grassAsset.scene.updateMatrixWorld(true);
    const grassVariants = [];
    grassAsset.scene.traverse((node) => {
      if (!node.isMesh || !node.geometry || !node.material) return;
      const geometry = node.geometry.clone();
      const bakedTransform = node.matrixWorld.clone();
      // The source GLB stores its five clumps as translated sibling nodes.
      // Bake rotation/scale but discard the layout translation so every
      // variation can be safely instanced from a shared ground-level origin.
      bakedTransform.setPosition(0, 0, 0);
      geometry.applyMatrix4(bakedTransform);
      geometry.computeBoundingBox();
      if (!geometry.boundingBox || !Number.isFinite(geometry.boundingBox.min.y)) {
        throw new Error('Grass model contains invalid vertex bounds');
      }
      // Normalize each variant's pivot: centered over its footprint, with its
      // lowest vertex exactly at y=0. This prevents buried/floating instances.
      const bounds = geometry.boundingBox;
      geometry.translate(
        -(bounds.min.x + bounds.max.x) * 0.5,
        -bounds.min.y,
        -(bounds.min.z + bounds.max.z) * 0.5
      );
      geometry.computeBoundingSphere();
      const sourceMaterial = Array.isArray(node.material) ? node.material[0] : node.material;
      const material = sourceMaterial.clone();
      material.side = THREE.DoubleSide;
      material.alphaTest = Math.max(material.alphaTest || 0, 0.4);
      material.transparent = false;
      material.depthWrite = true;
      material.roughness = 1;
      material.color.set(0xffffff);
      material.needsUpdate = true;
      grassVariants.push({ geometry, material });
    });
    if (grassVariants.length !== 5) {
      throw new Error('Grass model validation failed: expected five scanned clump variations, found ' + grassVariants.length);
    }
    const patchCenters = Array.from({ length: 90 }, () => ({
      x: (random() - 0.5) * (WORLD_SIZE - 20),
      z: (random() - 0.5) * (WORLD_SIZE - 20)
    }));
    // Mobile-safe grass budget: 300 instances per variation (1,500 total).
    // The previous 25,000-instance layer overwhelmed some phone GPUs and could
    // trigger WebGL context loss or browser termination.
    const clumpsPerVariant = 300;
    grassVariants.forEach(({ geometry, material }, variantIndex) => {
      const grass = new THREE.InstancedMesh(geometry, material, clumpsPerVariant);
      // Avoid a bad imported-model bounding sphere hiding the entire grass layer.
      grass.frustumCulled = false;
      for (let i = 0; i < clumpsPerVariant; i++) {
        let x = 0;
        let z = 0;
        for (let attempt = 0; attempt < 14; attempt++) {
          if (random() < 0.68) {
            const center = patchCenters[Math.floor(random() * patchCenters.length)];
            const radius = Math.sqrt(random()) * (12 + random() * 12);
            const angle = random() * Math.PI * 2;
            x = THREE.MathUtils.clamp(center.x + Math.cos(angle) * radius, -WORLD_PROP_LIMIT, WORLD_PROP_LIMIT);
            z = THREE.MathUtils.clamp(center.z + Math.sin(angle) * radius, -WORLD_PROP_LIMIT, WORLD_PROP_LIMIT);
          } else {
            x = (random() - 0.5) * (WORLD_SIZE - 20);
            z = (random() - 0.5) * (WORLD_SIZE - 20);
          }
          if (Math.hypot(x, z) >= 14) break;
        }
        const y = plainsSurfaceHeight(x, z);
        dummy.position.set(x, y + 0.012, z);
        const scale = 1.65 + random() * 0.65;
        dummy.scale.setScalar(scale);
        dummy.rotation.set(0, random() * Math.PI * 2, 0);
        dummy.updateMatrix();
        grass.setMatrixAt(i, dummy.matrix);
      }
      grass.instanceMatrix.needsUpdate = true;
      grass.computeBoundingSphere();
      grass.name = 'Poly Haven scanned grass variation ' + (variantIndex + 1);
      world.add(grass);
    });
      scannedGrassLoaded = true;
      console.info('Loaded mobile-safe scanned grass variations:', clumpsPerVariant * grassVariants.length, 'instances');
    } catch (grassError) {
      console.error('Scanned grass unavailable; keeping generated plains terrain playable:', grassError);
      if (status) status.textContent = 'Plains terrain ready · grass model unavailable';
    }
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
    if (status) status.textContent = scannedGrassLoaded
      ? 'Plains biome ready · 1,500 scanned grass clumps'
      : 'Plains terrain ready · scanned grass model failed to load';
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
