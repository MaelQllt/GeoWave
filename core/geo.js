// ============================================================
// GEO — géométrie, maillage, BBOX orientée (v5.4)
// ============================================================

export function extractPolygon(geojson) {
  if (!geojson) return null;
  if (geojson.type === 'Polygon')
    return { outer: geojson.coordinates[0], holes: geojson.coordinates.slice(1) };
  if (geojson.type === 'MultiPolygon') {
    const best = geojson.coordinates.reduce((a, p) => p[0].length > a[0].length ? p : a);
    return { outer: best[0], holes: best.slice(1) };
  }
  return null;
}

const ringContains = (px, py, ring) => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
};

export function pointInPolygonWithHoles(px, py, polyData) {
  if (!ringContains(px, py, polyData.outer)) return false;
  return !polyData.holes.some(hole => ringContains(px, py, hole));
}

function segIntersectT(ax, ay, bx, by, cx, cy, dx, dy) {
  const denom = (bx - ax) * (dy - cy) - (by - ay) * (dx - cx);
  if (Math.abs(denom) < 1e-12) return null;
  const t = ((cx - ax) * (dy - cy) - (cy - ay) * (dx - cx)) / denom;
  const u = ((cx - ax) * (by - ay) - (cy - ay) * (bx - ax)) / denom;
  return (t >= -1e-9 && t <= 1 + 1e-9 && u >= -1e-9 && u <= 1 + 1e-9) ? Math.max(0, Math.min(1, t)) : null;
}

export function clipLineToPolygon(coords, polyData) {
  const segments = [];
  for (let i = 0; i < coords.length - 1; i++) {
    const [ax, ay] = coords[i], [bx, by] = coords[i + 1];
    const hits = [0, 1];
    for (const ring of [polyData.outer, ...polyData.holes]) {
      for (let j = 0, k = ring.length - 1; j < ring.length; k = j++) {
        const t = segIntersectT(ax, ay, bx, by, ring[k][0], ring[k][1], ring[j][0], ring[j][1]);
        if (t !== null) hits.push(t);
      }
    }
    hits.sort((a, b) => a - b);
    for (let h = 0; h < hits.length - 1; h++) {
      const [t0, t1] = [hits[h], hits[h + 1]];
      const [mx, my] = [ax + (bx - ax) * (t0 + t1) * 0.5, ay + (by - ay) * (t0 + t1) * 0.5];
      if (!pointInPolygonWithHoles(mx, my, polyData)) continue;
      const p0 = [ax + (bx - ax) * t0, ay + (by - ay) * t0];
      const p1 = [ax + (bx - ax) * t1, ay + (by - ay) * t1];
      if (segments.length > 0) {
        const last = segments[segments.length - 1];
        const prev = last[last.length - 1];
        if (Math.hypot(prev[0] - p0[0], prev[1] - p0[1]) < 1e-10) { last.push(p1); continue; }
      }
      segments.push([p0, p1]);
    }
  }
  return segments;
}

// ── PCA interne ──────────────────────────────────────────────

function _pcaAxis(coords) {
  const n = coords.length;
  const mx = coords.reduce((s, c) => s + c[0], 0) / n;
  const my = coords.reduce((s, c) => s + c[1], 0) / n;
  let cxx = 0, cxy = 0, cyy = 0;
  for (const [x, y] of coords) {
    const dx = x - mx, dy = y - my;
    cxx += dx * dx; cxy += dx * dy; cyy += dy * dy;
  }
  cxx /= n; cxy /= n; cyy /= n;
  const trace = cxx + cyy, det = cxx * cyy - cxy * cxy;
  const lambda1 = trace / 2 + Math.sqrt(trace * trace / 4 - det);
  const [ex, ey] = Math.abs(cxy) > 1e-10 ? [lambda1 - cyy, cxy] : [cxx >= cyy ? 1 : 0, cxx >= cyy ? 0 : 1];
  const len = Math.sqrt(ex * ex + ey * ey);
  return { centroid: [mx, my], ex: ex / len, ey: ey / len };
}

// ============================================================
// BBOX ORIENTÉE — handles aux 4 coins
// ============================================================

