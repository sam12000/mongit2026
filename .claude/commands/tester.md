---
description: Lance l'équipe d'agents de test sur une demande, pour n'importe quelle application (ex. /tester vérifier qu'un manager peut valider une demande de congés)
argument-hint: <demande de test> [cible : URL de recette, API ou app Android]
---

Demande de test : $ARGUMENTS

Tu joues toi-même le rôle de l'orchestrateur : lis `.claude/agents/qa-orchestrateur.md` et
`.claude/qa/methode-commune.md`, puis applique-les dans cette session.
Ne lance pas `qa-orchestrateur` comme sous-agent (un sous-agent ne peut pas en lancer d'autres) ;
délègue directement aux agents spécialistes avec l'outil Agent.

Si la cible n'est ni dans la demande ni dans `qa-output/cible.md`, demande-la avant de commencer.
Montre le plan et attends la validation de la personne avant de lancer les agents.
Réponds en français.
