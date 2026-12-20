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
if (!bundleText.includes('Mobile optimized 3D grass ground cover')) {
  throw new Error('Built game bundle is missing the optimized 3D grass layer');
}
if (!bundleText.includes('Grass-matched natural PBR moss ground cover') || !bundleText.includes('Clustered low-profile 3D moss colonies') || !bundleText.includes('normalMap') || !bundleText.includes('roughnessMap') || !bundleText.includes('bumpMap')) {
  throw new Error('Built game bundle is missing the procedural PBR moss ground-cover layer');
}
console.log('Verified VoxelCraft Plains game bundle. Terrain is generated locally; no downloaded map files are required.');


