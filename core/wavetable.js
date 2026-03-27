// ============================================================
// WAVETABLE — preprocessing, clipping zone, resampling
// ============================================================
import { pointInPolygonWithHoles } from './geo.js';

export function preprocessWavetable(linesData, numCycles, samplesPerCycle) {
  // Initialisation explicite à 0 — garantit qu'aucune case ne reste undefined
  const processed = new Float64Array(numCycles * samplesPerCycle);
  let maxAbs = 0;

  for (let f = 0; f < numCycles; f++) {
    const samples = linesData[f];
    if (!Array.isArray(samples) || !samples.length) continue;

    // Nettoyer les NaN/undefined avant tout calcul
    const clean = samples.map(v => (typeof v === 'number' && isFinite(v)) ? v : 0);
    const count = clean.length;
    const start = clean[0], end = clean[count - 1];
    const slope = count > 1 ? (end - start) / (count - 1) : 0;

    for (let i = 0; i < samplesPerCycle; i++) {
      const sv = clean[i] ?? clean[count - 1];
      const corrected = sv - (start + slope * i);
      processed[f * samplesPerCycle + i] = corrected;
      maxAbs = Math.max(maxAbs, Math.abs(corrected));
    }
  }

  // Normalisation — si maxAbs==0 (tout dégénéré) le tableau reste à zéros, valide
  if (maxAbs > 0) for (let i = 0; i < processed.length; i++) processed[i] /= maxAbs;

  return { meta: { numCycles, samplesPerCycle }, data: processed };
}

export function clipLineToZone(line, polyData) {
  let first = -1, last = -1;
  for (let i = 0; i < line.length; i++) {
    if (pointInPolygonWithHoles(line[i].lon, line[i].lat, polyData)) {
      if (first === -1) first = i;
      last = i;
    }
  }
  return first === -1 ? line : line.slice(Math.max(0, first - 1), Math.min(line.length - 1, last + 1) + 1);
}

export function resampleLine(line, n) {
  if (line.length === n) return line;
  return Array.from({ length: n }, (_, i) => {
    const t = n > 1 ? i / (n - 1) : 0;
    const fi = t * (line.length - 1);
    const lo = Math.floor(fi), hi = Math.min(lo + 1, line.length - 1);
    const fr = fi - lo;
    return {
      lon:    line[lo].lon    + fr * (line[hi].lon    - line[lo].lon),
      lat:    line[lo].lat    + fr * (line[hi].lat    - line[lo].lat),
      height: line[lo].height + fr * (line[hi].height - line[lo].height),
    };
  });
}
