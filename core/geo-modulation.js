// ============================================================
// GEO-MODULATION v2.0 — moteur multi-source
// ============================================================
//
// Chaque source : async driver(points, options, onProgress) → number[]
// generateModulation() dispatche → normalize() → buildModulationText()
//
// Sources :
//   'osm'      Tuiles MVT OpenFreeMap (Overpass, sans clé)
//   'terrain'  Slope / Aspect / Roughness (calcul local, zéro réseau)
//   'weather'  Open-Meteo vent/temp/pluie (sans clé)
//   'ndvi'     GVI depuis tuiles satellite Google Maps (sans clé)
// ============================================================

const sleep = ms => new Promise(r => setTimeout(r, ms));
const fmt   = v => Math.max(-1.0, Math.min(1.0, v)).toFixed(6);

export function normalize(values, mode = 'minmax') {
  if (!values.length) return values;
  if (mode === 'center') {
    const maxAbs = values.reduce((m, v) => Math.max(m, Math.abs(v)), 1e-9);
    return maxAbs <= 1.0 ? Array.from(values) : values.map(v => v / maxAbs);
  }
  let min = Infinity, max = -Infinity;
  for (const v of values) { if (v < min) min = v; if (v > max) max = v; }
  const range = max - min;
  if (range < 1e-9) return values.map(() => 0);
  return values.map(v => (v - min) / range * 2 - 1);
}

export function bboxFromSamplingLines(samplingLines) {
  let minLat = Infinity, maxLat = -Infinity, minLon = Infinity, maxLon = -Infinity;
  for (const line of samplingLines)
    for (const pt of line) {
      if (pt.lat < minLat) minLat = pt.lat; if (pt.lat > maxLat) maxLat = pt.lat;
      if (pt.lon < minLon) minLon = pt.lon; if (pt.lon > maxLon) maxLon = pt.lon;
    }
  return [minLat, minLon, maxLat, maxLon];
}

export const flattenPoints = samplingLines => samplingLines.flat();

// ════════════════════════════════════════════════════════════
// DRIVER OSM — tuiles vectorielles OpenFreeMap (MVT .pbf)
// ════════════════════════════════════════════════════════════

const OSM_CONFIG = {
  VEG_CENTER: 0.65, VEG_SPREAD: 0.20,
  URB_CENTER: -0.65, URB_SPREAD: 0.20,
  GROUND_SPREAD: 0.04,
};

const MVT_ZOOM = 12;
const OFM_TILEJSON = 'https://tiles.openfreemap.org/planet';
let _ofmTileUrl = null;

async function getOFMTileUrl() {
  if (_ofmTileUrl) return _ofmTileUrl;
  const res = await fetch(OFM_TILEJSON);
  if (!res.ok) throw new Error(`TileJSON OFM HTTP ${res.status}`);
  const json = await res.json();
  _ofmTileUrl = json.tiles?.[0];
  if (!_ofmTileUrl) throw new Error('TileJSON OFM : URL de tuile introuvable');
  return _ofmTileUrl;
}

function latLonToTileOSM(lat, lon, z) {
  const n = Math.pow(2, z);
  const x = Math.floor((lon + 180) / 360 * n);
  const latR = lat * Math.PI / 180;
  const y = Math.floor((1 - Math.log(Math.tan(latR) + 1 / Math.cos(latR)) / Math.PI) / 2 * n);
  return { x, y, z };
}

const TILE_EXTENT = 4096;

function mvtToLonLat(mvtX, mvtY, tileX, tileY, z) {
  const n = Math.pow(2, z);
  const lon = (tileX + mvtX / TILE_EXTENT) / n * 360 - 180;
  const latR = Math.atan(Math.sinh(Math.PI * (1 - 2 * (tileY + mvtY / TILE_EXTENT) / n)));
  return [lon, latR * 180 / Math.PI];
}

// ── Décodage Protobuf minimaliste pour MVT ───────────────────

function readVarint(buf, pos) {
  let result = 0, shift = 0, b;
  do { b = buf[pos++]; result |= (b & 0x7f) << shift; shift += 7; } while (b >= 0x80);
  return { value: result >>> 0, pos };
}

function readString(buf, pos, len) {
  return new TextDecoder().decode(buf.slice(pos, pos + len));
}

