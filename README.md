# VoxelCraft — Fresh Map Prototype

A mobile-first Three.js map prototype featuring a 100 × 100 meter grassland terrain.

## Map
- Exact 100 m × 100 m terrain footprint.
- Gently rolling ground elevation.
- Repeating pixel-art grass surface texture.
- Textured dirt ground volume visible around the terrain edge.
- Touch drag to orbit and pinch to zoom.
- Lightweight lighting and no real-time shadows.

## Development
```bash
npm install
npm run dev
```

## Production build
```bash
npm run build
```

The static build is deployed to the existing Cloudflare Worker by the retained GitHub Actions workflow.
