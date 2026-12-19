import * as THREE from 'three';
import './style.css';

const app = document.querySelector('#app');
const scene = new THREE.Scene();
scene.background = new THREE.Color(0x9bc9e7);
scene.fog = new THREE.Fog(0x9bc9e7, 115, 230);

const camera = new THREE.PerspectiveCamera(48, 1, 0.1, 260);
const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'low-power' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.domElement.className = 'map-canvas';
renderer.domElement.setAttribute('aria-label', 'Interactive 100 by 100 meter grassland map');
app.prepend(renderer.domElement);

scene.add(new THREE.HemisphereLight(0xe8f5ff, 0x66533c, 2.0));
const sun = new THREE.DirectionalLight(0xfff0d5, 2.0);
sun.position.set(-45, 80, 35);
scene.add(sun);

function seededRandom(seed) {
  let value = seed >>> 0;
  return () => {
    value = (value * 1664525 + 1013904223) >>> 0;
    return value / 4294967296;
  };
}

function makeGroundTexture(kind) {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const random = seededRandom(kind === 'grass' ? 0x51a55 : 0xd17a);
  const grassPalette = ['#426f32', '#4c7c36', '#56863a', '#609044', '#6b9848', '#789f50', '#385f2c'];
  const soilPalette = ['#503a2b', '#62432e', '#704b32', '#80583a', '#8a6545', '#68452f', '#99704c'];

  // Fine, irregular color noise keeps the ground from looking like a flat repeating tile.
  ctx.fillStyle = kind === 'grass' ? '#527f38' : '#705039';
  ctx.fillRect(0, 0, size, size);
  for (let i = 0; i < 2600; i++) {
    const x = random() * size;
    const y = random() * size;
    const radius = kind === 'grass' ? 0.5 + random() * 2.1 : 0.7 + random() * 2.8;
    ctx.globalAlpha = 0.16 + random() * 0.34;
    ctx.fillStyle = (kind === 'grass' ? grassPalette : soilPalette)[Math.floor(random() * (kind === 'grass' ? grassPalette : soilPalette).length)];
    ctx.beginPath();
    ctx.ellipse(x, y, radius * (0.7 + random()), radius, random() * Math.PI, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;

  if (kind === 'grass') {
    // Small blade clusters and scattered dry grass give the surface a natural meadow look.
    for (let i = 0; i < 520; i++) {
      const x = random() * size;
      const y = random() * size;
      const height = 2 + random() * 6;
      ctx.strokeStyle = random() > 0.18 ? (random() > 0.5 ? '#91ad58' : '#315d2b') : '#b19b58';
      ctx.globalAlpha = 0.22 + random() * 0.42;
      ctx.lineWidth = 0.55 + random() * 0.65;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.quadraticCurveTo(x + (random() - 0.5) * 3, y - height * 0.55, x + (random() - 0.5) * 5, y - height);
      ctx.stroke();
    }
  } else {
    // Soil has darker organic flecks and subtle horizontal sediment marks.
    for (let i = 0; i < 190; i++) {
      const x = random() * size;
      const y = random() * size;
      ctx.globalAlpha = 0.18 + random() * 0.28;
      ctx.strokeStyle = random() > 0.5 ? '#39291f' : '#b0835b';
      ctx.lineWidth = 0.6 + random() * 1.2;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + 2 + random() * 12, y + (random() - 0.5) * 2);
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
  texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return texture;
}
const grassTexture = makeGroundTexture('grass');
grassTexture.repeat.set(34, 34);
const dirtTexture = makeGroundTexture('dirt');
dirtTexture.repeat.set(30, 3);

const ground = new THREE.Mesh(
  new THREE.BoxGeometry(100, 6, 100),
  new THREE.MeshLambertMaterial({ map: dirtTexture })
);
ground.position.y = -3;
ground.receiveShadow = false;
scene.add(ground);

const terrainGeometry = new THREE.PlaneGeometry(100, 100, 100, 100);
terrainGeometry.rotateX(-Math.PI / 2);
function terrainHeight(x, z) {
  const broad = Math.sin(x * 0.075) * 0.62 + Math.cos(z * 0.068) * 0.48;
  const rolling = Math.sin((x + z) * 0.12) * 0.2 + Math.cos((x - z) * 0.095) * 0.16;
  const detail = Math.sin(x * 0.31) * Math.cos(z * 0.27) * 0.045;
  return 1.9 + broad + rolling + detail;
}
const positions = terrainGeometry.attributes.position;
for (let i = 0; i < positions.count; i++) {
  const x = positions.getX(i);
  const z = positions.getZ(i);
  positions.setY(i, terrainHeight(x, z));
}
positions.needsUpdate = true;
terrainGeometry.computeVertexNormals();

const terrain = new THREE.Mesh(
  terrainGeometry,
  new THREE.MeshLambertMaterial({ map: grassTexture })
);
terrain.position.y = 0;
scene.add(terrain);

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

// A narrow, dark soil edge makes the full 100 m boundary easy to read.
const border = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(100.15, 6.05, 100.15)),
  new THREE.LineBasicMaterial({ color: 0x493627, transparent: true, opacity: 0.45 })
);
border.position.y = -3;
scene.add(border);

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