function parseMVTLayer(buf, offset, end) {
  const keys = [], values = [], features = [];
  let name = '', extent = TILE_EXTENT, pos = offset;

  while (pos < end) {
    const tagByte = buf[pos++];
    const fieldNum = tagByte >> 3, wireType = tagByte & 0x7;
    if (wireType === 2) {
      const lenR = readVarint(buf, pos); pos = lenR.pos;
      const len = lenR.value, dataEnd = pos + len;
      if (fieldNum === 1) {
        name = readString(buf, pos, len);
      } else if (fieldNum === 3) {
        keys.push(readString(buf, pos, len));
      } else if (fieldNum === 4) {
        let vpos = pos, strVal = null, numVal = null, boolVal = null;
        while (vpos < dataEnd) {
          const vTag = buf[vpos++], vField = vTag >> 3, vWire = vTag & 0x7;
          if (vWire === 2) {
            const vLenR = readVarint(buf, vpos); vpos = vLenR.pos;
            if (vField === 1) strVal = readString(buf, vpos, vLenR.value);
            vpos += vLenR.value;
          } else if (vWire === 0) {
            const vR = readVarint(buf, vpos); vpos = vR.pos;
            if (vField === 5) boolVal = !!vR.value;
            else numVal = vR.value;
          } else if (vWire === 5) { vpos += 4; }
          else if (vWire === 1) { vpos += 8; }
        }
        values.push(strVal ?? numVal ?? boolVal);
      } else if (fieldNum === 2) {
        const fBuf = buf.slice(pos, dataEnd);
        let fpos = 0, geomType = 0;
        // MVT spec: feature.tags = field2 (packed uint32)
        //           feature.type = field3 (varint)
        //           feature.geometry = field4 (packed uint32)
        // Certains encodeurs non-standard (ex: anciens OFM) mettent geometry en field5.
        // Heuristique fiable : un geometry array commence TOUJOURS par un MoveTo
        // dont le command byte satisfait (arr[0] & 7) === 1.
        // On lit tous les champs packed en varints, puis on identifie lequel est geometry.
        const _readVarints = (fBuf, offset, byteLen) => {
          const arr = []; let p = offset; const end = offset + byteLen;
          while (p < end) { const r = readVarint(fBuf, p); p = r.pos; arr.push(r.value); }
          return arr;
        };
        const candidates = {}; // fieldNum → uint32 array

        while (fpos < fBuf.length) {
          const fTag = fBuf[fpos++], fField = fTag >> 3, fWire = fTag & 0x7;
          if (fWire === 0) {
            const fR = readVarint(fBuf, fpos); fpos = fR.pos;
            if (fField === 3) geomType = fR.value;
            else { candidates[fField] = candidates[fField] ?? []; candidates[fField].push(fR.value); }
          } else if (fWire === 2) {
            const fLenR = readVarint(fBuf, fpos); fpos = fLenR.pos;
            candidates[fField] = _readVarints(fBuf, fpos, fLenR.value);
            fpos += fLenR.value;
          } else break;
        }

        // Identifier geometry : le premier champ packed dont arr[0] & 7 === 1 (MoveTo)
        // Priorité : field4 (standard) > field5 (non-std) > field2 (dernier recours)
        let tags = [], geometry = [];
        const isGeom = arr => arr?.length > 0 && (arr[0] & 7) === 1;
        if      (isGeom(candidates[4])) { geometry = candidates[4]; tags = candidates[2] ?? []; }
        else if (isGeom(candidates[5])) { geometry = candidates[5]; tags = candidates[4] ?? candidates[2] ?? []; }
        else if (isGeom(candidates[2])) { geometry = candidates[2]; tags = []; }
        else { tags = candidates[2] ?? candidates[4] ?? []; geometry = candidates[4] ?? candidates[5] ?? []; }
        features.push({ geomType, tags, geometry });
      }
      pos = dataEnd;
    } else if (wireType === 0) {
      const vR = readVarint(buf, pos); pos = vR.pos;
      if (fieldNum === 5) extent = vR.value;
    } else { break; }
  }
  return { name, extent, keys, values, features };
}

function parseMVTTile(buf) {
  const view = new Uint8Array(buf);
  const layers = [];
  let pos = 0;
  while (pos < view.length) {
    const tagByte = view[pos++], fieldNum = tagByte >> 3, wireType = tagByte & 0x7;
    if (wireType === 2) {
      const lenR = readVarint(view, pos); pos = lenR.pos;
      if (fieldNum === 3) layers.push(parseMVTLayer(view, pos, pos + lenR.value));
      pos += lenR.value;
    } else if (wireType === 0) { const vR = readVarint(view, pos); pos = vR.pos; }
    else break;
  }
  return layers;
}

function decodeMVTGeometry(geometry, extent) {
  const rings = [];
  let x = 0, y = 0, i = 0;
  while (i < geometry.length) {
    const cmdInt = geometry[i++], cmd = cmdInt & 0x7, count = cmdInt >> 3;
    if (cmd === 1 || cmd === 2) {
      for (let c = 0; c < count; c++) {
        const dx = (geometry[i] >> 1) ^ -(geometry[i] & 1); i++;
        const dy = (geometry[i] >> 1) ^ -(geometry[i] & 1); i++;
        x += dx; y += dy;
        if (cmd === 1) rings.push([[x / extent, y / extent]]);
        else rings[rings.length - 1].push([x / extent, y / extent]);
      }
    } else if (cmd === 7) { if (rings.length) rings[rings.length - 1].push(rings[rings.length - 1][0]); }
  }
  return rings;
}

function mvtRingToLonLat(ring, tileX, tileY, z) {
  const n = Math.pow(2, z);
  return ring.map(([fx, fy]) => {
    const lon = (tileX + fx) / n * 360 - 180;
    const latR = Math.atan(Math.sinh(Math.PI * (1 - 2 * (tileY + fy) / n)));
    return [lon, latR * 180 / Math.PI];
  });
}

