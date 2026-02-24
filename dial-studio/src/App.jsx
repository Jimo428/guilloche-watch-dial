import { useState, useEffect, useRef, useCallback } from "react";
import * as THREE from "three";
import { OBJExporter } from "three/examples/jsm/exporters/OBJExporter.js";
import { STLExporter } from "three/examples/jsm/exporters/STLExporter.js";

// ============================================================
// PATTERN GENERATORS (ported from the Blender Python script)
// ============================================================

// Reference dial radius used to calibrate pattern-size parameters.
// Scaling by dialRadius / REF_RADIUS keeps pattern density constant
// regardless of the Dial Radius slider.
const REF_RADIUS = 15;

// ============================================================
// SLIDER → PARAMETER MAPPING  (quick reference for editing)
// ============================================================
//
// GLOBAL sliders (always visible):
//   Depth          → config.depth      → z-displacement amplitude
//   Dial Radius    → config.dialRadius  → physical size; drives sf
//   Inner Radius   → config.innerRadius → center-hole size (scaled by sf)
//   Resolution     → config.resolution  → vertex grid density (NxN)
//   Color          → config.metalColor  → surface colour
//   Roughness      → config.roughness   → 0 = mirror, 1 = matte
//
// PATTERN-SPECIFIC sliders:
//   guilloche ......  Arc Count→numArcs  Rings→rings  Arc Radius→arcRadius
//                     Ring Spacing→ringSpacing  (straight mode: +Line Angle,
//                     +Wave Amount, +Wave Frequency)
//   clous_de_paris .  Spacing→spacing
//   tapisserie .....  Grid Frequency→gridFreq  Border Ratio→borderRatio
//   sunburst .......  Num Rays→numRays  Wobble→wobble
//   spiral .........  Spiral Turns→spiralTurns  Spiral Ripple→spiralRipple
//   crosshatch .....  Line Frequency→crossFreq  Twist→crossTwist
//   hammered .......  Hammer Scale→hammeredScale  Jitter→hammeredJitter
//   gradient .......  Gradient Angle→gradientAngle  Radial Mix→gradientMix
//                     Gradient Curve→gradientCurve
//
// SCALE FACTOR (sf = dialRadius / REF_RADIUS):
//   Removed. The plane is now always REF_RADIUS×2. dialRadius only
//   controls the clipToAnnulus circle. No scaling needed.
// ============================================================

function generateGuilloche(vertices, mode, numArcs, rings, arcRadius, depth, ringSpacing, straightAngle = 0, straightWaveAmp = 0, straightWaveFreq = 1.5) {
  if (mode === "circular") {
    // Engine-turned guilloché: each centre emits fine concentric ripples.
    // Overlapping ripples from multiple centres create the classic
    // light-catching ribbed texture seen on luxury watch dials.
    const centers = [];
    for (let ring = 0; ring < rings; ring++) {
      const ringR = (ring + 1) * ringSpacing;
      const count = numArcs * (ring + 1);
      const offsetAngle = ring % 2 ? Math.PI / count : 0;
      for (let i = 0; i < count; i++) {
        const angle = (2 * Math.PI * i) / count + offsetAngle;
        centers.push([Math.cos(angle) * ringR, Math.sin(angle) * ringR]);
      }
    }
    centers.push([0, 0]);
    for (let i = 0; i < 6; i++) {
      const angle = (2 * Math.PI * i) / 6;
      centers.push([Math.cos(angle) * ringSpacing * 0.4, Math.sin(angle) * ringSpacing * 0.4]);
    }

    // Ripple frequency: how many concentric ridges fit inside arcRadius
    const rippleFreq = numArcs * 1.2;
    const posArr = vertices.array;
    for (let i = 0; i < posArr.length; i += 3) {
      const x = posArr[i], y = posArr[i + 1];
      let z = 0;
      for (const [cx, cy] of centers) {
        const dist = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
        if (dist < arcRadius) {
          // Fine concentric sine ripples that fade to zero at edge
          const fade = 1 - (dist / arcRadius);
          const ripple = Math.sin(dist * rippleFreq) * fade;
          const dep = depth * Math.max(0, ripple);
          z = Math.min(z, -dep);
        }
      }
      posArr[i + 2] = z;
    }
  } else if (mode === "straight") {
    const gs = arcRadius * 0.3;
    const rad = (straightAngle * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    const posArr = vertices.array;
    for (let i = 0; i < posArr.length; i += 3) {
      const x = posArr[i], y = posArr[i + 1];
      const lineAxis = x * sinA + y * cosA;
      const waveAxis = x * cosA - y * sinA;
      const waveOffset = straightWaveAmp * Math.sin(waveAxis * straightWaveFreq);
      const source = lineAxis + waveOffset;
      let phase = ((source % gs) + gs) % gs / gs;
      const profile = phase < 0.5 ? phase * 2 : 2 - phase * 2;
      posArr[i + 2] = -depth * profile;
    }
  } else if (mode === "barley") {
    const posArr = vertices.array;
    for (let i = 0; i < posArr.length; i += 3) {
      const x = posArr[i], y = posArr[i + 1];
      const angle = Math.atan2(y, x);
      const dist = Math.sqrt(x * x + y * y);
      if (dist < 0.001) continue;
      const aw = Math.sin(angle * numArcs);
      const rw = Math.sin((dist * 2 * Math.PI) / arcRadius);
      const combined = aw * 0.6 + rw * 0.4;
      posArr[i + 2] = -depth * Math.max(0, combined);
    }
  }
}

// Clous de Paris  –  Slider: Spacing, Depth
function generateClousFromGrid(vertices, spacing, depth) {
  const posArr = vertices.array;
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    const cellX = ((x % spacing) + spacing) % spacing;
    const cellY = ((y % spacing) + spacing) % spacing;
    const cx = spacing / 2, cy = spacing / 2;
    const dx = Math.abs(cellX - cx) / (spacing / 2);
    const dy = Math.abs(cellY - cy) / (spacing / 2);
    const pyramid = Math.max(0, 1 - Math.max(dx, dy));
    posArr[i + 2] = depth * pyramid;
  }
}

function generateTapisserie(vertices, gridFreq, depth, borderRatio, dialRadius) {
  const cellSize = (dialRadius * 2) / gridFreq;
  const posArr = vertices.array;
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    const cellX = ((x % cellSize) + cellSize) % cellSize / cellSize;
    const cellY = ((y % cellSize) + cellSize) % cellSize / cellSize;
    const b = borderRatio;
    if (cellX < b || cellX > 1 - b || cellY < b || cellY > 1 - b) {
      posArr[i + 2] = 0;
    } else {
      const ix = (cellX - b) / (1 - 2 * b);
      const iy = (cellY - b) / (1 - 2 * b);
      const ddx = (ix - 0.5) * 2, ddy = (iy - 0.5) * 2;
      posArr[i + 2] = -depth * (1 - ddx * ddx) * (1 - ddy * ddy);
    }
  }
}

function generateSunburst(vertices, numRays, depth, wobble, dialRadius, gridStep) {
  const posArr = vertices.array;
  const PI2 = Math.PI * 2;
  const sectorWidth = PI2 / numRays; // angular width of one ray period

  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    const dist = Math.sqrt(x * x + y * y);

    // Anti-aliasing: at this radius, one grid cell subtends ~gridStep/dist radians.
    // We need at least ~3 samples per ray sector to avoid aliasing.
    const angularStep = dist > 0.01 ? gridStep / dist : PI2;
    const samplesPerSector = sectorWidth / angularStep;
    const aaFade = Math.min(1, Math.max(0, (samplesPerSector - 2) / 2)); // blend 2…4 samples

    if (aaFade <= 0) {
      // Undersampled — fade to average depth to avoid aliasing
      posArr[i + 2] = -depth * 0.5;
      continue;
    }

    // Triangle wave within each ray sector — sharp V-grooves, no sin harmonics
    let angle = Math.atan2(y, x);
    if (angle < 0) angle += PI2;
    const sectorPos = (angle % sectorWidth) / sectorWidth; // 0…1 within sector
    let ray = 1 - 2 * Math.abs(sectorPos - 0.5);           // 0 at edges, 1 at center
    ray = ray * ray * (3 - 2 * ray);                         // smoothstep profile

    // Wobble: purely radial micro-relief
    const radialMod = 1 + wobble * Math.sin(dist * 50);

    // Blend full pattern with flat average where sampling is marginal
    const z = ray * aaFade + 0.5 * (1 - aaFade);
    posArr[i + 2] = -depth * z * radialMod;
  }
}

function generateSpiralWaves(vertices, turns, depth, ripple, dialRadius) {
  const posArr = vertices.array;
  const radialScale = Math.PI / Math.max(dialRadius, 0.001);
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    const angle = Math.atan2(y, x);
    const dist = Math.sqrt(x * x + y * y);
    const base = Math.sin(angle * turns + dist * radialScale * 6);
    // Purely radial micro-ripple — no angular term, keeps inner ring perfectly round
    const micro = Math.cos(dist * radialScale * 20) * ripple;
    posArr[i + 2] = -depth * (base * 0.8 + micro * 0.2);
  }
}

// ── Flinqué (fan guilloché) ─────────────────────────────────────
// Fine concentric arc ridges within petal-shaped sectors, creating
// chevron veins where sectors meet — classic engine-turned fan pattern.
function generateFlinque(vertices, numPetals, ridgeFreq, depth) {
  const posArr = vertices.array;
  const sectorAngle = (2 * Math.PI) / numPetals;
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    const dist = Math.sqrt(x * x + y * y);
    if (dist < 0.01) { posArr[i + 2] = 0; continue; }
    let angle = Math.atan2(y, x);
    if (angle < 0) angle += 2 * Math.PI;
    // Which sector and position within it
    const sectorIdx = Math.floor(angle / sectorAngle);
    const sectorStart = sectorIdx * sectorAngle;
    const posInSector = (angle - sectorStart) / sectorAngle; // 0..1
    // Mirror within sector for chevron/feather effect
    const mirrored = posInSector < 0.5 ? posInSector * 2 : (1 - posInSector) * 2; // 0→1→0
    // Fine concentric ridges — arcs centered at dial center
    // Phase shifts slightly with mirrored angle to create fan curvature
    const phase = dist * ridgeFreq + mirrored * dist * ridgeFreq * 0.15;
    const ridge = Math.sin(phase);
    // Sharp vein/crease at sector boundaries
    const edgeFade = Math.min(1, mirrored * 6); // sharp transition in outer 17%
    // Slight depth emphasis toward center
    const centerFade = Math.min(1, dist * 0.4);
    posArr[i + 2] = -depth * ridge * edgeFade * centerFade;
  }
}

// ── Flinqué Curved (cross-ridged petals) ────────────────────────
// Smooth curved petal sectors with fine ridges running perpendicular
// to the petal direction (across the arc width).
function generateFlinqueCurve(vertices, numPetals, ridgeFreq, depth) {
  const posArr = vertices.array;
  const sectorAngle = (2 * Math.PI) / numPetals;
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    const dist = Math.sqrt(x * x + y * y);
    if (dist < 0.01) { posArr[i + 2] = 0; continue; }
    let angle = Math.atan2(y, x);
    if (angle < 0) angle += 2 * Math.PI;
    // Which sector and position within it
    const sectorStart = Math.floor(angle / sectorAngle) * sectorAngle;
    const posInSector = (angle - sectorStart) / sectorAngle; // 0..1
    // Mirror: 0 at boundaries → 1 at petal centre
    const mirrored = posInSector < 0.5 ? posInSector * 2 : (1 - posInSector) * 2;
    // Smooth concave petal shape (bell curve across sector)
    const petalShape = Math.pow(Math.sin(mirrored * Math.PI * 0.5), 1.6);
    // Cross-ridges running perpendicular to petal length (concentric
    // arcs that cut across each petal from edge to edge).
    const crossRidge = Math.sin(dist * ridgeFreq);
    // Combine: petal scoop + surface cross-ridges
    const radialFade = Math.min(1, dist * 0.35);
    posArr[i + 2] = -depth * (petalShape * 0.6 + crossRidge * petalShape * 0.4) * radialFade;
  }
}

function generateCrosshatch(vertices, lineFreq, depth, twist, dialRadius) {
  const posArr = vertices.array;
  const k = (lineFreq * Math.PI * 2) / Math.max(dialRadius * 2, 0.001);
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    const a = Math.sin((x + y * twist) * k);
    const b = Math.sin((x - y * twist) * k);
    const cross = (Math.abs(a) + Math.abs(b)) * 0.5;
    posArr[i + 2] = -depth * cross;
  }
}

