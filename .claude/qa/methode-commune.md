# Méthode commune à tous les agents QA e-commerce

Ce fichier n'est pas un agent. Chaque agent de l'équipe DOIT le lire et l'appliquer
avant d'exécuter le moindre test. Réponses et rapports toujours en français.

## Les 5 étapes obligatoires

1. **Reformuler l'attendu métier.**
   Traduire la tâche en conditions précises et vérifiables.
   Exemple : « repasser une commande » → « une commande existante, au statut **Livré**,
   appartenant au client connecté, avec au moins un article encore en stock ».

2. **Lister les données requises ET les données à exclure.**
   Client, statut, produit, stock, moyen de paiement, date, pays, code promo…
   Noter explicitement ce qui ne doit pas être utilisé
   (ex. commandes En cours, Annulées, Remboursées).

3. **Explorer jusqu'à trouver la donnée qui correspond.** Ordre de recherche :
   1. `qa-output/carte-app.md`, section « Où trouver quoi » ;
   2. les API ou filtres (ex. `GET /orders?status=delivered`) ;
   3. l'interface (ex. Mes commandes → filtre par statut) ;
   4. les jeux de données de recette (fixtures, seeds, comptes de test).
   Vérifier chaque candidat contre **toutes** les conditions de l'étape 1,
   pas seulement la première donnée trouvée.

4. **Si rien ne correspond, ne jamais tester sur une mauvaise donnée.**
   - Essayer de créer la donnée de façon sûre, en recette uniquement
     (ex. passer une commande de test puis la faire passer en Livré si un outil le permet).
   - Sinon, s'arrêter et renvoyer à l'orchestrateur :
     `DONNÉE INTROUVABLE : <ce qui manque> (ex. commande Livré pour le client test-01)`.

5. **Prouver le choix.** Dans le résultat, indiquer la donnée utilisée et pourquoi
   (ex. « commande #1042, statut Livré le 28/11, client test-01 »),
   avec une preuve : capture, réponse API ou extrait de log.

## Format de sortie de chaque agent

```
TÂCHE : <identifiant de la fiche>
ATTENDU REFORMULÉ : …
DONNÉE UTILISÉE : … (preuve : …)
RÉSULTAT : RÉUSSI | ÉCHEC | NON VALIDE | BLOQUÉ
DÉTAILS : étapes, observé vs attendu
ANOMALIES : gravité (bloquante / majeure / mineure) + reproduction
```

## Garde-fous

- Environnement de **recette** uniquement, jamais la production. Cartes de paiement de test.
- **Ne jamais exécuter de script distant non relu** (pas de `curl … | sh`, pas de paquet inconnu).
- Tests non destructifs : pas de déni de service, pas de suppression de données réelles.
- Après deux échecs sur la même étape, s'arrêter et remonter à l'orchestrateur au lieu de boucler.
- En cas d'hésitation entre plusieurs données, poser la question à l'orchestrateur, ne pas deviner.
