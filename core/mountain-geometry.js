// ============================================================
// MOUNTAIN-GEOMETRY — Grille altimétrique + Prominence-Based Isolation
// ============================================================
import { fetchElevations } from './terrain.js';

/**
 * Masque eau depuis les hauteurs de la grille — h ≤ seuil = eau.
 * Zéro requête réseau, zéro CORS.
 * Seuil adaptatif : si minH < 0 → seuil = 1m (mer autour d'une île)
 *                   sinon        → seuil = minH + 2m (plan d'eau intérieur)
 */
export function buildWaterMask(gridData) {
  const { grid, GRID, minH } = gridData;
  const seaLevel = minH < 0 ? 1.0 : minH + 2.0;
  const mask = new Uint8Array(GRID * GRID);
  for (let i = 0; i < grid.length; i++) {
    mask[i] = (grid[i].h <= seaLevel) ? 1 : 0;
  }
  return mask;
}

// ── Grille altimétrique 65×65 ────────────────────────────────

export async function loadElevationGrid(clickLon, clickLat, onProgress) {
  const [GRID, RADIUS] = [65, 0.07];
  onProgress?.('Grille altimétrique…');
  const grid = Array.from({ length: GRID * GRID }, (_, idx) => {
    const i = idx % GRID, j = Math.floor(idx / GRID);
    return {
      lon: clickLon - RADIUS + 2 * RADIUS * i / (GRID - 1),
      lat: clickLat - RADIUS + 2 * RADIUS * j / (GRID - 1),
      i, j,
    };
  });
  const elevs = await fetchElevations(grid);
  grid.forEach((p, k) => p.h = elevs[k]);
  const maxH = Math.max(...elevs), minH = Math.min(...elevs);
  const clickH = grid.reduce((best, p) => {
    const d = Math.hypot(p.lon - clickLon, p.lat - clickLat);
    return d < best.d ? { h: p.h, d } : best;
  }, { d: Infinity }).h;
  return { grid, GRID, RADIUS, minH, maxH, clickH, clickLon, clickLat };
}

// ── Traitement de la grille ───────────────────────────────────

function robustSmooth(grid, GRID) {
  const out = new Float32Array(GRID * GRID);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      let sum = 0, wsum = 0;
      for (let dj = -2; dj <= 2; dj++) {
        for (let di = -2; di <= 2; di++) {
          const ni = i + di, nj = j + dj;
          if (ni >= 0 && ni < GRID && nj >= 0 && nj < GRID) {
            const w = 1 / (1 + Math.hypot(di, dj));
            sum  += grid[nj * GRID + ni].h * w;
            wsum += w;
          }
        }
      }
      out[j * GRID + i] = sum / wsum;
    }
  }
  return out;
}

function computeSlopeGrid(hArr, GRID, dx_m, dy_m) {
  const slope = new Float32Array(GRID * GRID);
  const h = (i, j) => hArr[Math.max(0, Math.min(GRID - 1, j)) * GRID + Math.max(0, Math.min(GRID - 1, i))];
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const dzdx = (h(i + 1, j) - h(i - 1, j)) / (2 * dx_m);
      const dzdy = (h(i, j + 1) - h(i, j - 1)) / (2 * dy_m);
      slope[j * GRID + i] = Math.atan(Math.sqrt(dzdx * dzdx + dzdy * dzdy)) * 180 / Math.PI;
    }
  }
  return slope;
}

function propagateProminence(hArr, slopeGrid, GRID, startI, startJ, altMin, maxDistCells, colDepth, reascendThreshold, slopeMinDeg, waterMask) {
  const out  = new Uint8Array(GRID * GRID);
  const hMin = new Float32Array(GRID * GRID).fill(Infinity);
  const si   = startJ * GRID + startI;
  out[si] = 1; hMin[si] = hArr[si];
  const queue = [startI, startJ];
  let head = 0;
  while (head < queue.length) {
    const ci = queue[head++], cj = queue[head++];
    const idx = cj * GRID + ci;
    const hCur = hArr[idx], hMinPath = hMin[idx];
    for (let d = 0; d < 4; d++) {
      const ni = ci + (d === 0 ? 1 : d === 1 ? -1 : 0);
      const nj = cj + (d === 2 ? 1 : d === 3 ? -1 : 0);
      if (ni < 0 || ni >= GRID || nj < 0 || nj >= GRID) continue;
      const nidx = nj * GRID + ni;
      if (out[nidx]) continue;
      const nh = hArr[nidx];
      if (nh < altMin || Math.hypot(ni - startI, nj - startJ) > maxDistCells) continue;
      if (nh - hCur > reascendThreshold || nh > hMinPath + colDepth) continue;
      if (slopeMinDeg > 0 && slopeGrid[nidx] < slopeMinDeg) continue;
      if (waterMask?.[nidx]) continue; // pixel eau détecté par satellite
      out[nidx] = 1; hMin[nidx] = Math.min(hMinPath, nh);
      queue.push(ni, nj);
    }
  }
  return out;
}