export function computeOrientedBBox(geojson, angleOffset = 0) {
  const polyData = extractPolygon(geojson);
  if (!polyData) return null;

  const coords = polyData.outer.slice(0, -1);
  const { centroid, ex: ex0, ey: ey0 } = _pcaAxis(coords);
  const sx0 = -ey0, sy0 = ex0;

  const rotAngle = (angleOffset / 100) * Math.PI * 2;
  const cos_a = Math.cos(rotAngle), sin_a = Math.sin(rotAngle);
  const ex = ex0 * cos_a - ey0 * sin_a, ey = ex0 * sin_a + ey0 * cos_a;
  const sx = sx0 * cos_a - sy0 * sin_a, sy = sx0 * sin_a + sy0 * cos_a;

  let minE = Infinity, maxE = -Infinity, minS = Infinity, maxS = -Infinity;
  for (const [x, y] of coords) {
    const dx = x - centroid[0], dy = y - centroid[1];
    const projE = dx * ex + dy * ey, projS = dx * sx + dy * sy;
    minE = Math.min(minE, projE); maxE = Math.max(maxE, projE);
    minS = Math.min(minS, projS); maxS = Math.max(maxS, projS);
  }

  return {
    centroid,
    axes: { ex, ey, sx, sy },
    bounds: { minE, maxE, minS, maxS },
    corners: [
      [centroid[0] + minE * ex + minS * sx, centroid[1] + minE * ey + minS * sy],
      [centroid[0] + maxE * ex + minS * sx, centroid[1] + maxE * ey + minS * sy],
      [centroid[0] + maxE * ex + maxS * sx, centroid[1] + maxE * ey + maxS * sy],
      [centroid[0] + minE * ex + maxS * sx, centroid[1] + minE * ey + maxS * sy],
    ],
    polyData,
  };
}

// ── Ring helpers ─────────────────────────────────────────────

function ringCumulLengths(ring) {
  const cumul = new Float64Array(ring.length);
  for (let i = 1; i < ring.length; i++) {
    const dx = ring[i][0] - ring[i - 1][0], dy = ring[i][1] - ring[i - 1][1];
    cumul[i] = cumul[i - 1] + Math.sqrt(dx * dx + dy * dy);
  }
  return { cumul, total: cumul[ring.length - 1] };
}

const ringPointAtT = (ring, cumul, total, t) => {
  t = ((t % 1) + 1) % 1;
  const target = t * total;
  let lo = 0, hi = ring.length - 2;
  while (lo < hi - 1) { const mid = (lo + hi) >> 1; if (cumul[mid] <= target) lo = mid; else hi = mid; }
  const seg = cumul[hi] - cumul[lo];
  const fr = seg > 0 ? Math.max(0, Math.min(1, (target - cumul[lo]) / seg)) : 0;
  return [ring[lo][0] + fr * (ring[hi][0] - ring[lo][0]), ring[lo][1] + fr * (ring[hi][1] - ring[lo][1])];
};

// ============================================================
// BBOX — périmètre rectangulaire + sliders (v5.5)
// ============================================================

export function computeBBoxPerimeter(bbox, nPointsPerSide = 32) {
  if (!bbox?.corners) return null;
  const [BL, BR, TR, TL] = bbox.corners;
  const ring = [];
  [[BL, BR], [BR, TR], [TR, TL], [TL, BL]].forEach(([A, B], si) => {
    const count = si < 3 ? nPointsPerSide : nPointsPerSide + 1;
    for (let i = 0; i < count; i++) {
      const t = nPointsPerSide > 1 ? i / nPointsPerSide : 0;
      ring.push([A[0] + t * (B[0] - A[0]), A[1] + t * (B[1] - A[1])]);
    }
  });
  return ring;
}

export function computeBBoxHandles(bbox, curveParams = {}) {
  if (!bbox?.corners) return null;
  const { c1Start = 0, c1End = 50, c2Start = 50, c2End = 100, angleOffset = 0 } = curveParams;
  const ring = computeBBoxPerimeter(bbox, 64);
  if (!ring) return null;
  const { cumul, total } = ringCumulLengths(ring);
  const off = angleOffset / 100;
  const toT = pct => off + pct / 100;
  const pt = t => { const [lon, lat] = ringPointAtT(ring, cumul, total, toT(t)); return { lon, lat }; };
  return { c1Start: pt(c1Start), c1End: pt(c1End), c2Start: pt(c2Start), c2End: pt(c2End) };
}

export function generateBBoxCurves(bbox, curveParams = {}, nPoints = 64) {
  if (!bbox?.corners) return [[], []];
  const { c1Start = 0, c1End = 50, c2Start = 50, c2End = 100, angleOffset = 0 } = curveParams;
  const ring = computeBBoxPerimeter(bbox, 64);
  const { cumul, total } = ringCumulLengths(ring);
  const off = angleOffset / 100;
  const toT = pct => off + pct / 100;
  const arcFrac = (s, e) => { const f = toT(e) >= toT(s) ? toT(e) - toT(s) : 1 - toT(s) + toT(e); return f; };
  const arc = (tStart, frac) => {
    const [pLon, pLat] = ringPointAtT(ring, cumul, total, tStart);
    if (frac < 1e-4) return Array.from({ length: nPoints }, () => ({ lon: pLon, lat: pLat, height: undefined }));
    return Array.from({ length: nPoints }, (_, k) => {
      const [lon, lat] = ringPointAtT(ring, cumul, total, tStart + (nPoints > 1 ? k / (nPoints - 1) : 0) * frac);
      return { lon, lat, height: undefined };
    });
  };
  return [arc(toT(c1Start), arcFrac(c1Start, c1End)), arc(toT(c2Start), arcFrac(c2Start, c2End))];
}

