// ============================================================
// SEARCH — Photon autocomplete + Nominatim fallback (optimisé)
// ============================================================
import { showToast }  from './toast.js';
import { addCommune } from './queue.js';

const looksLikePostcode = q => /^\d{2,5}$/.test(q.trim());
const normalizeQuery = q => q.replace(/([a-z])([A-Z])/g,'$1 $2').toLowerCase().replace(/\s+/g,' ').trim();

async function searchPhoton(query) {
  const url = 'https://photon.komoot.io/api/?' + new URLSearchParams({ q:query, limit:12, lang:'fr' });
  const data = await (await fetch(url, { headers:{'User-Agent':'GeoWavetableExtractor/2.0'} })).json();
  const placeTypes = ['city','town','village','municipality','borough','suburb','quarter','district','county','postal_code'];
  const isPC = looksLikePostcode(query);
  return data.features
    .filter(f => isPC || (f.properties.type && placeTypes.includes(f.properties.type)))
    .map(f => {
      const p = f.properties;
      const sub = [p.postcode, p.city, p.state, p.country].filter(Boolean).filter((v,i,a)=>a.indexOf(v)===i).join(', ');
      return { osm_id:p.osm_id, osm_type:p.osm_type, name:p.name||p.postcode||query, sub, lat:f.geometry.coordinates[1], lon:f.geometry.coordinates[0] };
    });
}

async function searchNominatim(query) {
  const url = 'https://nominatim.openstreetmap.org/search?' + new URLSearchParams({ q:query, format:'json', addressdetails:1, limit:6, polygon_geojson:1 });
  const results = await (await fetch(url, { headers:{'Accept-Language':'fr','User-Agent':'GeoWavetableExtractor/2.0'} })).json();
  return results.map(r => ({
    osm_id:r.osm_id, osm_type: r.osm_type==='relation'?'R': r.osm_type==='way'?'W':'N',
    name: r.display_name.split(',')[0].trim(),
    sub: r.display_name.split(',').slice(1,3).join(',').trim(),
    lat: parseFloat(r.lat), lon: parseFloat(r.lon), _nominatim: r,
  }));
}

async function fetchPolygon(osmType, osmId) {
  const typeMap = { R:'relation', W:'way', N:'node' };
  const url = 'https://nominatim.openstreetmap.org/lookup?' + new URLSearchParams({
    osm_ids: (typeMap[osmType]||'relation')[0].toUpperCase() + osmId,
    format:'json', polygon_geojson:1, addressdetails:1,
  });
  const results = await (await fetch(url, { headers:{'Accept-Language':'fr','User-Agent':'GeoWavetableExtractor/2.0'} })).json();
  if (!results.length) return null;
  const r = results[0];
  return {
    id:r.osm_id, name:r.display_name,
    shortName: r.display_name.split(',')[0].trim(),
    lat: parseFloat(r.lat), lon: parseFloat(r.lon),
    bbox: r.boundingbox.map(Number), geojson: r.geojson||null,
  };
}

export function initSearch() {
  const [searchInput, searchBtn, searchResults] = [
    document.getElementById('search-input'),
    document.getElementById('search-btn'),
    document.getElementById('search-results'),
  ];
  let searchTimeout;
  let _searching = false; // garde anti-double-clic

  const doSearch = async () => {
    const raw = searchInput.value.trim();
    if (!raw || _searching) return;
    _searching = true;
    searchBtn.disabled=true; searchBtn.textContent='…';
    try {
      let suggestions = await searchPhoton(normalizeQuery(raw));
      if (!suggestions.length) suggestions = await searchNominatim(raw);
      renderResults(suggestions);
    } catch(e) { showToast('Erreur géocodage', true); }
    finally { _searching = false; searchBtn.disabled=false; searchBtn.textContent='ADD'; }
  };

  const renderResults = suggestions => {
    searchResults.innerHTML = !suggestions.length
      ? '<div class="result-item"><span class="result-sub">Aucun résultat</span></div>'
      : suggestions.slice(0,7).map((s,i) =>
          `<div class="result-item" data-i="${i}"><div class="result-name">${s.name}</div><div class="result-sub">${s.sub||''}</div></div>`
        ).join('');
    searchResults._suggestions = suggestions;
    searchResults.querySelectorAll('.result-item').forEach(el => {
      el.addEventListener('click', async () => {
        const s = searchResults._suggestions[+el.dataset.i];
        searchResults.classList.remove('open');
        searchInput.value = s.name;
        searchBtn.disabled=true; searchBtn.textContent='…';
        try {
          const commune = s._nominatim
            ? { id:s._nominatim.osm_id, name:s._nominatim.display_name, shortName:s._nominatim.display_name.split(',')[0].trim(),
                lat:parseFloat(s._nominatim.lat), lon:parseFloat(s._nominatim.lon),
                bbox:s._nominatim.boundingbox.map(Number), geojson:s._nominatim.geojson||null }
            : await fetchPolygon(s.osm_type, s.osm_id);
          if (commune?.geojson) addCommune(commune);
          else showToast('Pas de polygone pour ce lieu', true);
        } catch(e) { showToast('Erreur: ' + e.message, true); }
        searchBtn.disabled=false; searchBtn.textContent='ADD';
        searchInput.value = '';
      });
    });
    searchResults.classList.add('open');
  };

  searchInput.addEventListener('input', () => {
    clearTimeout(searchTimeout);
    if (searchInput.value.trim().length < 2) { searchResults.classList.remove('open'); return; }
    searchTimeout = setTimeout(doSearch, 300);
  });
  searchInput.addEventListener('keydown', e => { if (e.key==='Enter') { clearTimeout(searchTimeout); doSearch(); } });
  searchBtn.addEventListener('click', () => { clearTimeout(searchTimeout); doSearch(); });
  document.addEventListener('click', e => {
    if (!e.target.closest('#search-wrap') && !e.target.closest('#search-results'))
      searchResults.classList.remove('open');
  });
}