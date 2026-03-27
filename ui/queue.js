// ============================================================
// QUEUE — pipeline commune, renderQueue, export (v3.0)
// ============================================================
import { appState }            from '../core/state.js';
import { buildWavetableObject } from '../core/terrain.js';
import { generateModulation, previewOSMData, downloadModulationFile } from '../core/geo-modulation.js';
import { showToast }           from './toast.js';
import { map, renderMeshOnMap, renderOSMOverlay, clearOSMOverlay,
         renderModulationHeatmap, clearModulationHeatmap,
         renderPopulationOverlay, clearPopulationOverlay,
         clearAllModulationOverlays } from './map.js';
import { refreshCurvesPreview } from './params.js';
import { computeOrientedBBox, generateBBoxCurves, computeCurvesFromPolygon } from '../core/geo.js';

const EMPTY_FC = { type: 'FeatureCollection', features: [] };

// ── Sémaphore de concurrence ─────────────────────────────────
// Limite le nombre de buildWavetableObject simultanés pour éviter
// de saturer les connexions Cesium en rafale.
const MAX_CONCURRENT = 2;
let _activeJobs = 0;
const _jobQueue  = [];

function _runNextJob() {
  if (_activeJobs >= MAX_CONCURRENT || !_jobQueue.length) return;
  const { fn, resolve, reject } = _jobQueue.shift();
  _activeJobs++;
  fn().then(resolve, reject).finally(() => { _activeJobs--; _runNextJob(); });
}

function withConcurrencyLimit(fn) {
  return new Promise((resolve, reject) => {
    _jobQueue.push({ fn, resolve, reject });
    _runNextJob();
  });
}

function clearMapSources() {
  ['commune-poly','mesh-lines','rails-preview','bbox-perimeter','struct-preview','osm-modulation']
    .forEach(id => map.getSource(id)?.setData(EMPTY_FC));
  clearAllModulationOverlays();
}

function clearInfoPanel() {
  document.getElementById('info-name').textContent = '—';
  document.getElementById('info-pts').textContent  = '—';
  document.getElementById('info-bbox').textContent = '—';
}

// ── Bouton modulation ────────────────────────────────────────

let _osmBusy = false;

function refreshModBtn() {
  const btn = document.getElementById('export-modulation-btn');
  if (!btn) return;
  btn.disabled = !appState.communes.some(c => c.status === 'done' && c.mesh) || _osmBusy;
}

function setOSMBusy(busy) {
  _osmBusy = busy;
  const btn = document.getElementById('export-modulation-btn');
  if (!btn) return;
  if (busy) { btn.disabled = true; btn.classList.add('processing'); }
  else { btn.classList.remove('processing'); btn.textContent = '⬇ EXPORTER MODULATION'; refreshModBtn(); }
}

function buildModOptions() {
  return {
    engine:      appState.modulationEngine  ?? 'osm',
    osmSrc:      appState.modulationOsmSrc  ?? 'vegetation',
    weatherVar:  appState.modulationWeather ?? 'wind_speed',
    terrainVar:  appState.modulationTerrain ?? 'slope',
    elevVar:     appState.modulationElev    ?? 'mean_altitude',
    repeat:      appState.modulationRepeat  ?? 16,
    aggregation: appState.modulationAggregation ?? 'mean',
  };
}

// ── addCommune ────────────────────────────────────────────────

export function addCommune(commune) {
  if (appState.communes.find(c => c.id === commune.id)) { showToast('Déjà en file'); return; }
  if (!commune.geojson || !['Polygon','MultiPolygon'].includes(commune.geojson.type)) {
    showToast('Pas de polygone disponible', true); return;
  }
  const entry = { ...commune, status: 'computing', mesh: null, computedZoneMode: appState.zoneMode ?? 'bbox' };
  appState.communes.push(entry);
  appState.activeId = entry.id;
  renderQueue(); updateExportBtn(); showMap(entry);

  setTimeout(async () => {
    try {
      entry.mesh   = await withConcurrencyLimit(() =>
        buildWavetableObject(commune, appState.frames, appState.samples, showToast)
      );
      entry.status = 'done';
      if (!entry._cancelled) showToast(`${commune.shortName} — wavetable prête ✓`);
    } catch (e) {
      entry.status = 'error';
      if (!entry._cancelled) {
        if (e.message === 'NO_TOKEN') {
          document.getElementById('token-banner').classList.add('visible');
          showToast('Token Cesium Ion manquant', true);
        } else {
          showToast('Erreur: ' + e.message, true);
        }
      }
    }
    if (entry._cancelled) return;
    renderQueue(); updateExportBtn();
    if (entry.status === 'done' && appState.activeId === entry.id) renderMeshOnMap(entry.mesh);
  }, 50);
}

