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

function makePixelTexture(kind) {
  const size = 32;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext('2d');
  const random = seededRandom(kind === 'grass' ? 0x51a55 : 0xd17a);
  const palette = kind === 'grass'
    ? ['#548b35', '#5e963b', '#659d40', '#4d812f', '#72a94a', '#47782d']
    : ['#765039', '#80583e', '#69452f', '#8c6245', '#5e3d2c', '#986d4c'];

  ctx.fillStyle = palette[0];
  ctx.fillRect(0, 0, size, size);

  for (let i = 0; i < 230; i++) {
    const x = Math.floor(random() * size);
    const y = Math.floor(random() * size);
    const w = 1 + Math.floor(random() * (kind === 'grass' ? 3 : 4));
    const h = 1 + Math.floor(random() * 2);
    ctx.fillStyle = palette[Math.floor(random() * palette.length)];
    ctx.fillRect(x, y, w, h);
  }

  if (kind === 'grass') {
    for (let i = 0; i < 24; i++) {
      const x = Math.floor(random() * size);
      const y = Math.floor(random() * size);
      ctx.fillStyle = random() > 0.5 ? '#83b653' : '#3f7029';
      ctx.fillRect(x, y, 1, 3);
    }
  } else {
    for (let i = 0; i < 18; i++) {
      const x = Math.floor(random() * size);
      const y = Math.floor(random() * size);
      ctx.fillStyle = '#4f3427';
      ctx.fillRect(x, y, 2, 2);
    }
  }

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestMipmapNearestFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
  return texture;
}

const grassTexture = makePixelTexture('grass');
grassTexture.repeat.set(50, 50);
const dirtTexture = makePixelTexture('dirt');
dirtTexture.repeat.set(50, 4);

const ground = new THREE.Mesh(
  new THREE.BoxGeometry(100, 6, 100),
  new THREE.MeshLambertMaterial({ map: dirtTexture })
);
ground.position.y = -3;
ground.receiveShadow = false;
scene.add(ground);

const terrainGeometry = new THREE.PlaneGeometry(100, 100, 100, 100);
terrainGeometry.rotateX(-Math.PI / 2);
const positions = terrainGeometry.attributes.position;
for (let i = 0; i < positions.count; i++) {
  const x = positions.getX(i);
  const z = positions.getZ(i);
  const broad = Math.sin(x * 0.075) * 0.62 + Math.cos(z * 0.068) * 0.48;
  const rolling = Math.sin((x + z) * 0.12) * 0.2 + Math.cos((x - z) * 0.095) * 0.16;
  const detail = Math.sin(x * 0.31) * Math.cos(z * 0.27) * 0.045;
  positions.setY(i, 1.05 + broad + rolling + detail);
}
positions.needsUpdate = true;
terrainGeometry.computeVertexNormals();

const terrain = new THREE.Mesh(
  terrainGeometry,
  new THREE.MeshLambertMaterial({ map: grassTexture })
);
terrain.position.y = 0;
scene.add(terrain);

// A narrow, dark soil edge makes the full 100 m boundary easy to read.
const border = new THREE.LineSegments(
  new THREE.EdgesGeometry(new THREE.BoxGeometry(100.15, 6.05, 100.15)),
  new THREE.LineBasicMaterial({ color: 0x493627, transparent: true, opacity: 0.45 })
);
border.position.y = -3;
scene.add(border);

const target = new THREE.Vector3(0, 0.8, 0);
let yaw = Math.PI * 0.25;
let pitch = 0.72;
let distance = 112;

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
    if (lastPinch > 0) distance = THREE.MathUtils.clamp(distance * (lastPinch / pinch), 55, 175);
    lastPinch = pinch;
  } else {
    const dx = event.clientX - previous.x;
    const dy = event.clientY - previous.y;
    yaw -= dx * 0.006;
    pitch = THREE.MathUtils.clamp(pitch + dy * 0.004, 0.22, 1.25);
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

function animate() {
  requestAnimationFrame(animate);
  renderer.render(scene, camera);
}
animate();
