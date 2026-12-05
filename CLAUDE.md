# Règles du dépôt

- Toujours répondre en français.
- Ne jamais exécuter de script distant non relu.

## Orchestre d'agents de test (toute solution informatique)

- Lancement : `/tester <outil à tester> [attendu]` : site web, application mobile, API ou logiciel.
  Aucun métier n'est fixé : le vocabulaire vient de l'outil testé.
- Flux en 4 étapes : la personne renseigne l'outil ; l'orchestrateur l'analyse et propose
  l'orchestre (agents, missions, modèles, coût estimé) qu'elle valide ; chaque agent découpe sa
  mission en petites tâches (un composant + une vérification) ; l'orchestrateur assemble la
  matrice de couverture, comble les trous et remet le rapport.
- Agents : `.claude/agents/` ; méthode commune obligatoire : `.claude/qa/methode-commune.md`.
- Un agent ne s'arrête pas parce qu'une donnée manque : il cherche, élargit, fabrique (marque
  QA-AUTO-), contourne, et ne demande qu'en dernier recours. Jamais de donnée approchante.
- Validation : orchestre validé avant lancement ; chaque commande qui modifie l'outil passe par
  les autorisations de Claude Code. Le nettoyage des données QA-AUTO- est seulement proposé.
- Recette uniquement ; production en lecture seule.
- Modèles : le moins cher adapté. Haiku (limites, accessibilité, perf, rapport), Sonnet
  (orchestration, exploration, données, fonctionnel, API, mobile, sécurité), Opus en dernier recours.
- Sorties : `qa-output/` (cible, profil-app, orchestre, couverture, missions, donnees, resultats,
  preuves, rapport).

## Interface web (plusieurs LLM)

- Dossier `interface/` : application web locale (`cd interface && npm install && npm start`, puis
  http://localhost:4317). Fournisseurs : Claude, OpenAI, Gemini, Mistral, Groq, Ollama.
- Les agents de l'interface relisent `.claude/agents/*.md` et la méthode commune : modifier un
  agent ici le modifie dans les deux usages.
- Clés dans `interface/.env` (ignoré par git). Tests : `cd interface && npm test`.
- Mobile et logiciel de bureau : hors interface, passer par `/tester` dans Claude Code.
