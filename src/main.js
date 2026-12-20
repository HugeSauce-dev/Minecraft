import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import './style.css';

const app = document.querySelector('#app');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb9d8ed);
scene.fog = new THREE.Fog(0xb9d8ed, 330, 650);

const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 700);
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'low-power' });
// Cap internal resolution to avoid excessive fill-rate and memory use on phones.
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.35));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.12;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.domElement.className = 'map-canvas';
renderer.domElement.setAttribute('aria-label', 'Interactive 360 by 360 meter 3D rolling terrain');
app.prepend(renderer.domElement);

// The new terrain GLB uses Meshopt-compressed geometry and KTX2 textures.
const ktx2Loader = new KTX2Loader()
  .setTranscoderPath(new URL('/basis/', document.baseURI).href)
  .detectSupport(renderer);

const gltfLoader = new GLTFLoader();
gltfLoader.setKTX2Loader(ktx2Loader);
gltfLoader.setMeshoptDecoder(MeshoptDecoder);
const modelCache = new Map();
function loadModel(url) {
  if (!modelCache.has(url)) {
    modelCache.set(url, (async () => {
      const assetUrl = new URL(url, document.baseURI);
      const response = await fetch(assetUrl.href, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`Terrain asset request failed: HTTP ${response.status} at ${assetUrl.pathname}`);
      }
      const data = await response.arrayBuffer();
      if (data.byteLength < 20) throw new Error('Terrain GLB response was empty or truncated');
      const resourcePath = new URL('.', assetUrl).href;
      return await new Promise((resolve, reject) => {
        gltfLoader.parse(data, resourcePath, (gltf) => resolve(gltf.scene), (error) => {
          reject(new Error(`Terrain GLB parse failed: ${error?.message || error || 'unknown GLTF error'}`));
        });
      });
    })());
  }
  return modelCache.get(url);
}

scene.add(new THREE.HemisphereLight(0xe8f5ff, 0x76634b, 1.65));
const sun = new THREE.DirectionalLight(0xfff3dc, 2.6);
sun.position.set(-45, 80, 35);
sun.castShadow = true;
sun.shadow.mapSize.set(512, 512);
sun.shadow.camera.left = -190;
sun.shadow.camera.right = 190;
sun.shadow.camera.top = 190;
sun.shadow.camera.bottom = -190;
sun.shadow.bias = -0.00025;
scene.add(sun);

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

// Shared deterministic placement state for lightweight map decorations and collision.
const randomMap = seededRandom(0x51a7c3);
const mapObstacles = [];

function addUv2(geometry) {
  const uv = geometry.attributes.uv;
  if (uv && !geometry.attributes.uv2) geometry.setAttribute('uv2', new THREE.BufferAttribute(uv.array.slice(), 2));
  return geometry;
}
function loadGroundPbr(folder, material, repeatX, repeatY) {
  const loader = new THREE.TextureLoader();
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
    loadMap('normal').catch(() => null),
    loadMap('roughness').catch(() => null),
    loadMap('ao').catch(() => null),
    loadMap('height').catch(() => null),
    loadMap('opacity').catch(() => null)
  ]).then(([albedo, normal, roughness, ao, height, opacity]) => {
    material.map = albedo;
    if (normal) material.normalMap = normal;
    if (roughness) material.roughnessMap = roughness;
    if (ao) {
      material.aoMap = ao;
      material.aoMapIntensity = 0.82;
    }
    // Use the scanned grayscale height/displacement map for fine surface relief.
    if (height) {
      material.bumpMap = height;
      material.bumpScale = folder === 'grass' ? 0.075 : folder === 'dirt' ? 0.12 : 0.08;
    }
    if (opacity) {
      material.alphaMap = opacity;
      material.alphaTest = 0.38;
      material.transparent = false;
      material.depthWrite = true;
    }
    material.needsUpdate = true;
  }).catch((error) => {
    console.warn(`Could not load ${folder} PBR textures; using the terrain's base material.`, error);
  });
}

let importedTerrainMeshes = [];
const terrainProbe = new THREE.Raycaster();
let terrainCacheKey = '';
let terrainCacheHeight = 0;
let importedTerrainBounds = null;
function terrainHeight(x, z) {
  if (!importedTerrainMeshes.length || !importedTerrainBounds) return 0;
  // Sample at half-metre intervals so the dense terrain mesh is not raycast
  // on every rendered frame while the player stands or walks within a cell.
  const key = `${Math.round(x * 2)}:${Math.round(z * 2)}`;
  if (key === terrainCacheKey) return terrainCacheHeight;
  // Cast well above the complete terrain bounds. A missed ray must never
  // place the player at the bottom of a hill, where the camera can be buried.
  const size = importedTerrainBounds.getSize(new THREE.Vector3());
  const originY = importedTerrainBounds.max.y + Math.max(100, size.y + 50);
  terrainProbe.set(new THREE.Vector3(x, originY, z), new THREE.Vector3(0, -1, 0));
  terrainProbe.near = 0;
  terrainProbe.far = size.y + Math.max(200, size.y + 100);
  const hit = terrainProbe.intersectObjects(importedTerrainMeshes, true)[0];
  if (hit) {
    terrainCacheKey = key;
    terrainCacheHeight = hit.point.y;
    return terrainCacheHeight;
  }
  // Keep the player above the visible terrain if an unusual mesh cannot be
  // raycast (for example, malformed source normals or an edge outside bounds).
  return importedTerrainBounds.max.y + 1;
}

// Decorative grass-blade and stone props are intentionally disabled. The PBR grass ground surface remains.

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
  const x = randomMap() * 308 - 154;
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
trunks.castShadow = branches.castShadow = true;
foliage.castShadow = false;
trunks.receiveShadow = branches.receiveShadow = foliage.receiveShadow = true;
scene.add(trunks, branches, foliage);

