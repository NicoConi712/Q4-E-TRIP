# Q4 E-TRIP — PWA v2

Planificateur personnel de trajet pour Audi Q4 e-tron 40 (batterie utile paramétrée à 77 kWh, consommation de référence 22 kWh/100 km).

## Fonctions de cette première version
- Saisie d'un départ ou utilisation de la géolocalisation.
- Recherche d'une destination.
- Calcul d'un itinéraire routier.
- Carte interactive.
- Recherche de points de recharge OpenStreetMap autour du corridor de trajet.
- Planification automatique CCS, vérification des distances routières par étape, consommation et réserve réglables, durée indicative de recharge et liens Google Maps / Apple Plans.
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

## Version 2
Le calcul utilise les bornes CCS explicitement renseignées et accessibles selon OpenStreetMap. Il privilégie un nombre minimal d'arrêts, puis les détours faibles et la puissance connue. Les étapes choisies sont recalculées via OSRM ; un plan irréalisable est signalé, sans promesse de couverture exhaustive. Limite de recharge à 80 %, moyenne estimée à 65 % de la puissance annoncée plafonnée à 90 kW (50 kW supposés si inconnue), 5 min de marge par arrêt. Pas de donnée en temps réel. Les liens Google Maps ouvrent chaque étape depuis la position courante, sans clé API ; Google Maps peut recalculer une route différente. Les services publics sont gratuits pour usage personnel raisonnable mais soumis à leurs limites.
