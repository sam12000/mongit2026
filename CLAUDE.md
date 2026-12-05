# Règles du dépôt

- Toujours répondre en français.
- Ne jamais exécuter de script distant non relu.

## Équipe d'agents de test e-commerce

- Lancement : `/test-ecommerce <demande>` (ou `claude --agent qa-orchestrateur`).
- Agents : `.claude/agents/` ; méthode commune obligatoire : `.claude/qa/methode-commune.md`.
- Chaque agent comprend l'attendu métier et cherche la donnée exacte avant de tester
  (ex. repasser une commande → commande au statut Livré uniquement). Jamais de test sur une donnée approchante.
- Tests en recette uniquement, jamais en production. Cartes de paiement de test.
- Modèles : Haiku par défaut (exploration, API, perf, rapport), Sonnet pour orchestration,
  e2e web, mobile et sécurité, Opus en dernier recours seulement.
- Sorties : `qa-output/` (cible, carte-app, plan, résultats, preuves, rapport).

## Extension Chrome de l'équipe

- Dossier `extension-qa/` : même équipe dans un panneau latéral Chrome, fournisseurs Claude, OpenAI ou Gemini.
- Tests : `cd extension-qa && node --test tests/*.test.js`. Mode d'emploi : `extension-qa/README.md`.