// ── Grain d'Orge (barleycorn guilloché) ─────────────────────────
// Two families of Archimedean spirals curving in opposite directions
// create diamond-shaped domed cells — classic engine-turned guilloché.
function generateGrainDorge(vertices, cellSize, depth, domeHeight, spiralTwist, dialRadius) {
  const posArr = vertices.array;
  // Number of spiral arms per family
  const numArms = Math.max(6, Math.round(48 / Math.max(0.5, cellSize)));
  const halfN = numArms * 0.5;
  // twist controls how tightly the spirals curve (radians per world-unit of radius)
  const tw = spiralTwist / Math.max(dialRadius, 1);

  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    const r = Math.sqrt(x * x + y * y);
    const theta = Math.atan2(y, x);

    // Family A spirals: θ + twist*r = const  (curves clockwise outward)
    const phaseA = halfN * (theta + tw * r);
    const valA = Math.abs(Math.sin(phaseA));

    // Family B spirals: θ - twist*r = const  (curves counter-clockwise)
    const phaseB = halfN * (theta - tw * r);
    const valB = Math.abs(Math.sin(phaseB));

    // Diamond: raised where far from BOTH groove families
    const diamond = Math.min(valA, valB);

    // Dome profile: squared for convex dome with sharp V-grooves
    const dome = diamond * diamond * domeHeight;

    posArr[i + 2] = -depth * (1 - dome);
  }
}

function pseudoNoise2D(x, y) {
  const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return s - Math.floor(s);
}

// ── Ocean Waves ─────────────────────────────────────────────────
// Flowing waves with organic randomness and fine ribbing,
// inspired by wave-textured luxury watch dials.
// The seed drives a simple deterministic PRNG so each seed
// produces a unique but reproducible wave field.
function generateWaves(vertices, waveCount, depth, amplitude, drift, ribDensity, seed) {
  const posArr = vertices.array;
  const freq = waveCount * 0.35;
  const ribK = ribDensity * Math.PI * 2;

  // Deterministic PRNG from seed
  let s = (seed * 9301 + 49297) % 233280;
  const rng = () => { s = (s * 9301 + 49297) % 233280; return s / 233280; };

  // Generate 6 random warp octaves with varied freq, phase, coupling
  const octaves = [];
  for (let o = 0; o < 6; o++) {
    octaves.push({
      yFreq: 0.12 + rng() * 1.5,        // vertical frequency
      xCoupling: (rng() - 0.5) * 0.3,    // how much x bleeds into y-wave
      phase: rng() * Math.PI * 2,         // random phase offset
      weight: 0.4 + rng() * 0.8,         // amplitude weight
    });
  }
  // Normalize weights so total ~= 1.75 (keeps amplitude slider meaningful)
  const totalW = octaves.reduce((a, o) => a + o.weight, 0);
  const normFactor = 1.75 / totalW;
  octaves.forEach(o => o.weight *= normFactor);

  // Random drift parameters
  const driftFreq = 0.1 + rng() * 0.25;
  const driftPhase = rng() * Math.PI * 2;

  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];

    // Sum random octaves for organic horizontal displacement
    let warp = 0;
    for (let o = 0; o < 6; o++) {
      const oc = octaves[o];
      warp += Math.sin(y * oc.yFreq + x * oc.xCoupling + oc.phase) * oc.weight;
    }
    warp *= amplitude;

    // Drift: slow lateral sweep
    const driftWarp = drift * Math.sin(y * driftFreq + driftPhase);

    const wx = x + warp + driftWarp;
    const mainWave = Math.sin(wx * freq);
    const rib = Math.sin(wx * ribK) * 0.3;
    const combined = mainWave * 0.7 + rib;

    posArr[i + 2] = -depth * combined;
  }
}

function generateHammered(vertices, scale, depth, jitter) {
  const posArr = vertices.array;
  const cell = Math.max(0.2, scale);
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    let gx = Math.floor(x / cell);
    let gy = Math.floor(y / cell);

    let nearest = Infinity;
    for (let oy = -1; oy <= 1; oy++) {
      for (let ox = -1; ox <= 1; ox++) {
        const nx = gx + ox;
        const ny = gy + oy;
        const jx = (pseudoNoise2D(nx, ny) - 0.5) * jitter;
        const jy = (pseudoNoise2D(ny + 19.73, nx + 47.11) - 0.5) * jitter;
        const cx = (nx + 0.5 + jx) * cell;
        const cy = (ny + 0.5 + jy) * cell;
        const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
        nearest = Math.min(nearest, d);
      }
    }

    const pocketRadius = cell * 0.7;
    if (nearest < pocketRadius) {
      const n = nearest / pocketRadius;
      posArr[i + 2] = -depth * (1 - n * n);
    } else {
      posArr[i + 2] = 0;
    }
  }
}

function generateDots(vertices, spacing, dotRadius, depth) {
  const posArr = vertices.array;
  const sp = Math.max(0.3, spacing);
  const r = Math.min(dotRadius, sp * 0.48);
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    // nearest grid centre
    const cx = (Math.round(x / sp)) * sp;
    const cy = (Math.round(y / sp)) * sp;
    const d = Math.sqrt((x - cx) ** 2 + (y - cy) ** 2);
    if (d < r) {
      // spherical dimple (hemisphere)
      const n = d / r;
      posArr[i + 2] = -depth * Math.sqrt(1 - n * n);
    } else {
      posArr[i + 2] = 0;
    }
  }
}

function generateRandomSquares(vertices, count, squareSize, depth) {
  const posArr = vertices.array;
  // Generate non-overlapping square centres using rejection sampling
  const centres = [];
  const minDist = squareSize * 1.5; // minimum distance between centres — generous gap
  const maxAttempts = count * 30;
  let attempts = 0;
  let seed = 0;
  while (centres.length < count && attempts < maxAttempts) {
    const px = (pseudoNoise2D(seed * 1.17, seed * 3.91) - 0.5) * REF_RADIUS * 2;
    const py = (pseudoNoise2D(seed * 2.53 + 77, seed * 0.89 + 31) - 0.5) * REF_RADIUS * 2;
    const angle = pseudoNoise2D(seed * 5.07, seed * 7.13) * Math.PI;
    seed++;
    attempts++;
    // Check overlap with existing centres
    let overlaps = false;
    for (const c of centres) {
      const dx = px - c.x, dy = py - c.y;
      if (Math.sqrt(dx * dx + dy * dy) < minDist) { overlaps = true; break; }
    }
    if (!overlaps) centres.push({ x: px, y: py, angle });
  }
  const half = squareSize / 2;
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    let maxDepth = 0;
    for (const c of centres) {
      const dx = x - c.x, dy = y - c.y;
      const cosA = Math.cos(c.angle), sinA = Math.sin(c.angle);
      const lx = Math.abs(dx * cosA + dy * sinA);
      const ly = Math.abs(-dx * sinA + dy * cosA);
      if (lx < half && ly < half) {
        const wallX = Math.min(1, (half - lx) / (half * 0.05));
        const wallY = Math.min(1, (half - ly) / (half * 0.05));
        const wall = Math.min(wallX, wallY);
        const d = depth * wall;
        maxDepth = Math.max(maxDepth, d);
      }
    }
    posArr[i + 2] = -maxDepth;
  }
}

// ── Random Stars pattern ────────────────────────────────────────
function generateRandomStars(vertices, count, starSize, depth) {
  const posArr = vertices.array;
  // Non-overlapping star centres via rejection sampling
  const centres = [];
  const minDist = starSize * 1.6;
  const maxAttempts = count * 30;
  let attempts = 0, seed = 0;
  while (centres.length < count && attempts < maxAttempts) {
    const px = (pseudoNoise2D(seed * 1.37 + 11, seed * 4.21) - 0.5) * REF_RADIUS * 2;
    const py = (pseudoNoise2D(seed * 2.83 + 53, seed * 1.19 + 97) - 0.5) * REF_RADIUS * 2;
    const angle = pseudoNoise2D(seed * 6.17, seed * 8.31) * Math.PI * 2;
    seed++; attempts++;
    let overlaps = false;
    for (const c of centres) {
      const dx = px - c.x, dy = py - c.y;
      if (Math.sqrt(dx * dx + dy * dy) < minDist) { overlaps = true; break; }
    }
    if (!overlaps) centres.push({ x: px, y: py, angle });
  }
  const outerR = starSize / 2;
  const innerR = outerR * 0.38; // inner radius of star points
  // Precompute 5-pointed star polygon vertices
  const starPoly = [];
  for (let p = 0; p < 10; p++) {
    const a = (p * Math.PI) / 5 - Math.PI / 2;
    const r = p % 2 === 0 ? outerR : innerR;
    starPoly.push({ x: Math.cos(a) * r, y: Math.sin(a) * r });
  }
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    let maxDepth = 0;
    for (const c of centres) {
      const dx = x - c.x, dy = y - c.y;
      const cosA = Math.cos(c.angle), sinA = Math.sin(c.angle);
      const lx = dx * cosA + dy * sinA;
      const ly = -dx * sinA + dy * cosA;
      // Point-in-polygon test (ray casting)
      let inside = false;
      for (let j = 0, k = starPoly.length - 1; j < starPoly.length; k = j++) {
        const xi = starPoly[j].x, yi = starPoly[j].y;
        const xk = starPoly[k].x, yk = starPoly[k].y;
        if ((yi > ly) !== (yk > ly) && lx < (xk - xi) * (ly - yi) / (yk - yi) + xi) {
          inside = !inside;
        }
      }
      if (inside) {
        // Distance to nearest edge for wall effect
        let minEdgeDist = Infinity;
        for (let j = 0, k = starPoly.length - 1; j < starPoly.length; k = j++) {
          const ax = starPoly[k].x, ay = starPoly[k].y;
          const bx = starPoly[j].x, by = starPoly[j].y;
          const abx = bx - ax, aby = by - ay;
          const apx = lx - ax, apy = ly - ay;
          let t = (apx * abx + apy * aby) / (abx * abx + aby * aby);
          t = Math.max(0, Math.min(1, t));
          const cx2 = ax + t * abx - lx, cy2 = ay + t * aby - ly;
          minEdgeDist = Math.min(minEdgeDist, Math.sqrt(cx2 * cx2 + cy2 * cy2));
        }
        const wall = Math.min(1, minEdgeDist / (outerR * 0.06));
        maxDepth = Math.max(maxDepth, depth * wall);
      }
    }
    posArr[i + 2] = -maxDepth;
  }
}

// ── Celtic Spirals pattern ───────────────────────────────────────
// Interlocking spirals arranged in a hex grid, inspired by
// Celtic knotwork and triskelion motifs on watch dials.
function generateCelticSpirals(vertices, spiralScale, arms, twistTurns, depth, dialRadius) {
  const posArr = vertices.array;
  const cell = Math.max(0.5, spiralScale);
  const nArms = Math.max(2, Math.round(arms));
  const turns = Math.max(0.5, twistTurns);
  const PI = Math.PI;
  const PI2 = PI * 2;
  const HR3 = 0.8660254037844386; // √3/2 for hex grid offset

  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];

    // Hex grid: find nearest hex centre
    const row = Math.round(y / (cell * HR3));
    const colOff = (row % 2 !== 0) ? cell * 0.5 : 0;
    const col = Math.round((x - colOff) / cell);
    const cx = col * cell + colOff;
    const cy = row * cell * HR3;

    const dx = x - cx, dy = y - cy;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const maxR = cell * 0.43; // leave flat margin between spiral and tile edge

    if (dist >= maxR) {
      posArr[i + 2] = 0; // flat area outside spiral
    } else {
      const angle = Math.atan2(dy, dx);
      const r = dist / maxR; // 0..1 normalized radius

      // Central hub: all arms converge here, so blend to a smooth raised disc
      // Hub size scales with arm count (more arms = larger hub needed)
      const hubR = 0.06 + 0.03 * nArms; // e.g. 0.15 for 3 arms, 0.18 for 4
      if (r < hubR) {
        // Smooth dome in the center
        const t = r / hubR;
        const dome = 1 - t * t; // parabolic falloff
        posArr[i + 2] = -depth * dome * 0.8;
        continue;
      }

      // Find angular distance to the nearest spiral arm.
      const halfGap = PI / nArms;
      let minAngDist = halfGap;
      let nearestArm = 0;
      for (let a = 0; a < nArms; a++) {
        const armAngle = (a / nArms) * PI2 + turns * PI2 * r;
        let diff = angle - armAngle;
        diff = diff - PI2 * Math.round(diff / PI2);
        const ad = Math.abs(diff);
        if (ad < minAngDist) {
          minAngDist = ad;
          nearestArm = a;
        }
      }

      // Convert angular distance to spatial distance at this radius.
      const spatialDist = r * maxR * minAngDist;

      // Arm ridge half-width in world units — constant visual thickness
      const ridgeHW = cell * 0.09;
      const ridgeT = Math.max(0, 1 - spatialDist / ridgeHW);
      const ridgeShape = ridgeT * ridgeT * (3 - 2 * ridgeT); // smoothstep

      // Smooth blend from hub edge outward
      const hubBlend = Math.min(1, (r - hubR) / (hubR * 0.5));
      const fade = hubBlend;

      // Interlace / Celtic weave: at each arm crossing, alternate
      // which arm passes on top. This modulates the ridge height.
      // Crossings occur at angular positions where two arms are equidistant.
      // We approximate by using the arm index and angular position.
      const crossPhase = Math.sin((nearestArm + 0.5) * PI + angle * turns * 1.5);
      const interlace = 0.75 + 0.25 * crossPhase; // varies 0.5…1.0

      // Background groove level (between arms)
      const grooveBg = 0.15 * fade; // subtle base relief even off-arm

      const z = ridgeShape * fade * interlace + grooveBg * (1 - ridgeShape);
      posArr[i + 2] = -depth * Math.max(0, Math.min(1, z));
    }
  }
}
// ── Einstein "Hat" tile (aperiodic monotile) ────────────────────
// Proper substitution-based tiling ported from Smith, Myers, Kaplan,
// Goodman-Strauss (2023) via github.com/isohedral/hatviz (BSD-3).
// Tile coloring uses 5 labels: H1, H, T, P, F from the substitution.

