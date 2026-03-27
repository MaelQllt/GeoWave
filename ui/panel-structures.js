// ============================================================
// PANEL-STRUCTURES — Prominence Method v6
// ============================================================
import { map }        from './map.js';
import { showToast }  from './toast.js';
import { addCommune } from './queue.js';
import { loadElevationGrid, extractMountainPolygon, buildWatershedEntry as buildMountainEntry, buildWaterMask }
  from '../core/mountain-geometry.js';

let active              = false;
let clickHandler        = null;
let _gridData           = null;
let _waterMask          = null;
let _sliderThrottle     = null;
let _peakMarker         = null;
let _baseMarker         = null;
let _peakOverride       = null;
let _baseAltOverride    = null;
let _markerMode         = null;
let _markerClickHandler = null;

// ── Loading ──────────────────────────────────────────────────

const showLoading = msg => {
  document.getElementById('loading-msg').textContent = msg;
  document.getElementById('loading-banner').style.display = 'flex';
};
const hideLoading = () => { document.getElementById('loading-banner').style.display = 'none'; };

// ── Init ─────────────────────────────────────────────────────

export function initStructures() {
  document.getElementById('struct-toggle').addEventListener('click',
    () => active ? deactivate() : activate()
  );
}

// ── Activation ───────────────────────────────────────────────

function activate() {
  active = true;
  document.getElementById('struct-toggle').classList.add('active');
  document.getElementById('struct-toggle').textContent = '✕ ANNULER';
  map.getCanvas().style.cursor = 'crosshair';

  clickHandler = async e => {
    const { lng, lat } = e.lngLat;
    map.off('click', clickHandler);
    clickHandler = null;
    map.getCanvas().style.cursor = '';
    await loadGrid(lng, lat);
  };
  map.on('click', clickHandler);
}

function deactivate() {
  active = false;
  document.getElementById('struct-toggle').classList.remove('active');
  document.getElementById('struct-toggle').textContent = '+ STRUCTURE';
  map.getCanvas().style.cursor = '';
  if (clickHandler) { map.off('click', clickHandler); clickHandler = null; }
  cancelMarkerMode();
  removeMarkers();
  clearStructPreview();
  hideSliderUI();
  hideLoading();
  _gridData = null; _peakOverride = null; _baseAltOverride = null; _waterMask = null;
}

// ── Markers ──────────────────────────────────────────────────

function makeMarkerEl(color, label) {
  const el = document.createElement('div');
  el.style.cssText = `width:22px;height:22px;border-radius:50%;background:${color};border:2.5px solid #fff;box-shadow:0 0 6px rgba(0,0,0,.6);display:flex;align-items:center;justify-content:center;font:700 9px/1 'IBM Plex Mono',monospace;color:#000;cursor:pointer;user-select:none;`;
  el.textContent = label;
  return el;
}

function removeMarkers() {
  _peakMarker?.remove(); _peakMarker = null;
  _baseMarker?.remove(); _baseMarker = null;
}

function _nearestH(lon, lat) {
  if (!_gridData) return 0;
  return _gridData.grid.reduce((best, pt) => {
    const d = Math.hypot(pt.lon - lon, pt.lat - lat);
    return d < best.d ? { d, h: pt.h } : best;
  }, { d: Infinity, h: 0 }).h;
}

function placePeakMarker(lon, lat) {
  _peakMarker?.remove();
  _peakMarker = new maplibregl.Marker({ element: makeMarkerEl('#ffdd00', '▲'), draggable: true })
    .setLngLat([lon, lat]).addTo(map);
  _peakOverride = { lon, lat };
  _updatePeakLabel();
  _peakMarker.on('dragend', () => {
    const { lng, lat } = _peakMarker.getLngLat();
    _peakOverride = { lon: lng, lat }; _updatePeakLabel(); refreshPreview();
  });
}

function _updatePeakLabel() {
  const btn = document.getElementById('struct-peak-btn');
  if (btn && _peakOverride) btn.textContent = `▲ SOMMET (${_nearestH(_peakOverride.lon, _peakOverride.lat).toFixed(0)}m)`;
}

