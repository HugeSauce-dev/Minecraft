import * as THREE from 'three';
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
renderer.domElement.setAttribute('aria-label', 'Interactive 360 by 360 meter realistic plains biome');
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

// Original VoxelCraft Plains biome: generated locally at runtime, with no external map dependency.
const mapObstacles = [];
let player = null;
const terrainMeshes = [];
let terrainBounds = null;
let mapReady = false;
const terrainRaycaster = new THREE.Raycaster();
const terrainDown = new THREE.Vector3(0, -1, 0);

function plainsHeight(x, z) {
  // Low-frequency, low-amplitude undulation: broad natural plains, not rolling hills.
  return 1.05
    + Math.sin(x * 0.018 + Math.sin(z * 0.012) * 0.7) * 1.05
    + Math.cos(z * 0.021 - x * 0.008) * 0.72
    + Math.sin((x + z) * 0.043) * 0.22
    + Math.cos((x - z) * 0.037) * 0.16;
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

async function loadPlainsBiome() {
  const status = document.querySelector('.map-status');
  try {
    if (status) status.textContent = 'Generating plains biome…';
    const world = new THREE.Group();
    world.name = 'VoxelCraft Plains • original procedural world';
    const segments = 120;
    const halfSize = 180;
    const positions = [];
    const colors = [];
    const indices = [];
    const color = new THREE.Color();
    for (let iz = 0; iz <= segments; iz++) {
      const z = -halfSize + (iz / segments) * halfSize * 2;
      for (let ix = 0; ix <= segments; ix++) {
        const x = -halfSize + (ix / segments) * halfSize * 2;
        const y = plainsHeight(x, z);
        positions.push(x, y, z);
        const variation = Math.sin(x * 0.11) * Math.cos(z * 0.09) * 0.035
          + Math.sin((x + z) * 0.19) * 0.018;
        const shade = THREE.MathUtils.clamp(0.48 + variation - Math.max(0, y - 2.2) * 0.018, 0.34, 0.58);
        color.setRGB(0.25 + shade * 0.20, 0.37 + shade * 0.30, 0.15 + shade * 0.10);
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
    terrainGeometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    terrainGeometry.setIndex(indices);
    terrainGeometry.computeVertexNormals();
    const terrainMaterial = new THREE.MeshStandardMaterial({
      vertexColors: true, roughness: 0.96, metalness: 0,
      side: THREE.DoubleSide
    });
    const ground = new THREE.Mesh(terrainGeometry, terrainMaterial);
    ground.name = 'Walkable Plains Terrain Surface';
    ground.receiveShadow = true;
    world.add(ground);
    terrainMeshes.push(ground);

    // One shared instanced grass mesh keeps draw calls low on mobile.
    const random = seededRandom(20261220);
    const grassGeometry = new THREE.ConeGeometry(0.075, 0.52, 3, 1);
    grassGeometry.translate(0, 0.24, 0);
    const grassMaterial = new THREE.MeshStandardMaterial({ color: 0x78934a, roughness: 1 });
    const grass = new THREE.InstancedMesh(grassGeometry, grassMaterial, 2600);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < grass.count; i++) {
      const x = (random() - 0.5) * 344;
      const z = (random() - 0.5) * 344;
      dummy.position.set(x, plainsHeight(x, z) + 0.08, z);
      const scale = 0.45 + random() * 0.8;
      dummy.scale.set(scale, scale, scale);
      dummy.rotation.set(0, random() * Math.PI * 2, (random() - 0.5) * 0.18);
      dummy.updateMatrix();
      grass.setMatrixAt(i, dummy.matrix);
    }
    grass.instanceMatrix.needsUpdate = true;
    grass.frustumCulled = false;
    world.add(grass);

    // Scattered low-poly deciduous trees: trunks and layered crowns are instanced.
    const treeCount = 42;
    const trunkGeometry = new THREE.CylinderGeometry(0.16, 0.24, 2.5, 5);
    const trunkMaterial = new THREE.MeshStandardMaterial({ color: 0x69503a, roughness: 1 });
    const trunks = new THREE.InstancedMesh(trunkGeometry, trunkMaterial, treeCount);
    const crownGeometry = new THREE.IcosahedronGeometry(1.55, 1);
    const crownMaterial = new THREE.MeshStandardMaterial({ color: 0x426b38, roughness: 1, flatShading: true });
    const crowns = new THREE.InstancedMesh(crownGeometry, crownMaterial, treeCount);
    for (let i = 0; i < treeCount; i++) {
      let x = 0, z = 0;
      for (let attempt = 0; attempt < 12; attempt++) {
        x = (random() - 0.5) * 320;
        z = (random() - 0.5) * 320;
        if (Math.hypot(x, z) > 26) break;
      }
      const y = plainsHeight(x, z);
      const scale = 0.78 + random() * 0.55;
      dummy.position.set(x, y + 1.2 * scale, z);
      dummy.scale.set(scale, scale, scale);
      dummy.rotation.set(0, random() * Math.PI * 2, 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(i, dummy.matrix);
      dummy.position.set(x, y + 3.25 * scale, z);
      dummy.scale.set(scale, scale * 1.12, scale);
      dummy.updateMatrix();
      crowns.setMatrixAt(i, dummy.matrix);
      mapObstacles.push({ x, z, radius: 1.05 * scale });
    }
    trunks.instanceMatrix.needsUpdate = true;
    crowns.instanceMatrix.needsUpdate = true;
    world.add(trunks, crowns);

    // Small scattered stones, also instanced to avoid hundreds of draw calls.
    const stoneCount = 95;
    const stoneGeometry = new THREE.DodecahedronGeometry(0.55, 0);
    const stoneMaterial = new THREE.MeshStandardMaterial({ color: 0x77796e, roughness: 1, flatShading: true });
    const stones = new THREE.InstancedMesh(stoneGeometry, stoneMaterial, stoneCount);
    for (let i = 0; i < stoneCount; i++) {
      const x = (random() - 0.5) * 340;
      const z = (random() - 0.5) * 340;
      const scale = 0.35 + random() * 0.9;
      dummy.position.set(x, plainsHeight(x, z) + 0.18 * scale, z);
      dummy.scale.set(scale * 1.3, scale * 0.75, scale);
      dummy.rotation.set(random() * 0.35, random() * Math.PI, random() * 0.35);
      dummy.updateMatrix();
      stones.setMatrixAt(i, dummy.matrix);
    }
    stones.instanceMatrix.needsUpdate = true;
    world.add(stones);

    scene.add(world);
    terrainBounds = new THREE.Box3().setFromObject(ground);
    if (terrainBounds.isEmpty() || terrainBounds.getSize(new THREE.Vector3()).x < 350) {
      throw new Error('Generated plains terrain failed its size validation');
    }
    mapReady = true;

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
    if (status) status.textContent = 'Plains biome ready';
    updateCamera();
  } catch (error) {
    mapReady = false;
    if (player) player.visible = false;
    console.error('Plains biome failed to generate:', error);
    if (status) status.textContent = 'Map failed: ' + (error?.message || 'unknown generation error');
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