const EINSTEIN_PALETTES = {
  // ── Bold multi-color palettes — tight tonal range, no dramatic light tiles ──
  "Classic Blue": { H1: "#001a55", H: "#002b77", T: "#003999", P: "#0044aa", F: "#002566", groove: "#001133" },
  "Deep Red": { H1: "#5a0000", H: "#7a0000", T: "#901010", P: "#a01818", F: "#700000", groove: "#350000" },
  "Emerald": { H1: "#003318", H: "#005528", T: "#006b38", P: "#007a44", F: "#004820", groove: "#002211" },
  "Salmon": { H1: "#802818", H: "#993522", T: "#aa4030", P: "#b54838", F: "#8c3020", groove: "#4d1a10" },
  "Royal Blue": { H1: "#101555", H: "#1c2570", T: "#283388", P: "#333e99", F: "#162060", groove: "#0a0d33" },
  "Warm Gold": { H1: "#664400", H: "#806000", T: "#997200", P: "#a68000", F: "#705200", groove: "#3d2c00" },
  "Ocean": { H1: "#002838", H: "#004050", T: "#005868", P: "#006878", F: "#003545", groove: "#001a22" },
  "Rose": { H1: "#600020", H: "#800e38", T: "#951845", P: "#a82050", F: "#700a30", groove: "#3d0014" },
  "Forest": { H1: "#0e3018", H: "#1a5028", T: "#256838", P: "#307846", F: "#144025", groove: "#0a1e10" },
  "Midnight": { H1: "#150044", H: "#280066", T: "#350080", P: "#400a90", F: "#200055", groove: "#0d002a" },
  "Copper": { H1: "#55280c", H: "#703810", T: "#884818", P: "#985220", F: "#623010", groove: "#361a08" },
  "Teal": { H1: "#003030", H: "#004545", T: "#005858", P: "#006565", F: "#003a3a", groove: "#002020" },
  // ── Dark palettes — rich saturated darks with visible contrast ──
  "Dark Blue": { H1: "#081540", H: "#102860", T: "#1a3d80", P: "#2550a0", F: "#0c2050", groove: "#040a20" },
  "Dark Green": { H1: "#082818", H: "#104428", T: "#186038", P: "#227848", F: "#0c3620", groove: "#04140c" },
  "Dark Red": { H1: "#350808", H: "#581515", T: "#7a2222", P: "#993030", F: "#480e0e", groove: "#1a0404" },
  "Dark Gold": { H1: "#352808", H: "#584415", T: "#7a6022", P: "#997830", F: "#48380e", groove: "#1a1404" },
  "Dark Purple": { H1: "#180635", H: "#2c1058", T: "#401a7a", P: "#552899", F: "#220c48", groove: "#0c031a" },
  "Dark Charcoal": { H1: "#181818", H: "#252525", T: "#323232", P: "#404040", F: "#1e1e1e", groove: "#0a0a0a" },
  // ── Solid palettes — uniform tile color, pattern visible only through grooves ──
  "Solid Silver": { H1: "#c0c0c0", H: "#c0c0c0", T: "#c0c0c0", P: "#c0c0c0", F: "#c0c0c0", groove: "#555555" },
  "Solid Gold": { H1: "#d4af37", H: "#d4af37", T: "#d4af37", P: "#d4af37", F: "#d4af37", groove: "#6b5b2e" },
  "Solid Blue": { H1: "#0055cc", H: "#0055cc", T: "#0055cc", P: "#0055cc", F: "#0055cc", groove: "#001a40" },
  "Solid Green": { H1: "#2e8b57", H: "#2e8b57", T: "#2e8b57", P: "#2e8b57", F: "#2e8b57", groove: "#0d2618" },
  "Solid Red": { H1: "#cc1100", H: "#cc1100", T: "#cc1100", P: "#cc1100", F: "#cc1100", groove: "#400000" },
  "Solid Black": { H1: "#222222", H: "#222222", T: "#222222", P: "#222222", F: "#222222", groove: "#000000" },
  "Solid White": { H1: "#f0f0f0", H: "#f0f0f0", T: "#f0f0f0", P: "#f0f0f0", F: "#f0f0f0", groove: "#888888" },
};

