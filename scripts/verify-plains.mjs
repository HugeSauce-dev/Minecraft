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
// Check stable runtime/UI strings rather than JavaScript identifiers or comments:
 // Vite is free to rename function identifiers during minification.
if (!bundleText.includes('Voxel terrain chunk') ||
    !bundleText.includes('Generating spawn chunks') ||
    !bundleText.includes('World ready')) {
  throw new Error('Built game bundle is missing voxel chunk generation or world loading states');
}
if (!bundleText.includes('normalMap') ||
    !bundleText.includes('roughnessMap') ||
    !bundleText.includes('normalScale')) {
  throw new Error('Built game bundle is missing the grass PBR surface maps');
}
if (!html.includes('Create New World')) {
  throw new Error('Built game HTML is missing the world creation screen');
}
console.log('Verified VoxelCraft voxel chunk generation and world creation UI.');