function layerGetProperties(layer, feature) {
  const props = {};
  for (let i = 0; i < feature.tags.length; i += 2) {
    const k = layer.keys[feature.tags[i]], v = layer.values[feature.tags[i + 1]];
    if (k !== undefined) props[k] = v;
  }
  return props;
}

const VEG_CLASSES = new Set(['forest','wood','orchard','vineyard','cemetery','heath','scrub','grass','meadow','park','nature_reserve','allotments','recreation_ground','village_green','farmland','farmyard']);
const URB_CLASSES = new Set(['residential','commercial','retail','industrial','construction','brownfield','garages','quarry','railway']);

function classifyOSM(props) {
  const cls = (props.class ?? props.landuse ?? props.natural ?? '').toLowerCase();
  if (VEG_CLASSES.has(cls)) return 'vegetation';
  if (URB_CLASSES.has(cls)) return 'urban';
  return 'neutral';
}

function pointInRing(px, py, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function pointInMVTPolygon(lon, lat, rings) {
  if (!rings.length) return false;
  if (!pointInRing(lon, lat, rings[0])) return false;
  for (let i = 1; i < rings.length; i++) if (pointInRing(lon, lat, rings[i])) return false;
  return true;
}

async function fetchOSMTile(tileUrl, x, y, z) {
  const url = tileUrl.replace('{z}', z).replace('{x}', x).replace('{y}', y);
  const ctrl = new AbortController();
  const tid  = setTimeout(() => ctrl.abort(), 15_000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.arrayBuffer();
  } catch { return null; }
  finally { clearTimeout(tid); }
}

async function fetchOSMData(samplingLines, osmSrc, onProgress) {
  const tileUrl = await getOFMTileUrl();
  const [minLat, minLon, maxLat, maxLon] = bboxFromSamplingLines(samplingLines);
  const corners = [
    [minLat, minLon], [minLat, maxLon], [maxLat, minLon], [maxLat, maxLon],
  ];
  const tileSet = new Map();
  for (const [lat, lon] of corners) {
    const t = latLonToTileOSM(lat, lon, MVT_ZOOM);
    tileSet.set(`${t.x}/${t.y}`, t);
  }
  onProgress?.(`OSM : ${tileSet.size} tuile(s)…`);

  const tileData = new Map();
  await Promise.all([...tileSet.values()].map(async ({ x, y, z }) => {
    const buf = await fetchOSMTile(tileUrl, x, y, z);
    if (buf) tileData.set(`${x}/${y}`, { buf, x, y, z });
  }));

  return { tileData };
}

function buildPolygonIndex(osmData) {
  const { tileData } = osmData;
  const vegPolygons = [], urbPolygons = [];
  for (const { buf, x, y, z } of tileData.values()) {
    const layers = parseMVTTile(buf);
    for (const layer of layers) {
      if (layer.name !== 'landuse' && layer.name !== 'landcover') continue;
      for (const feature of layer.features) {
        if (feature.geomType !== 3) continue;
        const props = layerGetProperties(layer, feature);
        const kind = classifyOSM(props);
        if (kind === 'neutral') continue;
        const rings = decodeMVTGeometry(feature.geometry, layer.extent);
        const llRings = rings.map(r => mvtRingToLonLat(r, x, y, z));
        if (kind === 'vegetation') vegPolygons.push(llRings);
        else urbPolygons.push(llRings);
      }
    }
  }
  return { vegPolygons, urbPolygons };
}

function osmIndexToGeoJSON(vegPolygons, urbPolygons) {
  const features = [];
  for (const rings of vegPolygons) {
    features.push({ type: 'Feature', properties: { kind: 'vegetation' },
      geometry: { type: 'Polygon', coordinates: rings } });
  }
  for (const rings of urbPolygons) {
    features.push({ type: 'Feature', properties: { kind: 'urban' },
      geometry: { type: 'Polygon', coordinates: rings } });
  }
  return { type: 'FeatureCollection', features };
}

function deterministicNoise(pt, seed) {
  const x = Math.sin(pt.lon * 93.7 + pt.lat * 217.3 + seed * 1.618) * 43758.5453;
  return (x - Math.floor(x)) * 2 - 1;
}

async function driverOSM(points, { osmSrc, samplingLines }, onProgress) {
  const osmData = await fetchOSMData(samplingLines, osmSrc, onProgress);
  const { vegPolygons, urbPolygons } = buildPolygonIndex(osmData);
  const { VEG_CENTER, VEG_SPREAD, URB_CENTER, URB_SPREAD, GROUND_SPREAD } = OSM_CONFIG;

  const scores = points.map((pt, idx) => {
    const noise = seed => deterministicNoise(pt, seed);
    if (vegPolygons.some(rings => pointInMVTPolygon(pt.lon, pt.lat, rings))) {
      const wantVeg = osmSrc !== 'urban';
      return wantVeg ? VEG_CENTER + noise(1) * VEG_SPREAD : noise(2) * GROUND_SPREAD;
    }
    if (urbPolygons.some(rings => pointInMVTPolygon(pt.lon, pt.lat, rings))) {
      const wantUrb = osmSrc !== 'vegetation';
      return wantUrb ? URB_CENTER + noise(3) * URB_SPREAD : noise(4) * GROUND_SPREAD;
    }
    return noise(5) * GROUND_SPREAD;
  });

  return { scores, vegPolygons, urbPolygons };
}

// ════════════════════════════════════════════════════════════
// DRIVER TERRAIN — calcul local (slope / aspect / roughness)
// ════════════════════════════════════════════════════════════

function driverTerrain(samplingLines, terrainVar) {
  const allH = samplingLines.map(line => line.map(p => p.height ?? 0));
  const frames = allH.length, samps = allH[0]?.length ?? 0;

  if (terrainVar === 'slope') {
    const raw = [];
    for (let f = 0; f < frames; f++) {
      for (let s = 0; s < samps; s++) {
        const pf = allH[Math.max(0, f - 1)][s], nf = allH[Math.min(frames - 1, f + 1)][s];
        const ps = allH[f][Math.max(0, s - 1)], ns = allH[f][Math.min(samps - 1, s + 1)];
        raw.push(Math.sqrt(((nf - pf) / 2) ** 2 + ((ns - ps) / 2) ** 2));
      }
    }
    return normalize(raw, 'minmax');
  }

  if (terrainVar === 'aspect') {
    const raw = [];
    for (let f = 0; f < frames; f++) {
      for (let s = 0; s < samps; s++) {
        const pf = allH[Math.max(0, f - 1)][s], nf = allH[Math.min(frames - 1, f + 1)][s];
        const ps = allH[f][Math.max(0, s - 1)], ns = allH[f][Math.min(samps - 1, s + 1)];
        raw.push(Math.cos(Math.atan2(ns - ps, nf - pf)));
      }
    }
    return normalize(raw, 'minmax');
  }

  // roughness
  const raw = [];
  for (let f = 0; f < frames; f++) {
    for (let s = 0; s < samps; s++) {
      const neighbours = [];
      for (let df = -1; df <= 1; df++) for (let ds = -1; ds <= 1; ds++) {
        const fi = Math.max(0, Math.min(frames - 1, f + df));
        const si = Math.max(0, Math.min(samps - 1, s + ds));
        neighbours.push(allH[fi][si]);
      }
      const mean = neighbours.reduce((a, b) => a + b, 0) / neighbours.length;
      raw.push(Math.sqrt(neighbours.reduce((a, b) => a + (b - mean) ** 2, 0) / neighbours.length));
    }
  }
  return normalize(raw, 'minmax');
}

// ════════════════════════════════════════════════════════════
// DRIVER WEATHER — Open-Meteo (sans clé)
// ════════════════════════════════════════════════════════════

const WEATHER_SPATIAL_SPREAD = 0.05;

async function driverWeather(samplingLines, { weatherVar }, onProgress) {
  // Stratégie : grille 3×3 = 9 points couvrant la bbox → 1 seule requête
  // Puis interpolation spatiale bilinéaire vers le midpoint de chaque frame.
  // La météo varie à l'échelle des km — 9 points couvrent toute la zone.

  const varMap = {
    wind_speed:     { field: 'wind_speed_10m', norm: v => v / 60 * 2 - 1 },
    temperature_2m: { field: 'temperature_2m', norm: null },
    precipitation:  { field: 'precipitation',  norm: v => Math.min(1, v / 10) * 2 - 1 },
  };
  const cfg = varMap[weatherVar] ?? varMap.wind_speed;

  // Bbox de la zone
  let [minLat, maxLat, minLon, maxLon] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const line of samplingLines) for (const p of line) {
    if (p.lat < minLat) minLat = p.lat; if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon; if (p.lon > maxLon) maxLon = p.lon;
  }

  // Grille 3×3
  const GRID = 3;
  const gridPts = [];
  for (let r = 0; r < GRID; r++) for (let c = 0; c < GRID; c++) {
    gridPts.push({
      lat: minLat + (r / (GRID - 1)) * (maxLat - minLat),
      lon: minLon + (c / (GRID - 1)) * (maxLon - minLon),
      r, c,
    });
  }

  onProgress?.('Météo (1 requête)…');
  const params = new URLSearchParams({
    latitude:      gridPts.map(p => p.lat.toFixed(5)).join(','),
    longitude:     gridPts.map(p => p.lon.toFixed(5)).join(','),
    hourly:        cfg.field,
    forecast_days: 1,
  });

  let gridValues = gridPts.map(() => 0);
  try {
    const res  = await fetch(`https://api.open-meteo.com/v1/forecast?${params}`);
    const data = await res.json();
    const arr  = Array.isArray(data) ? data : [data];
    arr.forEach((d, i) => { gridValues[i] = d?.hourly?.[cfg.field]?.[0] ?? 0; });
  } catch { /* fallback à zéros */ }

  // Normalise la grille
  const normGrid = cfg.norm ? gridValues.map(cfg.norm) : normalize(gridValues, 'minmax');

  // Interpolation bilinéaire pour chaque midpoint de frame
  const latRange = maxLat - minLat || 1e-9;
  const lonRange = maxLon - minLon || 1e-9;

  const rawValues = samplingLines.map(line => {
    const mid = line[Math.floor(line.length / 2)];
    // Position normalisée [0,1] dans la grille
    const fy = (mid.lat - minLat) / latRange * (GRID - 1);
    const fx = (mid.lon - minLon) / lonRange * (GRID - 1);
    const r0 = Math.min(Math.floor(fy), GRID - 2);
    const c0 = Math.min(Math.floor(fx), GRID - 2);
    const tr = fy - r0, tc = fx - c0;
    // Bilinéaire
    const v00 = normGrid[r0       * GRID + c0];
    const v01 = normGrid[r0       * GRID + c0 + 1];
    const v10 = normGrid[(r0 + 1) * GRID + c0];
    const v11 = normGrid[(r0 + 1) * GRID + c0 + 1];
    return (1-tr)*(1-tc)*v00 + (1-tr)*tc*v01 + tr*(1-tc)*v10 + tr*tc*v11;
  });

  // rawValues = 1 valeur par frame → déjà agrégé spatialmente
  return rawValues;
}