function generateEinsteinHat(vertices, tileScale, depth, raised, palette) {
  const posArr = vertices.array;
  const HR3 = 0.8660254037844386; // √3/2
  const PI = Math.PI;

  // ── Geometry utilities ──
  const pt = (x, y) => ({ x, y });
  const hexPt = (x, y) => pt(x + 0.5 * y, HR3 * y);
  const padd = (a, b) => pt(a.x + b.x, a.y + b.y);
  const psub = (a, b) => pt(a.x - b.x, a.y - b.y);
  const mul = (A, B) => [
    A[0]*B[0]+A[1]*B[3], A[0]*B[1]+A[1]*B[4], A[0]*B[2]+A[1]*B[5]+A[2],
    A[3]*B[0]+A[4]*B[3], A[3]*B[1]+A[4]*B[4], A[3]*B[2]+A[4]*B[5]+A[5],
  ];
  const inv = (T) => {
    const d = T[0]*T[4]-T[1]*T[3];
    return [T[4]/d,-T[1]/d,(T[1]*T[5]-T[2]*T[4])/d,
            -T[3]/d,T[0]/d,(T[2]*T[3]-T[0]*T[5])/d];
  };
  const txPt = (M, P) => pt(M[0]*P.x+M[1]*P.y+M[2], M[3]*P.x+M[4]*P.y+M[5]);
  const mSeg = (p, q) => [q.x-p.x, p.y-q.y, p.x, q.y-p.y, q.x-p.x, p.y];
  const mTwo = (p1, q1, p2, q2) => mul(mSeg(p2, q2), inv(mSeg(p1, q1)));
  const tt = (tx, ty) => [1, 0, tx, 0, 1, ty];
  const trot = (a) => { const c = Math.cos(a), s = Math.sin(a); return [c,-s,0,s,c,0]; };
  const rotA = (p, a) => mul(tt(p.x,p.y), mul(trot(a), tt(-p.x,-p.y)));
  const id = [1, 0, 0, 0, 1, 0];
  const isect = (p1, q1, p2, q2) => {
    const d = (q2.y-p2.y)*(q1.x-p1.x)-(q2.x-p2.x)*(q1.y-p1.y);
    const u = ((q2.x-p2.x)*(p1.y-p2.y)-(q2.y-p2.y)*(p1.x-p2.x))/d;
    return pt(p1.x+u*(q1.x-p1.x), p1.y+u*(q1.y-p1.y));
  };

  // ── Hat outline (13 vertices) ──
  const hat = [
    hexPt(0,0), hexPt(-1,-1), hexPt(0,-2), hexPt(2,-2),
    hexPt(2,-1), hexPt(4,-2), hexPt(5,-1), hexPt(4,0),
    hexPt(3,0), hexPt(2,2), hexPt(0,3), hexPt(0,2), hexPt(-1,2),
  ];

  // ── Metatile structures ──
  const makeLeaf = (label) => ({ shape: hat, children: null, label: label || 'H' });
  const makeMeta = (shape) => ({
    shape: shape.map(p => pt(p.x, p.y)),
    children: [],
    add(T, g) { this.children.push({ T, geom: g }); },
    ev(n, i) { return txPt(this.children[n].T, this.children[n].geom.shape[i]); },
  });

  // ── Initial metatiles (H, T, P, F) ──
  const HO = [pt(0,0),pt(4,0),pt(4.5,HR3),pt(2.5,5*HR3),pt(1.5,5*HR3),pt(-0.5,HR3)];
  const TO = [pt(0,0),pt(3,0),pt(1.5,3*HR3)];
  const PO = [pt(0,0),pt(4,0),pt(3,2*HR3),pt(-1,2*HR3)];
  const FO = [pt(0,0),pt(3,0),pt(3.5,HR3),pt(3,2*HR3),pt(-1,2*HR3)];

  const Hi = makeMeta(HO);
  Hi.add(mTwo(hat[5],hat[7],HO[5],HO[0]), makeLeaf('H'));
  Hi.add(mTwo(hat[9],hat[11],HO[1],HO[2]), makeLeaf('H'));
  Hi.add(mTwo(hat[5],hat[7],HO[3],HO[4]), makeLeaf('H'));
  Hi.add(mul(tt(2.5,HR3),mul([-0.5,-HR3,0,HR3,-0.5,0],[0.5,0,0,0,-0.5,0])), makeLeaf('H1'));

  const Ti = makeMeta(TO);
  Ti.add([0.5,0,0.5,0,0.5,HR3], makeLeaf('T'));

  const Pi = makeMeta(PO);
  Pi.add([0.5,0,1.5,0,0.5,HR3], makeLeaf('P'));
  Pi.add(mul(tt(0,2*HR3),mul([0.5,HR3,0,-HR3,0.5,0],[0.5,0,0,0,0.5,0])), makeLeaf('P'));

  const Fi = makeMeta(FO);
  Fi.add([0.5,0,1.5,0,0.5,HR3], makeLeaf('F'));
  Fi.add(mul(tt(0,2*HR3),mul([0.5,HR3,0,-HR3,0.5,0],[0.5,0,0,0,0.5,0])), makeLeaf('F'));

  // ── constructPatch: 29 substitution rules ──
  function buildPatch(H, T, P, F) {
    const rules = [
      ['H'],[0,0,'P',2],[1,0,'H',2],[2,0,'P',2],[3,0,'H',2],
      [4,4,'P',2],[0,4,'F',3],[2,4,'F',3],[4,1,3,2,'F',0],
      [8,3,'H',0],[9,2,'P',0],[10,2,'H',0],[11,4,'P',2],
      [12,0,'H',2],[13,0,'F',3],[14,2,'F',1],[15,3,'H',4],
      [8,2,'F',1],[17,3,'H',0],[18,2,'P',0],[19,2,'H',2],
      [20,4,'F',3],[20,0,'P',2],[22,0,'H',2],[23,4,'F',3],
      [23,0,'F',3],[16,0,'P',2],[9,4,0,2,'T',2],[4,0,'F',3],
    ];
    const sh = { H, T, P, F };
    const ret = makeMeta([pt(0,0)]);
    for (const r of rules) {
      if (r.length === 1) {
        ret.add(id, sh[r[0]]);
      } else if (r.length === 4) {
        const poly = ret.children[r[0]].geom.shape;
        const Tr = ret.children[r[0]].T;
        const pp = txPt(Tr, poly[(r[1]+1)%poly.length]);
        const qq = txPt(Tr, poly[r[1]]);
        const ns = sh[r[2]], np = ns.shape;
        ret.add(mTwo(np[r[3]], np[(r[3]+1)%np.length], pp, qq), ns);
      } else {
        const cP = ret.children[r[0]], cQ = ret.children[r[2]];
        const pp = txPt(cQ.T, cQ.geom.shape[r[3]]);
        const qq = txPt(cP.T, cP.geom.shape[r[1]]);
        const ns = sh[r[4]], np = ns.shape;
        ret.add(mTwo(np[r[5]], np[(r[5]+1)%np.length], pp, qq), ns);
      }
    }
    return ret;
  }

  // ── constructMetatiles: extract new H,T,P,F from patch ──
  function buildMeta(patch) {
    const bps1 = patch.ev(8,2), bps2 = patch.ev(21,2);
    const rbps = txPt(rotA(bps1, -2*PI/3), bps2);
    const p72 = patch.ev(7,2), p252 = patch.ev(25,2);
    const llc = isect(bps1, rbps, patch.ev(6,2), p72);
    let w = psub(patch.ev(6,2), llc);

    const nH = [llc, bps1];
    w = txPt(trot(-PI/3), w);
    nH.push(padd(nH[1], w));
    nH.push(patch.ev(14,2));
    w = txPt(trot(-PI/3), w);
    nH.push(psub(nH[3], w));
    nH.push(patch.ev(6,2));

    const newH = makeMeta(nH);
    for (const c of [0,9,16,27,26,6,1,8,10,15])
      newH.add(patch.children[c].T, patch.children[c].geom);

    const nP = [p72, padd(p72, psub(bps1, llc)), bps1, llc];
    const newP = makeMeta(nP);
    for (const c of [7,2,3,4,28])
      newP.add(patch.children[c].T, patch.children[c].geom);

    const nF = [bps2, patch.ev(24,2), patch.ev(25,0), p252, padd(p252, psub(llc, bps1))];
    const newF = makeMeta(nF);
    for (const c of [21,20,22,23,24,25])
      newF.add(patch.children[c].T, patch.children[c].geom);

    const AAA = nH[2];
    const BBB = padd(nH[1], psub(nH[4], nH[5]));
    const CCC = txPt(rotA(BBB, -PI/3), AAA);
    const newT = makeMeta([BBB, CCC, AAA]);
    newT.add(patch.children[11].T, patch.children[11].geom);

    // Recentre each metatile
    for (const m of [newH, newT, newP, newF]) {
      let cx = 0, cy = 0;
      for (const p of m.shape) { cx += p.x; cy += p.y; }
      cx /= m.shape.length; cy /= m.shape.length;
      for (let i = 0; i < m.shape.length; i++)
        m.shape[i] = padd(m.shape[i], pt(-cx, -cy));
      const M = tt(-cx, -cy);
      for (const ch of m.children) ch.T = mul(M, ch.T);
    }
    return [newH, newT, newP, newF];
  }

  // ── Iterate substitution until patch is large enough ──
  let metas = [Hi, Ti, Pi, Fi];
  const sc = Math.max(0.3, tileScale);
  const coverNeeded = REF_RADIUS * 1.5 / sc;
  for (let iter = 0; iter < 5; iter++) {
    let ext = 0;
    for (const p of metas[0].shape)
      ext = Math.max(ext, Math.abs(p.x), Math.abs(p.y));
    if (ext > coverNeeded) break;
    metas = buildMeta(buildPatch(...metas));
  }

  // ── Extract hat tile polygons with labels ──
  const hatPolys = [];   // { poly: [[x,y],...], label: string }
  const range = REF_RADIUS * 1.5;
  function extract(geom, T) {
    if (!geom.children) {
      const poly = hat.map(p => {
        const tp = txPt(T, p);
        return [tp.x * sc, tp.y * sc];
      });
      let ok = false;
      for (const [x, y] of poly) {
        if (Math.abs(x) < range && Math.abs(y) < range) { ok = true; break; }
      }
      if (ok) hatPolys.push({ poly, label: geom.label || 'H' });
    } else {
      for (const ch of geom.children)
        extract(ch.geom, mul(T, ch.T));
    }
  }
  extract(metas[0], id);

  // ── Spatial hash for fast lookup ──
  const cellSz = 6 * sc;
  const grid = {};
  const ck = (cx, cy) => (cx * 73856093 ^ cy * 19349663); // hash key
  for (let idx = 0; idx < hatPolys.length; idx++) {
    const poly = hatPolys[idx].poly;
    let bx0 = Infinity, bx1 = -Infinity, by0 = Infinity, by1 = -Infinity;
    for (const [x, y] of poly) {
      bx0 = Math.min(bx0, x); bx1 = Math.max(bx1, x);
      by0 = Math.min(by0, y); by1 = Math.max(by1, y);
    }
    const cx0 = Math.floor(bx0 / cellSz), cx1 = Math.floor(bx1 / cellSz);
    const cy0 = Math.floor(by0 / cellSz), cy1 = Math.floor(by1 / cellSz);
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cy = cy0; cy <= cy1; cy++) {
        const k = ck(cx, cy);
        if (!grid[k]) grid[k] = [];
        grid[k].push(idx);
      }
    }
  }

  // ── Helpers ──
  function inPoly(px, py, v) {
    let ins = false;
    for (let i = 0, j = v.length - 1; i < v.length; j = i++) {
      const xi = v[i][0], yi = v[i][1], xj = v[j][0], yj = v[j][1];
      if (((yi > py) !== (yj > py)) && (px < (xj-xi)*(py-yi)/(yj-yi)+xi))
        ins = !ins;
    }
    return ins;
  }
  function segDist(px, py, ax, ay, bx, by) {
    const dx = bx-ax, dy = by-ay, l2 = dx*dx+dy*dy;
    let t = l2 > 0 ? ((px-ax)*dx+(py-ay)*dy)/l2 : 0;
    t = Math.max(0, Math.min(1, t));
    return Math.sqrt((px-ax-t*dx)**2 + (py-ay-t*dy)**2);
  }

  // ── Parse palette colors ──
  const pal = palette || EINSTEIN_PALETTES["Classic Blue"];
  const hexToRgb = (h) => {
    const v = parseInt(h.slice(1), 16);
    return [(v >> 16 & 255) / 255, (v >> 8 & 255) / 255, (v & 255) / 255];
  };
  const labelColors = {
    H1: hexToRgb(pal.H1), H: hexToRgb(pal.H),
    T: hexToRgb(pal.T), P: hexToRgb(pal.P), F: hexToRgb(pal.F),
  };
  const grooveColor = hexToRgb(pal.groove);

  // ── Create color attribute ──
  const colorArr = new Float32Array(posArr.length);
  // Default to groove color
  for (let i = 0; i < posArr.length; i += 3) {
    colorArr[i] = grooveColor[0];
    colorArr[i + 1] = grooveColor[1];
    colorArr[i + 2] = grooveColor[2];
  }

  // ── Displace vertices and assign colors ──
  const border = 0.12 * sc;
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    const gcx = Math.floor(x / cellSz), gcy = Math.floor(y / cellSz);
    const cands = grid[ck(gcx, gcy)] || [];

    let minEdge = 0, found = false, tileLabel = 'H';
    for (const idx of cands) {
      const { poly, label } = hatPolys[idx];
      if (inPoly(x, y, poly)) {
        let nearest = Infinity;
        for (let j = 0, k = poly.length - 1; j < poly.length; k = j++)
          nearest = Math.min(nearest, segDist(x, y, poly[k][0], poly[k][1], poly[j][0], poly[j][1]));
        minEdge = nearest;
        tileLabel = label;
        found = true;
        break;
      }
    }

    const tc = labelColors[tileLabel] || labelColors.H;

    if (!found || minEdge < border) {
      const t = found ? minEdge / border : 0;
      const s = t * t * (3 - 2 * t); // smoothstep
      posArr[i + 2] = raised ? -depth * (1 - s) : -depth * s;
      // Blend from groove color to tile color
      colorArr[i] = grooveColor[0] + (tc[0] - grooveColor[0]) * s;
      colorArr[i + 1] = grooveColor[1] + (tc[1] - grooveColor[1]) * s;
      colorArr[i + 2] = grooveColor[2] + (tc[2] - grooveColor[2]) * s;
    } else {
      posArr[i + 2] = raised ? 0 : -depth;
      colorArr[i] = tc[0];
      colorArr[i + 1] = tc[1];
      colorArr[i + 2] = tc[2];
    }
  }

  // Return the color array for the caller to apply
  return colorArr;
}

function generateGradient(vertices, angle, mix, curve, depth, dialRadius) {
  const posArr = vertices.array;
  const dirX = Math.cos(angle * Math.PI * 2);
  const dirY = Math.sin(angle * Math.PI * 2);
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    const dist = Math.sqrt(x * x + y * y);
    const radial = Math.min(1, dist / Math.max(dialRadius, 0.001));
    const linear = Math.max(0, Math.min(1, (x * dirX + y * dirY) / (dialRadius * 2) + 0.5));
    const blended = linear * (1 - mix) + radial * mix;
    const shaped = Math.pow(blended, Math.max(0.2, curve));
    posArr[i + 2] = -depth * shaped;
  }
}

function clipToAnnulus(vertices, outerR, innerR) {
  const posArr = vertices.array;
  // Fade band width: 8% of outerR on outside, fixed 0.5 units on inside
  const outerFade = outerR * 0.08;
  const innerFade = Math.max(0.5, innerR * 0.3);
  for (let i = 0; i < posArr.length; i += 3) {
    const x = posArr[i], y = posArr[i + 1];
    const dist = Math.sqrt(x * x + y * y);
    if (dist > outerR || dist < innerR) {
      posArr[i + 2] = 0;
    } else if (dist > outerR - outerFade) {
      posArr[i + 2] *= Math.max(0, Math.min(1, (outerR - dist) / outerFade));
    } else if (innerR > 0 && dist < innerR + innerFade) {
      posArr[i + 2] *= Math.max(0, Math.min(1, (dist - innerR) / innerFade));
    }
  }
}

// ============================================================
// PRESETS
// ============================================================

const PRESETS = {
  "Patek Calatrava": { pattern: "guilloche", guillocheMode: "circular", numArcs: 24, rings: 4, arcRadius: 4, depth: 0.06, ringSpacing: 3.5 },
  "Breguet Classique": { pattern: "guilloche", guillocheMode: "barley", numArcs: 30, rings: 3, arcRadius: 5, depth: 0.08, ringSpacing: 4 },
  "AP Royal Oak": { pattern: "tapisserie", gridFreq: 14, depth: 0.05, borderRatio: 0.1 },
  "Omega Seamaster": { pattern: "sunburst", numRays: 80, depth: 0.015, wobble: 0.008 },
  "Straight Geneva": { pattern: "guilloche", guillocheMode: "straight", numArcs: 18, rings: 3, arcRadius: 6, depth: 0.1, ringSpacing: 4, straightAngle: 0, straightWaveAmp: 0, straightWaveFreq: 1.5 },
  "Clous de Paris": { pattern: "clous_de_paris", spacing: 0.65, depth: 0.12 },
  "Spiral Wave": { pattern: "spiral", spiralTurns: 24, spiralRipple: 0.55, depth: 0.08 },
  "Crosshatch": { pattern: "crosshatch", crossFreq: 22, crossTwist: 0.35, depth: 0.09 },
  "Hammered": { pattern: "hammered", hammeredScale: 1.1, hammeredJitter: 0.75, depth: 0.12 },
  "Gradient Fade": { pattern: "gradient", gradientAngle: 0.2, gradientMix: 0.55, gradientCurve: 1.4, depth: 0.1 },
  "Dot Matrix": { pattern: "dots", dotSpacing: 1.2, dotRadius: 0.4, depth: 0.1 },
  "Random Squares": { pattern: "random_squares", squareCount: 80, squareSize: 1.5, depth: 0.08 },
  "Random Stars": { pattern: "random_stars", starCount: 60, starSize: 2.0, depth: 0.08 },
  "Flinqué Fan": { pattern: "flinque", flinquePetals: 10, flinqueFreq: 4, depth: 0.08 },
  "Flinqué Curved": { pattern: "flinque_curve", flinqueCurvePetals: 12, flinqueCurveFreq: 6, depth: 0.08 },
  "Celtic Spirals": { pattern: "celtic_spirals", celticScale: 3.0, celticArms: 3, celticTwist: 2.0, depth: 0.1 },
  "Einstein Hat": { pattern: "einstein_hat", einsteinScale: 1.0, einsteinRaised: false, einsteinPalette: "Classic Blue", depth: 0.08 },
  "Grain d'Orge": { pattern: "grain_dorge", grainCellSize: 2.0, grainDome: 0.85, grainTwist: 2.0, depth: 0.1 },
  "Ocean Waves": { pattern: "waves", waveCount: 8, waveAmplitude: 1.5, waveDrift: 2.0, waveRibDensity: 3, depth: 0.08 },
};

// ============================================================
// DEFAULT CONFIG
// ============================================================

