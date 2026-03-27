// ============================================================
// PARAMS — sliders, zone toggle, mesh toggle (v5.5)
// ============================================================
import { appState } from '../core/state.js';
import { renderMeshOnMap, renderCurvesPreview, renderBBoxPerimeter } from './map.js';
import { computeCurvesFromPolygon, generateMesh } from '../core/geo.js';

// ── Inline edit ──────────────────────────────────────────────

function makeInlineEdit(valEl, currentVal, min, max, step, applyValue) {
  const input = document.createElement('input');
  input.type = 'number'; input.value = currentVal; input.min = min; input.max = max; input.step = step;
  input.style.cssText = 'width:52px;background:#2a2520;color:#e8e0d0;border:1px solid #888;font:inherit;text-align:right;padding:1px 3px;';
  valEl.replaceWith(input);
  input.focus(); input.select();
  const commit = () => { applyValue(+input.value); input.replaceWith(valEl); };
  input.addEventListener('blur', commit);
  input.addEventListener('keydown', e => {
    if (e.key === 'Enter') { e.preventDefault(); commit(); }
    if (e.key === 'Escape') input.replaceWith(valEl);
  });
}

// ── Param helpers ────────────────────────────────────────────

function setupCurveParam(sliderId, valId, key, min, max, step, suffix = '') {
  const slider = document.getElementById(sliderId);
  const valEl  = document.getElementById(valId);
  if (!slider || !valEl) return;
  const applyValue = v => {
    v = Math.max(min, Math.min(max, Math.round(v / step) * step));
    if (isNaN(v)) return;
    appState.curveParams[key] = v;
    slider.value = v;
    valEl.textContent = v + suffix;
    refreshCurvesPreview();
  };
  slider.oninput = () => applyValue(+slider.value);
  valEl.title = 'Double-clic pour éditer';
  valEl.style.cursor = 'pointer';
  valEl.addEventListener('dblclick', () => makeInlineEdit(valEl, appState.curveParams[key], min, max, step, applyValue));
}

function setupSimpleParam(sliderId, valId, stateKey, min, max, step, suffix = '') {
  const slider = document.getElementById(sliderId);
  const valEl  = document.getElementById(valId);
  if (!slider || !valEl) return;
  const applyValue = v => {
    v = Math.max(min, Math.min(max, Math.round(v / step) * step));
    if (isNaN(v)) return;
    appState[stateKey] = v;
    slider.value = v; valEl.textContent = v + suffix;
  };
  slider.oninput = () => applyValue(+slider.value);
  valEl.title = 'Double-clic pour éditer';
  valEl.style.cursor = 'pointer';
  valEl.addEventListener('dblclick', () => makeInlineEdit(valEl, appState[stateKey], min, max, step, applyValue));
}

// ── refreshCurvesPreview ─────────────────────────────────────

export function refreshCurvesPreview() {
  const active = appState.communes.find(c => c.id === appState.activeId);
  if (!active?.geojson) return;

  try {
    if (appState.zoneMode === 'cyclic') {
      renderBBoxPerimeter(null);
      const cyclicParams = {
        ...appState.curveParams,
        ...(active.cyclicCenter ? { cyclicCenter: active.cyclicCenter } : {}),
      };
      const meshGeo = generateMesh(active.geojson, appState.frames, appState.samples, cyclicParams, 'cyclic');
      // Courbe 1 = contour fermé (jaune), courbe 2 = point centre (cyan)
      renderCurvesPreview(meshGeo.rawCurves, appState.curveParams, active.geojson, false, null, true);
      const previewWt = { samplingLines: meshGeo.samplingLines };
      Object.defineProperty(previewWt, '_samplingLinesFull', { value: null,               enumerable: false });
      Object.defineProperty(previewWt, '_polyData',          { value: meshGeo.polyData,   enumerable: false });
      Object.defineProperty(previewWt, 'isBBox',             { value: false,              enumerable: false });
      Object.defineProperty(previewWt, 'isCyclic',           { value: true,               enumerable: false });
      renderMeshOnMap(previewWt);

    } else if (appState.zoneMode === 'bbox') {
      const meshGeo = generateMesh(
        active.geojson, appState.frames, appState.samples, appState.curveParams, 'bbox'
      );

      // Contour pointillé de la BBOX complète (aide visuelle)
      renderBBoxPerimeter(meshGeo.bbox);

      // Courbes + handles sur le périmètre de la BBOX
      renderCurvesPreview(meshGeo.rawCurves, appState.curveParams, active.geojson, true, meshGeo.bbox);

      const previewWt = { samplingLines: meshGeo.samplingLines };
      Object.defineProperty(previewWt, '_samplingLinesFull', { value: null, enumerable: false });
      Object.defineProperty(previewWt, '_polyData', { value: meshGeo.polyData, enumerable: false });
      Object.defineProperty(previewWt, 'isBBox', { value: true, enumerable: false });
      renderMeshOnMap(previewWt);

    } else {
      // FORME — pas de bbox perimeter
      renderBBoxPerimeter(null);

      const { rawCurves } = computeCurvesFromPolygon(active.geojson, {
        ...appState.curveParams, nPoints: 128,
      });
      renderCurvesPreview(rawCurves, appState.curveParams, active.geojson, false);

      const meshGeo = generateMesh(
        active.geojson, appState.frames, appState.samples, appState.curveParams, 'forme'
      );
      const previewWt = { samplingLines: meshGeo.samplingLines };
      Object.defineProperty(previewWt, '_samplingLinesFull', { value: null, enumerable: false });
      Object.defineProperty(previewWt, '_polyData', { value: meshGeo.polyData, enumerable: false });
      Object.defineProperty(previewWt, 'isBBox', { value: false, enumerable: false });
      renderMeshOnMap(previewWt);
    }
  } catch(e) { console.warn('curves preview:', e.message); }
}

// ── setupParams ──────────────────────────────────────────────

export function setupParams() {
  setupSimpleParam('frames-slider',  'frames-val',  'frames',  8,   256, 8,  '');
  setupSimpleParam('samples-slider', 'samples-val', 'samples', 32,  512, 32, '');
  setupCurveParam('c1start-slider', 'c1start-val', 'c1Start', 0, 100, 1, '%');
  setupCurveParam('c1end-slider',   'c1end-val',   'c1End',   0, 100, 1, '%');
  setupCurveParam('c2start-slider', 'c2start-val', 'c2Start', 0, 100, 1, '%');
  setupCurveParam('c2end-slider',   'c2end-val',   'c2End',   0, 100, 1, '%');
  setupCurveParam('angle-slider',   'angle-val',   'angleOffset', 0, 100, 1, '%');

  document.getElementById('mesh-toggle-btn')?.addEventListener('click', function() {
    appState.showMesh = !appState.showMesh;
    this.classList.toggle('active', appState.showMesh);
    this.textContent = appState.showMesh ? 'MESH ON' : 'MESH OFF';
    refreshCurvesPreview();
  });

  document.querySelectorAll('#zone-toggle .zone-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      appState.zoneMode = btn.dataset.mode;
      document.querySelectorAll('#zone-toggle .zone-btn').forEach(b => b.classList.toggle('active', b === btn));
      refreshCurvesPreview();
    });
  });
}