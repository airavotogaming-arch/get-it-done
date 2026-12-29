import jpeg from "jpeg-js";
import { PNG } from "pngjs";
import { polygonAreaM2 } from "./solar";

const TILE_SIZE = 256;
const ESRI_TILE_URL =
  "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile";
const USER_AGENT = "SunRoofIndia/1.0 (https://sunroof-india.local)";

export interface TileCoords {
  tileX: number;
  tileY: number;
  pixelX: number;
  pixelY: number;
}

export interface SatellitePatch {
  dataUrl: string;
  rawRgba: Uint8Array;
  originTileX: number;
  originTileY: number;
  width: number;
  height: number;
  clickX: number;
  clickY: number;
  zoom: number;
}

export function latLngToTileCoords(lat: number, lng: number, zoom = 19): TileCoords {
  const n = 2 ** zoom;
  const xFloat = ((lng + 180) / 360) * n;
  const latRad = (lat * Math.PI) / 180;
  const yFloat = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  const tileX = Math.floor(xFloat);
  const tileY = Math.floor(yFloat);
  return {
    tileX,
    tileY,
    pixelX: (xFloat - tileX) * TILE_SIZE,
    pixelY: (yFloat - tileY) * TILE_SIZE,
  };
}

export function pixelToLatLng(
  px: number,
  py: number,
  originTileX: number,
  originTileY: number,
  zoom = 19,
): [number, number] {
  const n = 2 ** zoom;
  const gx = originTileX + px / TILE_SIZE;
  const gy = originTileY + py / TILE_SIZE;
  const lng = (gx / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * gy) / n)));
  const lat = (latRad * 180) / Math.PI;
  return [+lat.toFixed(6), +lng.toFixed(6)];
}

/**
 * Fetches a 2x2 stitched Esri World Imagery satellite patch (512x512) centered
 * on the tile corner nearest (lat, lng) so roofs crossing a tile boundary stay whole.
 */
export async function stitchEsriSatellitePatch(
  lat: number,
  lng: number,
  zoom = 19,
): Promise<SatellitePatch | null> {
  const tc = latLngToTileCoords(lat, lng, zoom);
  const originTileX = tc.pixelX < TILE_SIZE / 2 ? tc.tileX - 1 : tc.tileX;
  const originTileY = tc.pixelY < TILE_SIZE / 2 ? tc.tileY - 1 : tc.tileY;
  const width = TILE_SIZE * 2;
  const height = TILE_SIZE * 2;
  const outBuf = Buffer.alloc(width * height * 4, 255);

  const slots = [
    { dx: 0, dy: 0 },
    { dx: 1, dy: 0 },
    { dx: 0, dy: 1 },
    { dx: 1, dy: 1 },
  ];

  const fetched = await Promise.all(
    slots.map(async ({ dx, dy }) => {
      const tx = originTileX + dx;
      const ty = originTileY + dy;
      const url = `${ESRI_TILE_URL}/${zoom}/${ty}/${tx}`;
      const abort = new AbortController();
      const timer = setTimeout(() => abort.abort(), 7000);
      try {
        const res = await fetch(url, {
          headers: { "User-Agent": USER_AGENT },
          signal: abort.signal,
        });
        if (!res.ok) return null;
        const arr = new Uint8Array(await res.arrayBuffer());
        const decoded = jpeg.decode(arr, { useTArray: true });
        return { dx, dy, decoded };
      } catch {
        return null;
      } finally {
        clearTimeout(timer);
      }
    }),
  );

  if (fetched.some((tile) => tile === null)) return null;

  for (const tile of fetched) {
    if (!tile) continue;
    const { dx, dy, decoded } = tile;
    const tw = Math.min(TILE_SIZE, decoded.width);
    const th = Math.min(TILE_SIZE, decoded.height);
    for (let y = 0; y < th; y++) {
      for (let x = 0; x < tw; x++) {
        const srcIdx = (y * decoded.width + x) * 4;
        const dstIdx = ((dy * TILE_SIZE + y) * width + (dx * TILE_SIZE + x)) * 4;
        outBuf[dstIdx] = decoded.data[srcIdx] ?? 0;
        outBuf[dstIdx + 1] = decoded.data[srcIdx + 1] ?? 0;
        outBuf[dstIdx + 2] = decoded.data[srcIdx + 2] ?? 0;
        outBuf[dstIdx + 3] = 255;
      }
    }
  }

  const encoded = jpeg.encode({ data: outBuf, width, height }, 88);
  const clickX = Math.max(
    4,
    Math.min(width - 5, Math.round((tc.tileX - originTileX) * TILE_SIZE + tc.pixelX)),
  );
  const clickY = Math.max(
    4,
    Math.min(height - 5, Math.round((tc.tileY - originTileY) * TILE_SIZE + tc.pixelY)),
  );

  return {
    dataUrl: `data:image/jpeg;base64,${Buffer.from(encoded.data).toString("base64")}`,
    rawRgba: new Uint8Array(outBuf),
    originTileX,
    originTileY,
    width,
    height,
    clickX,
    clickY,
    zoom,
  };
}

