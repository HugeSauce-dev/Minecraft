# VoxelCraft world assets

## Ground material

- Wild-meadow color, tangent-space normal, and roughness maps are loaded from the Meshy CDN's ambientCG wild-meadow texture set.
- Runtime fallback: deterministic procedural meadow color, normal, and roughness maps generated in `src/main.js`.

## Meadow grass

- Meadow grass clump model: [3DAssets.dev asset 9922893b](https://3dassets.dev/assets/dense-temperate-forest-flora-meadow-grass-clump-9922893b), CC0 1.0.
- Runtime fallback: procedural instanced grass geometry generated in `src/main.js`.

## Realistic woodland models

- Broadleaf tree: [Mint Teak Tree](https://mint.gg/free-3d-models/teak-tree), CC0 1.0 Universal. Textured GLB served from Mint's public asset CDN.
- Conifer tree: [Mint Pine Tree](https://mint.gg/free-3d-models/pine-tree), CC0 1.0 Universal. Textured GLB served from Mint's public asset CDN.
- Weathered boulder: [Poly Haven Weathered Rock](https://polyhaven.com/a/weathered_boulder), CC0 1.0 Universal. Textured GLB served by Mint's public library mirror.
- The GLB meshes and embedded material textures are loaded once and instanced in streamed terrain chunks. Low-detail procedural tree silhouettes remain as mobile-friendly background LOD.

## Woodland undergrowth

- Bilberry Bush, Bracken Fern, and Wildflower Patch models by tevy.dev, CC0 1.0. VoxelCraft uses their LOD1 GLB variants for mobile-friendly streamed instancing.
