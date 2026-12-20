import { mkdir, writeFile, rm } from 'node:fs/promises';
import { inflateRawSync } from 'node:zlib';
import { join } from 'node:path';

const assets = [
  { id: 'Grass006', folder: 'grass' },
  { id: 'Ground103', folder: 'dirt' },
  { id: 'Bark014', folder: 'bark' },
  { id: 'Leaf001', folder: 'leaves' }
];
const outputRoot = join(process.cwd(), 'public', 'textures');

function unzipEntries(buffer) {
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
    if (!/\.(jpg|jpeg)$/i.test(name)) continue;
    const localNameLength = bytes.readUInt16LE(localOffset + 26);
    const localExtraLength = bytes.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLength + localExtraLength;
    const compressed = bytes.subarray(dataStart, dataStart + compressedSize);
    const data = method === 0 ? compressed : method === 8 ? inflateRawSync(compressed) : null;
    if (!data) throw new Error(`Unsupported ZIP compression method ${method} for ${name}`);
    files.set(name.split('/').pop(), data);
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

// No imported terrain, GLB models, or KTX2 decoder assets are required.