// ── showMap ───────────────────────────────────────────────────

export function showMap(entry) {
  appState.activeId = entry.id;
  renderQueue();
  map.getSource('commune-poly')?.setData({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', geometry: entry.geojson, properties: {} }],
  });
  map.getSource('mesh-lines')?.setData(EMPTY_FC);
  map.getSource('rails-preview')?.setData(EMPTY_FC);
  clearAllModulationOverlays();
  setTimeout(() => refreshCurvesPreview(), 50);
  document.getElementById('info-name').textContent = entry.shortName.substring(0, 20);
  document.getElementById('info-pts').textContent  = entry.mesh ? `${appState.frames} × ${appState.samples}` : '…';
  if (entry.bbox) {
    const [minlat, maxlat, minlon, maxlon] = entry.bbox;
    map.fitBounds([[minlon, minlat], [maxlon, maxlat]], { padding: 60, duration: 700, maxZoom: 13 });
    document.getElementById('info-bbox').textContent = `${(maxlon - minlon).toFixed(3)}° × ${(maxlat - minlat).toFixed(3)}°`;
  }
  if (entry.mesh) renderMeshOnMap(entry.mesh);
}

// ── renderQueue ───────────────────────────────────────────────

export function renderQueue() {
  const container = document.getElementById('queue');
  if (!container) return;
  if (!appState.communes.length) { container.innerHTML = '<div class="queue-empty">— AUCUNE ZONE —</div>'; return; }
  container.innerHTML = '';
  appState.communes.forEach((c, idx) => {
    const card = document.createElement('div');
    card.className = 'commune-card' + (c.id === appState.activeId ? ' active' : '');
    const statusText = c.status === 'done' ? 'Wavetable prête' : c.status === 'error' ? 'Erreur' : 'Calcul en cours…';
    card.innerHTML = `
      <div class="c-name">${c.shortName.substring(0, 22)}</div>
      <div class="c-coords">${c.lat?.toFixed(4) ?? '—'}, ${c.lon?.toFixed(4) ?? '—'}</div>
      <div class="c-status ${c.status}">${statusText}</div>
      <button class="c-del" title="Supprimer"
        onclick="event.stopPropagation(); window.queueActions?.removeCommune(${idx})">✕</button>
    `;
    card.addEventListener('click', () => window.queueActions?.selectCommune(c.id));
    container.appendChild(card);
  });
}

// ── updateExportBtn ───────────────────────────────────────────

export function updateExportBtn() {
  const doneCount = appState.communes.filter(c => c.status === 'done').length;
  const total     = appState.communes.length;
  const allDone   = total > 0 && doneCount === total;
  document.getElementById('count-badge').textContent = doneCount;
  const exportBtn = document.getElementById('export-btn');
  if (exportBtn) {
    exportBtn.disabled  = !allDone;
    exportBtn.textContent = allDone ? '⬇ EXPORTER JSON' : total === 0 ? 'Ajouter des zones' : `En attente… (${doneCount}/${total})`;
  }
  document.getElementById('export-curves-btn').disabled = !allDone;
  refreshModBtn();
}

// ── Sérialisation ─────────────────────────────────────────────

function serializeWavetable(mesh) {
  if (!mesh) return null;
  return {
    name:          mesh.name,
    frames:        mesh.frames,
    cyclesPerFrame: mesh.cyclesPerFrame,
    rawCurves: mesh.rawCurves.map((c, i) => {
      const pts = i === 1 ? [...c].reverse() : c;
      // En mode cyclic, curve2 est N copies du même point — on n'exporte que le premier
      const final = (mesh.isCyclic && i === 1) ? [pts[0]] : pts;
      return (final ?? []).map(p => ({ lon: p.lon, lat: p.lat, height: (isFinite(p.height) ? p.height : 0) }));
    }),
    drapedCurves: (mesh.drapedCurves ?? [[], []]).map((c, i) => {
      const final = (mesh.isCyclic && i === 1) ? [c[0]] : c;
      return (final ?? []).map(p => ({ lon: p.lon, lat: p.lat, height: (isFinite(p.height) ? p.height : 0) }));
    }),
    cyclics:       mesh.cyclics,
    samplingLines: mesh.samplingLines.map(line => line.map(p => ({ lon: p.lon, lat: p.lat, height: (isFinite(p.height) ? p.height : 0) }))),
    wavetable:     { meta: mesh.wavetable.meta, data: Array.from(mesh.wavetable.data, v => (isFinite(v) ? v : 0)) },
  };
}

