# Règles du dépôt

- Toujours répondre en français.
- Ne jamais exécuter de script distant non relu.

## Équipe d'agents de test (toute application)

- Lancement : `/tester <demande>` (ancien nom `/test-ecommerce` toujours accepté).
- Agents : `.claude/agents/` ; méthode commune obligatoire : `.claude/qa/methode-commune.md`.
- Un agent ne s'arrête pas parce qu'une donnée manque : il la cherche, élargit, la fabrique
  (marque QA-AUTO-, via `preparateur-donnees`) ou contourne, et ne demande qu'en dernier recours.
  Jamais de test sur une donnée approchante.
- Chaque action est validée par la personne : plan validé avant lancement ; dans l'extension,
  carte « Action à valider » non désactivable. Le nettoyage des données QA-AUTO- est seulement proposé.
- Tests en recette uniquement ; production en lecture seule. Cartes de paiement de test.
- Modèles : Haiku par défaut (exploration, API, accessibilité, perf, rapport), Sonnet pour
  orchestration, préparation des données, fonctionnel, mobile et sécurité, Opus en dernier recours.
- Sorties : `qa-output/` (cible, profil-app, plan, donnees, resultats, preuves, rapport).

## Extension Chrome de l'équipe

- Dossier `extension-qa/` : même équipe dans un panneau latéral Chrome, fournisseurs Claude, OpenAI ou Gemini.
- Chaque agent a ses réglages (actif, modèle, consignes, outils, limites, budget) ; profil par application.
- Tests : `cd extension-qa && node --test tests/*.test.js`. Mode d'emploi : `extension-qa/README.md`.
- Démo autonome (boutique, RH congés, banque) : `node extension-qa/demo/construire.mjs`.
