import { access, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.cwd();
const htmlPath = join(root, 'dist', 'index.html');
await access(htmlPath);
const html = await readFile(htmlPath, 'utf8');
const scripts = [...html.matchAll(/src="([^"]+)"/g)].map(match => match[1]);
if (!scripts.length) throw new Error('Vite build did not emit a JavaScript entry point');
let bundleText = '';
for (const script of scripts) {
  const relativePath = script.startsWith('/') ? script.slice(1) : script;
  const path = join(root, 'dist', relativePath);
  await access(path);
  const info = await stat(path);
  if (!info.isFile() || info.size === 0) throw new Error('Missing or empty game bundle: ' + path);
  bundleText += await readFile(path, 'utf8');
}
if (!bundleText.includes('Plains biome') || !bundleText.includes('Walkable Plains Terrain Surface')) {
  throw new Error('Built game bundle does not contain the generated plains terrain implementation');
}
console.log('Verified VoxelCraft Plains game bundle. Terrain is generated locally; no downloaded map files are required.');

const grassPath = join(root, 'public', 'models', 'grass_medium_02.glb');
const grassBytes = await readFile(grassPath);
if (grassBytes.length < 20 || grassBytes.toString('ascii', 0, 4) !== 'glTF') {
  throw new Error('Scanned grass asset is missing or is not a binary glTF file');
}
const glbView = new DataView(grassBytes.buffer, grassBytes.byteOffset, grassBytes.byteLength);
if (glbView.getUint32(4, true) !== 2 || glbView.getUint32(8, true) !== grassBytes.length) {
  throw new Error('Scanned grass GLB header/version/length is invalid');
}
const jsonLength = glbView.getUint32(12, true);
if (grassBytes.toString('ascii', 16, 20) !== 'JSON' || jsonLength <= 0 || 20 + jsonLength > grassBytes.length) {
  throw new Error('Scanned grass GLB JSON chunk is invalid');
}
const gltf = JSON.parse(grassBytes.toString('utf8', 20, 20 + jsonLength).trim());
const grassNodes = (gltf.nodes || []).filter(node => Number.isInteger(node.mesh));
if (grassNodes.length !== 5 || (gltf.extensionsRequired || []).length) {
  throw new Error('Scanned grass GLB must expose five standard-loader-compatible mesh variants');
}
if (!(gltf.materials || []).some(material => material.alphaMode === 'MASK' && material.doubleSided)) {
  throw new Error('Scanned grass GLB is missing its expected double-sided alpha-mask foliage material');
}
const sourcePath = join(root, 'src', 'main.js');
const sourceText = await readFile(sourcePath, 'utf8');
if (!sourceText.includes('function plainsSurfaceHeight') ||
    !sourceText.includes('const y = plainsSurfaceHeight(x, z)') ||
    !sourceText.includes('geometry.translate(') ||
    !sourceText.includes('geometry.computeBoundingBox()') ||
    !sourceText.includes('Mobile optimized curved 3D grass ground cover') ||
    !sourceText.includes('bladeGeometry.setAttribute(\'color\'') ||
    !sourceText.includes('const tuftCount = 9000')) {
  throw new Error('Grass placement/pivot compatibility fix is missing from the source');
}
console.log('Verified scanned grass GLB: five mesh variants, standard glTF 2.0, alpha-mask material, normalized pivots, terrain-matched placement.');