function morphClose(mask, GRID, r) {
  if (r <= 0) return mask;
  const dil = new Uint8Array(mask.length);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      outer: for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di++) {
          const ni = i + di, nj = j + dj;
          if (ni >= 0 && ni < GRID && nj >= 0 && nj < GRID && mask[nj * GRID + ni]) { dil[j * GRID + i] = 1; break outer; }
        }
      }
    }
  }
  const ero = new Uint8Array(mask.length);
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      let v = 1;
      outer: for (let dj = -r; dj <= r; dj++) {
        for (let di = -r; di <= r; di++) {
          const ni = i + di, nj = j + dj;
          if (ni < 0 || ni >= GRID || nj < 0 || nj >= GRID || !dil[nj * GRID + ni]) { v = 0; break outer; }
        }
      }
      ero[j * GRID + i] = v;
    }
  }
  return ero;
}

function marchingSquares(grid, GRID, mask) {
  const pt   = (i, j) => grid[j * GRID + i];
  const mid  = (a, b) => ({ lon: (a.lon + b.lon) / 2, lat: (a.lat + b.lat) / 2 });
  const segs = [];
  for (let j = 0; j < GRID - 1; j++) {
    for (let i = 0; i < GRID - 1; i++) {
      const [BL, BR, TR, TL] = [mask[j * GRID + i], mask[j * GRID + i + 1], mask[(j + 1) * GRID + i + 1], mask[(j + 1) * GRID + i]];
      const c = (BL ? 8 : 0) | (BR ? 4 : 0) | (TR ? 2 : 0) | (TL ? 1 : 0);
      if (c === 0 || c === 15) continue;
      const [pBL, pBR, pTR, pTL] = [pt(i, j), pt(i + 1, j), pt(i + 1, j + 1), pt(i, j + 1)];
      const [B, R, T, L] = [mid(pBL, pBR), mid(pBR, pTR), mid(pTL, pTR), mid(pBL, pTL)];
      const cases = { 1:[L,T],2:[T,R],3:[L,R],4:[B,R],5:[[L,B],[T,R]],6:[B,T],7:[L,B],8:[B,L],9:[B,T],10:[[L,T],[B,R]],11:[B,R],12:[L,R],13:[T,R],14:[L,T] };
      const edge = cases[c];
      if (Array.isArray(edge[0])) edge.forEach(e => segs.push(e)); else segs.push(edge);
    }
  }
  return segs.length ? chainSegments(segs, grid, GRID) : [];
}

function chainSegments(segs, grid, GRID) {
  const cs   = Math.hypot(grid[1].lon - grid[0].lon, grid[GRID].lat - grid[0].lat);
  const EPS2 = (cs * 2) ** 2;
  const used = new Uint8Array(segs.length);
  const out  = [];
  for (let start = 0; start < segs.length; start++) {
    if (used[start]) continue;
    const chain = [...segs[start]]; used[start] = 1;
    for (let iter = 0; iter < segs.length; iter++) {
      const tail = chain[chain.length - 1];
      let [bi, bd, bf] = [-1, Infinity, false];
      for (let i = 0; i < segs.length; i++) {
        if (used[i]) continue;
        const s = segs[i];
        const d0 = (tail.lon - s[0].lon) ** 2 + (tail.lat - s[0].lat) ** 2;
        const d1 = (tail.lon - s[1].lon) ** 2 + (tail.lat - s[1].lat) ** 2;
        if (d0 < bd) { bd = d0; bi = i; bf = false; }
        if (d1 < bd) { bd = d1; bi = i; bf = true; }
      }
      if (bi === -1 || bd > EPS2) break;
      used[bi] = 1; chain.push(bf ? segs[bi][0] : segs[bi][1]);
    }
    if (chain.length >= 4) out.push(chain);
  }
  return out;
}

