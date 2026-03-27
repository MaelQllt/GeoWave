// ============================================================
// MAP — MapLibre + layer order (v5.5)
// ============================================================
import { appState } from '../core/state.js';
import {
  pointInPolygonWithHoles,
  computeHandlePositions,
  computeBBoxHandles,
} from '../core/geo.js';

export let map;

export function initMap() {
  map = new maplibregl.Map({
    container: 'map',
    style: {
      version: 8,
      sources: {
        google: {
          type: 'raster',
          tiles: ['https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'],
          tileSize: 256, maxzoom: 20, attribution: '© Google',
        },
        'aws-terrain': {
          type: 'raster-dem',
          tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
          tileSize: 256, maxzoom: 15, encoding: 'terrarium',
          attribution: 'Terrain tiles by Mapzen, hosted by AWS',
        },
      },
      layers: [{
        id: 'google-tiles', type: 'raster', source: 'google',
        paint: {
          'raster-saturation': -0.15, 'raster-brightness-min': 0,
          'raster-brightness-max': 0.9, 'raster-contrast': 0.05,
        },
      }],
      sky: {
        'sky-color': '#0a0e1a', 'sky-horizon-blend': 0.5,
        'horizon-color': '#1a2035', 'horizon-fog-blend': 0.4,
        'fog-color': '#0a0e1a', 'fog-ground-blend': 0.8,
      },
    },
    center: [7.3368, 44.6785],
    zoom: 11, pitch: 45, bearing: -15,
    maxZoom: 18,
  });

  map.on('load', () => {
    console.log('[Map] Initialisée');
    map.setTerrain({ source: 'aws-terrain', exaggeration: 1.8 });

    map.addSource('hillshade-src', {
      type: 'raster-dem',
      tiles: ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'],
      tileSize: 256, maxzoom: 15, encoding: 'terrarium',
    });
    map.addLayer({
      id: 'hillshade', type: 'hillshade', source: 'hillshade-src',
      paint: {
        'hillshade-exaggeration': 0.4, 'hillshade-shadow-color': '#000000',
        'hillshade-highlight-color': '#ffffff', 'hillshade-accent-color': '#000000',
        'hillshade-illumination-direction': 315,
      },
    });

    const addSource = id =>
      map.addSource(id, { type: 'geojson', data: { type: 'FeatureCollection', features: [] } });

    // ── Ordre des couches (fond → avant) ─────────────────────
    // 1. Mesh
    addSource('mesh-lines');
    map.addLayer({ id: 'mesh-layer', type: 'line', source: 'mesh-lines',
      paint: { 'line-color': ['get', 'color'], 'line-width': ['get', 'width'], 'line-opacity': 0.9 } });

    // 2. Polygone commune
    addSource('commune-poly');
    map.addLayer({ id: 'commune-poly-fill', type: 'fill', source: 'commune-poly',
      paint: { 'fill-color': '#5db87a', 'fill-opacity': 0.12 } });
    map.addLayer({ id: 'commune-poly-line', type: 'line', source: 'commune-poly',
      paint: { 'line-color': '#5db87a', 'line-width': 2, 'line-opacity': 1 } });

    // 3. Structure (rose) — DERRIÈRE les courbes
    addSource('struct-preview');
    map.addLayer({ id: 'struct-fill', type: 'fill', source: 'struct-preview',
      paint: { 'fill-color': '#ff44aa', 'fill-opacity': 0.10 } });
    map.addLayer({ id: 'struct-line', type: 'line', source: 'struct-preview',
      paint: { 'line-color': '#ff44aa', 'line-width': 2.5, 'line-opacity': 0.95 } });

    // 4. Overlay OSM modulation (veg / urb) — derrière les courbes
    addSource('osm-modulation');
    map.addLayer({
      id: 'osm-mod-fill', type: 'fill', source: 'osm-modulation',
      paint: {
        'fill-color': [
          'match', ['get', 'kind'],
          'vegetation', '#44cc66',
          'urban',      '#cc4466',
          '#888888',
        ],
        'fill-opacity': 0.28,
      },
    });
    map.addLayer({
      id: 'osm-mod-line', type: 'line', source: 'osm-modulation',
      paint: {
        'line-color': [
          'match', ['get', 'kind'],
          'vegetation', '#44cc66',
          'urban',      '#cc4466',
          '#888888',
        ],
        'line-width': 1,
        'line-opacity': 0.6,
      },
    });

    // 4b–4d. Sources réservées (non utilisées visuellement)
    addSource('pop-modulation');
    addSource('roads-modulation');
    addSource('frame-modulation');

    // 5. BBOX perimeter hint — contour pointillé léger de la bbox complète
    addSource('bbox-perimeter');
    map.addLayer({ id: 'bbox-perimeter-line', type: 'line', source: 'bbox-perimeter',
      paint: { 'line-color': '#ffffff', 'line-width': 1, 'line-opacity': 0.25, 'line-dasharray': [4, 4] } });

    // 6. Rails preview (courbes + handles) — DEVANT tout
    addSource('rails-preview');
    map.addLayer({ id: 'rails-preview-line', type: 'line', source: 'rails-preview',
      filter: ['!=', ['get', 'solid'], true],
      paint: { 'line-color': ['get', 'color'], 'line-width': 2.5, 'line-opacity': 1, 'line-dasharray': [6, 3] } });
    map.addLayer({ id: 'rails-preview-solid', type: 'line', source: 'rails-preview',
      filter: ['==', ['get', 'solid'], true],
      paint: { 'line-color': ['get', 'color'], 'line-width': 2.5, 'line-opacity': 1 } });
    map.addLayer({ id: 'rails-preview-point', type: 'circle', source: 'rails-preview',
      filter: ['==', '$type', 'Point'],
      paint: { 'circle-radius': 5, 'circle-color': ['get', 'color'], 'circle-stroke-width': 1.5, 'circle-stroke-color': '#000' } });

    map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }), 'top-right');
  });
  return map;
}

