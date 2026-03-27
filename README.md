# GeoWave

GeoWave est une application web de sonification géographique qui transforme une emprise spatiale en wavetable exploitable dans un synthétiseur. Le projet combine recherche de lieux, extraction de géométrie, drapage terrain Cesium, génération de maillages d'échantillonnage et export JSON.

Le projet est écrit en HTML, CSS et JavaScript natif avec ES modules. Il n'y a pas d'étape de build: l'application se lance directement dans un navigateur via un petit serveur local.

## Fonctionnalités

- Recherche de communes, villes ou codes postaux via Photon avec fallback Nominatim.
- Prévisualisation cartographique 2.5D avec MapLibre GL.
- Drapage altimétrique via Cesium World Terrain.
- Génération de maillages selon trois modes:
  - `bbox`: extraction sur une bbox orientée.
  - `forme`: extraction contrainte par le polygone réel.
  - `cyclic`: extraction radiale depuis le contour vers un centre.
- Réglages de résolution avec `FRAMES` et `SAMPLES`.
- Prévisualisation des courbes, lignes de sampling et structures.
- Export de:
  - wavetables terrain en JSON,
  - courbes en GeoJSON,
  - modulations dérivées de plusieurs sources géographiques.
- Persistance locale des paramètres de travail via `localStorage`.

## Prérequis

- Un navigateur moderne compatible ES modules.
- Une connexion Internet pour les fonds de carte et les services distants.
- Un token Cesium Ion valide pour accéder à `Cesium World Terrain`.

## Lancer le projet

Comme l'application utilise des modules JavaScript et des appels réseau côté navigateur, il faut la servir avec un serveur HTTP local.

Exemple avec Python:

```bash
cd GeoWave
python3 -m http.server 8000
```

Puis ouvrir:

[http://localhost:8000](http://localhost:8000)

Si le dépôt a un autre nom sur votre machine, remplacez simplement `GeoWave` par le nom du dossier local.

## Configuration du token Cesium

Au premier lancement, l'interface affiche une bannière si aucun token n'est présent dans le navigateur.

1. Créer un token sur [ion.cesium.com/tokens](https://ion.cesium.com/tokens).
2. Coller le token dans le champ prévu dans l'application.
3. Valider pour l'enregistrer dans le `localStorage` du navigateur.

La clé utilisée côté application est `cesium-ion-access-token`.

## Workflow d'utilisation

1. Rechercher une commune, une ville ou un code postal.
2. Sélectionner un résultat disposant d'un polygone.
3. Régler `FRAMES`, `SAMPLES`, le mode de zone et les courbes.
4. Attendre la fin du drapage terrain et de la génération de la wavetable.
5. Exporter les données voulues:
   - `EXPORTER JSON` pour la wavetable complète,
   - `EXPORTER COURBES` pour les géométries,
   - `EXPORTER MODULATION` pour les valeurs de modulation.

## Moteurs de modulation

Le module de modulation peut dériver des valeurs à partir de plusieurs sources:

- `osm`: occupation du sol simplifiée depuis des tuiles vectorielles.
- `terrain`: pente, aspect, rugosité calculés localement.
- `weather`: variables météo courantes via Open-Meteo.
- `ndvi`: indice de végétation.
- `population`: densité de population.
- `elevation`: statistiques altimétriques par frame.

Selon le moteur choisi, les valeurs sont normalisées puis exportées sous forme de texte exploitable dans la chaîne audio visée.

## Structure du projet

```text
GeoWave/
├── index.html
├── geo-wavetable-style.css
├── core/
│   ├── geo.js
│   ├── geo-modulation.js
│   ├── mountain-geometry.js
│   ├── state.js
│   ├── terrain.js
│   └── wavetable.js
├── ui/
│   ├── map.js
│   ├── panel-structures.js
│   ├── params.js
│   ├── queue.js
│   ├── search.js
│   └── toast.js
└── Orga/
    ├── Avancement.md
    └── Plan.md
```

## Architecture des modules

### Entrée

- [`index.html`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/index.html): charge les bibliothèques externes, construit l'interface et initialise les modules UI.

### Noyau métier

- [`core/state.js`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/core/state.js): état global partagé et persistance `localStorage`.
- [`core/geo.js`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/core/geo.js): calculs géométriques, bbox orientée, courbes et maillages.
- [`core/terrain.js`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/core/terrain.js): initialisation Cesium, sampling altimétrique et construction des objets exportables.
- [`core/wavetable.js`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/core/wavetable.js): prétraitement, clipping et rééchantillonnage des lignes.
- [`core/geo-modulation.js`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/core/geo-modulation.js): moteurs de modulation multi-source.

### Interface

- [`ui/search.js`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/ui/search.js): autocomplétion, géocodage et récupération des polygones.
- [`ui/queue.js`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/ui/queue.js): file d'attente, orchestration des calculs et exports.
- [`ui/map.js`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/ui/map.js): rendu cartographique MapLibre et overlays.
- [`ui/params.js`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/ui/params.js): synchronisation des paramètres de génération.
- [`ui/panel-structures.js`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/ui/panel-structures.js): panneau structures géographiques.
- [`ui/toast.js`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/ui/toast.js): notifications UI.

## Dépendances externes chargées dans le navigateur

- [CesiumJS 1.136](https://cesium.com/platform/cesiumjs/)
- [MapLibre GL JS](https://maplibre.org/)
- [geotiff.js](https://geotiffjs.github.io/geotiff.js/)
- Photon / Nominatim pour la recherche géographique
- OpenFreeMap, Open-Meteo et autres sources selon les modulations activées

## Format des exports

L'export principal JSON contient notamment:

- `name`
- `frames`
- `cyclesPerFrame`
- `rawCurves`
- `drapedCurves`
- `samplingLines`
- `wavetable.meta`
- `wavetable.data`

Le prétraitement appliqué à la wavetable comprend:

- nettoyage des valeurs invalides,
- détrend linéaire par ligne,
- normalisation globale dans l'intervalle `[-1, 1]`.

## Limites actuelles

- Le projet dépend fortement de services distants tiers.
- Sans token Cesium Ion, le drapage terrain ne fonctionne pas.
- L'application n'a pas de suite de tests automatisés visible dans ce dépôt.
- Certains modules semblent encore en cours d'exploration, notamment autour des structures géographiques avancées.

## Documents complémentaires

- [`Orga/Plan.md`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/Orga/Plan.md): feuille de route du projet.
- [`Orga/Avancement.md`](/Users/maelquillat/Documents/Travail/ING3/GeoWave/Orga/Avancement.md): suivi d'avancement.