export function generateBBoxSamplingLines(bbox, curveParams = {}, frames, samplesPerFrame) {
  const [curve0, curve1raw] = generateBBoxCurves(bbox, curveParams, frames);
  const curve1 = [...curve1raw].reverse();
  return Array.from({ length: frames }, (_, f) => {
    const [A, B] = [curve0[f], curve1[f]];
    return Array.from({ length: samplesPerFrame }, (_, s) => {
      const ts = samplesPerFrame > 1 ? s / (samplesPerFrame - 1) : 0;
      return { lon: A.lon + ts * (B.lon - A.lon), lat: A.lat + ts * (B.lat - A.lat), height: undefined };
    });
  });
}

// ============================================================
// FORME — courbes depuis le périmètre polygone
// ============================================================

export function computeCurvesFromPolygon(geojson, {
  c1Start = 0, c1End = 50, c2Start = 50, c2End = 100, angleOffset = 0, nPoints = 64
} = {}) {
  const polyData = extractPolygon(geojson);
  if (!polyData) throw new Error('Invalid GeoJSON polygon');
  const { cumul, total } = ringCumulLengths(polyData.outer);
  const off = angleOffset / 100;
  const toT = pct => off + pct / 100;

  const arc = (s, e) => {
    const frac = toT(e) >= toT(s) ? toT(e) - toT(s) : 1 - toT(s) + toT(e);
    const [pLon, pLat] = ringPointAtT(polyData.outer, cumul, total, toT(s));
    if (frac < 1e-4) return Array.from({ length: nPoints }, () => ({ lon: pLon, lat: pLat }));
    return Array.from({ length: nPoints }, (_, k) => {
      const [lon, lat] = ringPointAtT(polyData.outer, cumul, total, toT(s) + (nPoints > 1 ? k / (nPoints - 1) : 0) * frac);
      return { lon, lat };
    });
  };

  return { rawCurves: [arc(c1Start, c1End), arc(c2Start, c2End)], polyData };
}

export function computeHandlePositions(geojson, { c1Start = 0, c1End = 50, c2Start = 50, c2End = 100, angleOffset = 0 }) {
  const polyData = extractPolygon(geojson);
  if (!polyData) return null;
  const { cumul, total } = ringCumulLengths(polyData.outer);
  const off = angleOffset / 100;
  const toT = pct => off + pct / 100;
  const pt = t => { const [lon, lat] = ringPointAtT(polyData.outer, cumul, total, toT(t)); return { lon, lat }; };
  return { c1Start: pt(c1Start), c1End: pt(c1End), c2Start: pt(c2Start), c2End: pt(c2End) };
}

// ============================================================
// CYCLIC — contour complet → point central
// ============================================================

/**
 * Pole of inaccessibility — point le plus éloigné de tous les bords du polygone.
 * Algorithme : sampling en grille puis descente de gradient par raffinements.
 * Garantit que le centre est toujours dans la zone la plus "profonde" du polygone.
 */
function poleOfInaccessibility(ring, iterations = 5) {
  let [minX, minY, maxX, maxY] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const [x, y] of ring) {
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
  }

  const distToRing = (px, py) => {
    let minD = Infinity;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [ax, ay] = ring[i], [bx, by] = ring[j];
      const dx = bx - ax, dy = by - ay, l2 = dx*dx + dy*dy;
      const t = l2 > 0 ? Math.max(0, Math.min(1, ((px-ax)*dx + (py-ay)*dy) / l2)) : 0;
      const d = Math.hypot(px - (ax + t*dx), py - (ay + t*dy));
      if (d < minD) minD = d;
    }
    return minD;
  };

  // Sampling initial 8×8
  const GRID = 8;
  let best = { x: (minX+maxX)/2, y: (minY+maxY)/2, d: 0 };
  for (let i = 0; i < GRID; i++) {
    for (let j = 0; j < GRID; j++) {
      const x = minX + (i + 0.5) * (maxX - minX) / GRID;
      const y = minY + (j + 0.5) * (maxY - minY) / GRID;
      if (!ringContains(x, y, ring)) continue;
      const d = distToRing(x, y);
      if (d > best.d) best = { x, y, d };
    }
  }

  // Raffinements successifs
  let step = Math.max(maxX - minX, maxY - minY) / GRID;
  for (let iter = 0; iter < iterations; iter++) {
    step /= 2;
    for (const [dx, dy] of [[-1,-1],[-1,0],[-1,1],[0,-1],[0,1],[1,-1],[1,0],[1,1]]) {
      const x = best.x + dx * step, y = best.y + dy * step;
      if (!ringContains(x, y, ring)) continue;
      const d = distToRing(x, y);
      if (d > best.d) best = { x, y, d };
    }
  }
  return { lon: best.x, lat: best.y };
}