function pointLineDistance(p: [number, number], a: [number, number], b: [number, number]): number {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  if (dx === 0 && dy === 0) return Math.hypot(p[0] - a[0], p[1] - a[1]);
  const t = Math.max(
    0,
    Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / (dx * dx + dy * dy)),
  );
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

function rdpSimplify(pts: [number, number][], epsilon: number): [number, number][] {
  if (pts.length <= 4) return pts;
  let maxDist = 0;
  let index = 0;
  const first = pts[0]!;
  const last = pts[pts.length - 1]!;
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pointLineDistance(pts[i]!, first, last);
    if (d > maxDist) {
      maxDist = d;
      index = i;
    }
  }
  if (maxDist > epsilon) {
    const left = rdpSimplify(pts.slice(0, index + 1), epsilon);
    const right = rdpSimplify(pts.slice(index), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

function simplifyClosedContour(contour: [number, number][], epsilon: number): [number, number][] {
  if (contour.length <= 4) return contour;
  // Find two farthest points to split the closed ring cleanly for RDP simplification.
  let maxD = -1;
  let splitA = 0;
  let splitB = Math.floor(contour.length / 2);
  const step = Math.max(1, Math.floor(contour.length / 64));
  for (let i = 0; i < contour.length; i += step) {
    for (let j = i + step; j < contour.length; j += step) {
      const a = contour[i]!;
      const b = contour[j]!;
      const d = (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2;
      if (d > maxD) {
        maxD = d;
        splitA = i;
        splitB = j;
      }
    }
  }
  const part1 =
    splitA < splitB
      ? contour.slice(splitA, splitB + 1)
      : [...contour.slice(splitA), ...contour.slice(0, splitB + 1)];
  const part2 =
    splitA < splitB
      ? [...contour.slice(splitB), ...contour.slice(0, splitA + 1)]
      : contour.slice(splitB, splitA + 1);
  const s1 = rdpSimplify(part1, epsilon);
  const s2 = rdpSimplify(part2, epsilon);
  return [...s1.slice(0, -1), ...s2.slice(0, -1)];
}

/**
 * Decodes a SAM 2 mask PNG, selects the connected region at (clickX, clickY),
 * traces its outer boundary via Moore-Neighbor tracing, simplifies it, and
 * projects vertices back to [lat, lng][].
 */
export function extractRoofPolygonFromMask(
  pngBuffer: Uint8Array | Buffer,
  clickX: number,
  clickY: number,
  originTileX: number,
  originTileY: number,
  zoom = 19,
): { polygon: [number, number][]; footprintM2: number } | null {
  const png = PNG.sync.read(Buffer.from(pngBuffer));
  const { width, height, data } = png;
  if (width < 8 || height < 8) return null;

  // Detect whether mask encodes foreground in alpha or luminance
  let hasTransparent = false;
  for (let i = 3; i < data.length; i += 16) {
    if ((data[i] ?? 255) < 200) {
      hasTransparent = true;
      break;
    }
  }

  const total = width * height;
  const fg = new Uint8Array(total);
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    const r = data[idx] ?? 0;
    const g = data[idx + 1] ?? 0;
    const b = data[idx + 2] ?? 0;
    const a = data[idx + 3] ?? 255;
    if (hasTransparent) {
      fg[i] = a > 127 ? 1 : 0;
    } else {
      const lum = r * 0.299 + g * 0.587 + b * 0.114;
      fg[i] = lum > 127 ? 1 : 0;
    }
  }
  return polygonFromBinaryMask(fg, width, height, clickX, clickY, originTileX, originTileY, zoom);
}

/**
 * Traces the connected foreground component around (clickX, clickY) from a binary mask,
 * simplifies its outer contour, and projects vertices back to [lat, lng][].
 */
function polygonFromBinaryMask(
  fg: Uint8Array,
  width: number,
  height: number,
  clickX: number,
  clickY: number,
  originTileX: number,
  originTileY: number,
  zoom = 19,
  maxCompRatio = 0.85,
  simplifyTol = 2.2,
): { polygon: [number, number][]; footprintM2: number } | null {
  const total = width * height;
  const clampX = Math.max(0, Math.min(width - 1, Math.round(clickX)));
  const clampY = Math.max(0, Math.min(height - 1, Math.round(clickY)));

  // Find closest foreground seed pixel around the click point
  let seedIdx = -1;
  if (fg[clampY * width + clampX]) {
    seedIdx = clampY * width + clampX;
  } else {
    outer: for (let r = 1; r <= 12; r++) {
      for (let dy = -r; dy <= r; dy++) {
        for (let dx = -r; dx <= r; dx++) {
          const x = clampX + dx;
          const y = clampY + dy;
          if (x < 0 || y < 0 || x >= width || y >= height) continue;
          if (fg[y * width + x]) {
            seedIdx = y * width + x;
            break outer;
          }
        }
      }
    }
  }
  if (seedIdx < 0) return null;

  // Flood-fill connected component containing seed
  const comp = new Uint8Array(total);
  const stack: number[] = [seedIdx];
  comp[seedIdx] = 1;
  let compCount = 0;
  let startX = width;
  let startY = height;

  while (stack.length > 0) {
    const cur = stack.pop()!;
    compCount++;
    const x = cur % width;
    const y = (cur - x) / width;
    if (y < startY || (y === startY && x < startX)) {
      startY = y;
      startX = x;
    }
    if (x > 0 && fg[cur - 1] && !comp[cur - 1]) {
      comp[cur - 1] = 1;
      stack.push(cur - 1);
    }
    if (x + 1 < width && fg[cur + 1] && !comp[cur + 1]) {
      comp[cur + 1] = 1;
      stack.push(cur + 1);
    }
    if (y > 0 && fg[cur - width] && !comp[cur - width]) {
      comp[cur - width] = 1;
      stack.push(cur - width);
    }
    if (y + 1 < height && fg[cur + width] && !comp[cur + width]) {
      comp[cur + width] = 1;
      stack.push(cur + width);
    }
  }

  if (compCount < 25 || compCount > total * maxCompRatio) return null;

  // Moore-Neighbor outer boundary tracing (clockwise 8-neighborhood)
  const dirs: [number, number][] = [
    [-1, 0],
    [-1, -1],
    [0, -1],
    [1, -1],
    [1, 0],
    [1, 1],
    [0, 1],
    [-1, 1],
  ];
  const isOn = (x: number, y: number) =>
    x >= 0 && y >= 0 && x < width && y < height && comp[y * width + x] === 1;

  const contour: [number, number][] = [[startX, startY]];
  let cx = startX;
  let cy = startY;
  let backtrackDir = 0; // entered from west (-1, 0)
  const maxSteps = width * height * 2;

  for (let step = 0; step < maxSteps; step++) {
    let found = false;
    for (let k = 1; k <= 8; k++) {
      const dIdx = (backtrackDir + k) % 8;
      const [dx, dy] = dirs[dIdx]!;
      const nx = cx + dx;
      const ny = cy + dy;
      if (isOn(nx, ny)) {
        if (nx === startX && ny === startY && contour.length > 2) {
          step = maxSteps;
          found = true;
          break;
        }
        contour.push([nx, ny]);
        cx = nx;
        cy = ny;
        backtrackDir = (dIdx + 4) % 8;
        found = true;
        break;
      }
    }
    if (!found) break;
  }

  if (contour.length < 4) return null;

  // Simplify aggressively enough for clean, draggable rooftop edges (cap at ~24 corners)
  let tol = simplifyTol;
  let simplified = simplifyClosedContour(contour, tol);
  while (simplified.length > 24 && tol < 18) {
    tol *= 1.5;
    simplified = simplifyClosedContour(contour, tol);
  }
  if (simplified.length < 3) return null;

  const scaleX = (TILE_SIZE * 2) / width;
  const scaleY = (TILE_SIZE * 2) / height;
  const polygon = simplified.map(([x, y]) =>
    pixelToLatLng(x * scaleX, y * scaleY, originTileX, originTileY, zoom),
  );
  const footprintM2 = polygonAreaM2(polygon);
  if (footprintM2 < 15 || footprintM2 > 20000) return null;

  return { polygon, footprintM2 };
}

function morphPass(
  mask: Uint8Array,
  width: number,
  height: number,
  minNeighbors: number,
): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      let count = 0;
      for (let dy = -1; dy <= 1; dy++) {
        const rr = (y + dy) * width;
        for (let dx = -1; dx <= 1; dx++) {
          if (mask[rr + x + dx]) count++;
        }
      }
      out[row + x] = count >= minNeighbors ? 1 : 0;
    }
  }
  return out;
}

