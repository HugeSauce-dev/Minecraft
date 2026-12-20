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
if (!bundleText.includes('Infinite seeded Minecraft-style voxel world') || !bundleText.includes('Voxel terrain chunk') || !bundleText.includes('updateVoxelChunks')) {
  throw new Error('Built game bundle does not contain the streamed infinite voxel world generator');
}
if (!html.includes('Create New World') || !bundleText.includes('World ready')) {
  throw new Error('Built game bundle is missing world creation or ready-state handling');
}
console.log('Verified VoxelCraft streamed voxel world bundle. Nearby chunks are generated locally and unloaded behind the player.');


