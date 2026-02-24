# Dial Studio — Watch Dial Pattern Generator

A browser-based parametric watch dial texture generator built with React, Three.js and Vite. Design guilloche, engine-turning, and decorative patterns in real time, then export as OBJ for use in Blender or other 3D tools.

## Getting Started

```bash
cd dial-studio
npm install
npm run dev
```

Open **http://localhost:5173** in your browser.

## Patterns

| Pattern | Description |
|---------|-------------|
| **Guilloche** | Classic engine-turned arcs in circular, straight, or barley-corn modes |
| **Clous de Paris** | Hobnail pyramid grid |
| **Tapisserie** | Small square waffle grid (AP Royal Oak style) |
| **Sunburst** | Radial ray lines from the centre |
| **Spiral** | Archimedean spiral grooves with optional ripple |
| **Crosshatch** | Two intersecting sine-wave line families |
| **Hammered** | Voronoi-based random dimple texture |
| **Gradient** | Smooth depth ramp — linear, radial, or blended — for domed/sloped dials |
| **Dots** | Regular grid of spherical dimples |
| **Random Squares** | Scattered rotated square recesses |
| **Random Stars** | Scattered five-pointed star recesses |
| **Flinqué Fan** | Radial petal sectors with concentric ridges |
| **Flinqué Curved** | Petal sectors with cross-ridges following petal curvature |
| **Celtic Spirals** | Hex-grid of interlocking multi-arm spirals with Celtic weave effect |
| **Einstein Hat** | Aperiodic monotile (Smith et al. 2023) with coloured tile palettes |
| **Random** | Picks a random pattern with random parameters each time |

## Controls

- **Depth** — groove/relief depth (shared by all patterns)
- **Dial Radius** — outer clipping circle
- **Inner Radius** — centre cutout (for date windows, etc.)
- **Resolution** — mesh subdivision (higher = more detail, slower)
- Each pattern has its own set of sliders that appear when selected
- **Material** section: surface colour, roughness, auto-rotate

## Presets

Built-in presets load tuned parameter sets modelled after iconic watch styles: Patek Calatrava, Breguet Classique, AP Royal Oak, Omega Seamaster, and more.

## Einstein Hat Palettes

The Einstein Hat tiling supports multiple colour palettes:

- **Multi-colour** (Classic Blue, Deep Red, Emerald, Salmon, etc.) — 5 distinct shades per hue, all deep/medium tones
- **Dark** variations — rich saturated darks
- **Solid** palettes — uniform tile colour, pattern visible only through 3D grooves

## Export

The OBJ export button downloads the current dial mesh. Import into Blender using the companion script:

```bash
# In Blender's scripting tab, run:
blender_import_watch_dial.py
```

## Tech Stack

- **React** — UI
- **Three.js** — 3D rendering and geometry
- **Vite** — dev server and build

