# Terrain texture assets

- Grass 006 by ambientCG — https://ambientcg.com/view?id=Grass006 — CC0 1.0 Universal; newer lawn surface with bitmap elements for more natural grass detail.
- Ground 103 by ambientCG — https://ambientcg.com/view?id=Ground103 — CC0 1.0 Universal; photogrammetric natural dirt and uneven soil.

The build downloads the 1K-JPG PBR archives from ambientCG and extracts the base-color, OpenGL normal, roughness, ambient-occlusion, and optional height/displacement maps into `public/textures/`. The generated texture files are build artifacts and are not committed to the repository. The terrain uses these scanned PBR maps directly; procedural painted grass and dirt textures are not generated.

- Bark 014 by ambientCG — https://ambientcg.com/view?id=Bark014 — CC0 1.0 Universal; photogrammetry-based fir bark.
- Leaf 001 by ambientCG — https://ambientcg.com/view?id=Leaf001 — CC0 1.0 Universal; PBR leaf surface maps.


# 3D grass and stone models

- Wild Grass Clump by tevy — https://tevy.dev/models/grass-clump — CC0 1.0 Universal. The build downloads the LOD2 GLB mesh for efficient mobile instancing.
- Weathered Rock by Jenelle van Heerden (Poly Haven), served via Mint — https://mint.gg/free-3d-models/weathered-boulder — CC0 1.0 Universal. The GLB embeds its albedo, normal and roughness textures; 14,844 triangles.