// ════════════════════════════════════════════════════════════
// DRIVER NDVI — GVI depuis tuiles satellite Google Maps
// ════════════════════════════════════════════════════════════
//
// GVI = (G - R) / (G + R + 1)  ∈ [-1, +1]
// Forêt dense → +0.3~+0.5 | Sol/urbain → ≈0 ou négatif | Eau → ≈0

function latLonToTile(lat, lon, z) {
  const n = Math.pow(2, z);
  const x = Math.floor((lon + 180) / 360 * n);
  const latRad = lat * Math.PI / 180;
  const y = Math.floor((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n);
  return { x, y, z };
}

function latLonToPixelInTile(lat, lon, tx, ty, z) {
  const n = Math.pow(2, z);
  const px = ((lon + 180) / 360 * n - tx) * 256;
  const latRad = lat * Math.PI / 180;
  const py = ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2 * n - ty) * 256;
  return { px: Math.floor(px), py: Math.floor(py) };
}

// ── Cache LRU pour tuiles satellite (max 60 entrées ≈ 15 Mo) ─
const TILE_CACHE_MAX = 60;
const _tileCache     = new Map(); // insertion-order = LRU

function _tileCacheGet(key)       { if (!_tileCache.has(key)) return null; const v = _tileCache.get(key); _tileCache.delete(key); _tileCache.set(key, v); return v; }
function _tileCacheSet(key, val)  { if (_tileCache.has(key)) _tileCache.delete(key); _tileCache.set(key, val); if (_tileCache.size > TILE_CACHE_MAX) _tileCache.delete(_tileCache.keys().next().value); }