// Affiche le contour complet de la BBOX en pointillé léger (aide visuelle)
export function renderBBoxPerimeter(bbox) {
  if (!map?.getSource('bbox-perimeter') || !bbox?.corners) {
    map?.getSource('bbox-perimeter')?.setData({ type: 'FeatureCollection', features: [] });
    return;
  }
  const [BL, BR, TR, TL] = bbox.corners;
  const ring = [BL, BR, TR, TL, BL]; // fermé
  map.getSource('bbox-perimeter').setData({
    type: 'FeatureCollection',
    features: [{ type: 'Feature', geometry: { type: 'LineString', coordinates: ring }, properties: {} }],
  });
}

export function renderCurvesPreview(rawCurves, curveParams, geojson, isBBox = false, bboxData = null, isCyclic = false) {
  if (!map?.getSource('rails-preview')) return;
  const features = [];

  const coords1 = rawCurves[0].map(p => [p.lon, p.lat]);
  const coords2 = rawCurves[1].map(p => [p.lon, p.lat]);

  const isDegenerate = coords => coords.length < 2 ||
    coords.every(c => Math.abs(c[0] - coords[0][0]) < 1e-9 && Math.abs(c[1] - coords[0][1]) < 1e-9);

  const deg1 = isDegenerate(coords1);
  const deg2 = isDegenerate(coords2);

  // Courbe 1 — jaune
  if (!deg1) {
    features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords1 },
      properties: { color: '#ffcc00', width: 2.5, solid: isCyclic } });
  } else if (coords1.length) {
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: coords1[0] }, properties: { color: '#ffcc00' } });
  }

  // Courbe 2 — cyan
  if (!deg2) {
    features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: coords2 },
      properties: { color: '#00ccff', width: 2.5, solid: false } });
  } else if (coords2.length) {
    features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: coords2[0] }, properties: { color: '#00ccff' } });
  }

  // Jonctions orange — seulement si non-cyclic et extrémités distinctes
  if (!isCyclic) {
    const samePoint = (a, b) => a && b && Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9;
    if (coords1.length && coords2.length) {
      const s1 = coords1[0], e1 = coords1[coords1.length - 1];
      const s2 = coords2[0], e2 = coords2[coords2.length - 1];
      if (!samePoint(s1, e2))
        features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [s1, e2] }, properties: { color: '#ff8800', width: 2 } });
      if (!samePoint(e1, s2))
        features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: [e1, s2] }, properties: { color: '#ff8800', width: 2 } });
    }
  }

  // Handles — seulement en mode non-cyclic (en cyclic il n'y a pas de sliders start/end)
  if (!isCyclic) {
    let handles = null;
    if (isBBox && bboxData) handles = computeBBoxHandles(bboxData, curveParams);
    else if (geojson) handles = computeHandlePositions(geojson, curveParams);
    if (handles) {
      [{ key: 'c1Start', color: '#ffcc00' }, { key: 'c1End', color: '#ffcc00' },
       { key: 'c2Start', color: '#00ccff' }, { key: 'c2End', color: '#00ccff' }]
        .forEach(({ key, color }) => {
          const h = handles[key];
          if (h) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [h.lon, h.lat] }, properties: { color } });
        });
    }
  }

  map.getSource('rails-preview').setData({ type: 'FeatureCollection', features });
}

