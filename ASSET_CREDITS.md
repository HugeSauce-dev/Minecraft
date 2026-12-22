# VoxelCraft world assets

## Ground material

- Wild-meadow color, tangent-space normal, and roughness maps are loaded from the Meshy CDN's ambientCG wild-meadow texture set.
- Runtime fallback: deterministic procedural meadow color, normal, and roughness maps generated in `src/main.js`.

## Meadow grass

- Meadow grass clump model: [3DAssets.dev asset 9922893b](https://3dassets.dev/assets/dense-temperate-forest-flora-meadow-grass-clump-9922893b), CC0 1.0.
- Runtime fallback: procedural instanced grass geometry generated in `src/main.js`.
