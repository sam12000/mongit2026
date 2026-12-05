---
description: Lance l'orchestre d'agents de test de bout en bout sur n'importe quelle solution informatique (ex. /tester https://recette.exemple.fr tout tester)
argument-hint: <outil à tester : adresse de recette, API, app mobile ou dépôt> [attendu]
---

Outil à tester et attendu : $ARGUMENTS

Tu joues toi-même le rôle de l'orchestrateur : lis `.claude/agents/qa-orchestrateur.md` et
`.claude/qa/methode-commune.md`, puis applique les 4 étapes dans cette session.
Ne lance pas `qa-orchestrateur` comme sous-agent (un sous-agent ne peut pas en lancer
d'autres) ; délègue directement aux agents spécialistes avec l'outil Agent.

Si l'outil à tester n'est ni dans la demande ni dans `qa-output/cible.md`, demande-le.
Montre l'orchestre proposé (agents, missions, modèles, coût estimé) et attends la validation
de la personne avant de lancer les agents. Réponds en français.