export const clearCurvesPreview = () => {
  map.getSource('rails-preview')?.setData({ type: 'FeatureCollection', features: [] });
  map.getSource('bbox-perimeter')?.setData({ type: 'FeatureCollection', features: [] });
};

export function renderMeshOnMap(wt) {
  if (!map) return;
  const features = [];
  const { _polyData: polyData, _samplingLinesFull: displayLines, samplingLines, isBBox } = wt;
  const isCyclic = wt.isCyclic;

  if (!appState.showMesh) {
    map.getSource('mesh-lines')?.setData({ type: 'FeatureCollection', features: [] });
    document.getElementById('info-pts').textContent = `${appState.frames} × ${appState.samples}`;
    return;
  }

  if (isCyclic) {
    // Rayons du contour vers le centre
    samplingLines.forEach(line => {
      const coords = line.map(p => [p.lon, p.lat]);
      if (coords.length >= 2) features.push({
        type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
        properties: { color: '#44ee66', width: 1.2 },
      });
    });
    // Contour (courbe 1) en jaune
    const contour = samplingLines.map(l => [l[0].lon, l[0].lat]);
    if (contour.length >= 2) {
      contour.push(contour[0]); // fermer le contour
      features.push({ type: 'Feature', geometry: { type: 'LineString', coordinates: contour }, properties: { color: '#ffcc00', width: 2 } });
    }
    // Centre (courbe 2) en cyan
    const last = samplingLines[0]?.[samplingLines[0].length - 1];
    if (last) features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [last.lon, last.lat] }, properties: { color: '#00ccff' } });

  } else if (isBBox) {
    samplingLines.forEach(line => {
      const coords = line.map(p => [p.lon, p.lat]);
      if (coords.length >= 2) features.push({
        type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
        properties: { color: '#44ee66', width: 1.2 },
      });
    });
  } else if (polyData && displayLines) {
    displayLines.forEach(line => {
      const coords = line.map(p => [p.lon, p.lat]);
      let seg = [], prevInside = null;
      const flush = inside => {
        if (seg.length >= 2) features.push({
          type: 'Feature', geometry: { type: 'LineString', coordinates: [...seg] },
          properties: { color: inside ? '#44ee66' : '#22aa44', width: inside ? 1.2 : 0.7 },
        });
      };
      coords.forEach(c => {
        const inside = pointInPolygonWithHoles(c[0], c[1], polyData);
        if (prevInside === null) { seg = [c]; prevInside = inside; return; }
        if (inside === prevInside) { seg.push(c); }
        else { seg.push(c); flush(prevInside); seg = [c]; prevInside = inside; }
      });
      flush(prevInside);
    });
    const [rail0, rail1, top, bot] = [
      displayLines.map(l => [l[0].lon, l[0].lat]),
      displayLines.map(l => [l[l.length - 1].lon, l[l.length - 1].lat]),
      displayLines[0].map(p => [p.lon, p.lat]),
      displayLines[displayLines.length - 1].map(p => [p.lon, p.lat]),
    ];
    [[rail0, '#ff8800'], [rail1, '#ff8800'], [top, '#ffcc00'], [bot, '#00ccff']].forEach(([coords, color]) => {
      if (coords.length >= 2) features.push({
        type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
        properties: { color, width: 1.2 },
      });
    });
  } else {
    samplingLines.forEach(line => {
      const coords = line.map(p => [p.lon, p.lat]);
      if (coords.length >= 2) features.push({
        type: 'Feature', geometry: { type: 'LineString', coordinates: coords },
        properties: { color: '#44ee66', width: 1.2 },
      });
    });
  }

  map.getSource('mesh-lines')?.setData({ type: 'FeatureCollection', features });
  document.getElementById('info-pts').textContent = `${appState.frames} × ${appState.samples}`;
}

// ── OSM Modulation overlay ────────────────────────────────────

/**
 * Affiche le GeoJSON OSM (végétation / urbain) sur la carte.
 */