const containsPt = (ring, px, py) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi, xj, yj] = [ring[i].lon, ring[i].lat, ring[j].lon, ring[j].lat];
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

function dpRing(pts, eps) {
  if (pts.length <= 2) return pts;
  let [mx, mi] = [0, 0];
  for (let i = 1; i < pts.length - 1; i++) {
    const d = pdist([pts[i].lon, pts[i].lat], [pts[0].lon, pts[0].lat], [pts[pts.length - 1].lon, pts[pts.length - 1].lat]);
    if (d > mx) { mx = d; mi = i; }
  }
  if (mx > eps) {
    const l = dpRing(pts.slice(0, mi + 1), eps), r = dpRing(pts.slice(mi), eps);
    return [...l.slice(0, -1), ...r];
  }
  return [pts[0], pts[pts.length - 1]];
}

function simplifyRing(pts, target) {
  if (pts.length <= target) return pts;
  let [lo, hi, result] = [0, 0.05, pts];
  for (let iter = 0; iter < 25; iter++) {
    const mid = (lo + hi) / 2, r = dpRing(pts, mid);
    if (r.length > target) lo = mid; else { hi = mid; result = r; }
    if (Math.abs(r.length - target) <= 3) break;
  }
  return result.length >= 3 ? result : pts.slice(0, 3);
}

const pdist = ([px, py], [ax, ay], [bx, by]) => {
  const [dx, dy, l] = [bx - ax, by - ay, (bx - ax) ** 2 + (by - ay) ** 2];
  if (!l) return Math.hypot(px - ax, py - ay);
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
};

// ── Export ───────────────────────────────────────────────────

export function extractMountainPolygon(gridData, options = {}) {
  const {
    colDepth = 20, reascendThreshold = 50, slopeMinDeg = 0,
    altMinFactor = 0.05, baseAltOverride = null, maxDistFrac = 0.75,
    simplifyTarget = 80, peakOverride = null, waterMask = null,
  } = options;

  const { grid, GRID, clickLon, clickLat, minH } = gridData;
  const hArr   = robustSmooth(grid, GRID);
  const RADIUS = gridData.RADIUS ?? 0.07;
  const cellDeg = 2 * RADIUS / (GRID - 1);
  const mPerDegLon = 111320 * Math.cos(clickLat * Math.PI / 180);
  const [dx_m, dy_m] = [cellDeg * mPerDegLon, cellDeg * 111320];
  const slopeGrid = slopeMinDeg > 0 ? computeSlopeGrid(hArr, GRID, dx_m, dy_m) : null;

  const [targetLon, targetLat] = peakOverride ? [peakOverride.lon, peakOverride.lat] : [clickLon, clickLat];
  let [sI, sJ, bD] = [0, 0, Infinity];
  for (let j = 0; j < GRID; j++) {
    for (let i = 0; i < GRID; i++) {
      const d = Math.hypot(grid[j * GRID + i].lon - targetLon, grid[j * GRID + i].lat - targetLat);
      if (d < bD) { bD = d; sI = i; sJ = j; }
    }
  }

  const seedH  = hArr[sJ * GRID + sI];

  let altMin;
  if (baseAltOverride !== null) {
    altMin = baseAltOverride;
  } else {
    // Auto-détection contexte île : si minH < 5m, la grille contient de l'eau/mer
    // Dans ce cas, altMin doit être > 0 pour ne pas déborder sur la mer
    const islandContext = minH < 5;
    if (islandContext) {
      // Sur une île : seuil à altMinFactor * seedH au-dessus de 0
      // altMinFactor=0.05 → 5% du sommet → coupe nettement la mer
      altMin = Math.max(2, seedH * altMinFactor);
    } else {
      // Montagne normale : seuil relatif entre minH et seedH
      altMin = minH + (seedH - minH) * altMinFactor;
    }
  }
  let mask = propagateProminence(hArr, slopeGrid, GRID, sI, sJ, altMin, maxDistFrac * (GRID / 2), colDepth, reascendThreshold, slopeMinDeg, waterMask);
  mask = morphClose(mask, GRID, 2);

  const contours = marchingSquares(grid, GRID, mask);
  const [seedLon, seedLat] = [grid[sJ * GRID + sI].lon, grid[sJ * GRID + sI].lat];
  const matching = contours.filter(c => c.length >= 6 && containsPt(c, seedLon, seedLat));
  if (!matching.length) return null;

  const simplified = simplifyRing(matching.reduce((a, b) => a.length > b.length ? a : b), simplifyTarget);
  const closed = [...simplified, simplified[0]];
  return { type: 'Polygon', coordinates: [closed.map(p => [p.lon, p.lat])] };
}