async function fetchSatTile(x, y, z) {
  const key = `${z}/${x}/${y}`;
  const cached = _tileCacheGet(key);
  if (cached) return cached;
  const url  = `https://mt1.google.com/vt/lyrs=s&x=${x}&y=${y}&z=${z}`;
  const ctrl = new AbortController();
  const tid  = setTimeout(() => ctrl.abort(), 12_000);
  let res;
  try { res = await fetch(url, { signal: ctrl.signal }); } finally { clearTimeout(tid); }
  if (!res.ok) throw new Error(`Tile HTTP ${res.status}`);
  const img    = await createImageBitmap(await res.blob());
  const canvas = new OffscreenCanvas(256, 256);
  canvas.getContext('2d').drawImage(img, 0, 0);
  const imageData = canvas.getContext('2d').getImageData(0, 0, 256, 256);
  _tileCacheSet(key, imageData);
  return imageData;
}

async function driverNDVI(points, options, onProgress) {
  const ZOOM = 14;
  const tileSet = new Map();
  for (const pt of points) {
    const { x, y } = latLonToTile(pt.lat, pt.lon, ZOOM);
    const key = `${x}/${y}`;
    if (!tileSet.has(key)) tileSet.set(key, { x, y });
  }
  onProgress?.(`GVI satellite : ${tileSet.size} tuile(s)…`);
  // Pas de clear() — le LRU gère l'éviction automatiquement
  await Promise.all([...tileSet.values()].map(async ({ x, y }) => {
    try { await fetchSatTile(x, y, ZOOM); } catch {}
  }));

  return points.map(pt => {
    const { x: tx, y: ty } = latLonToTile(pt.lat, pt.lon, ZOOM);
    const imageData = _tileCache.get(`${ZOOM}/${tx}/${ty}`);
    if (!imageData) return 0;
    const { px, py } = latLonToPixelInTile(pt.lat, pt.lon, tx, ty, ZOOM);
    const i = (Math.max(0, Math.min(255, py)) * 256 + Math.max(0, Math.min(255, px))) * 4;
    const r = imageData.data[i], g = imageData.data[i + 1];
    return Math.max(-1, Math.min(1, (g - r) / (g + r + 1)));
  });
}

