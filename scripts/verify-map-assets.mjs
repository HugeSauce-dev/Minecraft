import { access, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';

const root = process.cwd();
const required = [
  'highland-trail.glb',
  'highland-trail-scene.json',
  'highland-trail-report.json'
];
for (const name of required) {
  const source = join(root, 'public', 'models', name);
  const built = join(root, 'dist', 'models', name);
  await access(source);
  await access(built);
  const info = await stat(built);
  if (!info.isFile() || info.size === 0) throw new Error('Missing or empty built map asset: ' + built);
  console.log('Verified deployed map file: /models/' + name + ' (' + info.size + ' bytes)');
}
const glb = await readFile(join(root, 'dist', 'models', 'highland-trail.glb'));
if (glb.toString('ascii', 0, 4) !== 'glTF') throw new Error('Built Highland Trail GLB has an invalid header');
const report = JSON.parse(await readFile(join(root, 'dist', 'models', 'highland-trail-report.json'), 'utf8'));
if (report.id !== 'highland-trail' || report.variants?.lightweight?.triangles !== 7002) {
  throw new Error('Built Highland Trail report is invalid or does not match the expected terrain model');
}
console.log('All Highland Trail map files are present in dist/ and ready for Cloudflare upload.');