export function renderOSMOverlay(geojson) {
  map?.getSource('osm-modulation')?.setData(
    geojson ?? { type: 'FeatureCollection', features: [] }
  );
}
export function clearOSMOverlay() {
  map?.getSource('osm-modulation')?.setData({ type: 'FeatureCollection', features: [] });
}

// Stubs no-op — overlays visuels désactivés
export const renderModulationHeatmap  = () => {};
export const clearModulationHeatmap   = () => {};
export const renderPopulationOverlay  = () => {};
export const clearPopulationOverlay   = () => {};
export const renderRoadsOverlay       = () => {};
export const clearRoadsOverlay        = () => {};
export function clearAllModulationOverlays() { clearOSMOverlay(); }

// ── Basemap ───────────────────────────────────────────────────

const BASEMAPS = {
  'satellite-hybrid': {
    tiles: ['https://mt1.google.com/vt/lyrs=y&x={x}&y={y}&z={z}'],
    attribution: '© Google',
    paint: { 'raster-saturation': -0.15, 'raster-brightness-min': 0, 'raster-brightness-max': 0.9, 'raster-contrast': 0.05 },
  },
  'satellite': {
    tiles: ['https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}'],
    attribution: '© Google',
    paint: { 'raster-saturation': 0, 'raster-brightness-min': 0, 'raster-brightness-max': 1, 'raster-contrast': 0 },
  },
  'osm': {
    tiles: ['https://tile.openstreetmap.org/{z}/{x}/{y}.png'],
    attribution: '© OpenStreetMap contributors',
    paint: { 'raster-saturation': -0.2, 'raster-brightness-min': 0, 'raster-brightness-max': 1, 'raster-contrast': 0 },
  },
  'terrain': {
    tiles: ['https://tiles.stadiamaps.com/tiles/stamen_terrain/{z}/{x}/{y}.png'],
    attribution: '© Stadia Maps, © Stamen Design, © OpenStreetMap contributors',
    paint: { 'raster-saturation': -0.1, 'raster-brightness-min': 0, 'raster-brightness-max': 1, 'raster-contrast': 0.05 },
  },
  'dark': {
    tiles: ['https://basemaps.cartocdn.com/dark_all/{z}/{x}/{y}.png'],
    attribution: '© CartoDB, © OpenStreetMap contributors',
    paint: { 'raster-saturation': 0, 'raster-brightness-min': 0, 'raster-brightness-max': 1, 'raster-contrast': 0 },
  },
};

export function setBasemap(id) {
  if (!map || !BASEMAPS[id]) return;
  const cfg = BASEMAPS[id];

  // Met à jour la source
  const src = map.getSource('google');
  if (src) {
    // MapLibre ne supporte pas setTiles directement — on recrée via style mutation
    map.getStyle().layers.forEach(l => {
      if (l.id === 'google-tiles') {
        map.setPaintProperty('google-tiles', 'raster-saturation',      cfg.paint['raster-saturation']);
        map.setPaintProperty('google-tiles', 'raster-brightness-min',  cfg.paint['raster-brightness-min']);
        map.setPaintProperty('google-tiles', 'raster-brightness-max',  cfg.paint['raster-brightness-max']);
        map.setPaintProperty('google-tiles', 'raster-contrast',        cfg.paint['raster-contrast']);
      }
    });
    // Pour changer les tuiles elles-mêmes, on doit passer par removeSource/addSource
    // mais ça casse les layers — on utilise plutôt updateImage via le style directement
    if (src._options?.tiles?.[0] !== cfg.tiles[0]) {
      // Approche : supprimer le layer, la source, recréer dans le bon ordre
      const beforeLayer = map.getStyle().layers.find(l => l.id !== 'google-tiles')?.id;
      map.removeLayer('google-tiles');
      map.removeSource('google');
      map.addSource('google', { type: 'raster', tiles: cfg.tiles, tileSize: 256, maxzoom: 20, attribution: cfg.attribution });
      map.addLayer({ id: 'google-tiles', type: 'raster', source: 'google', paint: cfg.paint }, beforeLayer);
    }
  }

  // Met à jour les boutons
  document.querySelectorAll('.basemap-btn').forEach(btn =>
    btn.classList.toggle('active', btn.dataset.basemap === id)
  );
}

export function initBasemapSelector() {
  document.querySelectorAll('.basemap-btn').forEach(btn => {
    btn.addEventListener('click', () => setBasemap(btn.dataset.basemap));
  });
}