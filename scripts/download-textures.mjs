import { mkdir, writeFile, rm, cp } from 'node:fs/promises';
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

const modelAssets = [
  {
    name: 'wild-grass-lod2.glb',
    url: 'https://tevy.dev/models/grass-clump/v1/lod2.glb'
  },
  {
    name: 'weathered-rock.glb',
    url: 'https://mint.gg/examples/library-imports/weathered-boulder.glb'
  },
  {
    name: 'rolling-hill.glb',
    url: 'https://www.innerscene.com/api/library/rolling-hill-a32dcfff/download',
    required: true
  },
];
const modelRoot = join(process.cwd(), 'public', 'models');
await mkdir(modelRoot, { recursive: true });
// Keep the required CC0 rolling-hill terrain in the production asset bundle.
await rm(join(modelRoot, 'desert-boulder-set.glb'), { force: true });
// Remove the redundant high-detail grass model from previous builds.
await rm(join(modelRoot, 'wild-grass-lod1.glb'), { force: true });
for (const asset of modelAssets) {
  const destination = join(modelRoot, asset.name);
  const staging = join(modelRoot, `${asset.name}.staging`);
  try {
    // Innerscene occasionally returns transient 521/5xx errors. Retry the
    // required terrain download before failing the production build.
    let response = null;
    let lastDownloadError = null;
    for (let attempt = 1; attempt <= 6; attempt++) {
      try {
        response = await fetch(asset.url, {
          redirect: 'follow',
          headers: {
            'user-agent': 'VoxelCraft asset builder/1.0',
            'cache-control': 'no-cache'
          },
          signal: AbortSignal.timeout(60000)
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        break;
      } catch (error) {
        lastDownloadError = error;
        response = null;
        if (attempt < 6) {
          const delayMs = attempt * 5000;
          console.warn(`Terrain download attempt ${attempt}/6 failed: ${error.message}. Retrying in ${delayMs / 1000}s.`);
          await new Promise(resolve => setTimeout(resolve, delayMs));
        }
      }
    }
    if (!response) throw new Error(`Download failed after 6 attempts: ${lastDownloadError?.message || 'unknown network error'}`);
    const bytes = Buffer.from(await response.arrayBuffer());
    if (bytes.length < 100 || bytes.toString('ascii', 0, 4) !== 'glTF') throw new Error('Response is not a valid GLB file');
    await writeFile(staging, bytes);
    await rm(destination, { force: true });
    await import('node:fs/promises').then(({ rename }) => rename(staging, destination));
    console.log(`Installed model ${asset.name} (${bytes.length} bytes)`);
  } catch (error) {
    await rm(staging, { force: true });
    if (asset.required) throw new Error(`Required terrain model ${asset.name} could not be downloaded: ${error.message}`);
    console.warn(`Could not download model ${asset.name}: ${error.message}. Runtime fallback remains enabled.`);
  }
}

// Serve Basis/KTX2 transcoder files with the game instead of depending on a third-party CDN at runtime.
const basisSource = join(process.cwd(), 'node_modules', 'three', 'examples', 'jsm', 'libs', 'basis');
const basisDestination = join(process.cwd(), 'public', 'basis');
await rm(basisDestination, { recursive: true, force: true });
await cp(basisSource, basisDestination, { recursive: true });
console.log('Installed local Basis/KTX2 transcoder files.');