// ════════════════════════════════════════════════════════════
// DRIVER POPULATION — Nodes OSM place via Overpass API
// ════════════════════════════════════════════════════════════
//
// Requête Overpass : nodes avec tag place+population dans la bbox.
// Interpolation IDW (inverse distance weighting) vers chaque sampling point.
// Score log-scale : 0 hab → -1 | ~100 hab → -0.5 | 10k → 0 | 1M → +1
//
// ════════════════════════════════════════════════════════════
// DRIVER POPULATION — Couche "place" des tuiles OFM (zéro requête extra)
// ════════════════════════════════════════════════════════════
//
// On réutilise les tuiles OpenFreeMap déjà chargées pour les routes.
// La couche "place" contient les nodes city/town/village avec population.
// Population par défaut selon type si le tag manque.
// IDW log-scale : désert → -1 | ~1000 hab → 0 | grande ville → +1

// Poids par type de lieu (proxy de population si tag manquant)
const PLACE_POP_DEFAULTS = {
  city: 100000, town: 8000, village: 600,
  suburb: 3000, quarter: 1500, hamlet: 120,
  neighbourhood: 800, locality: 50,
};

const POP_MVT_ZOOM = 8; // zoom suffisant pour couvrir la bbox avec 1-4 tuiles
const _popTileCache = new Map();

async function fetchPopPlacesFromOFM(minLat, minLon, maxLat, maxLon, onProgress) {
  const tileUrl = await getOFMTileUrl();
  // Marge 10% pour capter les villes hors bbox stricte
  const mLat = (maxLat - minLat) * 0.1, mLon = (maxLon - minLon) * 0.1;
  const corners = [
    [minLat - mLat, minLon - mLon], [minLat - mLat, maxLon + mLon],
    [maxLat + mLat, minLon - mLon], [maxLat + mLat, maxLon + mLon],
  ];
  const tileSet = new Map();
  for (const [lat, lon] of corners) {
    const t = latLonToTileOSM(lat, lon, POP_MVT_ZOOM);
    tileSet.set(`${t.x}/${t.y}`, t);
  }
  onProgress?.(`Population : ${tileSet.size} tuile(s) OFM zoom ${POP_MVT_ZOOM}…`);

  const nodes = [];
  await Promise.all([...tileSet.values()].map(async ({ x, y }) => {
    const cacheKey = `pop_${POP_MVT_ZOOM}/${x}/${y}`;
    let tilePts = _popTileCache.get(cacheKey);
    if (tilePts === undefined) {
      const buf = await fetchOSMTile(tileUrl, x, y, POP_MVT_ZOOM);
      if (!buf) { tilePts = []; }
      else { tilePts = [];
      const layers = parseMVTTile(new Uint8Array(buf));
      for (const layer of layers) {
        if (layer.name !== 'place') continue;
        for (const feat of layer.features) {
          if (feat.geomType !== 1 && feat.geomType !== 0) continue;
          const props = layerGetProperties(layer, feat);
          const kind  = (props.class ?? props.place ?? '').toLowerCase();
          if (!PLACE_POP_DEFAULTS[kind] && !props.population) continue;
          const rawPop = parseInt(props.population ?? '0', 10);
          const pop    = rawPop > 0 ? rawPop : (PLACE_POP_DEFAULTS[kind] ?? 200);
          // Décoder la position depuis la géométrie MVT
          const rings = decodeMVTGeometry(feat.geometry, layer.extent);
          if (!rings.length || !rings[0].length) continue;
          const [fx, fy] = rings[0][0];
          const n = Math.pow(2, POP_MVT_ZOOM);
          const lon = (x + fx) / n * 360 - 180;
          const latR = Math.atan(Math.sinh(Math.PI * (1 - 2 * (y + fy) / n)));
          const lat  = latR * 180 / Math.PI;
          tilePts.push({ lat, lon, pop, kind });
        }
      }
      } // end else(buf)
      if (tilePts.length > 0) {
        if (_popTileCache.size > 40) _popTileCache.delete(_popTileCache.keys().next().value);
        _popTileCache.set(cacheKey, tilePts);
      }
    }
    nodes.push(...(tilePts ?? []));
  }));
  console.log(`[POP] ${nodes.length} lieux chargés depuis OFM`);
  return nodes;
}

async function driverPopulation(points, options, onProgress) {
  const samplingLines = options.samplingLines;
  const [minLat, minLon, maxLat, maxLon] = bboxFromSamplingLines(samplingLines);

  const nodes = await fetchPopPlacesFromOFM(minLat, minLon, maxLat, maxLon, onProgress);

  if (!nodes.length) {
    console.warn('[POP] Aucun node place OFM — fallback zéro');
    return points.map(() => 0);
  }
  onProgress?.(`Population : ${nodes.length} lieux trouvés`);

  const IDW_POWER = 1.5, MIN_DIST2 = 1e-10;
  const scores = points.map(pt => {
    let wSum = 0, vSum = 0;
    for (const node of nodes) {
      const d2 = (pt.lon - node.lon) ** 2 + (pt.lat - node.lat) ** 2;
      const w  = 1 / Math.pow(Math.max(d2, MIN_DIST2), IDW_POWER / 2);
      const v  = Math.max(-1, Math.min(1, (Math.log10(Math.max(1, node.pop)) - 3) / 3));
      wSum += w; vSum += w * v;
    }
    return wSum > 0 ? vSum / wSum : 0;
  });
  return scores;
}

