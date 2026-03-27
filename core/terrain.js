// ============================================================
// TERRAIN — Cesium headless + fetchElevations + buildWavetable
// ============================================================
import { appState } from './state.js';
import { generateMesh, computeOrientedBBox, generateBBoxCurves, computeCurvesFromPolygon } from './geo.js';
import { preprocessWavetable, clipLineToZone, resampleLine } from './wavetable.js';

const ION_TOKEN_KEY = 'cesium-ion-access-token';
let [_terrainProvider, _cesiumInitPromise] = [null, null];

export const getStoredToken  = () => { try { return (localStorage.getItem(ION_TOKEN_KEY) || '').trim(); } catch { return ''; } };
export const saveToken        = token => { try { localStorage.setItem(ION_TOKEN_KEY, token.trim()); } catch {} };
export const resetTerrainProvider = () => { [_terrainProvider, _cesiumInitPromise] = [null, null]; };

export async function initCesiumTerrain() {
  if (_terrainProvider) return _terrainProvider;
  if (_cesiumInitPromise) return _cesiumInitPromise;
  _cesiumInitPromise = (async () => {
    const token = getStoredToken();
    if (!token) throw new Error('NO_TOKEN');
    Cesium.Ion.defaultAccessToken = token;
    new Cesium.Viewer('cesiumContainer', {
      timeline: false, animation: false, baseLayerPicker: false,
      geocoder: false, homeButton: false, sceneModePicker: false,
      navigationHelpButton: false, fullscreenButton: false,
      requestRenderMode: true, imageryProvider: false,
    });
    _terrainProvider = await Cesium.createWorldTerrainAsync({
      requestVertexNormals: false, requestWaterMask: false,
    });
    return _terrainProvider;
  })();
  return _cesiumInitPromise;
}

export async function fetchElevations(points, onBatchProgress) {
  const terrain = await initCesiumTerrain();
  const BATCH = 800, results = [];
  const totalBatches = Math.ceil(points.length / BATCH);
  for (let i = 0; i < points.length; i += BATCH) {
    const batchIdx = Math.floor(i / BATCH) + 1;
    onBatchProgress?.(batchIdx, totalBatches);
    const carts = points.slice(i, i + BATCH).map(p => Cesium.Cartographic.fromDegrees(p.lon, p.lat));
    const sampled = await Cesium.sampleTerrainMostDetailed(terrain, carts);
    results.push(...sampled.map(c => c.height ?? 0));
  }
  return results;
}

export async function buildWavetableObject(commune, frames = 64, samplesPerFrame = 128, showToast) {
  const zoneMode = appState.zoneMode ?? 'bbox';
  const curveParams = {
    ...(appState.curveParams ?? {}),
    // En mode cyclic, injecter le centre depuis la commune (sommet structure ou undefined → pole of inaccessibility)
    ...(zoneMode === 'cyclic' && commune.cyclicCenter ? { cyclicCenter: commune.cyclicCenter } : {}),
  };
  const mesh = generateMesh(commune.geojson, frames, samplesPerFrame, curveParams, zoneMode);
  const { samplingLines, rawCurves, polyData } = mesh;
  // En mode cyclic, le nombre de frames réel = nb de points du ring (pas le frames paramètre)
  const framesUsed = zoneMode === 'cyclic' ? mesh.frames : frames;

  const N_DRAPED = 128;
  const rawPts = rawCurves.flatMap(c => c);

  let dc0pts, dc1pts;
  if (zoneMode === 'bbox') {
    const bbox = computeOrientedBBox(commune.geojson, appState.curveParams?.angleOffset ?? 0);
    [dc0pts, dc1pts] = generateBBoxCurves(bbox, appState.curveParams ?? {}, N_DRAPED);
  } else if (zoneMode === 'cyclic') {
    // dc0 = mêmes points que rawCurves[0] (le ring réordonné), dc1 = centre répété
    dc0pts = rawCurves[0].map(p => ({ lon: p.lon, lat: p.lat, height: undefined }));
    const { center } = mesh;
    dc1pts = [{ lon: center.lon, lat: center.lat, height: undefined }];
  } else {    const { rawCurves: hrCurves } = computeCurvesFromPolygon(commune.geojson, {
      ...(appState.curveParams ?? {}), nPoints: N_DRAPED,
    });
    [dc0pts, dc1pts] = hrCurves;
  }

  const allRequestPts = [...rawPts, ...dc0pts, ...dc1pts, ...samplingLines.flat()];
  const totalPts = allRequestPts.length;
  showToast?.(`Drapage terrain… ${totalPts} pts`);
  const elevs = await fetchElevations(allRequestPts, (b, total) => {
    if (total > 1) showToast?.(`Drapage… batch ${b}/${total} (${Math.round(b/total*100)}%)`);
  });

  let eIdx = 0;
  const rawCurvesWithH = rawCurves.map(c => c.map(p => ({ ...p, height: elevs[eIdx++] })));
  const dc0 = dc0pts.map(p => ({ ...p, height: elevs[eIdx++] }));
  const dc1 = dc1pts.map(p => ({ ...p, height: elevs[eIdx++] }));
  const samplingLinesFull = samplingLines.map(line => line.map(p => ({ lon: p.lon, lat: p.lat, height: elevs[eIdx++] })));

  const finalLines = samplingLinesFull.map(line => {
    const clipped = zoneMode === 'forme' ? clipLineToZone(line, polyData) : line;
    return resampleLine(clipped, samplesPerFrame);
  });

  const wavetable = preprocessWavetable(
    finalLines.map(l => l.map(p => p.height ?? 0)), framesUsed, samplesPerFrame
  );

  const isCyclic = zoneMode === 'cyclic';
  const result = {
    name: `${commune.shortName}\n${commune.lat.toFixed(4)}, ${commune.lon.toFixed(4)}\n${framesUsed} frames, ${samplesPerFrame} samples`,
    frames: framesUsed, cyclesPerFrame: samplesPerFrame,
    rawCurves: rawCurvesWithH, drapedCurves: [dc0, dc1],
    cyclics: [isCyclic, false], samplingLines: finalLines, wavetable,
  };
  Object.defineProperty(result, '_polyData',          { value: polyData,            enumerable: false });
  Object.defineProperty(result, '_samplingLinesFull', { value: samplingLinesFull,   enumerable: false });
  Object.defineProperty(result, 'isBBox',             { value: zoneMode === 'bbox', enumerable: false });
  Object.defineProperty(result, 'isCyclic',           { value: isCyclic,            enumerable: false });
  Object.defineProperty(result, 'cyclicCenter',       { value: isCyclic ? mesh.center : null, enumerable: false });
  return result;
}

