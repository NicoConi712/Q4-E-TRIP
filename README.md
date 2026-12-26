# Q4 E-TRIP — prototype PWA v1

Planificateur personnel de trajet pour Audi Q4 e-tron 40 (batterie utile paramétrée à 77 kWh, consommation de référence 22 kWh/100 km).

## Fonctions de cette première version
- Saisie d'un départ ou utilisation de la géolocalisation.
- Recherche d'une destination.
- Calcul d'un itinéraire routier.
- Carte interactive.
- Recherche de points de recharge OpenStreetMap autour du corridor de trajet.
- Estimation énergétique simple selon batterie au départ et réserve souhaitée.
- Installation PWA sur iPhone une fois hébergée en HTTPS.

## Dépendances et données
- Leaflet et tuiles OpenStreetMap pour la carte.
- Nominatim pour géocoder les lieux.
- OSRM public pour calculer l'itinéraire.
- Overpass API / OpenStreetMap pour les points de recharge.

Les services publics peuvent limiter les requêtes ou être temporairement indisponibles. Ce prototype n'affiche pas la disponibilité en direct, les tarifs fiables, ni une puissance garantie. La liste de bornes dépend des données OpenStreetMap et peut être incomplète. Les résultats ne doivent pas être considérés comme une garantie d'autonomie ou de disponibilité.

## Mise en ligne pour installation iPhone
Une PWA doit être publiée sur une adresse HTTPS. Une option simple :
1. Créer un dépôt GitHub privé ou public et y déposer les fichiers.
2. Activer GitHub Pages dans les paramètres du dépôt (branche `main`, dossier `/root`).
3. Ouvrir l'URL HTTPS dans Safari sur l'iPhone.
4. Appuyer sur Partager → Sur l'écran d'accueil → Ajouter.

Le prototype ne nécessite pas de clé API. Pour un usage régulier, il faudra choisir des fournisseurs cartographiques et de recharge avec des conditions d'utilisation adaptées, et envisager des limites de requêtes.

## Évolutions prévues
- Calcul réel des arrêts optimisés selon le niveau de batterie.
- Filtres de puissance (ex. CCS 100/150/200 kW), opérateur et prix.
- Durée de recharge et coût plus précis.
- Prévisions météo, température et estimation de consommation ajustée.
- Export de chaque étape vers Apple Plans.
- Backend sécurisé pour les clés API et les fournisseurs professionnels.