async function getPopulationNodes(samplingLines) {
  const [minLat, minLon, maxLat, maxLon] = bboxFromSamplingLines(samplingLines);
  return fetchPopPlacesFromOFM(minLat, minLon, maxLat, maxLon);
}

// ════════════════════════════════════════════════════════════
// DRIVER ELEVATION PROFILE — Altitude relative par sampling line
// ════════════════════════════════════════════════════════════
//
// Utilise les hauteurs déjà drappées (samplingLines[f][s].height).
// Ne fait aucune requête réseau — calcul 100% local.
//
// Variantes :
//   'mean_altitude'  : altitude moyenne par frame → zone haute vs basse
//   'altitude_range' : range (max-min) par frame → relief accidenté vs plat
//   'altitude_skew'  : asymétrie du profil → versant montant vs descendant

function driverElevationProfile(samplingLines, elevVar) {
  const frameScores = samplingLines.map(line => {
    const heights = line.map(p => p.height ?? 0).filter(h => isFinite(h));
    if (!heights.length) return 0;

    if (elevVar === 'mean_altitude') {
      return heights.reduce((s, h) => s + h, 0) / heights.length;
    }

    if (elevVar === 'altitude_range') {
      const mn = Math.min(...heights), mx = Math.max(...heights);
      return mx - mn;
    }

    // altitude_skew : médiane - moyenne → > 0 = pente montante, < 0 = pente descendante
    const mean = heights.reduce((s, h) => s + h, 0) / heights.length;
    const sorted = [...heights].sort((a, b) => a - b);
    const median = sorted.length % 2 === 0
      ? (sorted[sorted.length/2 - 1] + sorted[sorted.length/2]) / 2
      : sorted[Math.floor(sorted.length/2)];
    return median - mean;
  });

  return normalize(frameScores, 'minmax');
}



function buildModulationText(scores, repeat, meta) {
  const lines = scores.map(v => {
    const s = fmt(v);
    return Array(Math.max(1, repeat)).fill(s).join('\n');
  }).join('\n');

  // Commentaires à la fin — ignorés par les parsers de floats ligne par ligne
  const comments = [
    '',
    `# GEO WAVETABLE EXTRACTOR — Fichier de modulation`,
    `# Zone       : ${meta.name}`,
    `# Moteur     : ${meta.engine}${meta.tag ? ' / ' + meta.tag : ''}`,
    `# Agrégation : ${meta.aggregation} par frame (1 valeur = moyenne/médiane des ${meta.samplesPerFrame} samples du frame)`,
    `# Frames     : ${meta.frames} (1 ligne par frame${repeat > 1 ? ', répétée ×' + repeat : ''})`,
    `# Plage      : [-1.0, +1.0] normalisée (minmax global)`,
    `# Interprétation selon le moteur :`,
    ...meta.hints.map(h => `#   ${h}`),
    `# Généré le  : ${meta.date}`,
  ].join('\n');

  return lines + comments;
}

/**
 * Agrège les valeurs brutes (1 par point = frames × samples) en 1 valeur par frame.
 * mode 'mean'   → moyenne des samples du frame
 * mode 'median' → médiane des samples du frame
 */
function aggregatePerFrame(rawValues, samplingLines, mode) {
  const result = samplingLines.map((line, f) => {
    const n = line.length;
    const start = f * n, end = start + n;
    const slice = rawValues.slice(start, end).filter(v => isFinite(v));
    if (!slice.length) {
      console.warn(`[aggregatePerFrame] frame ${f}: slice vide (start=${start} end=${end} rawValues.length=${rawValues.length})`);
      return 0;
    }
    if (mode === 'median') {
      const sorted = [...slice].sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0 ? (sorted[mid - 1] + sorted[mid]) / 2 : sorted[mid];
    }
    return slice.reduce((s, v) => s + v, 0) / slice.length;
  });
  return result;
}

