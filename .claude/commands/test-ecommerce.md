---
description: Lance l'équipe d'agents de test e-commerce sur une demande (ex. /test-ecommerce teste le tunnel de commande)
argument-hint: <demande de test> [cible : URL de recette, API ou app Android]
---

Demande de test : $ARGUMENTS

Tu joues toi-même le rôle de l'orchestrateur : lis `.claude/agents/qa-orchestrateur.md` et
`.claude/qa/methode-commune.md`, puis applique-les dans cette session.
Ne lance pas `qa-orchestrateur` comme sous-agent (un sous-agent ne peut pas en lancer d'autres) ;
délègue directement aux agents spécialistes avec l'outil Agent.

Si la cible n'est ni dans la demande ni dans `qa-output/cible.md`, demande-la avant de commencer.
Réponds en français.
