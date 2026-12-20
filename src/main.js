import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import './style.css';

const app = document.querySelector('#app');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0xb9d8ed);
scene.fog = new THREE.Fog(0xb9d8ed, 520, 1050);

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
renderer.domElement.setAttribute('aria-label', 'Interactive 360 by 360 meter Highland Trail map');
app.prepend(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xe8f5ff, 0x76634b, 1.65));
const sun = new THREE.DirectionalLight(0xfff3dc, 2.6);
sun.position.set(-45, 80, 35);
sun.castShadow = false;
sun.shadow.mapSize.set(512, 512);
sun.shadow.camera.left = -190;
sun.shadow.camera.right = 190;
sun.shadow.camera.top = 190;
sun.shadow.camera.bottom = -190;
sun.shadow.bias = -0.00025;
scene.add(sun);

// Highland Trail is the sole map asset. Its package is verified and installed at build time.
const mapObstacles = [];
let player = null;
const terrainMeshes = [];
let terrainBounds = null;
let mapReady = false;
const terrainRaycaster = new THREE.Raycaster();
const terrainDown = new THREE.Vector3(0, -1, 0);
function terrainHeight(x, z) {
  if (!mapReady || terrainMeshes.length === 0 || !terrainBounds) return null;
  const rayTop = terrainBounds.max.y + 40;
  terrainRaycaster.set(new THREE.Vector3(x, rayTop, z), terrainDown);
  terrainRaycaster.near = 0;
  terrainRaycaster.far = terrainBounds.max.y - terrainBounds.min.y + 80;
  const hits = terrainRaycaster.intersectObjects(terrainMeshes, false);
  return hits.length && Number.isFinite(hits[0].point.y) ? hits[0].point.y : null;
}
async function loadHighlandTrail() {
  const status = document.querySelector('.map-status');
  try {
    if (status) status.textContent = 'Loading Highland Trail…';
    const mapUrl = new URL('/models/highland-trail.glb', window.location.origin).href;
    const response = await fetch(mapUrl, { cache: 'no-cache' });
    if (!response.ok) throw new Error('Could not fetch /models/highland-trail.glb (HTTP ' + response.status + ')');
    const modelBytes = await response.arrayBuffer();
    if (modelBytes.byteLength < 20 || new DataView(modelBytes).getUint32(0, true) !== 0x46546c67) {
      throw new Error('The deployed /models/highland-trail.glb is not a valid GLB file (received ' + modelBytes.byteLength + ' bytes)');
    }
    const loader = new GLTFLoader();
    const gltf = await loader.parseAsync(modelBytes, new URL('/', window.location.origin).href);
    const mapRoot = gltf.scene;
    // Preserve the GLB's real 3D proportions. The previous non-uniform scale
    // enlarged X/Z by ~11–14x but left Y at 1x, flattening hills into a sheet.
    // Uniform scaling keeps slopes, trees, rocks, and terrain relief proportional.
    const mapScale = 360 / 32;
    mapRoot.scale.setScalar(mapScale);
    mapRoot.position.set(0, 0, 0);
    mapRoot.updateMatrixWorld(true);
    const sourceBounds = new THREE.Box3().setFromObject(mapRoot);
    mapRoot.position.y -= sourceBounds.min.y;
    mapRoot.updateMatrixWorld(true);
    mapRoot.traverse((node) => {
      if (!node.isMesh || !node.geometry) return;
      node.geometry.computeBoundingBox();
      const bounds = new THREE.Box3().setFromObject(node);
      const size = bounds.getSize(new THREE.Vector3());
      const terrainLabel = (node.name + ' ' + (node.geometry.name || '')).toLowerCase();
      if (/terrain surface|sampled collision geometry/.test(terrainLabel) && !/terrain edge|not a walkable/.test(terrainLabel)) {
        terrainMeshes.push(node);
        node.receiveShadow = true;
      } else if (/pine trunk|mossy hill boulder/i.test(node.name)) {
        const center = bounds.getCenter(new THREE.Vector3());
        const radius = THREE.MathUtils.clamp(Math.max(size.x, size.z) * 0.34, 0.8, 2.4);
        mapObstacles.push({ x: center.x, z: center.z, radius });
      }
      // Imported GLBs can contain tight/invalid bounds or back-face winding that
      // makes terrain disappear on mobile GPUs. Keep meshes renderable and avoid
      // relying on GLB frustum bounds; calculate normals only when absent.
      node.visible = true;
      node.frustumCulled = false;
      node.castShadow = false;
      if (!node.geometry.attributes.normal) node.geometry.computeVertexNormals();
      if (Array.isArray(node.material)) node.material.forEach((material) => {
        material.side = THREE.DoubleSide;
        material.visible = true;
        material.needsUpdate = true;
      });
      else if (node.material) {
        node.material.side = THREE.DoubleSide;
        node.material.visible = true;
        node.material.needsUpdate = true;
      }
    });
    // Some GLB exporters put the descriptive name on the mesh geometry while
    // the Three.js object receives a generated node name. If that happens, use
    // the largest non-edge horizontal mesh as the walkable surface.
    if (terrainMeshes.length === 0) {
      let largestFootprint = 0;
      mapRoot.traverse((node) => {
        if (!node.isMesh || !node.geometry || /terrain edge|not a walkable/i.test(node.name + ' ' + (node.geometry.name || ''))) return;
        const bounds = new THREE.Box3().setFromObject(node);
        const size = bounds.getSize(new THREE.Vector3());
        const footprint = size.x * size.z;
        if (Number.isFinite(footprint) && footprint > largestFootprint) {
          largestFootprint = footprint;
          terrainMeshes.push(node);
        }
      });
      if (terrainMeshes.length) console.warn('Highland Trail: selected walkable surface by largest mesh footprint fallback.');
    }
    if (terrainMeshes.length === 0) throw new Error('Walkable terrain surface was missing: no terrain mesh or valid fallback mesh was found in Highland Trail GLB');

    // Center the walkable terrain itself at world origin. The source GLB may
    // contain an offset root, so centering only the overall scene is unsafe.
    mapRoot.updateMatrixWorld(true);
    const sourceTerrainBounds = new THREE.Box3();
    for (const mesh of terrainMeshes) sourceTerrainBounds.union(new THREE.Box3().setFromObject(mesh));
    if (sourceTerrainBounds.isEmpty()) throw new Error('Walkable terrain has empty source bounds');
    const terrainCenter = sourceTerrainBounds.getCenter(new THREE.Vector3());
    mapRoot.position.x -= terrainCenter.x;
    mapRoot.position.z -= terrainCenter.z;
    for (const obstacle of mapObstacles) {
      obstacle.x -= terrainCenter.x;
      obstacle.z -= terrainCenter.z;
    }
    mapRoot.updateMatrixWorld(true);

    scene.add(mapRoot);
    mapRoot.visible = true;
    mapRoot.traverse((node) => { if (node.isMesh) node.visible = true; });
    mapRoot.updateMatrixWorld(true);
    terrainBounds = new THREE.Box3();
    for (const mesh of terrainMeshes) terrainBounds.union(new THREE.Box3().setFromObject(mesh));
    const terrainSize = terrainBounds.getSize(new THREE.Vector3());
    if (terrainBounds.isEmpty() || !Number.isFinite(terrainBounds.min.y) ||
        terrainSize.x < 100 || terrainSize.z < 100 || terrainSize.y <= 0) {
      throw new Error('Walkable terrain has invalid or undersized world bounds: ' + terrainSize.toArray().join(', '));
    }

    // Enable ray queries now that the terrain meshes and bounds are ready.
    // Player movement remains gated until a safe spawn is selected below.
    mapReady = true;

    // Search outward from the true terrain center. This avoids assuming that
    // the GLB origin or the center of the map is a valid walkable spawn.
    const spawnCandidates = [];
    for (let ring = 0; ring <= 4; ring++) {
      const offset = ring * 12;
      for (let gx = -ring; gx <= ring; gx++) {
        for (let gz = -ring; gz <= ring; gz++) {
          if (Math.max(Math.abs(gx), Math.abs(gz)) !== ring) continue;
          const x = THREE.MathUtils.clamp(gx * 12, terrainBounds.min.x + 8, terrainBounds.max.x - 8);
          const z = THREE.MathUtils.clamp(gz * 12, terrainBounds.min.z + 8, terrainBounds.max.z - 8);
          spawnCandidates.push({ x, z, distance: x * x + z * z });
        }
      }
    }
    spawnCandidates.sort((a, b) => a.distance - b.distance);
    const safeSpawn = spawnCandidates.find(({ x, z }) =>
      mapObstacles.every((obstacle) => {
        const dx = x - obstacle.x;
        const dz = z - obstacle.z;
        const minimum = 0.55 + obstacle.radius;
        return dx * dx + dz * dz >= minimum * minimum;
      }) && Number.isFinite(terrainHeight(x, z))
    );
    if (!safeSpawn) throw new Error('Could not find a safe spawn point on the verified walkable terrain surface');

    // Only enable movement after a real terrain ray hit is confirmed.
    const spawnY = terrainHeight(safeSpawn.x, safeSpawn.z);
    player.position.set(safeSpawn.x, spawnY + 0.18, safeSpawn.z);
    player.visible = true;
    target.set(player.position.x, player.position.y + 1.35, player.position.z);
    mapReady = true;
    if (status) status.textContent = 'Highland Trail ready';
    updateCamera();
  } catch (error) {
    mapReady = false;
    if (player) player.visible = false;
    console.error('Highland Trail map failed to load:', error);
    if (status) status.textContent = 'Map failed: ' + (error?.message || 'unknown loading error');
  }
}


// Flowers removed: keep the terrain clear and uncluttered.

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
loadHighlandTrail();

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
    const boundaryX = terrainBounds ? Math.max(0, Math.min(Math.abs(terrainBounds.min.x), Math.abs(terrainBounds.max.x)) - 10) : 170;
    const boundaryZ = terrainBounds ? Math.max(0, Math.min(Math.abs(terrainBounds.min.z), Math.abs(terrainBounds.max.z)) - 10) : 170;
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