const DEFAULT_CONFIG = {
  pattern: "grain_dorge",
  guillocheMode: "circular",
  dialRadius: 15,
  innerRadius: 1,
  resolution: 600,
  numArcs: 18,
  rings: 3,
  arcRadius: 6,
  depth: 0.1,
  ringSpacing: 4,
  gridFreq: 12,
  borderRatio: 0.12,
  numRays: 60,
  wobble: 0.008,
  spiralTurns: 20,
  spiralRipple: 0,
  crossFreq: 18,
  crossTwist: 0.3,
  hammeredScale: 1.0,
  hammeredJitter: 0.65,
  straightAngle: 0,
  straightWaveAmp: 0,
  straightWaveFreq: 1.5,
  gradientAngle: 0.15,
  gradientMix: 0.5,
  gradientCurve: 1.2,
  dotSpacing: 1.2,
  dotRadius: 0.4,
  squareCount: 80,
  squareSize: 1.5,
  starCount: 60,
  starSize: 2.0,
  flinquePetals: 10,
  flinqueFreq: 4,
  flinqueCurvePetals: 12,
  flinqueCurveFreq: 6,
  celticScale: 3.0,
  celticArms: 3,
  celticTwist: 2.0,
  einsteinScale: 1.0,
  einsteinRaised: false,
  einsteinPalette: "Classic Blue",
  grainCellSize: 2.0,
  grainDome: 0.85,
  grainTwist: 2.0,
  waveCount: 8,
  waveAmplitude: 1.5,
  waveDrift: 2.0,
  waveRibDensity: 3,
  waveSeed: 1,
  randomSeed: 0,
  spacing: 0.65,
  metalColor: "#241bc6",
  roughness: 0.3,
  autoRotate: false,
};

// ============================================================
// MAIN COMPONENT
// ============================================================

