// ============================================================
// STATE — singleton partagé + persistance localStorage (v3.1)
// ============================================================

const LS_KEY = 'geowavetable_state_v3';

function loadPersisted() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    return JSON.parse(raw);
  } catch { return {}; }
}

function savePersisted(state) {
  try {
    const toSave = {
      frames:   state.frames,
      samples:  state.samples,
      zoneMode: state.zoneMode,
      showMesh: state.showMesh,
      curveParams: { ...state.curveParams },
      modulationEngine:      state.modulationEngine,
      modulationOsmSrc:      state.modulationOsmSrc,
      modulationWeather:     state.modulationWeather,
      modulationTerrain:     state.modulationTerrain,
      modulationElev:        state.modulationElev,
      modulationRepeat:      state.modulationRepeat,
      modulationAggregation: state.modulationAggregation,
    };
    localStorage.setItem(LS_KEY, JSON.stringify(toSave));
  } catch { /* quota ou mode privé */ }
}

const _p = loadPersisted();

export const appState = {
  communes: [],
  activeId: null,
  frames:   _p.frames   ?? 64,
  samples:  _p.samples  ?? 128,
  zoneMode: _p.zoneMode ?? 'bbox',
  showMesh: _p.showMesh ?? true,

  modulationEngine:      _p.modulationEngine      ?? 'osm',
  modulationOsmSrc:      _p.modulationOsmSrc      ?? 'vegetation',
  modulationWeather:     _p.modulationWeather      ?? 'wind_speed',
  modulationTerrain:     _p.modulationTerrain      ?? 'slope',
  modulationElev:        _p.modulationElev         ?? 'mean_altitude',
  modulationRepeat:      _p.modulationRepeat       ?? 1,
  modulationAggregation: _p.modulationAggregation ?? 'mean',

  curveParams: {
    c1Start:     _p.curveParams?.c1Start     ?? 5,
    c1End:       _p.curveParams?.c1End       ?? 45,
    c2Start:     _p.curveParams?.c2Start     ?? 55,
    c2End:       _p.curveParams?.c2End       ?? 95,
    angleOffset: _p.curveParams?.angleOffset ?? 0,
  },
};

// Auto-save sur chaque écriture hors clés volatiles
const _VOLATILE = new Set(['communes', 'activeId']);
const _handler  = { set(t, k, v) { t[k] = v; if (!_VOLATILE.has(k)) savePersisted(t); return true; } };
Object.assign(appState, new Proxy(appState, _handler)); // réexporte le même objet
// Proxy imbriqué pour curveParams
appState.curveParams = new Proxy(appState.curveParams, {
  set(t, k, v) { t[k] = v; savePersisted(appState); return true; },
});

export function resetPersistedState() {
  try { localStorage.removeItem(LS_KEY); } catch {}
}