function placeBaseMarker(lon, lat) {
  _baseMarker?.remove();
  _baseMarker = new maplibregl.Marker({ element: makeMarkerEl('#00ccff', '◉'), draggable: true })
    .setLngLat([lon, lat]).addTo(map);
  _updateBaseAlt(lon, lat);
  _baseMarker.on('dragend', () => {
    const { lng, lat } = _baseMarker.getLngLat();
    _updateBaseAlt(lng, lat); refreshPreview();
  });
}

function _updateBaseAlt(lon, lat) {
  _baseAltOverride = _nearestH(lon, lat);
  const btn = document.getElementById('struct-base-btn');
  if (btn) btn.textContent = `◉ BASE (${_baseAltOverride.toFixed(0)}m)`;
}

function startMarkerMode(type) {
  if (_markerMode === type) { cancelMarkerMode(); return; }
  cancelMarkerMode();
  _markerMode = type;
  map.getCanvas().style.cursor = 'crosshair';
  document.getElementById('struct-peak-btn')?.classList.toggle('active', type === 'peak');
  document.getElementById('struct-base-btn')?.classList.toggle('active', type === 'base');
  const handler = e => {
    map.off('click', handler); _markerClickHandler = null;
    map.getCanvas().style.cursor = '';
    const { lng, lat } = e.lngLat;
    if (_markerMode === 'peak') placePeakMarker(lng, lat);
    if (_markerMode === 'base') placeBaseMarker(lng, lat);
    _markerMode = null;
    document.getElementById('struct-peak-btn')?.classList.remove('active');
    document.getElementById('struct-base-btn')?.classList.remove('active');
    refreshPreview();
  };
  _markerClickHandler = handler;
  map.on('click', handler);
}

function cancelMarkerMode() {
  if (_markerClickHandler) { map.off('click', _markerClickHandler); _markerClickHandler = null; }
  _markerMode = null;
  map.getCanvas().style.cursor = '';
  document.getElementById('struct-peak-btn')?.classList.remove('active');
  document.getElementById('struct-base-btn')?.classList.remove('active');
}


// ── Overpass mountain utilities ──────────────────────────────

const OVERPASS_URL = 'https://overpass-api.de/api/interpreter';
const OVERPASS_TIMEOUT = 12_000;

/**
 * Cherche le peak OSM le plus proche dans un rayon (en degrés).
 * Retourne { name, lon, lat, ele } ou null.
 */