export async function buildWavetableFromRails(structure, frames = 64, samplesPerFrame = 128, showToast) {
  const { rail0, rail1, shortName, lat, lon } = structure;
  const [r0, r1] = [resampleLine(rail0, frames), resampleLine(rail1, frames)];
  const N_DRAPED = 85;
  const [dc0pts, dc1pts] = [resampleLine(rail0, N_DRAPED), resampleLine(rail1, N_DRAPED)];

  const samplingLines = Array.from({ length: frames }, (_, f) => {
    const [A, B] = [r0[f], r1[f]];
    return Array.from({ length: samplesPerFrame }, (_, s) => {
      const t = samplesPerFrame > 1 ? s / (samplesPerFrame - 1) : 0;
      return { lon: A.lon + t * (B.lon - A.lon), lat: A.lat + t * (B.lat - A.lat), height: undefined };
    });
  });

  const allPts = [...r0, ...r1, ...dc0pts, ...dc1pts, ...samplingLines.flat()];
  showToast?.(`Drapage terrain… ${allPts.length} pts`);
  const elevs = await fetchElevations(allPts, (b, total) => {
    if (total > 1) showToast?.(`Drapage… batch ${b}/${total} (${Math.round(b/total*100)}%)`);
  });
  let eIdx = 0;
  const [r0H, r1H] = [r0.map(p => ({ ...p, height: elevs[eIdx++] })), r1.map(p => ({ ...p, height: elevs[eIdx++] }))];
  const dc0 = dc0pts.map(p => ({ ...p, height: elevs[eIdx++] }));
  const dc1 = dc1pts.map(p => ({ ...p, height: elevs[eIdx++] }));
  const samplingLinesFull = samplingLines.map(line => line.map(p => ({ lon: p.lon, lat: p.lat, height: elevs[eIdx++] })));

  const wavetable = preprocessWavetable(
    samplingLinesFull.map(line => line.map(p => p.height ?? 0)), frames, samplesPerFrame
  );

  const result = {
    name: `${shortName}\n${lat.toFixed(4)}, ${lon.toFixed(4)}\n${frames} frames, ${samplesPerFrame} samples`,
    frames, cyclesPerFrame: samplesPerFrame,
    rawCurves: [[r0H[0], r0H[r0H.length - 1]], [r1H[0], r1H[r1H.length - 1]]],
    drapedCurves: [dc0, dc1], cyclics: [false, false],
    samplingLines: samplingLinesFull, wavetable,
  };
  Object.defineProperty(result, '_samplingLinesFull', { value: samplingLinesFull, enumerable: false });
  return result;
}