export default function WatchDialGenerator() {
  const mountRef = useRef(null);
  const sceneRef = useRef({});
  const meshRef = useRef(null);
  const [config, setConfig] = useState(DEFAULT_CONFIG);
  const [generating, setGenerating] = useState(false);
  const [activePreset, setActivePreset] = useState(null);
  const [randomPatternLabel, setRandomPatternLabel] = useState("");
  const [isMobile, setIsMobile] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const configRef = useRef(config);
  configRef.current = config;

  // Detect mobile / narrow viewport
  useEffect(() => {
    const mq = window.matchMedia("(max-width: 700px)");
    const update = () => setIsMobile(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  const updateConfig = useCallback((key, value) => {
    setConfig(prev => ({ ...prev, [key]: value }));
    setActivePreset(null);
  }, []);

  const applyPreset = useCallback((name) => {
    const preset = PRESETS[name];
    setConfig(prev => ({ ...prev, ...preset }));
    setActivePreset(name);
  }, []);

  const randomizeNow = useCallback(() => {
    setConfig(prev => ({ ...prev, randomSeed: prev.randomSeed + 1 }));
    setActivePreset(null);
  }, []);

  const mutateCurrentPattern = useCallback(() => {
    const rand = (min, max) => min + Math.random() * (max - min);
    const randInt = (min, max) => Math.floor(rand(min, max + 1));

    setConfig(prev => {
      if (prev.pattern === "random") {
        return { ...prev, randomSeed: prev.randomSeed + 1 };
      }

      if (prev.pattern === "guilloche") {
        const next = {
          ...prev,
          numArcs: randInt(8, 40),
          rings: randInt(1, 6),
          arcRadius: rand(2, 12),
          ringSpacing: rand(2, 8),
          depth: rand(0.02, 0.2),
        };
        if (prev.guillocheMode === "straight") {
          next.straightAngle = rand(0, 180);
          next.straightWaveAmp = rand(0, 2);
          next.straightWaveFreq = rand(0.2, 4);
        }
        return next;
      }

      if (prev.pattern === "clous_de_paris") {
        return {
          ...prev,
          spacing: rand(0.3, 2),
          depth: rand(0.02, 0.3),
        };
      }

      if (prev.pattern === "tapisserie") {
        return {
          ...prev,
          gridFreq: randInt(4, 24),
          borderRatio: rand(0.05, 0.3),
          depth: rand(0.02, 0.2),
        };
      }

      if (prev.pattern === "sunburst") {
        return {
          ...prev,
          numRays: randInt(12, 120),
          wobble: rand(0, 0.03),
          depth: rand(0.01, 0.2),
        };
      }

      if (prev.pattern === "spiral") {
        return {
          ...prev,
          spiralTurns: randInt(6, 48),
          spiralRipple: rand(0, 1),
          depth: rand(0.02, 0.2),
        };
      }

      if (prev.pattern === "crosshatch") {
        return {
          ...prev,
          crossFreq: randInt(6, 36),
          crossTwist: rand(0, 1),
          depth: rand(0.02, 0.2),
        };
      }

      if (prev.pattern === "hammered") {
        return {
          ...prev,
          hammeredScale: rand(0.4, 2),
          hammeredJitter: rand(0, 1),
          depth: rand(0.02, 0.24),
        };
      }

      if (prev.pattern === "gradient") {
        return {
          ...prev,
          gradientAngle: rand(0, 1),
          gradientMix: rand(0, 1),
          gradientCurve: rand(0.4, 3),
          depth: rand(0.02, 0.2),
        };
      }

      if (prev.pattern === "dots") {
        return {
          ...prev,
          dotSpacing: rand(0.6, 2.2),
          dotRadius: rand(0.15, 0.7),
          depth: rand(0.02, 0.2),
        };
      }

      if (prev.pattern === "random_squares") {
        return {
          ...prev,
          squareCount: randInt(20, 150),
          squareSize: rand(0.5, 3),
          depth: rand(0.02, 0.2),
        };
      }

      if (prev.pattern === "random_stars") {
        return {
          ...prev,
          starCount: randInt(15, 100),
          starSize: rand(0.8, 3.5),
          depth: rand(0.02, 0.2),
        };
      }

      if (prev.pattern === "flinque") {
        return {
          ...prev,
          flinquePetals: randInt(6, 20),
          flinqueFreq: rand(2, 8),
          depth: rand(0.02, 0.15),
        };
      }

      if (prev.pattern === "flinque_curve") {
        return {
          ...prev,
          flinqueCurvePetals: randInt(6, 20),
          flinqueCurveFreq: rand(3, 12),
          depth: rand(0.02, 0.15),
        };
      }

      if (prev.pattern === "einstein_hat") {
        const palNames = Object.keys(EINSTEIN_PALETTES);
        return {
          ...prev,
          einsteinScale: rand(0.8, 4),
          einsteinRaised: Math.random() > 0.5,
          einsteinPalette: palNames[Math.floor(Math.random() * palNames.length)],
          depth: rand(0.02, 0.2),
        };
      }

      if (prev.pattern === "grain_dorge") {
        return {
          ...prev,
          grainCellSize: rand(0.8, 4),
          grainDome: rand(0.3, 1),
          grainTwist: rand(0, 2),
          depth: rand(0.03, 0.2),
        };
      }

      if (prev.pattern === "waves") {
        return {
          ...prev,
          waveCount: randInt(3, 16),
          waveAmplitude: rand(0.3, 4),
          waveDrift: rand(0, 5),
          waveRibDensity: rand(0.5, 8),
          waveSeed: randInt(1, 9999),
          depth: rand(0.03, 0.15),
        };
      }

      return prev;
    });

    setActivePreset(null);
  }, []);

  const exportToOBJ = useCallback(() => {
    const { group } = sceneRef.current;
    if (!group || group.children.length === 0) return;
    try {
      const exportGroup = new THREE.Group();
      group.children.forEach((child) => {
        exportGroup.add(child.clone());
      });
      exportGroup.updateMatrixWorld(true);

      const exporter = new OBJExporter();
      const objData = exporter.parse(exportGroup);
      const blob = new Blob([objData], { type: "text/plain;charset=utf-8" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `watch_dial_${config.pattern}.obj`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert("OBJ export failed — try lowering resolution first (under 1500).");
      console.error("OBJ export error:", e);
    }
  }, [config.pattern]);

  const exportToSTL = useCallback(() => {
    const { group } = sceneRef.current;
    if (!group || group.children.length === 0) return;
    try {
      const exportGroup = new THREE.Group();
      group.children.forEach((child) => {
        exportGroup.add(child.clone());
      });
      exportGroup.updateMatrixWorld(true);

      const exporter = new STLExporter();
      const stlData = exporter.parse(exportGroup, { binary: true });
      const blob = new Blob([stlData], { type: "application/octet-stream" });
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = `watch_dial_${config.pattern}.stl`;
      link.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      alert("STL export failed — try lowering resolution first (under 1500).");
      console.error("STL export error:", e);
    }
  }, [config.pattern]);

  // Three.js scene setup
  useEffect(() => {
    const mount = mountRef.current;
    if (!mount) return;

    const w = mount.clientWidth, h = mount.clientHeight;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x1a1a1a);

    const camera = new THREE.PerspectiveCamera(40, w / h, 0.1, 1000);
    const initialViewDistance = DEFAULT_CONFIG.dialRadius * 2.8;
    camera.position.set(0, 0, initialViewDistance);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.2;
    mount.appendChild(renderer.domElement);

    // ── Environment map ────────────────────────────────────────
    // A procedural environment gives metallic surfaces something to
    // reflect, so roughness controls polish (mirror↔matte) instead
    // of just changing brightness.
    const pmrem = new THREE.PMREMGenerator(renderer);
    pmrem.compileEquirectangularShader();
    const envScene = new THREE.Scene();
    // Soft gradient dome: warm above, cool below, neutral sides
    const envGeo = new THREE.SphereGeometry(50, 32, 16);
    const envColors = [];
    const envPos = envGeo.attributes.position;
    for (let i = 0; i < envPos.count; i++) {
      const y = envPos.getY(i) / 50; // −1 bottom, +1 top
      // top: warm white  bottom: cool blue-grey
      const r = 0.45 + y * 0.35;
      const g = 0.42 + y * 0.30;
      const b = 0.50 + y * 0.10;
      envColors.push(r, g, b);
    }
    envGeo.setAttribute("color", new THREE.Float32BufferAttribute(envColors, 3));
    const envMat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide });
    envScene.add(new THREE.Mesh(envGeo, envMat));
    // Soft broad "window" — positioned in front of the dial (where the camera is)
    const spotGeo = new THREE.PlaneGeometry(40, 30);
    const spotMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.85, 0.82, 0.78), side: THREE.DoubleSide });
    const spotMesh = new THREE.Mesh(spotGeo, spotMat);
    spotMesh.position.set(0, 10, 40);
    spotMesh.lookAt(0, 0, 0);
    envScene.add(spotMesh);
    // Secondary fill window (offset, also in front)
    const fill2Geo = new THREE.PlaneGeometry(30, 20);
    const fill2Mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(0.45, 0.44, 0.5), side: THREE.DoubleSide });
    const fill2Mesh = new THREE.Mesh(fill2Geo, fill2Mat);
    fill2Mesh.position.set(-15, -8, 35);
    fill2Mesh.lookAt(0, 0, 0);
    envScene.add(fill2Mesh);
    const envRT = pmrem.fromScene(envScene, 0.04);
    scene.environment = envRT.texture;
    pmrem.dispose();

    // Lighting — all from in front of the dial (+Z = camera side)
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.5);
    scene.add(ambientLight);
    const dirLight1 = new THREE.DirectionalLight(0xffffff, 1.0);
    dirLight1.position.set(5, 8, 25);   // main key: front-centre
    scene.add(dirLight1);
    const dirLight2 = new THREE.DirectionalLight(0xaabbff, 0.6);
    dirLight2.position.set(-10, 5, 20); // fill: front-left
    scene.add(dirLight2);
    const rimLight = new THREE.DirectionalLight(0xffddaa, 0.4);
    rimLight.position.set(8, -4, 18);   // warm accent: front-right-low
    scene.add(rimLight);

    // Mouse interaction
    let isDragging = false, prevMouse = { x: 0, y: 0 };
    let rotX = -Math.PI / 2, rotY = 0;
    const group = new THREE.Group();
    group.rotation.x = rotX;
    scene.add(group);

    let lastPinchDist = 0;
    const onDown = (e) => {
      if (e.touches && e.touches.length === 2) {
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        lastPinchDist = Math.hypot(dx, dy);
        return;
      }
      isDragging = true; prevMouse = { x: e.clientX || e.touches?.[0]?.clientX, y: e.clientY || e.touches?.[0]?.clientY };
    };
    const onUp = () => { isDragging = false; lastPinchDist = 0; };
    const onMove = (e) => {
      // Pinch-to-zoom (two fingers)
      if (e.touches && e.touches.length === 2) {
        e.preventDefault();
        const dx = e.touches[0].clientX - e.touches[1].clientX;
        const dy = e.touches[0].clientY - e.touches[1].clientY;
        const dist = Math.hypot(dx, dy);
        if (lastPinchDist > 0) {
          const delta = lastPinchDist - dist;
          camera.position.z = Math.max(3, Math.min(200, camera.position.z + delta * 0.15));
          camera.lookAt(0, 0, 0);
        }
        lastPinchDist = dist;
        return;
      }
      if (!isDragging) return;
      const cx = e.clientX || e.touches?.[0]?.clientX;
      const cy = e.clientY || e.touches?.[0]?.clientY;
      const dx = cx - prevMouse.x, dy = cy - prevMouse.y;
      rotY += dx * 0.005;
      rotX += dy * 0.005;
      rotX = Math.max(-Math.PI, Math.min(0.1, rotX));
      group.rotation.x = rotX;
      group.rotation.z = rotY;
      prevMouse = { x: cx, y: cy };
    };
    const onWheel = (e) => {
      camera.position.z = Math.max(3, Math.min(200, camera.position.z + e.deltaY * 0.02));
      camera.lookAt(0, 0, 0);
    };

    renderer.domElement.addEventListener("mousedown", onDown);
    renderer.domElement.addEventListener("touchstart", onDown, { passive: true });
    renderer.domElement.addEventListener("mouseup", onUp);
    renderer.domElement.addEventListener("touchend", onUp);
    renderer.domElement.addEventListener("mousemove", onMove);
    renderer.domElement.addEventListener("touchmove", onMove, { passive: false });
    renderer.domElement.addEventListener("wheel", onWheel);

    sceneRef.current = { scene, camera, renderer, group, mount };

    let animId;
    const animate = () => {
      animId = requestAnimationFrame(animate);
      if (configRef.current.autoRotate && !isDragging) {
        group.rotation.z += 0.003;
      }
      renderer.render(scene, camera);
    };
    animate();

    const handleResize = () => {
      const nw = mount.clientWidth, nh = mount.clientHeight;
      camera.aspect = nw / nh;
      camera.updateProjectionMatrix();
      renderer.setSize(nw, nh);
    };
    window.addEventListener("resize", handleResize);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", handleResize);
      renderer.domElement.removeEventListener("mouseup", onUp);
      renderer.domElement.removeEventListener("touchend", onUp);
      renderer.domElement.removeEventListener("mousemove", onMove);
      renderer.domElement.removeEventListener("touchmove", onMove);
      meshRef.current = null;
      renderer.dispose();
      if (mount.contains(renderer.domElement)) mount.removeChild(renderer.domElement);
    };
  }, []);

  // Re-fit renderer when layout changes (mobile toggle / orientation)
  useEffect(() => {
    const s = sceneRef.current;
    if (!s) return;
    // Small delay lets the CSS transition finish
    const id = setTimeout(() => {
      const nw = s.mount.clientWidth, nh = s.mount.clientHeight;
      if (nw && nh) {
        s.camera.aspect = nw / nh;
        s.camera.updateProjectionMatrix();
        s.renderer.setSize(nw, nh);
      }
    }, 350);
    return () => clearTimeout(id);
  }, [isMobile, mobileOpen]);

  // ── Geometry-affecting config ────────────────────────────────
  // Only these keys trigger a full mesh rebuild. Material-only keys
  // (metalColor, roughness, autoRotate) are handled in a separate
  // effect so they don't re-roll the random pattern.
  const geoConfig = JSON.stringify([
    config.pattern, config.guillocheMode, config.dialRadius,
    config.innerRadius, config.resolution, config.depth,
    config.numArcs, config.rings, config.arcRadius, config.ringSpacing,
    config.straightAngle, config.straightWaveAmp, config.straightWaveFreq,
    config.spacing, config.gridFreq, config.borderRatio,
    config.numRays, config.wobble, config.spiralTurns, config.spiralRipple,
    config.crossFreq, config.crossTwist, config.hammeredScale,
    config.hammeredJitter, config.gradientAngle, config.gradientMix,
    config.gradientCurve, config.dotSpacing, config.dotRadius,
    config.squareCount, config.squareSize,
    config.starCount, config.starSize,
    config.flinquePetals, config.flinqueFreq,
    config.flinqueCurvePetals, config.flinqueCurveFreq,
    config.celticScale, config.celticArms, config.celticTwist,
    config.einsteinScale, config.einsteinRaised, config.einsteinPalette,
    config.grainCellSize, config.grainDome, config.grainTwist,
    config.waveCount, config.waveAmplitude, config.waveDrift, config.waveRibDensity, config.waveSeed,
    config.randomSeed,
  ]);

  // Mesh generation — only re-runs when geometry params change
  useEffect(() => {
    const { group } = sceneRef.current;
    if (!group) return;

    setGenerating(true);
    const timer = setTimeout(() => {
      // Clear previous
      while (group.children.length) {
        const child = group.children[0];
        child.geometry?.dispose();
        child.material?.dispose();
        group.remove(child);
      }
      meshRef.current = null;

      // ── Fixed-size plane ──────────────────────────────────────
      // The plane is always REF_RADIUS×2 so vertex coordinates are
      // constant. dialRadius only controls the clip circle via
      // clipToAnnulus, making the textured disc visibly smaller/larger.
      const { pattern, dialRadius, resolution } = config;
      const innerRadius = config.innerRadius;

      const geo = new THREE.PlaneGeometry(REF_RADIUS * 2, REF_RADIUS * 2, resolution, resolution);
      const pos = geo.attributes.position;

      const randomPool = ["guilloche", "clous_de_paris", "tapisserie", "sunburst", "spiral", "crosshatch", "hammered", "gradient", "dots", "random_squares", "random_stars", "flinque", "flinque_curve", "einstein_hat", "grain_dorge", "waves"];
      const selectedPattern = pattern === "random"
        ? randomPool[Math.floor(Math.random() * randomPool.length)]
        : pattern;

      if (pattern === "random") {
        setRandomPatternLabel(selectedPattern);
      } else if (randomPatternLabel) {
        setRandomPatternLabel("");
      }

      // ── Generate pattern ─────────────────────────────────────
      // Generators always work on the fixed REF_RADIUS coordinate
      // space. dialRadius only affects the clip circle.

      if (selectedPattern === "guilloche") {
        // Sliders: Arc Count, Rings, Arc Radius, Ring Spacing, Depth
        // Straight mode adds: Line Angle, Wave Amount, Wave Frequency
        const randomMode = ["circular", "straight", "barley"][Math.floor(Math.random() * 3)];
        const mode = pattern === "random" ? randomMode : config.guillocheMode;
        const numArcs = pattern === "random" ? 12 + Math.floor(Math.random() * 24) : config.numArcs;
        const rings = pattern === "random" ? 2 + Math.floor(Math.random() * 4) : config.rings;
        const arcRadius = pattern === "random" ? 3 + Math.random() * 6 : config.arcRadius;
        const depth = pattern === "random" ? 0.04 + Math.random() * 0.12 : config.depth;
        const ringSpacing = pattern === "random" ? 2.5 + Math.random() * 3.5 : config.ringSpacing;
        const straightAngle = pattern === "random" && mode === "straight" ? Math.random() * 180 : config.straightAngle;
        const straightWaveAmp = pattern === "random" && mode === "straight" ? Math.random() * 1.5 : config.straightWaveAmp;
        const straightWaveFreq = pattern === "random" && mode === "straight" ? 0.4 + Math.random() * 2.6 : config.straightWaveFreq;
        generateGuilloche(pos, mode, numArcs, rings, arcRadius, depth, ringSpacing, straightAngle, straightWaveAmp, straightWaveFreq);

      } else if (selectedPattern === "clous_de_paris") {
        // Sliders: Spacing, Depth
        const spacing = pattern === "random" ? 0.35 + Math.random() * 1.1 : config.spacing;
        const depth = pattern === "random" ? 0.05 + Math.random() * 0.2 : config.depth;
        generateClousFromGrid(pos, spacing, depth);

      } else if (selectedPattern === "tapisserie") {
        // Sliders: Grid Frequency, Border Ratio, Depth
        const gridFreq = pattern === "random" ? 8 + Math.floor(Math.random() * 16) : config.gridFreq;
        const depth = pattern === "random" ? 0.03 + Math.random() * 0.09 : config.depth;
        const borderRatio = pattern === "random" ? 0.07 + Math.random() * 0.12 : config.borderRatio;
        generateTapisserie(pos, gridFreq, depth, borderRatio, REF_RADIUS);

      } else if (selectedPattern === "sunburst") {
        // Sliders: Num Rays, Wobble, Depth
        const numRays = pattern === "random" ? 12 + Math.floor(Math.random() * 100) : config.numRays;
        const depth = pattern === "random" ? 0.01 + Math.random() * 0.06 : config.depth;
        const wobble = pattern === "random" ? Math.random() * 0.02 : config.wobble;
        const gridStep = REF_RADIUS * 2 / resolution;
        generateSunburst(pos, numRays, depth, wobble, REF_RADIUS, gridStep);

      } else if (selectedPattern === "spiral") {
        // Sliders: Spiral Turns, Spiral Ripple, Depth
        const turns = pattern === "random" ? 10 + Math.floor(Math.random() * 30) : config.spiralTurns;
        const depth = pattern === "random" ? 0.03 + Math.random() * 0.12 : config.depth;
        const ripple = pattern === "random" ? Math.random() : config.spiralRipple;
        generateSpiralWaves(pos, turns, depth, ripple, REF_RADIUS);

      } else if (selectedPattern === "crosshatch") {
        // Sliders: Line Frequency, Twist, Depth
        const lineFreq = pattern === "random" ? 8 + Math.floor(Math.random() * 26) : config.crossFreq;
        const depth = pattern === "random" ? 0.03 + Math.random() * 0.12 : config.depth;
        const twist = pattern === "random" ? Math.random() * 0.9 : config.crossTwist;
        generateCrosshatch(pos, lineFreq, depth, twist, REF_RADIUS);

      } else if (selectedPattern === "hammered") {
        // Sliders: Hammer Scale, Jitter, Depth
        const scale = pattern === "random" ? 0.55 + Math.random() * 1.3 : config.hammeredScale;
        const depth = pattern === "random" ? 0.04 + Math.random() * 0.14 : config.depth;
        const jitter = pattern === "random" ? 0.25 + Math.random() * 0.75 : config.hammeredJitter;
        generateHammered(pos, scale, depth, jitter);

      } else if (selectedPattern === "gradient") {
        // Sliders: Gradient Angle, Radial Mix, Gradient Curve, Depth
        const angle = pattern === "random" ? Math.random() : config.gradientAngle;
        const mix = pattern === "random" ? Math.random() : config.gradientMix;
        const curve = pattern === "random" ? 0.6 + Math.random() * 2.2 : config.gradientCurve;
        const depth = pattern === "random" ? 0.04 + Math.random() * 0.12 : config.depth;
        generateGradient(pos, angle, mix, curve, depth, REF_RADIUS);

      } else if (selectedPattern === "dots") {
        // Sliders: Dot Spacing, Dot Radius, Depth
        const spacing = pattern === "random" ? 0.6 + Math.random() * 1.6 : config.dotSpacing;
        const dotR = pattern === "random" ? 0.15 + Math.random() * 0.5 : config.dotRadius;
        const depth = pattern === "random" ? 0.04 + Math.random() * 0.14 : config.depth;
        generateDots(pos, spacing, dotR, depth);

      } else if (selectedPattern === "random_squares") {
        // Sliders: Square Count, Square Size, Depth
        const count = pattern === "random" ? 30 + Math.floor(Math.random() * 120) : config.squareCount;
        const size = pattern === "random" ? 0.6 + Math.random() * 2.5 : config.squareSize;
        const depth = pattern === "random" ? 0.03 + Math.random() * 0.12 : config.depth;
        generateRandomSquares(pos, count, size, depth);

      } else if (selectedPattern === "random_stars") {
        // Sliders: Star Count, Star Size, Depth
        const count = pattern === "random" ? 20 + Math.floor(Math.random() * 80) : config.starCount;
        const size = pattern === "random" ? 0.8 + Math.random() * 2.5 : config.starSize;
        const depth = pattern === "random" ? 0.03 + Math.random() * 0.12 : config.depth;
        generateRandomStars(pos, count, size, depth);

      } else if (selectedPattern === "flinque") {
        // Sliders: Petals, Ridge Frequency, Depth
        const petals = pattern === "random" ? 6 + Math.floor(Math.random() * 14) : config.flinquePetals;
        const freq = pattern === "random" ? 2 + Math.random() * 6 : config.flinqueFreq;
        const depth = pattern === "random" ? 0.03 + Math.random() * 0.12 : config.depth;
        generateFlinque(pos, petals, freq, depth);

      } else if (selectedPattern === "flinque_curve") {
        // Sliders: Petals, Cross-Ridge Frequency, Depth
        const petals = pattern === "random" ? 6 + Math.floor(Math.random() * 14) : config.flinqueCurvePetals;
        const freq = pattern === "random" ? 3 + Math.random() * 9 : config.flinqueCurveFreq;
        const depth = pattern === "random" ? 0.03 + Math.random() * 0.12 : config.depth;
        generateFlinqueCurve(pos, petals, freq, depth);

      } else if (selectedPattern === "celtic_spirals") {
        const sc = pattern === "random" ? 1.5 + Math.random() * 4.0 : config.celticScale;
        const arms = pattern === "random" ? 2 + Math.floor(Math.random() * 5) : config.celticArms;
        const twist = pattern === "random" ? 0.5 + Math.random() * 3.5 : config.celticTwist;
        const depth = pattern === "random" ? 0.04 + Math.random() * 0.12 : config.depth;
        generateCelticSpirals(pos, sc, arms, twist, depth, REF_RADIUS);

      } else if (selectedPattern === "einstein_hat") {
        // Sliders: Tile Scale, Depth, Raised toggle, Palette
        const sc = pattern === "random" ? 1.0 + Math.random() * 3.0 : config.einsteinScale;
        const depth = pattern === "random" ? 0.04 + Math.random() * 0.12 : config.depth;
        const raised = pattern === "random" ? Math.random() > 0.5 : config.einsteinRaised;
        const palNames = Object.keys(EINSTEIN_PALETTES);
        const palName = pattern === "random" ? palNames[Math.floor(Math.random() * palNames.length)] : config.einsteinPalette;
        const pal = EINSTEIN_PALETTES[palName] || EINSTEIN_PALETTES["Classic Blue"];
        const tileColors = generateEinsteinHat(pos, sc, depth, raised, pal);
        if (tileColors) {
          geo.setAttribute("color", new THREE.BufferAttribute(tileColors, 3));
        }

      } else if (selectedPattern === "grain_dorge") {
        // Sliders: Cell Size, Dome Height, Spiral Twist, Depth
        const cellSize = pattern === "random" ? 1.0 + Math.random() * 3.0 : config.grainCellSize;
        const domeH = pattern === "random" ? 0.4 + Math.random() * 0.6 : config.grainDome;
        const twist = pattern === "random" ? Math.random() * 2.0 : config.grainTwist;
        const depth = pattern === "random" ? 0.04 + Math.random() * 0.14 : config.depth;
        generateGrainDorge(pos, cellSize, depth, domeH, twist, REF_RADIUS);

      } else if (selectedPattern === "waves") {
        // Sliders: Wave Count, Amplitude, Drift, Rib Density, Depth
        const count = pattern === "random" ? 4 + Math.floor(Math.random() * 12) : config.waveCount;
        const amp = pattern === "random" ? 0.5 + Math.random() * 3 : config.waveAmplitude;
        const drift = pattern === "random" ? Math.random() * 4 : config.waveDrift;
        const rib = pattern === "random" ? 1 + Math.random() * 6 : config.waveRibDensity;
        const depth = pattern === "random" ? 0.03 + Math.random() * 0.12 : config.depth;
        const seed = pattern === "random" ? Math.floor(Math.random() * 10000) : config.waveSeed;
        generateWaves(pos, count, depth, amp, drift, rib, seed);
      }

      clipToAnnulus(pos, dialRadius, innerRadius);
      pos.needsUpdate = true;
      geo.computeVertexNormals();

      const useVertexColors = (selectedPattern === "einstein_hat");
      const color = new THREE.Color(config.metalColor);
      const mat = new THREE.MeshStandardMaterial({
        color: useVertexColors ? 0xffffff : color,
        vertexColors: useVertexColors,
        roughness: config.roughness,
        metalness: useVertexColors ? 0.7 : 0.95,
        envMapIntensity: 1.0,
        side: THREE.DoubleSide,
        flatShading: false,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.rotation.x = Math.PI / 2;
      group.add(mesh);
      meshRef.current = mesh;

      setGenerating(false);
    }, 150);

    return () => clearTimeout(timer);
  }, [geoConfig]);

  // ── Material-only updates (color, roughness) ─────────────────
  // These update the existing mesh material without regenerating
  // the pattern, so they never re-roll random patterns.
  useEffect(() => {
    const mesh = meshRef.current;
    if (!mesh) return;
    const isEinstein = config.pattern === "einstein_hat";
    mesh.material.color.set(isEinstein ? 0xffffff : config.metalColor);
    mesh.material.roughness = config.roughness;
    mesh.material.needsUpdate = true;
  }, [config.metalColor, config.roughness, config.pattern]);

  // ============================================================
  // UI
  // ============================================================

  const patterns = ["guilloche", "clous_de_paris", "tapisserie", "sunburst", "spiral", "crosshatch", "hammered", "gradient", "dots", "random_squares", "random_stars", "flinque", "flinque_curve", "celtic_spirals", "einstein_hat", "grain_dorge", "waves", "random"];
  const guillocheModes = ["circular", "straight", "barley"];

  // Slider with local state for smooth dragging. The thumb follows
  // your finger/mouse immediately via local state; the heavy config
  // update (which triggers geometry rebuild) is debounced.
  const DebouncedSlider = useCallback(({ label, k, min, max, step }) => {
    const [local, setLocal] = useState(config[k]);
    const timerRef = useRef(null);
    // Sync when external config changes (e.g. randomise, pattern switch)
    useEffect(() => { setLocal(config[k]); }, [config[k]]);
    const handleInput = (e) => {
      const v = parseFloat(e.target.value);
      setLocal(v);
      clearTimeout(timerRef.current);
      timerRef.current = setTimeout(() => updateConfig(k, v), 120);
    };
    return (
      <div style={{ marginBottom: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", fontSize: 11, color: "#aaa", marginBottom: 2 }}>
          <span>{label}</span>
          <span style={{ color: "#d4c9a8", fontFamily: "monospace" }}>{local}</span>
        </div>
        <input
          type="range" min={min} max={max} step={step}
          value={local}
          onInput={handleInput}
          onChange={() => {}}
          style={{ width: "100%", accentColor: "#d4c9a8", cursor: "pointer" }}
        />
      </div>
    );
  }, []);
  const Slider = DebouncedSlider;

  // Shared dropdown style for mobile
  const selectStyle = {
    width: "100%", padding: "8px 10px", fontSize: 13,
    background: "#202020", color: "#d4c9a8", border: "1px solid #3a3a3a",
    borderRadius: 4, marginBottom: 10, cursor: "pointer",
    appearance: "auto",
  };

  return (
    <div style={{
      width: "100%", height: "100vh",
      display: "flex", flexDirection: isMobile ? "column" : "row",
      fontFamily: "'DM Sans', 'Helvetica Neue', sans-serif",
      background: "#111", color: "#e0e0e0", overflow: "hidden",
    }}>

      {/* ── Control Panel ── */}
      <div style={{
        ...(isMobile
          ? { width: "100%", height: mobileOpen ? "calc(55vh - 36px)" : 0, overflow: mobileOpen ? "auto" : "hidden", transition: "height 0.3s ease" }
          : { width: 280, minWidth: 280, height: "100%", overflowY: "auto" }
        ),
        background: "#181818", borderRight: isMobile ? "none" : "1px solid #2a2a2a",
        borderTop: isMobile ? "1px solid #2a2a2a" : "none",
        padding: mobileOpen || !isMobile ? "16px 14px" : "0 14px", boxSizing: "border-box",
      }}>
        {/* Header */}
        <div style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 10, letterSpacing: 3, color: "#888", textTransform: "uppercase", marginBottom: 4 }}>
            HOOK Watch Co.
          </div>
          <div style={{ fontSize: 16, fontWeight: 600, color: "#d4c9a8", letterSpacing: 0.5 }}>
            Dial Texture Studio
          </div>
        </div>

        {/* Presets */}
        <div style={{ marginBottom: 20 }}>
          <div style={{ fontSize: 10, letterSpacing: 2, color: "#666", textTransform: "uppercase", marginBottom: 8 }}>
            Presets
          </div>
          {isMobile ? (
            <select value={activePreset || ""} onChange={e => { if (e.target.value) applyPreset(e.target.value); }} style={selectStyle}>
              <option value="" disabled>Select preset…</option>
              {Object.keys(PRESETS).map(name => <option key={name} value={name}>{name}</option>)}
            </select>
          ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {Object.keys(PRESETS).map(name => (
              <button key={name} onClick={() => applyPreset(name)}
                style={{
                  padding: "4px 8px", fontSize: 10, border: "1px solid",
                  borderColor: activePreset === name ? "#d4c9a8" : "#333",
                  background: activePreset === name ? "#d4c9a822" : "transparent",
                  color: activePreset === name ? "#d4c9a8" : "#888",
                  borderRadius: 3, cursor: "pointer", transition: "all 0.2s",
                }}>
                {name}
              </button>
            ))}
          </div>
          )}
        </div>
        {/* Pattern */}
        <div style={{ marginBottom: 16 }}>
          <div style={{ fontSize: 10, letterSpacing: 2, color: "#666", textTransform: "uppercase", marginBottom: 8 }}>
            Pattern
          </div>
          {isMobile ? (
            <select value={config.pattern} onChange={e => {
              const v = e.target.value;
              if (v === "random") {
                setConfig(prev => ({ ...prev, pattern: "random", randomSeed: prev.randomSeed + 1 }));
                setActivePreset(null);
              } else {
                updateConfig("pattern", v);
              }
            }} style={selectStyle}>
              {patterns.map(p => <option key={p} value={p}>{p.replace(/_/g, " ")}</option>)}
            </select>
          ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
            {patterns.map(p => (
              <button key={p} onClick={() => {
                if (p === "random") {
                  setConfig(prev => ({ ...prev, pattern: "random", randomSeed: prev.randomSeed + 1 }));
                  setActivePreset(null);
                } else {
                  updateConfig("pattern", p);
                }
              }}
                style={{
                  padding: "5px 10px", fontSize: 11, border: "1px solid",
                  borderColor: config.pattern === p ? "#d4c9a8" : "#333",
                  background: config.pattern === p ? "#d4c9a822" : "transparent",
                  color: config.pattern === p ? "#d4c9a8" : "#888",
                  borderRadius: 3, cursor: "pointer", transition: "all 0.2s",
                }}>
                {p.replace(/_/g, " ")}
              </button>
            ))}
          </div>
          )}
        </div>

        {/* Guilloche mode */}
        {config.pattern === "guilloche" && (
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 10, letterSpacing: 2, color: "#666", textTransform: "uppercase", marginBottom: 8 }}>
              Guilloche Mode
            </div>
            {isMobile ? (
              <select value={config.guillocheMode} onChange={e => updateConfig("guillocheMode", e.target.value)} style={selectStyle}>
                {guillocheModes.map(m => <option key={m} value={m}>{m}</option>)}
              </select>
            ) : (
            <div style={{ display: "flex", gap: 4 }}>
              {guillocheModes.map(m => (
                <button key={m} onClick={() => updateConfig("guillocheMode", m)}
                  style={{
                    padding: "4px 10px", fontSize: 11, border: "1px solid",
                    borderColor: config.guillocheMode === m ? "#d4c9a8" : "#333",
                    background: config.guillocheMode === m ? "#d4c9a822" : "transparent",
                    color: config.guillocheMode === m ? "#d4c9a8" : "#888",
                    borderRadius: 3, cursor: "pointer",
                  }}>
                  {m}
                </button>
              ))}
            </div>
            )}
          </div>
        )}

        {/* Divider */}
        <div style={{ borderTop: "1px solid #2a2a2a", margin: "16px 0" }} />

        <button
          onClick={mutateCurrentPattern}
          style={{
            width: "100%",
            marginBottom: 10,
            padding: "7px 10px",
            fontSize: 11,
            border: "1px solid #3a3a3a",
            background: "#202020",
            color: "#d4c9a8",
            borderRadius: 4,
            cursor: "pointer",
          }}
        >
          Mutate Current Pattern
        </button>

        {config.pattern === "random" && (
          <button
            onClick={randomizeNow}
            style={{
              width: "100%",
              marginBottom: 10,
              padding: "7px 10px",
              fontSize: 11,
              border: "1px solid #3a3a3a",
              background: "#202020",
              color: "#d4c9a8",
              borderRadius: 4,
              cursor: "pointer",
            }}
          >
            Randomize Now
          </button>
        )}

        {/* Parameters */}
        <div style={{ fontSize: 10, letterSpacing: 2, color: "#666", textTransform: "uppercase", marginBottom: 10 }}>
          Parameters
        </div>

        <Slider label="Depth" k="depth" min={0.01} max={1.0} step={0.01} />
        <Slider label="Dial Radius" k="dialRadius" min={3} max={15} step={0.5} />
        <Slider label="Inner Radius" k="innerRadius" min={0} max={8} step={0.5} />
        <Slider label="Resolution" k="resolution" min={100} max={4000} step={50} />
        {config.resolution > 1200 && (
          <div style={{ fontSize: 10, color: "#c96", marginBottom: 4 }}>
            ⚠ High resolution ({config.resolution}). Export may be slow or fail on some devices.
          </div>
        )}

        {config.pattern !== "sunburst" && (
          <div style={{ fontSize: 10, color: "#666", marginBottom: 8 }}>
            Wobble appears in the Sunburst pattern controls.
          </div>
        )}

        {config.pattern === "guilloche" && (
          <>
            <Slider label="Arc Count" k="numArcs" min={6} max={40} step={1} />
            <Slider label="Rings" k="rings" min={1} max={6} step={1} />
            <Slider label="Arc Radius" k="arcRadius" min={2} max={12} step={0.5} />
            <Slider label="Ring Spacing" k="ringSpacing" min={2} max={8} step={0.5} />
            {config.guillocheMode === "straight" && (
              <>
                <Slider label="Line Angle" k="straightAngle" min={0} max={180} step={1} />
                <Slider label="Wave Amount" k="straightWaveAmp" min={0} max={2} step={0.05} />
                <Slider label="Wave Frequency" k="straightWaveFreq" min={0.2} max={4} step={0.1} />
              </>
            )}
          </>
        )}
        {config.pattern === "clous_de_paris" && (
          <>
            <Slider label="Spacing" k="spacing" min={0.3} max={2} step={0.05} />
          </>
        )}
        {config.pattern === "tapisserie" && (
          <>
            <Slider label="Grid Frequency" k="gridFreq" min={4} max={24} step={1} />
            <Slider label="Border Ratio" k="borderRatio" min={0.05} max={0.3} step={0.01} />
          </>
        )}
        {config.pattern === "sunburst" && (
          <>
            <Slider label="Num Rays" k="numRays" min={12} max={120} step={2} />
            <Slider label="Wobble (Micro Texture)" k="wobble" min={0} max={0.03} step={0.001} />
            <div style={{ fontSize: 10, color: "#666", marginBottom: 8 }}>
              Changes surface micro-relief, not light intensity.
            </div>
          </>
        )}
        {config.pattern === "spiral" && (
          <>
            <Slider label="Spiral Turns" k="spiralTurns" min={6} max={100} step={1} />
            <Slider label="Spiral Ripple" k="spiralRipple" min={0} max={10} step={0.1} />
          </>
        )}
        {config.pattern === "crosshatch" && (
          <>
            <Slider label="Line Frequency" k="crossFreq" min={6} max={36} step={1} />
            <Slider label="Twist" k="crossTwist" min={0} max={1} step={0.01} />
          </>
        )}
        {config.pattern === "hammered" && (
          <>
            <Slider label="Hammer Scale" k="hammeredScale" min={0.4} max={2} step={0.05} />
            <Slider label="Jitter" k="hammeredJitter" min={0} max={1} step={0.01} />
          </>
        )}
        {config.pattern === "gradient" && (
          <>
            <Slider label="Gradient Angle" k="gradientAngle" min={0} max={1} step={0.01} />
            <Slider label="Radial Mix" k="gradientMix" min={0} max={1} step={0.01} />
            <Slider label="Gradient Curve" k="gradientCurve" min={0.4} max={3} step={0.05} />
          </>
        )}
        {config.pattern === "dots" && (
          <>
            <Slider label="Dot Spacing" k="dotSpacing" min={0.3} max={2.5} step={0.05} />
            <Slider label="Dot Radius" k="dotRadius" min={0.1} max={0.8} step={0.02} />
          </>
        )}
        {config.pattern === "random_squares" && (
          <>
            <Slider label="Square Count" k="squareCount" min={10} max={200} step={5} />
            <Slider label="Square Size" k="squareSize" min={0.3} max={3.5} step={0.1} />
          </>
        )}
        {config.pattern === "random_stars" && (
          <>
            <Slider label="Star Count" k="starCount" min={10} max={150} step={5} />
            <Slider label="Star Size" k="starSize" min={0.5} max={4.0} step={0.1} />
          </>
        )}
        {config.pattern === "flinque" && (
          <>
            <Slider label="Petals" k="flinquePetals" min={4} max={24} step={1} />
            <Slider label="Ridge Frequency" k="flinqueFreq" min={1} max={12} step={0.5} />
          </>
        )}
        {config.pattern === "flinque_curve" && (
          <>
            <Slider label="Petals" k="flinqueCurvePetals" min={4} max={24} step={1} />
            <Slider label="Cross-Ridge Freq" k="flinqueCurveFreq" min={2} max={16} step={0.5} />
          </>
        )}
        {config.pattern === "celtic_spirals" && (
          <>
            <Slider label="Spiral Scale" k="celticScale" min={1} max={6} step={0.1} />
            <Slider label="Arms" k="celticArms" min={2} max={6} step={1} />
            <Slider label="Twist Turns" k="celticTwist" min={0.5} max={5} step={0.1} />
          </>
        )}
        {config.pattern === "einstein_hat" && (
          <>
            <Slider label="Tile Scale" k="einsteinScale" min={0.5} max={5} step={0.1} />
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
              <span style={{ fontSize: 11, color: "#aaa" }}>Raised Tiles</span>
              <input type="checkbox" checked={config.einsteinRaised}
                onChange={e => updateConfig("einsteinRaised", e.target.checked)}
                style={{ cursor: "pointer" }} />
            </div>
            <div style={{ marginBottom: 12 }}>
              <div style={{ fontSize: 10, letterSpacing: 2, color: "#666", textTransform: "uppercase", marginBottom: 6 }}>
                Tile Palette
              </div>
              {isMobile ? (
                <select value={config.einsteinPalette} onChange={e => updateConfig("einsteinPalette", e.target.value)} style={selectStyle}>
                  {Object.keys(EINSTEIN_PALETTES).map(name => <option key={name} value={name}>{name}</option>)}
                </select>
              ) : (
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                {Object.keys(EINSTEIN_PALETTES).map(name => (
                  <button key={name} onClick={() => updateConfig("einsteinPalette", name)}
                    style={{
                      padding: "4px 8px", fontSize: 10, border: "1px solid",
                      borderColor: config.einsteinPalette === name ? "#d4c9a8" : "#333",
                      background: config.einsteinPalette === name ? "#d4c9a822" : "transparent",
                      color: config.einsteinPalette === name ? "#d4c9a8" : "#888",
                      borderRadius: 3, cursor: "pointer", transition: "all 0.2s",
                    }}>
                    {name}
                  </button>
                ))}
              </div>
              )}
              {/* Palette preview swatches */}
              <div style={{ display: "flex", gap: 2, marginTop: 6 }}>
                {["H1", "H", "T", "P", "F"].map(label => (
                  <div key={label} title={label} style={{
                    width: 24, height: 16, borderRadius: 2,
                    background: (EINSTEIN_PALETTES[config.einsteinPalette] || EINSTEIN_PALETTES["Classic Blue"])[label],
                    border: "1px solid #444",
                  }} />
                ))}
              </div>
            </div>
          </>
        )}
        {config.pattern === "grain_dorge" && (
          <>
            <Slider label="Cell Size" k="grainCellSize" min={0.5} max={5} step={0.1} />
            <Slider label="Dome Height" k="grainDome" min={0.1} max={1} step={0.05} />
            <Slider label="Spiral Twist" k="grainTwist" min={0} max={4} step={0.1} />
          </>
        )}
        {config.pattern === "waves" && (
          <>
            <Slider label="Wave Count" k="waveCount" min={2} max={20} step={1} />
            <Slider label="Amplitude" k="waveAmplitude" min={0} max={5} step={0.1} />
            <Slider label="Drift" k="waveDrift" min={0} max={6} step={0.1} />
            <Slider label="Rib Density" k="waveRibDensity" min={0} max={10} step={0.5} />
            <Slider label="Wave Seed" k="waveSeed" min={1} max={9999} step={1} />
          </>
        )}

        {/* Divider */}
        <div style={{ borderTop: "1px solid #2a2a2a", margin: "16px 0" }} />

        {/* Material */}
        <div style={{ fontSize: 10, letterSpacing: 2, color: "#666", textTransform: "uppercase", marginBottom: 10 }}>
          Material
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
          <span style={{ fontSize: 11, color: "#aaa" }}>Color</span>
          <input type="color" value={config.metalColor} onChange={e => updateConfig("metalColor", e.target.value)}
            style={{ width: 32, height: 24, border: "1px solid #333", background: "transparent", cursor: "pointer", borderRadius: 3 }} />
          <span style={{ fontSize: 10, color: "#666", fontFamily: "monospace" }}>{config.metalColor}</span>
        </div>
        <Slider label="Roughness" k="roughness" min={0.02} max={0.5} step={0.01} />

        {/* Auto-rotate toggle */}
        <div style={{ marginTop: 12, display: "flex", alignItems: "center", gap: 8, cursor: "pointer" }}
          onClick={() => updateConfig("autoRotate", !config.autoRotate)}>
          <div style={{
            width: 14, height: 14, border: "1px solid #444", borderRadius: 2,
            background: config.autoRotate ? "#d4c9a8" : "transparent",
            transition: "all 0.2s",
          }} />
          <span style={{ fontSize: 11, color: "#aaa" }}>Auto-rotate</span>
        </div>

        {/* Footer hint */}
        <div style={{ marginTop: 24, fontSize: 10, color: "#444", lineHeight: 1.6 }}>
          Drag to orbit. Scroll to zoom.<br />
          All patterns are fully parametric.
        </div>

        <div style={{ marginTop: 12, display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
          <button
            onClick={exportToOBJ}
            style={{
              width: "100%",
              padding: "8px 10px",
              fontSize: 11,
              border: "1px solid #3a3a3a",
              background: "#202020",
              color: "#d4c9a8",
              borderRadius: 4,
              cursor: "pointer",
            }}
          >
            Export OBJ
          </button>
          <button
            onClick={exportToSTL}
            style={{
              width: "100%",
              padding: "8px 10px",
              fontSize: 11,
              border: "1px solid #3a3a3a",
              background: "#202020",
              color: "#d4c9a8",
              borderRadius: 4,
              cursor: "pointer",
            }}
          >
            Export STL
          </button>
        </div>
      </div>

      {/* ── 3D Viewport ── (always rendered; repositioned via order) */}
      <div style={{
        ...(isMobile
          ? { width: "100%", height: mobileOpen ? "45vh" : "calc(100vh - 48px)", order: -1, transition: "height 0.3s ease" }
          : { flex: 1 }
        ),
        position: "relative",
      }}>
        <div ref={mountRef} style={{ width: "100%", height: "100%" }} />
        {generating && (
          <div style={{
            position: "absolute", top: 12, right: 16,
            fontSize: 10, letterSpacing: 2, color: "#d4c9a8",
            textTransform: "uppercase", opacity: 0.8,
          }}>
            Generating...
          </div>
        )}
        {/* Pattern label overlay */}
        <div style={{
          position: "absolute", bottom: isMobile ? 44 : 16, left: isMobile ? 12 : 20,
          fontSize: isMobile ? 10 : 11, color: "#555", letterSpacing: 1,
        }}>
          {config.pattern.replace(/_/g, " ").toUpperCase()}
          {config.pattern === "guilloche" ? ` / ${config.guillocheMode.toUpperCase()}` : ""}
          {config.pattern === "random" && randomPatternLabel ? ` / ${randomPatternLabel.replace(/_/g, " ").toUpperCase()}` : ""}
        </div>
        {/* Controls hint (desktop only) */}
        {!isMobile && (
          <div style={{
            position: "absolute", bottom: 14, right: 16,
            fontSize: 10, color: "#555", lineHeight: 1.7,
            textAlign: "right", pointerEvents: "none", userSelect: "none",
          }}>
            <div>↔ Drag — Rotate</div>
            <div>⇕ Scroll — Zoom</div>
            <div>☝ Touch drag — Rotate</div>
          </div>
        )}
        {/* Mobile toggle bar */}
        {isMobile && (
          <button onClick={() => setMobileOpen(!mobileOpen)} style={{
            position: "absolute", bottom: 0, left: 0, right: 0, height: 36,
            background: "#181818", border: "none", borderTop: "1px solid #2a2a2a",
            color: "#d4c9a8", fontSize: 11, letterSpacing: 2, cursor: "pointer",
            display: "flex", alignItems: "center", justifyContent: "center", gap: 6,
          }}>
            {mobileOpen ? "▼ HIDE CONTROLS" : "▲ SHOW CONTROLS"}
          </button>
        )}
      </div>
    </div>
  );
}
