# Plan de Projet — GeoWave

> **R&D Carthagéo 2025-2026**
> **Objectif général :** automatiser l'extraction de données géographiques pour produire des wavetables et des modulations exploitables dans un contexte de sonification.

---

## 1. Vision du projet

GeoWave vise à transformer une zone géographique en matière sonore exploitable dans un synthétiseur:

- extraction d'une emprise géographique pertinente,
- génération de deux courbes et d'un maillage de sampling,
- drapage altimétrique précis,
- production d'une wavetable normalisée,
- enrichissement possible par des modulations géographiques annexes.

Le projet doit rester:

- léger à déployer,
- lisible pour une démonstration ou une soutenance,
- suffisamment robuste pour comparer plusieurs territoires rapidement.

---

## 2. État cible

À terme, le projet doit permettre de:

- sélectionner une commune ou une structure géographique,
- générer automatiquement une géométrie de sampling cohérente,
- exporter une wavetable directement compatible avec le synthétiseur cible,
- exporter des courbes et des modulations complémentaires,
- documenter la méthode de calcul et ses limites.

---

## 3. Découpage par phases

## Phase 0 — Analyse & rétro-ingénierie
**Statut : terminé**
**Objectif :** comprendre et reproduire le pipeline du prototype existant.

### Livrables attendus

- documentation du format JSON d'échange,
- reproduction fidèle du prétraitement audio,
- validation du drapage terrain avec Cesium.

### Critères de validation

- compatibilité structurelle avec le synthétiseur confirmée,
- comportement du détrend et de la normalisation reproduit,
- vérification du sampling sur tous les points utiles.

---

## Phase 1 — Outil web d'extraction
**Statut : terminé**
**Objectif :** disposer d'une application web autonome pour générer des wavetables depuis des polygones géographiques.

### Livrables attendus

- interface web complète HTML/CSS/JS,
- recherche de lieux et récupération des polygones,
- génération du maillage terrain,
- drapage altimétrique Cesium,
- export JSON et export des courbes,
- architecture modulaire maintenable.

### Critères de validation

- une zone peut être recherchée, calculée et exportée sans intervention externe,
- les modes `bbox`, `forme` et `cyclic` sont exploitables,
- l'interface permet de comparer plusieurs zones dans une file de traitement.

---

## Phase 2 — Structures géographiques guidées
**Statut : en cours**
**Objectif :** générer des rails à partir d'objets géographiques plus expressifs qu'un simple polygone administratif.

### Priorités

1. Montagnes et massifs
2. Rivières
3. Vallées / canyons
4. Cratères
5. Trames urbaines
6. Côtes

### Travaux prévus

- requêtes automatiques sur sources OSM / Overpass quand pertinent,
- extraction d'un axe ou d'un couple de rails significatif,
- prévisualisation cartographique avant validation,
- possibilité d'ajustement manuel avant export.

### Livrables attendus

- panneau de sélection du type de structure,
- au moins un pipeline structurel complet et démontrable,
- export compatible avec la chaîne existante.

### Critères de validation

- l'utilisateur peut cliquer une structure ou une zone et obtenir des rails exploitables,
- les rails générés produisent une wavetable cohérente sans reprise manuelle lourde,
- la prévisualisation permet d'anticiper les erreurs géométriques.

---

## Phase 3 — Modulations géographiques
**Statut : partiellement réalisé, à consolider**
**Objectif :** enrichir la wavetable par des données thématiques dérivées du territoire.

### Axes déjà engagés

- OSM
- terrain
- météo
- NDVI
- population
- statistiques d'altitude

### Travaux prévus

- stabiliser les moteurs déjà intégrés dans l'interface,
- formaliser les mappings audio associés,
- homogénéiser les formats d'export,
- clarifier les conventions de normalisation et d'agrégation,
- documenter la signification musicale de chaque source.

### Livrables attendus

- export modulation fiable et lisible,
- documentation des plages de valeurs,
- exemples d'usage artistique ou technique.

### Critères de validation

- chaque moteur retourne une valeur exploitable et normalisée,
- les résultats restent interprétables d'une zone à l'autre,
- l'utilisateur comprend à quoi correspond chaque modulation.

---

## Phase 4 — Validation, documentation et livrables
**Statut : à finaliser**
**Objectif :** transformer le prototype avancé en démonstrateur propre et présentable.

### Travaux prévus

- consolider la documentation utilisateur et technique,
- vérifier les performances et la stabilité perçue,
- préparer des cas d'étude comparatifs,
- produire des visuels et exports pour soutenance ou démonstration.

### Livrables attendus

- rapport technique,
- scénario de démonstration,
- corpus d'exemples exportés,
- synthèse des limites et pistes d'évolution.

### Critères de validation

- le projet peut être repris par une tierce personne,
- les choix techniques et méthodologiques sont explicités,
- au moins trois comparaisons géographiques convaincantes sont prêtes.

---

## 4. Priorités court terme

### Priorité A — Consolider l'existant

- fiabiliser les exports et les textes produits,
- clarifier le comportement des trois modes de zone,
- compléter la documentation du pipeline.

### Priorité B — Finaliser une structure géographique forte

- choisir un cas démonstrateur principal,
- terminer son extraction de bout en bout,
- l'intégrer proprement dans l'interface.

### Priorité C — Rendre la modulation présentable

- vérifier les moteurs déjà branchés,
- expliciter leur intérêt musical,
- produire 2 ou 3 exemples de résultats.

---

## 5. Risques identifiés

- dépendance à des services tiers en ligne,
- variabilité de qualité selon les zones géographiques,
- coût de calcul et latence du drapage terrain,
- difficulté à garantir une interprétation musicale stable d'une source à l'autre,
- risque de dispersion si trop de structures sont poursuivies en parallèle.

---

## 6. Stratégie recommandée

Pour maximiser la qualité du rendu final:

- stabiliser d'abord le pipeline déjà fonctionnel,
- choisir une ou deux structures géographiques emblématiques au lieu d'en ouvrir six en parallèle,
- traiter la modulation comme un second axe fort, déjà bien avancé dans le code,
- réserver la fin de projet à la documentation, aux démonstrations et à la mise en forme des résultats.