export async function generateModulation(mesh, options = {}, onProgress) {
  const { engine = 'osm', osmSrc = 'vegetation', weatherVar = 'wind_speed', terrainVar = 'slope',
          elevVar = 'mean_altitude',
          repeat = 16, aggregation = 'mean' } = options;
  const samplingLines = mesh.samplingLines;
  if (!samplingLines?.length) throw new Error('samplingLines manquants dans le mesh');

  const points = flattenPoints(samplingLines);
  onProgress?.(`Moteur : ${engine} | ${points.length} points`);

  let rawValues, osmGeoJSON = null, popNodes = null;

  if (engine === 'osm') {
    const result = await driverOSM(points, { osmSrc, samplingLines }, onProgress);
    rawValues  = result.scores;
    osmGeoJSON = osmIndexToGeoJSON(result.vegPolygons, result.urbPolygons);
  } else if (engine === 'terrain') {
    onProgress?.(`Calcul terrain (${terrainVar})…`);
    rawValues = driverTerrain(samplingLines, terrainVar);
  } else if (engine === 'weather') {
    rawValues = await driverWeather(samplingLines, { weatherVar }, onProgress);
  } else if (engine === 'ndvi') {
    rawValues = await driverNDVI(points, options, onProgress);
  } else if (engine === 'population') {
    rawValues = await driverPopulation(points, { samplingLines }, onProgress);
    popNodes  = await getPopulationNodes(samplingLines);
  } else if (engine === 'elevation') {
    rawValues = driverElevationProfile(samplingLines, elevVar);
  } else {
    throw new Error(`Moteur inconnu : ${engine}`);
  }

  // Agrégation : 1 valeur par frame (mean ou median)
  onProgress?.(`Agrégation par frame (${aggregation})…`);
  // rawValues.length === frames → déjà 1 valeur par frame (weather, terrain)
  // rawValues.length === frames × samples → agrégation nécessaire (osm, ndvi)
  const alreadyPerFrame = rawValues.length === samplingLines.length;
  const frameValues = alreadyPerFrame
    ? rawValues
    : aggregatePerFrame(rawValues, samplingLines, aggregation);

  // Normalisation finale :
  // - 'center' pour population/roads (signal absolu, centré sur 0 — on clippe juste)
  // - 'minmax' pour les autres (signal relatif, on étire sur [-1,+1])
  const normMode = engine === 'population' ? 'center' : 'minmax';
  const normalized = normalize(frameValues, normMode);

  const ts  = new Date().toISOString().replace(/:/g, '-').slice(0, 19);
  const tag = engine === 'osm'        ? osmSrc
            : engine === 'terrain'    ? terrainVar
            : engine === 'weather'    ? weatherVar
            : engine === 'elevation'  ? elevVar
            : engine;

  const HINTS = {
    osm: {
      vegetation: ['+1.0 = forêt/bois dense', '0.0 = fond neutre (routes, eau)', '-1.0 = zone urbaine/industrielle'],
      urban:      ['+1.0 = zone urbaine/commerciale', '0.0 = fond neutre', '-1.0 = forêt/végétation'],
      mixed:      ['+1.0 = végétation dense', '0.0 = fond neutre', '-1.0 = zone urbaine'],
    },
    terrain: {
      slope:     ['+1.0 = pente max (≥45°)', '0.0 = mi-pente', '-1.0 = terrain plat (0°)'],
      aspect:    ['+1.0 = exposition nord (ombre)', '0.0 = neutre', '-1.0 = exposition sud (soleil)'],
      roughness: ['+1.0 = terrain très rugueux/chaotique', '0.0 = mi-rugosité', '-1.0 = terrain lisse/plat'],
    },
    weather: {
      wind_speed:    ['+1.0 = vent fort (≥60 km/h)', '0.0 = mi-vent', '-1.0 = calme (0 km/h)'],
      temperature_2m:['+1.0 = température max de la zone', '0.0 = mi-température', '-1.0 = température min'],
      precipitation: ['+1.0 = pluie forte (≥10 mm/h)', '0.0 = mi-précip', '-1.0 = sec (0 mm/h)'],
    },
    ndvi:       { ndvi:           ['+1.0 = végétation très dense (forêt)', '0.0 = sol nu/prairie', '-1.0 = eau/urbain'] },
    population: { density:        ['+1.0 = densité urbaine max (log-scale)', '0.0 ≈ 100 hab/km²', '-1.0 = désert / non peuplé'] },
    elevation:  {
      mean_altitude:  ['+1.0 = altitude moyenne max de la zone', '0.0 = altitude médiane', '-1.0 = altitude minimale'],
      altitude_range: ['+1.0 = relief très accidenté (grande range)', '0.0 = relief modéré', '-1.0 = terrain plat (range ≈ 0)'],
      altitude_skew:  ['+1.0 = frame à profil ascendant (médiane > moy)', '0.0 = symétrique', '-1.0 = profil descendant'],
    },
  };
  const hints = HINTS[engine]?.[tag] ?? ['Valeur normalisée [-1, +1]'];

  const text = buildModulationText(normalized, repeat, {
    name: mesh.name?.split('\n')[0] ?? '?',
    engine, tag, aggregation,
    frames: frameValues.length,
    samplesPerFrame: samplingLines[0]?.length ?? 0,
    hints,
    date: ts,
  });

  return {
    text,
    filename: `modulation-${engine}-${tag}-${aggregation}-${ts}.txt`,
    stats: {
      engine, repeat, aggregation,
      totalFrames: frameValues.length,
      minVal: normalized.reduce((m, v) => Math.min(m, v),  Infinity).toFixed(4),
      maxVal: normalized.reduce((m, v) => Math.max(m, v), -Infinity).toFixed(4),
      textSize: `${(text.length / 1024).toFixed(1)} KB`,
      linesInFile: frameValues.length * repeat,
    },
    osmGeoJSON,
    popNodes,
    frameValues: normalized, // pour l'overlay visuel sampling lines
  };
}

export async function previewOSMData(samplingLines, osmSrc, onProgress) {
  const osmData = await fetchOSMData(samplingLines, osmSrc, onProgress);
  const { vegPolygons, urbPolygons } = buildPolygonIndex(osmData);
  return osmIndexToGeoJSON(vegPolygons, urbPolygons);
}

export function downloadModulationFile(text, filename) {
  const blob = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url  = URL.createObjectURL(blob);
  const a    = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