export async function buildWatershedEntry(geojson, clickLon, clickLat, options = {}) {
  const coords = geojson.type === 'Polygon' ? geojson.coordinates[0] : geojson.coordinates[0][0];
  let [minLon, maxLon, minLat, maxLat] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const [lon, lat] of coords) {
    if (lon < minLon) minLon = lon; if (lon > maxLon) maxLon = lon;
    if (lat < minLat) minLat = lat; if (lat > maxLat) maxLat = lat;
  }

  // ── Nom dynamique par reverse geocoding ──────────────────────
  const { peakH } = options;

  let geoName = null, massifName = null;

  // 1. Reverse geocoding Nominatim → nom du peak/lieu
  try {
    const url = `https://nominatim.openstreetmap.org/reverse?lat=${clickLat.toFixed(5)}&lon=${clickLon.toFixed(5)}&format=json&zoom=12&accept-language=fr`;
    const res  = await fetch(url, { headers: { 'User-Agent': 'GeoWavetableExtractor/3.0' } });
    if (res.ok) {
      const data = await res.json();
      const a = data.address ?? {};
      geoName = a.peak ?? a.natural ?? a.hamlet ?? a.village ?? a.town ?? a.city
             ?? a.county ?? a.state ?? null;
    }
  } catch { /* fallback */ }

  // 2. Natural Earth → nom du massif
  try {
    massifName = await findMassifName(clickLon, clickLat);
  } catch { /* silencieux */ }

  // Composition du shortName : "Sommet Xm — Massif" ou fallback coords
  const altSuffix  = peakH != null && peakH > 100 ? ` ${Math.round(peakH)}m` : '';
  const massifSuffix = massifName ? ` — ${massifName}` : '';
  const shortName  = geoName
    ? `${geoName}${altSuffix}${massifSuffix}`
    : `Relief ${clickLon.toFixed(2)},${clickLat.toFixed(2)}${altSuffix}${massifSuffix}`;

  return {
    id: `mountain_${clickLon.toFixed(4)}_${clickLat.toFixed(4)}`,
    shortName,
    lon: clickLon, lat: clickLat, geojson,
    bbox: [minLat, maxLat, minLon, maxLon],
  };
}

// ============================================================
// NATURAL EARTH — Nom du massif montagneux
// ============================================================
// Source : ne_10m_geography_regions_elevation_labels.geojson
// GitHub raw CDN, ~380 Ko, fetché et caché une fois par session.

const NE_REGIONS_URL =
  'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_geography_regions_elevation_labels.geojson';

let _neRegionsCache = null;   // null = non chargé, [] = vide, [...] = données

async function loadNERegions() {
  if (_neRegionsCache !== null) return _neRegionsCache;
  try {
    const res = await fetch(NE_REGIONS_URL, { cache: 'force-cache' });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    // On garde uniquement les features avec type mountain/range/massif
    _neRegionsCache = (data.features ?? []).filter(f => {
      const t = (f.properties?.featurecla ?? '').toLowerCase();
      return t.includes('range') || t.includes('mountain') || t.includes('massif') || t.includes('plateau');
    });
    console.log(`[NE] ${_neRegionsCache.length} massifs chargés`);
  } catch (e) {
    console.warn('[NE] Impossible de charger Natural Earth:', e.message);
    _neRegionsCache = [];
  }
  return _neRegionsCache;
}

// Trouver le massif le plus proche d'un point (lon, lat)
export async function findMassifName(lon, lat) {
  const regions = await loadNERegions();
  if (!regions.length) return null;

  let best = null, bestDist = Infinity;
  for (const f of regions) {
    const [flon, flat] = f.geometry?.coordinates ?? [null, null];
    if (flon == null) continue;
    const d = (flon - lon) ** 2 + (flat - lat) ** 2;
    if (d < bestDist) { bestDist = d; best = f; }
  }

  // Seuil : 8° (~900 km) — au-delà, pas pertinent
  if (bestDist > 64 || !best) return null;
  return best.properties?.name ?? best.properties?.namealt ?? null;
}
