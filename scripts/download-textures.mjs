import { mkdir, writeFile, rm } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { join } from 'node:path';

const assets = [
  { id: 'Grass006', folder: 'grass' },
  { id: 'Ground103', folder: 'dirt' },
  { id: 'Bark014', folder: 'bark' },
  { id: 'Leaf001', folder: 'leaves' }
];
const outputRoot = join(process.cwd(), 'public', 'textures');

function unzipEntries(buffer, includeAllFiles = false) {
  const bytes = Buffer.from(buffer);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (bytes.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Invalid ambientCG ZIP: end-of-directory record missing');
  const count = bytes.readUInt16LE(eocd + 10);
  let cursor = bytes.readUInt32LE(eocd + 16);
  const files = new Map();
  for (let i = 0; i < count; i++) {
    if (bytes.readUInt32LE(cursor) !== 0x02014b50) throw new Error('Invalid ZIP central directory');
    const method = bytes.readUInt16LE(cursor + 10);
    const compressedSize = bytes.readUInt32LE(cursor + 20);
    const nameLength = bytes.readUInt16LE(cursor + 28);
    const extraLength = bytes.readUInt16LE(cursor + 30);
    const commentLength = bytes.readUInt16LE(cursor + 32);
    const localOffset = bytes.readUInt32LE(cursor + 42);
    const name = bytes.toString('utf8', cursor + 46, cursor + 46 + nameLength);
    cursor += 46 + nameLength + extraLength + commentLength;
    if (name.endsWith('/') || (!includeAllFiles && !/\.(jpg|jpeg)$/i.test(name))) continue;
    const localNameLength = bytes.readUInt16LE(localOffset + 26);
    const localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.subarray(dataStart, dataStart + compressedSize);
    const data = method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : null;
    if (!data) throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    files.set(includeAllFiles ? name : name.split('/').pop(), data);
  }
  return files;
}

const mapNames = {
  albedo: /_Color\.jpg$/i,
  normal: /_NormalGL\.jpg$/i,
  roughness: /_Roughness\.jpg$/i,
  ao: /_AmbientOcclusion\.jpg$/i,
  height: /_(Displacement|Height)\.jpg$/i,
  opacity: /_Opacity\.jpg$/i
};

await mkdir(outputRoot, { recursive: true });
for (const asset of assets) {
  const prefix = `${asset.id}_1K-JPG`;
  const url = `https://ambientcg.com/get?file=${prefix}.zip`;
  console.log(`Downloading CC0 PBR set ${asset.id}...`);
  try {
    const response = await fetch(url, {
      redirect: 'follow',
      headers: { 'user-agent': 'VoxelCraft asset builder/1.0' },
      signal: AbortSignal.timeout(25000)
    });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const zip = await response.arrayBuffer();
    const entries = unzipEntries(zip);
    const destination = join(outputRoot, asset.folder);
    const staging = join(outputRoot, `${asset.folder}-staging`);
    await rm(staging, { recursive: true, force: true });
    await mkdir(staging, { recursive: true });
    for (const [key, pattern] of Object.entries(mapNames)) {
      const match = [...entries.entries()].find(([name]) => name.startsWith(prefix) && pattern.test(name));
      if (!match && key !== 'ao' && key !== 'opacity' && key !== 'height') throw new Error(`Missing required ${key} map in ${asset.id} archive`);
      if (match) await writeFile(join(staging, `${key}.jpg`), match[1]);
    }
    await rm(destination, { recursive: true, force: true });
    await import('node:fs/promises').then(({ rename }) => rename(staging, destination));
    console.log(`Installed ${asset.id}: ${[...entries.keys()].filter(name => name.startsWith(prefix)).join(', ')}`);
  } catch (error) {
    await rm(join(outputRoot, `${asset.folder}-staging`), { recursive: true, force: true });
    console.warn(`Could not download ${asset.id}: ${error.message}. Continuing with the material fallback.`);
  }
}

// Install the lightweight, walkable CC0 Highland Trail terrain package.
const terrainUrl = 'https://scenecrate.com/worlds/terrain/highland-trail/delivery.zip';
const terrainZipSha256 = '79d33cec1f58ec8f7f04b60f209bad459103169903b2ceaa9d35b5ec6e1ddcfe';
const terrainGlbSha256 = '51fcca8cf7f63ba7fd7c1bbff562f0c6be26da68e434dbfbee6c996b79024577';
console.log('Downloading SceneCrate Highland Trail CC0 terrain package...');
let terrainResponse;
let terrainError;
for (let attempt = 1; attempt <= 4; attempt++) {
  try {
    terrainResponse = await fetch(terrainUrl, { redirect: 'follow', headers: { 'user-agent': 'VoxelCraft terrain installer/1.0', 'cache-control': 'no-cache' }, signal: AbortSignal.timeout(60000) });
    if (!terrainResponse.ok) throw new Error('HTTP ' + terrainResponse.status);
    break;
  } catch (error) {
    terrainError = error; terrainResponse = null;
    if (attempt < 4) { const delay = attempt * 4000; console.warn('Highland Trail download attempt ' + attempt + '/4 failed: ' + error.message); await new Promise(resolve => setTimeout(resolve, delay)); }
  }
}
if (!terrainResponse) throw new Error('Required Highland Trail package download failed: ' + (terrainError?.message || 'unknown error'));
const terrainZip = Buffer.from(await terrainResponse.arrayBuffer());
const actualZipHash = createHash('sha256').update(terrainZip).digest('hex');
if (actualZipHash !== terrainZipSha256) throw new Error('Highland Trail ZIP checksum mismatch: ' + actualZipHash);
const terrainFiles = unzipEntries(terrainZip, true);
const terrainGlb = terrainFiles.get('models/lightweight.glb');
const terrainScene = terrainFiles.get('scene.json');
const terrainReport = terrainFiles.get('report.json');
if (!terrainGlb || !terrainScene || !terrainReport) throw new Error('Highland Trail package is incomplete. Files found: ' + [...terrainFiles.keys()].join(', '));
if (terrainGlb.toString('ascii', 0, 4) !== 'glTF') throw new Error('Highland Trail lightweight model is not a valid GLB');
const actualGlbHash = createHash('sha256').update(terrainGlb).digest('hex');
if (actualGlbHash !== terrainGlbSha256) throw new Error('Highland Trail GLB checksum mismatch: ' + actualGlbHash);
const report = JSON.parse(terrainReport.toString('utf8'));
const sceneData = JSON.parse(terrainScene.toString('utf8'));
const glbJsonLength = terrainGlb.readUInt32LE(12);
const glbJson = JSON.parse(terrainGlb.toString('utf8', 20, 20 + glbJsonLength));
console.log('Highland Trail scene metadata keys: ' + Object.keys(sceneData).join(', '));
console.log('Highland Trail navigation metadata: ' + JSON.stringify(sceneData.navigation || sceneData.heightfield || sceneData.colliders || null).slice(0, 1800));
console.log('Highland Trail GLB extensions: ' + JSON.stringify(glbJson.extensionsUsed || []));
console.log('Highland Trail GLB meshes: ' + JSON.stringify((glbJson.meshes || []).map(mesh => mesh.name || 'unnamed')));
console.log('Highland Trail GLB nodes: ' + JSON.stringify((glbJson.nodes || []).map(node => node.name || 'unnamed')));

if (report.id !== 'highland-trail' || report.variants?.lightweight?.triangles !== 7002) throw new Error('Highland Trail terrain report did not match the expected lightweight asset');
const modelRoot = join(process.cwd(), 'public', 'models');
await mkdir(modelRoot, { recursive: true });
await writeFile(join(modelRoot, 'highland-trail.glb'), terrainGlb);
await writeFile(join(modelRoot, 'highland-trail-scene.json'), terrainScene);
await writeFile(join(modelRoot, 'highland-trail-report.json'), terrainReport);
console.log('Installed verified Highland Trail: ' + terrainGlb.length + ' bytes, ' + report.variants.lightweight.triangles + ' triangles, ' + (report.bounds.max[0] - report.bounds.min[0]) + ' × ' + (report.bounds.max[2] - report.bounds.min[2]) + ' m footprint.');