export function generateCyclicMesh(geojson, frames = 64, samplesPerFrame = 128, centerOverride = null, angleOffset = 0) {
  const polyData = extractPolygon(geojson);
  if (!polyData) throw new Error('Invalid GeoJSON polygon');

  const ring = polyData.outer;
  const { cumul, total } = ringCumulLengths(ring);
  const off = (angleOffset ?? 0) / 100;

  // Courbe 1 = TOUS les points du ring (sans rééchantillonnage) décalés par angleOffset
  // → identique au contour rose affiché sur la carte
  // On réordonne le ring à partir du point correspondant à off
  const n = ring.length - 1; // anneau fermé, ring[0] == ring[n]
  const startTarget = off * total;
  let startIdx = 0;
  for (let i = 1; i < ring.length - 1; i++) {
    if (cumul[i] <= startTarget) startIdx = i; else break;
  }
  // Réordonne : ring[startIdx..n] + ring[0..startIdx]
  const reordered = [
    ...ring.slice(startIdx, n),
    ...ring.slice(0, startIdx),
  ];
  const curve0 = reordered.map(([lon, lat]) => ({ lon, lat, height: undefined }));

  // frames pour les sampling lines (on garde frames pour la grille interne)
  // mais curve0 a maintenant ring.length-1 points
  const framesActual = curve0.length;

  // Point de convergence : override (sommet structure) ou pole of inaccessibility
  const center = centerOverride
    ? { lon: centerOverride.lon, lat: centerOverride.lat, height: undefined }
    : { ...poleOfInaccessibility(ring), height: undefined };

  const curve1 = Array.from({ length: framesActual }, () => ({ ...center }));

  // Sampling lines = rayons du contour vers le centre (1 par point du ring)
  const samplingLines = Array.from({ length: framesActual }, (_, f) => {
    const A = curve0[f];
    return Array.from({ length: samplesPerFrame }, (_, s) => {
      const t = samplesPerFrame > 1 ? s / (samplesPerFrame - 1) : 0;
      return { lon: A.lon + t * (center.lon - A.lon), lat: A.lat + t * (center.lat - A.lat), height: undefined };
    });
  });

  return { samplingLines, polyData, rawCurves: [curve0, curve1], isBBox: false, isCyclic: true, center, frames: framesActual };
}

export function generateMesh(geojson, frames = 64, samplesPerFrame = 128, curveParams = {}, zoneMode = 'bbox') {
  if (zoneMode === 'cyclic') {
    return generateCyclicMesh(geojson, frames, samplesPerFrame, curveParams.cyclicCenter ?? null, curveParams.angleOffset ?? 0);
  }
  if (zoneMode === 'bbox') {
    const bbox = computeOrientedBBox(geojson, curveParams.angleOffset ?? 0);
    if (!bbox) throw new Error('Could not compute oriented bbox');
    const [curve0, curve1] = generateBBoxCurves(bbox, curveParams, frames);
    return {
      samplingLines: generateBBoxSamplingLines(bbox, curveParams, frames, samplesPerFrame),
      polyData: bbox.polyData, rawCurves: [curve0, curve1], isBBox: true, bbox,
    };
  }
  const { rawCurves, polyData } = computeCurvesFromPolygon(geojson, { ...curveParams, nPoints: frames });
  const curve1 = [...rawCurves[1]].reverse();
  return {
    samplingLines: Array.from({ length: frames }, (_, f) => {
      const [A, B] = [rawCurves[0][f], curve1[f]];
      return Array.from({ length: samplesPerFrame }, (_, s) => {
        const ts = samplesPerFrame > 1 ? s / (samplesPerFrame - 1) : 0;
        return { lon: A.lon + ts * (B.lon - A.lon), lat: A.lat + ts * (B.lat - A.lat), height: undefined };
      });
    }),
    polyData, rawCurves: [rawCurves[0], rawCurves[1]], isBBox: false,
  };
}