function downloadJSON(obj, filename) {
  const blob = new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' });
  const url  = URL.createObjectURL(blob);
  const a    = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const ts   = () => new Date().toISOString().replace(/:/g, '-').slice(0, 19);
const slug = name => name.replace(/[^a-z0-9]/gi, '_').replace(/_+/g, '_').slice(0, 40);

// ── Export terrain JSON ───────────────────────────────────────

async function doExportTerrain(ready) {
  const currentMode = appState.zoneMode ?? 'bbox';
  const meshes = await Promise.all(ready.map(async c => {
    if (currentMode === (c.computedZoneMode ?? 'bbox')) return c.mesh;
    showToast(`Recalcul ${c.shortName} en mode ${currentMode}…`);
    const rebuilt = await buildWavetableObject(c, appState.frames, appState.samples, showToast);
    c.computedZoneMode = currentMode; c.mesh = rebuilt;
    return rebuilt;
  }));
  const time = ts();
  downloadJSON(
    meshes.map(m => serializeWavetable(m)),
    ready.length === 1 ? `terrain-${slug(ready[0].shortName)}-${time}.json` : `terrain-wavetables-${time}.json`
  );
}

// ── Export courbes GeoJSON ────────────────────────────────────

const N_CURVE_EXPORT = 256;

function computeExportCurves(commune) {
  const mode = appState.zoneMode ?? 'bbox', params = appState.curveParams ?? {};

  if (mode === 'cyclic') {
    const mesh = commune.mesh;
    if (!mesh?.rawCurves) return null;

    // rawCurves[0] = contour exact tel que calculé et affiché (angleOffset inclus)
    // rawCurves[1] = point centre (frames fois le même point)
    // On n'utilise PAS drapedCurves ici — source différente (ring OSM sans angleOffset)
    const curve0 = mesh.rawCurves[0].map(p => ({ lon: p.lon, lat: p.lat }));
    const center = mesh.cyclicCenter
      ?? { lon: mesh.rawCurves[1][0].lon, lat: mesh.rawCurves[1][0].lat };

    return [curve0, [center]];
  }

  if (mode === 'bbox') {
    const bbox = computeOrientedBBox(commune.geojson, params.angleOffset ?? 0);
    if (!bbox) return null;
    const [c0, c1] = generateBBoxCurves(bbox, params, N_CURVE_EXPORT);
    return [c0, [...c1].reverse()];
  }
  const { rawCurves } = computeCurvesFromPolygon(commune.geojson, { ...params, nPoints: N_CURVE_EXPORT });
  return [rawCurves[0], [...rawCurves[1]].reverse()];
}

function doExportCurves(ready) {
  const time = new Date().toISOString().replace(/:/g, '-');
  ready.forEach(c => {
    const isCyclic = (appState.zoneMode ?? 'bbox') === 'cyclic';
    const curves = computeExportCurves(c);
    if (!curves) { showToast(`Pas de courbes pour ${c.shortName}`, true); return; }
    curves.forEach((curve, i) => {
      const raw = curve.map(p => [p.lon, p.lat]);

      // Déduplique les points strictement identiques consécutifs
      const deduped = raw.filter((pt, idx) =>
        idx === 0 ||
        Math.abs(pt[0] - raw[idx - 1][0]) > 1e-9 ||
        Math.abs(pt[1] - raw[idx - 1][1]) > 1e-9
      );

      let coords = deduped;
      let cyclic = false;

      if (isCyclic && i === 0) {
        // Courbe 1 cyclic = contour fermé (dernier point == premier)
        if (coords.length > 0 && (Math.abs(coords[0][0] - coords[coords.length-1][0]) > 1e-9 || Math.abs(coords[0][1] - coords[coords.length-1][1]) > 1e-9)) {
          coords = [...coords, coords[0]];
        }
        cyclic = true;
      }

      downloadJSON({
        type: 'FeatureCollection',
        features: [{ type: 'Feature',
          properties: { name: `Curve ${i + 1}`, curveIndex: i, cyclic },
          geometry: { type: 'LineString', coordinates: coords },
        }],
      }, `curve-${i + 1}-${time}.geojson`);
    });
  });
}

// ── Légende modulation dynamique ─────────────────────────────

const ENGINE_LABELS = {
  osm:        { dot: '#44cc66', label: 'OSM végétation / urbain' },
  terrain:    { dot: '#ff8833', label: 'Terrain (slope/aspect/rough)' },
  weather:    { dot: '#66aaee', label: 'Météo Open-Meteo' },
  ndvi:       { dot: '#88dd44', label: 'NDVI satellite' },
  population: { dot: '#ffaa55', label: 'Population Overpass' },
  elevation:  { dot: '#55ccdd', label: 'Profil altimétrique' },
};

function _updateModLegend(engine, opts) {
  const el   = document.getElementById('legend-mod-layer');
  const dot  = document.getElementById('legend-mod-dot');
  const lbl  = document.getElementById('legend-mod-label');
  if (!el || !dot || !lbl) return;
  const cfg = ENGINE_LABELS[engine] ?? { dot: '#aaaaaa', label: engine };
  dot.style.background = cfg.dot;
  // Sous-variante
  const sub = engine === 'osm'       ? opts.osmSrc
            : engine === 'terrain'   ? opts.terrainVar
            : engine === 'weather'   ? opts.weatherVar
            : engine === 'elevation' ? opts.elevVar
            : null;
  lbl.textContent = sub ? `${cfg.label} · ${sub}` : cfg.label;
  el.style.display = '';
}

// ── Preview OSM ───────────────────────────────────────────────

async function doPreviewOSM(osmSrc) {
  const active = appState.communes.find(c => c.id === appState.activeId && c.status === 'done' && c.mesh);
  if (!active) { showToast('Sélectionne une zone avec wavetable prête', true); return; }
  setOSMBusy(true);
  document.getElementById('export-modulation-btn').textContent = '⏳ OSM…';
  document.querySelectorAll('.mod-sub-btn').forEach(b => b.disabled = true);
  try {
    const geojson = await previewOSMData(active.mesh.samplingLines, osmSrc, msg => showToast(msg));
    renderOSMOverlay(geojson);
    const vegN = geojson.features.filter(f => f.properties.kind === 'vegetation').length;
    const urbN = geojson.features.filter(f => f.properties.kind === 'urban').length;
    showToast(`OSM : ${vegN} veg · ${urbN} urb ✓`);
  } catch (err) {
    showToast(`Erreur OSM : ${err.message}`, true);
  } finally {
    document.querySelectorAll('.mod-sub-btn').forEach(b => b.disabled = false);
    setOSMBusy(false);
  }
}

// ── Export modulation ─────────────────────────────────────────

async function doExportModulation(ready) {
  const opts = buildModOptions();
  setOSMBusy(true);
  document.getElementById('export-modulation-btn').textContent = '⏳ …';
  let successCount = 0;
  for (const entry of ready) {
    if (!entry.mesh?.samplingLines) { showToast(`Pas de samplingLines pour ${entry.shortName}`, true); continue; }
    try {
      showToast(`Modulation ${entry.shortName} [${opts.engine}]…`);
      const { text, filename, osmGeoJSON, popNodes, frameValues } =
        await generateModulation(entry.mesh, opts, msg => showToast(msg));

      // ── Overlay carte selon le moteur ──────────────────────
      clearAllModulationOverlays();

      if (osmGeoJSON)    renderOSMOverlay(osmGeoJSON);
      if (popNodes)      renderPopulationOverlay(popNodes);
      // Heatmap sur les sampling lines pour tous les moteurs
      if (frameValues?.length && entry.mesh.samplingLines?.length) {
        renderModulationHeatmap(entry.mesh.samplingLines, frameValues);
        _updateModLegend(opts.engine, opts);
      }

      downloadModulationFile(text, filename);
      successCount++;
    } catch (err) {
      showToast(`Erreur (${entry.shortName}) : ${err.message}`, true);
    }
  }
  if (successCount > 0) showToast(`${successCount} fichier(s) exporté(s) ✓`);
  setOSMBusy(false);
}

// ── initExport ────────────────────────────────────────────────

export function initExport() {
  document.getElementById('export-btn')?.addEventListener('click', async () => {
    const ready = appState.communes.filter(c => c.status === 'done' && c.mesh);
    if (!ready.length) { showToast('Aucune wavetable prête', true); return; }
    try { await doExportTerrain(ready); showToast(`${ready.length} wavetable(s) exportée(s) ✓`); }
    catch (e) { showToast('Erreur export: ' + e.message, true); }
    finally { updateExportBtn(); }
  });

  document.getElementById('export-curves-btn')?.addEventListener('click', () => {
    const ready = appState.communes.filter(c => c.status === 'done' && c.mesh);
    if (!ready.length) { showToast('Aucune wavetable prête', true); return; }
    try { doExportCurves(ready); showToast('Courbes exportées ✓'); }
    catch (e) { showToast('Erreur courbes: ' + e.message, true); }
  });

  document.getElementById('export-modulation-btn')?.addEventListener('click', async () => {
    if (_osmBusy) return;
    const ready = appState.communes.filter(c => c.status === 'done' && c.mesh);
    if (!ready.length) { showToast('Aucune wavetable prête', true); return; }
    await doExportModulation(ready);
  });

  document.querySelectorAll('.mod-engine-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (_osmBusy) return;
      appState.modulationEngine = btn.dataset.engine;
      document.querySelectorAll('.mod-engine-btn').forEach(b => b.classList.toggle('active', b === btn));
      syncModSubPanel(appState.modulationEngine);
      // Preview OSM uniquement si le moteur est OSM
      if (appState.modulationEngine === 'osm') doPreviewOSM(appState.modulationOsmSrc);
      else clearAllModulationOverlays();
    });
  });

  document.querySelectorAll('.mod-elev-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.modulationElev = btn.dataset.elev;
      document.querySelectorAll('.mod-elev-btn').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('.mod-osm-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      if (_osmBusy) return;
      appState.modulationOsmSrc = btn.dataset.osm;
      document.querySelectorAll('.mod-osm-btn').forEach(b => b.classList.toggle('active', b === btn));
      doPreviewOSM(appState.modulationOsmSrc);
    });
  });

  document.querySelectorAll('.mod-weather-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.modulationWeather = btn.dataset.weather;
      document.querySelectorAll('.mod-weather-btn').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('.mod-terrain-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.modulationTerrain = btn.dataset.terrain;
      document.querySelectorAll('.mod-terrain-btn').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('.mod-aggr-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.modulationAggregation = btn.dataset.aggr;
      document.querySelectorAll('.mod-aggr-btn').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  document.querySelectorAll('.mod-repeat-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.modulationRepeat = Number(btn.dataset.repeat);
      document.querySelectorAll('.mod-repeat-btn').forEach(b => b.classList.toggle('active', b === btn));
    });
  });

  document.getElementById('reset-btn')?.addEventListener('click', () => {
    if (!appState.communes.length || !confirm('Remettre à zéro ?')) return;
    appState.communes.forEach(c => { c._cancelled = true; });
    appState.communes.length = 0;
    appState.activeId = null;
    clearMapSources(); clearInfoPanel(); renderQueue(); updateExportBtn();
    showToast('Zones effacées ✓');
  });
}

export function syncModSubPanel(engine) {
  ['osm','weather','terrain','ndvi','population','elevation'].forEach(e => {
    const panel = document.getElementById(`mod-sub-${e}`);
    if (panel) panel.style.display = e === engine ? '' : 'none';
  });
}

window.queueActions = {
  selectCommune: id => { const c = appState.communes.find(x => x.id === id); if (c) showMap(c); },
  removeCommune: idx => {
    const entry = appState.communes[idx];
    if (!entry) return;
    entry._cancelled = true;
    const wasActive = entry.id === appState.activeId;
    appState.communes.splice(idx, 1);
    if (wasActive) {
      const next = appState.communes[idx] ?? appState.communes[idx - 1] ?? null;
      if (next) showMap(next);
      else { appState.activeId = null; clearMapSources(); clearInfoPanel(); }
    }
    renderQueue(); updateExportBtn();
  },
};