async function findNearestPeakOSM(lon, lat, radiusDeg = 0.08) {
  const [s, n, w, e] = [lat - radiusDeg, lat + radiusDeg, lon - radiusDeg, lon + radiusDeg];
  const query = `[out:json][timeout:10];
node["natural"="peak"](${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)});
out body 20;`;
  const ctrl = new AbortController();
  const tid  = setTimeout(() => ctrl.abort(), OVERPASS_TIMEOUT);
  try {
    const res = await fetch(OVERPASS_URL, {
      method: 'POST', body: query,
      headers: { 'Content-Type': 'text/plain' },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const peaks = data.elements ?? [];
    if (!peaks.length) return null;
    // Peak le plus proche du clic
    let best = null, bestD = Infinity;
    for (const p of peaks) {
      const d = (p.lon - lon) ** 2 + (p.lat - lat) ** 2;
      if (d < bestD) { bestD = d; best = p; }
    }
    const ele = parseFloat(best.tags?.ele ?? '0') || null;
    return { name: best.tags?.name ?? null, lon: best.lon, lat: best.lat, ele };
  } catch { return null; }
  finally { clearTimeout(tid); }
}

/**
 * Cherche les cols/selles dans la bbox de la grille.
 * Retourne l'altitude du col le plus bas autour du peak (proxy de proéminence).
 */
async function findLowestSaddleOSM(gridData) {
  const { clickLon, clickLat, RADIUS } = gridData;
  const r = RADIUS * 1.2;
  const [s, n, w, e] = [clickLat - r, clickLat + r, clickLon - r, clickLon + r];
  const query = `[out:json][timeout:10];
node["natural"="saddle"](${s.toFixed(5)},${w.toFixed(5)},${n.toFixed(5)},${e.toFixed(5)});
out body;`;
  const ctrl = new AbortController();
  const tid  = setTimeout(() => ctrl.abort(), OVERPASS_TIMEOUT);
  try {
    const res = await fetch(OVERPASS_URL, {
      method: 'POST', body: query,
      headers: { 'Content-Type': 'text/plain' },
      signal: ctrl.signal,
    });
    if (!res.ok) return null;
    const data = await res.json();
    const saddles = (data.elements ?? [])
      .map(s => parseFloat(s.tags?.ele ?? '0'))
      .filter(e => e > 0);
    return saddles.length ? Math.min(...saddles) : null;
  } catch { return null; }
  finally { clearTimeout(tid); }
}

// ── 1. Charge la grille ──────────────────────────────────────

async function loadGrid(lon, lat) {
  showLoading('Grille altimétrique…');
  try {
    _gridData = await loadElevationGrid(lon, lat, msg => {
      document.getElementById('loading-msg').textContent = msg;
    });
    _waterMask = buildWaterMask(_gridData);

    // ── Auto-snap : chercher le peak OSM le plus proche ───────
    showLoading('Recherche sommet OSM…');
    let _suggestedColDepth = null;

    const peak = await findNearestPeakOSM(lon, lat, 0.10).catch(() => null);
    if (peak) {
      placePeakMarker(peak.lon, peak.lat);
      const eleStr = peak.ele ? ` ${Math.round(peak.ele)}m` : '';
      const nameStr = peak.name ? `${peak.name}${eleStr}` : `Sommet${eleStr}`;
      showToast(`▲ ${nameStr} — peak OSM trouvé`);

      // ── Cols/selles : calculer la proéminence ────────────────
      const saddleEle = await findLowestSaddleOSM(_gridData).catch(() => null);
      if (saddleEle && peak.ele) {
        const prominence = Math.round(peak.ele - saddleEle);
        if (prominence > 10) {
          _suggestedColDepth = Math.min(150, Math.max(5, Math.round(prominence * 0.25)));
          showToast(`Col à ${Math.round(saddleEle)}m → proéminence ${prominence}m → col ${_suggestedColDepth}m`);
        }
      }
    } else {
      showToast('Aucun peak OSM nearby — marker manuel disponible');
    }

    hideLoading();
    showSliderUI(_suggestedColDepth);
    refreshPreview();
    map.flyTo({ center: [lon, lat], zoom: 10, pitch: 45, duration: 800 });
  } catch (e) {
    hideLoading();
    showToast('Erreur : ' + e.message, true);
    deactivate();
  }
}

// ── 2. UI sliders ────────────────────────────────────────────

function showSliderUI(suggestedColDepth = null) {
  document.getElementById('struct-slider-panel')?.remove();
  const div = document.createElement('div');
  div.id = 'struct-slider-panel';
  div.innerHTML = `
    <div class="struct-markers-row">
      <button id="struct-peak-btn" class="struct-marker-btn peak">▲ SOMMET</button>
      <button id="struct-base-btn" class="struct-marker-btn base">◉ BASE</button>
      <button id="struct-clear-markers-btn" class="struct-marker-btn clear">✕ EFFACER</button>
    </div>
    <div class="struct-markers-hint">Optionnel — clic pour placer, glisser pour déplacer</div>

    <div class="struct-slider-label" style="margin-top:8px">PROFONDEUR COL (m)</div>
    <div class="struct-slider-row">
      <span class="struct-slider-min">5</span>
      <input type="range" id="struct-col-slider" min="5" max="150" step="5" value="20"/>
      <span class="struct-slider-max">150</span>
    </div>
    <div class="struct-slider-val"><span id="struct-col-val">20m</span></div>
    <div class="struct-slider-hint">★ Curseur principal — ↓ = isole chaque sommet, ↑ = massifs larges</div>

    <div class="struct-slider-label" style="margin-top:6px">REMONTÉE MAX (m)</div>
    <div class="struct-slider-row">
      <span class="struct-slider-min">10</span>
      <input type="range" id="struct-reascend-slider" min="10" max="200" step="10" value="50"/>
      <span class="struct-slider-max">200</span>
    </div>
    <div class="struct-slider-val"><span id="struct-reascend-val">50m</span></div>
    <div class="struct-slider-hint">Anti-tentacule local — garder à 40-60m en général</div>

    <div class="struct-slider-label" style="margin-top:6px">PENTE MIN (°)</div>
    <div class="struct-slider-row">
      <span class="struct-slider-min">0</span>
      <input type="range" id="struct-slope-slider" min="0" max="15" step="1" value="0"/>
      <span class="struct-slider-max">15</span>
    </div>
    <div class="struct-slider-val"><span id="struct-slope-val">0° (off)</span></div>
    <div class="struct-slider-hint">0 = désactivé | 3-5° coupe les replats plats autour de la base</div>

    <div class="struct-slider-label" style="margin-top:6px">ALTITUDE BASE (m)</div>
    <div class="struct-slider-row">
      <span class="struct-slider-min" id="struct-alt-min-label">0</span>
      <input type="range" id="struct-alt-slider" min="0" max="500" step="1" value="0"/>
      <span class="struct-slider-max" id="struct-alt-max-label">500</span>
    </div>
    <div class="struct-slider-val"><span id="struct-alt-val">AUTO</span></div>
    <div class="struct-slider-hint" id="struct-alt-hint">0 = AUTO | ↑ = coupe les zones basses / la mer</div>

    <div class="struct-slider-label" style="margin-top:6px">RAYON MAX (%)</div>
    <div class="struct-slider-row">
      <span class="struct-slider-min">20</span>
      <input type="range" id="struct-dist-slider" min="20" max="100" step="5" value="75"/>
      <span class="struct-slider-max">100</span>
    </div>
    <div class="struct-slider-val"><span id="struct-dist-val">75%</span></div>
    <div class="struct-slider-hint">↓ = limite géographique depuis le clic</div>

    <div class="struct-slider-actions">
      <button id="struct-confirm-btn">✓ CONFIRMER</button>
      <button id="struct-cancel-btn">✕</button>
    </div>
  `;
  document.getElementById('struct-toggle').closest('.panel-section').appendChild(div);

  // Configurer le slider alt avec la plage réelle de la grille
  const altSlider = document.getElementById('struct-alt-slider');
  const altMinLabel = document.getElementById('struct-alt-min-label');
  const altMaxLabel = document.getElementById('struct-alt-max-label');
  const altHint = document.getElementById('struct-alt-hint');
  if (_gridData && altSlider) {
    const minH = Math.floor(_gridData.minH);
    const maxH = Math.ceil(_gridData.maxH);
    const islandCtx = minH < 5;
    altSlider.min = Math.max(0, minH);
    altSlider.max = Math.round(maxH * 0.6); // max = 60% du sommet
    altSlider.step = Math.max(1, Math.round((maxH - minH) / 100));
    altSlider.value = 0; // 0 = AUTO
    if (altMinLabel) altMinLabel.textContent = Math.max(0, minH) + 'm';
    if (altMaxLabel) altMaxLabel.textContent = Math.round(maxH * 0.6) + 'm';
    if (altHint) altHint.textContent = islandCtx
      ? `Île détectée (min ${minH}m) — ↑ pour couper la mer`
      : `0 = AUTO (min ${minH}m, max ${maxH}m) | ↑ = coupe les zones basses`;
  }

  // Pré-remplir colDepth depuis la proéminence calculée Overpass
  if (suggestedColDepth !== null) {
    const colSlider = document.getElementById('struct-col-slider');
    if (colSlider) {
      colSlider.value = suggestedColDepth;
      document.getElementById('struct-col-val').textContent = suggestedColDepth + 'm';
    }
  }

  const onInput = () => {
    const sv = +document.getElementById('struct-slope-slider').value;
    const altV = +document.getElementById('struct-alt-slider').value;
    document.getElementById('struct-col-val').textContent      = document.getElementById('struct-col-slider').value      + 'm';
    document.getElementById('struct-reascend-val').textContent = document.getElementById('struct-reascend-slider').value + 'm';
    document.getElementById('struct-slope-val').textContent    = sv === 0 ? '0° (off)' : sv + '°';
    document.getElementById('struct-alt-val').textContent      = altV === 0 ? 'AUTO' : altV + 'm';
    document.getElementById('struct-dist-val').textContent     = document.getElementById('struct-dist-slider').value     + '%';
    clearTimeout(_sliderThrottle);
    _sliderThrottle = setTimeout(refreshPreview, 150);
  };
  ['struct-col-slider','struct-reascend-slider','struct-slope-slider','struct-alt-slider','struct-dist-slider']
    .forEach(id => document.getElementById(id).addEventListener('input', onInput));

  document.getElementById('struct-peak-btn').addEventListener('click', () => startMarkerMode('peak'));
  document.getElementById('struct-base-btn').addEventListener('click', () => startMarkerMode('base'));
  document.getElementById('struct-clear-markers-btn').addEventListener('click', () => {
    removeMarkers();
    _peakOverride = null; _baseAltOverride = null;
    document.getElementById('struct-peak-btn').textContent = '▲ SOMMET';
    document.getElementById('struct-base-btn').textContent = '◉ BASE';
    refreshPreview();
  });
  document.getElementById('struct-confirm-btn').addEventListener('click', confirmContour);
  document.getElementById('struct-cancel-btn').addEventListener('click', () => {
    hideSliderUI(); clearStructPreview(); deactivate();
  });
}

function hideSliderUI() { document.getElementById('struct-slider-panel')?.remove(); }

function readSliders() {
  const altV = +(document.getElementById('struct-alt-slider')?.value ?? 0);
  return {
    colDepth:          +(document.getElementById('struct-col-slider')?.value      ?? 20),
    reascendThreshold: +(document.getElementById('struct-reascend-slider')?.value ?? 50),
    slopeMinDeg:       +(document.getElementById('struct-slope-slider')?.value    ?? 0),
    altMinFactor:      0.05, // utilisé seulement si baseAltOverride est null
    baseAltOverride:   altV > 0 ? altV : null, // 0 = AUTO
    maxDistFrac:       +(document.getElementById('struct-dist-slider')?.value     ?? 75) / 100,
  };
}

// ── 3. Preview temps réel ────────────────────────────────────

function refreshPreview() {
  if (!_gridData) return;
  const geojson = extractMountainPolygon(_gridData, {
    ...readSliders(), peakOverride: _peakOverride, baseAltOverride: _baseAltOverride,
    waterMask: _waterMask,
  });
  if (!map.getSource('struct-preview')) return;
  if (!geojson) { clearStructPreview(); return; }
  map.getSource('struct-preview').setData({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', geometry: geojson, properties: {} }],
  });
}

function clearStructPreview() {
  map.getSource('struct-preview')?.setData({ type: 'FeatureCollection', features: [] });
}

// ── 4. Confirmation ──────────────────────────────────────────

async function confirmContour() {
  if (!_gridData) return;
  const geojson = extractMountainPolygon(_gridData, {
    ...readSliders(), peakOverride: _peakOverride, baseAltOverride: _baseAltOverride,
    waterMask: _waterMask,
  });
  if (!geojson) { showToast('Aucun contour valide — ajuste les sliders', true); return; }

  // Coordonnées et altitude du sommet effectif
  const peakLon = _peakOverride?.lon ?? _gridData.clickLon;
  const peakLat = _peakOverride?.lat ?? _gridData.clickLat;
  const peakH   = _nearestH(peakLon, peakLat) || _gridData.maxH || null;

  const entry = await buildMountainEntry(geojson, _gridData.clickLon, _gridData.clickLat, { peakH, peakLon, peakLat });
  // Stocke le sommet comme point de convergence pour le mode cyclic
  entry.cyclicCenter = { lon: peakLon, lat: peakLat };
  removeMarkers();
  _peakOverride = null; _baseAltOverride = null;
  hideSliderUI(); hideLoading(); _gridData = null;
  showToast(`${entry.shortName} — wavetable en cours…`);
  addCommune(entry);
}