// Flowers removed: keep the terrain clear and uncluttered.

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

async function installRollingHillMap() {
  try {
    const mapRoot = await loadModel('/models/rolling-hill.glb');
    // Inspect the actual GLB bounds before orienting it. Terrain exports are
    // not consistent about their up axis, so use the shortest axis as elevation.
    mapRoot.rotation.set(0, 0, 0);
    mapRoot.scale.setScalar(1);
    mapRoot.updateMatrixWorld(true);
    const sourceBounds = new THREE.Box3().setFromObject(mapRoot);
    const sourceSize = sourceBounds.getSize(new THREE.Vector3());
    const axes = [
      { axis: 'X', size: sourceSize.x },
      { axis: 'Y', size: sourceSize.y },
      { axis: 'Z', size: sourceSize.z }
    ].sort((a, b) => a.size - b.size);
    const verticalAxis = axes[0].axis;
    if (verticalAxis === 'Z') mapRoot.rotation.x = -Math.PI / 2;
    else if (verticalAxis === 'X') mapRoot.rotation.z = Math.PI / 2;
    // Y-up assets need no rotation.
    mapRoot.updateMatrixWorld(true);
    // Normalize exported GLB units to the game's 360 m map footprint.
    // Some terrain exporters store dimensions in centimetres or normalized units,
    // so do not reject a valid terrain merely because its source units are small.
    const orientedBounds = new THREE.Box3().setFromObject(mapRoot);
    const orientedSize = orientedBounds.getSize(new THREE.Vector3());
    const horizontalExtent = Math.max(orientedSize.x, orientedSize.z);
    if (!Number.isFinite(horizontalExtent) || horizontalExtent <= 0 ||
        !Number.isFinite(orientedSize.y) || orientedSize.y <= 0) {
      throw new Error(`Invalid rolling-hill source dimensions: ${orientedSize.toArray().join(', ')}`);
    }
    const mapScale = 360 / horizontalExtent;
    mapRoot.scale.setScalar(mapScale);
    mapRoot.updateMatrixWorld(true);
    const bounds = new THREE.Box3().setFromObject(mapRoot);
    const center = bounds.getCenter(new THREE.Vector3());
    mapRoot.position.x -= center.x;
    mapRoot.position.z -= center.z;
    mapRoot.position.y -= bounds.min.y;
    mapRoot.updateMatrixWorld(true);
    mapRoot.visible = true;
    mapRoot.traverse((node) => {
      node.visible = true;
      if (node.isMesh && node.geometry) {
        // Large terrain receives shadows but does not waste time rendering its own shadow map.
        node.castShadow = false;
        node.receiveShadow = true;
        // Avoid mobile frustum false-negatives on the large imported terrain mesh.
        node.frustumCulled = false;
        if (!node.geometry.attributes.normal) node.geometry.computeVertexNormals();
        node.geometry.computeBoundingBox();
        node.geometry.computeBoundingSphere();
        if (!node.material) node.material = new THREE.MeshStandardMaterial({
          color: 0x82966a, roughness: 1, side: THREE.DoubleSide
        });
        const materials = Array.isArray(node.material) ? node.material : [node.material];
        for (const material of materials) {
          if (!material) continue;
          material.visible = true;
          // The source terrain contains inconsistent face normals; render both sides.
          material.side = THREE.DoubleSide;
          material.transparent = false;
          material.opacity = 1;
          material.depthWrite = true;
          material.needsUpdate = true;
        }
        importedTerrainMeshes.push(node);
      }
    });
    if (!importedTerrainMeshes.length) throw new Error('Rolling hill GLB contains no mesh terrain');
    scene.add(mapRoot);
    mapRoot.updateMatrixWorld(true);
    importedTerrainBounds = new THREE.Box3().setFromObject(mapRoot);
    const terrainSize = importedTerrainBounds.getSize(new THREE.Vector3());
    if (!terrainSize.toArray().every(Number.isFinite) ||
        terrainSize.x < 300 || terrainSize.z < 300 || terrainSize.y <= 0) {
      throw new Error(`Invalid normalized rolling-hill dimensions: ${terrainSize.toArray().join(', ')}`);
    }
    terrainCacheKey = '';
    // Recompute world transforms before the first terrain sample, then spawn
    // over the center of the imported map instead of trusting the old flat-map Y.
    mapRoot.updateMatrixWorld(true);
    terrainCacheKey = '';
    player.position.set(0, terrainHeight(0, 0), 0);
    target.set(player.position.x, player.position.y + 1.35, player.position.z);
    distance = 18;
    updateCamera();
    const status = document.querySelector('.map-status');
    if (status) status.textContent = 'Terrain loaded';
    console.info('Installed CC0 rolling-hill terrain.', {
      meshCount: importedTerrainMeshes.length,
      sourceSize: sourceSize.toArray(),
      verticalAxis,
      bounds: terrainSize.toArray()
    });
  } catch (error) {
    const status = document.querySelector('.map-status');
    if (status) status.textContent = `Map failed: ${error?.message || 'unknown loading error'}`;
    console.error('Could not load the required rolling-hill map.', error);
  }
}
installRollingHillMap();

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
    // Invisible perimeter barrier: keep the player's center 10 m inside the 360 m map edge.
    const boundary = 360 / 2 - 10;
    const nextX = THREE.MathUtils.clamp(player.position.x + (moveX / magnitude) * speed * delta, -boundary, boundary);
    const nextZ = THREE.MathUtils.clamp(player.position.z + (moveZ / magnitude) * speed * delta, -boundary, boundary);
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