/**
 * Free, pure-JS edge-aware rooftop tracer running directly on the stitched Esri satellite patch.
 * Used automatically whenever SAM 2 credits are unavailable so Auto-mark works out of the box.
 */
export function segmentRoofFromSatelliteEdges(
  patch: SatellitePatch,
): { polygon: [number, number][]; footprintM2: number } | null {
  const { rawRgba, width, height, clickX, clickY, originTileX, originTileY, zoom } = patch;
  const total = width * height;
  if (rawRgba.length < total * 4 || width < 32 || height < 32) return null;

  // Luminance buffer + Sobel gradient magnitude to respect parapet & shadow borders
  const lum = new Float32Array(total);
  for (let i = 0; i < total; i++) {
    const idx = i * 4;
    lum[i] =
      (rawRgba[idx] ?? 0) * 0.299 +
      (rawRgba[idx + 1] ?? 0) * 0.587 +
      (rawRgba[idx + 2] ?? 0) * 0.114;
  }

  // 3x3 box blur suppresses fine rooftop texture/solar-panel seams while preserving parapet edges
  const smoothLum = new Float32Array(total);
  for (let y = 1; y < height - 1; y++) {
    const row = y * width;
    for (let x = 1; x < width - 1; x++) {
      const i = row + x;
      smoothLum[i] =
        (lum[i - width - 1]! +
          lum[i - width]! +
          lum[i - width + 1]! +
          lum[i - 1]! +
          lum[i]! +
          lum[i + 1]! +
          lum[i + width - 1]! +
          lum[i + width]! +
          lum[i + width + 1]!) /
        9;
    }
  }

  const grad = new Float32Array(total);
  for (let y = 2; y < height - 2; y++) {
    for (let x = 2; x < width - 2; x++) {
      const i = y * width + x;
      const gx =
        -smoothLum[i - width - 1]! +
        smoothLum[i - width + 1]! -
        2 * smoothLum[i - 1]! +
        2 * smoothLum[i + 1]! -
        smoothLum[i + width - 1]! +
        smoothLum[i + width + 1]!;
      const gy =
        -smoothLum[i - width - 1]! -
        2 * smoothLum[i - width]! -
        smoothLum[i - width + 1]! +
        smoothLum[i + width - 1]! +
        2 * smoothLum[i + width]! +
        smoothLum[i + width + 1]!;
      grad[i] = Math.hypot(gx, gy) * 0.25;
    }
  }

  // Pick the calmest (lowest-gradient) seed pixel near click to avoid landing on a skylight/AC edge
  let seedX = Math.max(2, Math.min(width - 3, Math.round(clickX)));
  let seedY = Math.max(2, Math.min(height - 3, Math.round(clickY)));
  let bestGrad = grad[seedY * width + seedX] ?? 999;
  for (let dy = -4; dy <= 4; dy++) {
    const py = Math.max(2, Math.min(height - 3, Math.round(clickY) + dy));
    for (let dx = -4; dx <= 4; dx++) {
      const px = Math.max(2, Math.min(width - 3, Math.round(clickX) + dx));
      const g = grad[py * width + px] ?? 999;
      if (g < bestGrad) {
        bestGrad = g;
        seedX = px;
        seedY = py;
      }
    }
  }

  // Median seed RGB inside a 7x7 patch around the calm seed (ignores small rooftop tanks/specks)
  const sr: number[] = [];
  const sg: number[] = [];
  const sb: number[] = [];
  for (let dy = -3; dy <= 3; dy++) {
    const py = Math.max(1, Math.min(height - 2, seedY + dy));
    for (let dx = -3; dx <= 3; dx++) {
      const px = Math.max(1, Math.min(width - 2, seedX + dx));
      const idx = (py * width + px) * 4;
      sr.push(rawRgba[idx] ?? 0);
      sg.push(rawRgba[idx + 1] ?? 0);
      sb.push(rawRgba[idx + 2] ?? 0);
    }
  }
  sr.sort((a, b) => a - b);
  sg.sort((a, b) => a - b);
  sb.sort((a, b) => a - b);
  const mid = Math.floor(sr.length / 2);
  const seedR = sr[mid] ?? 128;
  const seedG = sg[mid] ?? 128;
  const seedB = sb[mid] ?? 128;

  type Candidate = {
    polygon: [number, number][];
    footprintM2: number;
    score: number;
  };

  const tryGrow = (
    colorTol: number,
    edgeLimit: number,
    maxRadiusPx: number,
    minAreaM2: number,
  ): Candidate | null => {
    const fg = new Uint8Array(total);
    const visited = new Uint8Array(total);
    const startIdx = seedY * width + seedX;
    const queue: number[] = [startIdx];
    visited[startIdx] = 1;
    fg[startIdx] = 1;
    let count = 1;
    let minX = seedX;
    let maxX = seedX;
    let minY = seedY;
    let maxY = seedY;
    let touchesBoundary = false;
    const maxPx = Math.floor(total * 0.28);
    const maxR2 = maxRadiusPx * maxRadiusPx;

    for (let qHead = 0; qHead < queue.length; qHead++) {
      if (count >= maxPx) return null;
      const cur = queue[qHead]!;
      const x = cur % width;
      const y = (cur - x) / width;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      if (x <= 3 || y <= 3 || x >= width - 4 || y >= height - 4) {
        touchesBoundary = true;
      }

      const neighbors = [
        x > 1 ? cur - 1 : -1,
        x < width - 2 ? cur + 1 : -1,
        y > 1 ? cur - width : -1,
        y < height - 2 ? cur + width : -1,
      ];
      for (const n of neighbors) {
        if (n < 0 || visited[n]) continue;
        visited[n] = 1;
        const nx = n % width;
        const ny = (n - nx) / width;
        if ((nx - seedX) ** 2 + (ny - seedY) ** 2 > maxR2) continue;
        if ((grad[n] ?? 0) > edgeLimit) continue;
        const pIdx = n * 4;
        const dR = (rawRgba[pIdx] ?? 0) - seedR;
        const dG = (rawRgba[pIdx + 1] ?? 0) - seedG;
        const dB = (rawRgba[pIdx + 2] ?? 0) - seedB;
        const dist = Math.hypot(dR, dG, dB);
        if (dist <= colorTol) {
          fg[n] = 1;
          count++;
          queue.push(n);
        }
      }
    }

    if (count < 60) return null;
    const bboxArea = Math.max(1, (maxX - minX + 1) * (maxY - minY + 1));
    const solidity = count / bboxArea;
    if (solidity < 0.16) return null;

    // Close interior seams/vents without eroding the roof footprint, then strip thin 1px leaks
    const closed = morphPass(morphPass(fg, width, height, 3), width, height, 6);
    const cleaned = morphPass(morphPass(closed, width, height, 6), width, height, 3);
    const poly = polygonFromBinaryMask(
      cleaned,
      width,
      height,
      seedX,
      seedY,
      originTileX,
      originTileY,
      zoom,
      0.32,
      2.6,
    );
    if (!poly || poly.footprintM2 < minAreaM2) return null;

    // Score favors realistic, compact roofs (100–3500 m²) that don't leak to the patch edge
    const edgePenalty = touchesBoundary ? 0.55 : 1;
    const areaBonus = Math.log10(Math.max(10, Math.min(poly.footprintM2, 6000)));
    const compactBonus = 0.5 + Math.min(solidity, 0.85);
    return {
      polygon: poly.polygon,
      footprintM2: poly.footprintM2,
      score: areaBonus * compactBonus * edgePenalty,
    };
  };

  const candidates = [
    tryGrow(26, 16, 120, 60),
    tryGrow(34, 24, 150, 60),
    tryGrow(44, 34, 170, 60),
    tryGrow(54, 42, 180, 60),
  ].filter((c): c is Candidate => c !== null);

  if (candidates.length > 0) {
    candidates.sort((a, b) => b.score - a.score);
    const best = candidates[0]!;
    return { polygon: best.polygon, footprintM2: best.footprintM2 };
  }

  // Fallback for very small residential roofs
  const tiny = tryGrow(32, 22, 95, 15) ?? tryGrow(48, 34, 110, 15);
  return tiny ? { polygon: tiny.polygon, footprintM2: tiny.footprintM2 } : null;
}
