# Avancement du Projet — GeoWave

> **R&D Carthagéo 2025-2026**
> **But :** suivre l'état réel du prototype, identifier ce qui est stabilisé et ce qui reste à transformer en livrable final.

---

## 1. Synthèse rapide

### État global

- **Pipeline principal : fonctionnel**
- **Application web : opérationnelle**
- **Structures géographiques avancées : amorcées mais non finalisées**
- **Modulations géographiques : déjà bien engagées**
- **Documentation et formalisation finale : à renforcer**

### Niveau de maturité actuel

Le projet a dépassé le stade de l'exploration simple. Il dispose déjà d'un outil web exploitable de bout en bout pour:

- rechercher une zone,
- calculer un maillage,
- draper les points sur le terrain,
- générer une wavetable,
- exporter les données.

L'enjeu principal n'est plus de prouver la faisabilité, mais de:

- stabiliser les briques déjà présentes,
- mieux formaliser les usages avancés,
- finaliser quelques démonstrateurs forts.

---

## 2. Avancement par phase

## Phase 0 — Analyse & rétro-ingénierie
**Statut : terminé**

### Réalisations

- structure JSON du synthétiseur identifiée et comprise,
- reproduction du prétraitement audio:
  - détrend linéaire par frame,
  - normalisation globale dans `[-1, 1]`,
- validation de la méthode de drapage avec `Cesium.sampleTerrainMostDetailed`.

### Résultat

La compatibilité conceptuelle avec le pipeline cible est acquise. Cette phase a fourni la base technique sur laquelle repose tout le reste du projet.

### Difficultés rencontrées

- reproduire fidèlement le comportement du détrend,
- s'assurer que tous les points nécessaires sont bien drapés,
- gérer correctement les géométries polygonales complexes.

---

## Phase 1 — Outil web d'extraction
**Statut : terminé**

### Réalisations principales

- interface web complète en HTML/CSS/JS natif,
- architecture modulaire `core/` + `ui/`,
- recherche de lieux via Photon avec fallback Nominatim,
- récupération et affichage de polygones OSM,
- génération du maillage selon plusieurs modes:
  - `bbox`,
  - `forme`,
  - `cyclic`,
- drapage terrain Cesium avec gestion du token,
- file multi-zones avec statuts de calcul,
- exports JSON, courbes et modulation.

### Résultat

Le coeur applicatif est utilisable. Une personne peut ouvrir l'application, sélectionner une zone et obtenir un export exploitable sans dépendre d'un outil SIG externe.

### Points solides

- interface claire pour l'expérimentation,
- persistance locale des paramètres,
- séparation assez saine entre logique métier et interface,
- rendu cartographique riche avec prévisualisation du maillage.

### Difficultés rencontrées

- latence et volume de points à draper,
- alignement visuel entre représentation cartographique et rendu exporté,
- gestion des zones non triviales et des variations de forme.

---

## Phase 2 — Structures géographiques guidées
**Statut : en cours**

### Ce qui est engagé

- présence d'un panneau de structures dans l'interface,
- présence d'un module dédié à la géométrie terrain avancée,
- premières briques pour extraire ou construire des formes géographiques plus expressives.

### Ce qui reste à transformer en livrable

- définir un ou deux pipelines structurels réellement terminés,
- expliciter la méthode d'extraction choisie pour chaque structure,
- fiabiliser la prévisualisation et la validation utilisateur,
- garantir un export cohérent avec le pipeline principal.

### Lecture réaliste

Cette phase semble ouverte sur le plan conceptuel, mais pas encore stabilisée comme fonctionnalité démontrable. Elle mérite un recentrage pour éviter la dispersion.

### Recommandation

Choisir un cas fort en priorité:

- massif / crête,
- rivière,
- ou vallée.

Puis le terminer de bout en bout avant d'élargir la couverture.

---

## Phase 3 — Modulations géographiques
**Statut : partiellement réalisé**

### Constat important

Contrairement à un plan encore "à faire", cette phase est déjà bien présente dans le code.

### Éléments déjà intégrés

- sélection d'un moteur de modulation dans l'interface,
- plusieurs sources disponibles:
  - `osm`,
  - `terrain`,
  - `weather`,
  - `ndvi`,
  - `population`,
  - `elevation`,
- options d'agrégation,
- options de répétition,
- export dédié pour la modulation.

### Ce qui reste à consolider

- vérifier la robustesse de chaque moteur selon les territoires,
- mieux documenter le sens des valeurs produites,
- formaliser le lien entre source géographique et paramètre audio,
- produire quelques exemples de résultats commentés.

### Lecture réaliste

La phase 3 n'est plus un simple objectif futur: c'est déjà un axe fort du projet. Le vrai travail restant est surtout un travail de consolidation, de validation et de mise en récit.

---

## Phase 4 — Finalisation & livrables
**Statut : à structurer**

### À produire

- documentation technique propre,
- documentation d'usage,
- cas de démonstration comparatifs,
- synthèse des limites,
- support de soutenance ou de présentation.

### Enjeu

Le projet gagnera beaucoup en crédibilité si la dernière phase met autant l'accent sur la lisibilité que sur les fonctionnalités.

---

## 3. Ce qui fonctionne déjà aujourd'hui

- recherche de lieux,
- récupération de polygones,
- affichage cartographique,
- calcul de maillage,
- drapage altimétrique,
- prétraitement de wavetable,
- export JSON principal,
- export des courbes,
- export de modulations,
- persistance des paramètres utilisateur.

---

## 4. Ce qui mérite une priorité immédiate

### Priorité 1

Stabiliser et documenter le pipeline déjà fonctionnel pour qu'il soit irréprochable en démonstration.

### Priorité 2

Choisir une seule structure géographique avancée et la mener jusqu'au niveau "présentable".

### Priorité 3

Transformer la modulation multi-source en véritable argument de projet:

- exemples,
- interprétation,
- comparaison de territoires.

---

## 5. Points de vigilance

- forte dépendance aux services tiers,
- comportement hétérogène selon les zones géographiques,
- coût de calcul pour les grilles denses,
- risque de multiplier les pistes expérimentales sans livrer un axe final fort.

---

## 6. Conclusion

GeoWave est déjà un prototype avancé et crédible. Le socle principal n'est plus le problème: il fonctionne. La prochaine étape décisive consiste à transformer ce socle en démonstrateur abouti, documenté et focalisé sur quelques usages marquants plutôt que d'étendre trop tôt le périmètre fonctionnel.
