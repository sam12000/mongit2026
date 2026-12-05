# Interface web de l'orchestre de test

Une application web qui tourne sur ton ordinateur. Tu l'ouvres dans ton navigateur, tu
renseignes l'outil à tester, tu choisis le LLM de chaque agent, puis tu suis les 4 étapes
jusqu'à la matrice de couverture.

Fournisseurs possibles : Claude, OpenAI, Gemini, Mistral, Groq et Ollama (modèle local gratuit).

## Installation (une fois)

1. Installer Node.js 20 ou plus récent (nodejs.org).
2. Dans un terminal, à la racine du dépôt :
   ```bash
   cd interface
   npm install
   ```
   Cela installe Playwright (version fixée dans `package.json`), qui pilote le navigateur.
   Playwright utilise Google Chrome s'il est installé. Sans Chrome, installe le Chromium de
   Playwright avec `npx playwright install chromium`.

## Lancement

```bash
cd interface
npm start
```

Puis ouvre http://localhost:4317 dans ton navigateur.

1. **Réglages** : colle au moins une clé API (ou active Ollama). Les clés sont écrites dans
   `interface/.env`, ignoré par git, et ne sont jamais renvoyées à la page.
2. **Outil à tester** : adresse de recette d'un site ou d'une API (lien OpenAPI), et l'attendu.
   Si l'adresse n'est pas déclarée comme recette, l'interface demande de confirmer, ou propose
   la lecture seule.
3. **Orchestre** : tu vois la carte des composants, les agents proposés, leur mission, leur
   modèle et le coût estimé. Tu peux désactiver un agent ou changer son modèle, puis valider.
4. **Missions** : chaque action qui modifie l'outil testé (clic, saisie, requête qui écrit)
   apparaît en haut de l'écran : Valider, Refuser (en modifiant la valeur si besoin) ou
   Arrêter la tâche.
5. **Couverture et rapport** : matrice, anomalies, données QA-AUTO- créées, coût réel.
   Le rapport se télécharge en JSON ou en Markdown, et une copie est rangée dans
   `qa-output/interface/<test>/`. Le JSON s'ouvre dans la page en ligne [Lecteur de rapports de test](https://claude.ai/artifact/2Lf4D69bvExF9FxS8kzaUr).

## Ce que l'interface sait faire, et ce qu'elle ne fait pas

- **Web** : complet (Playwright pilote un vrai navigateur, visible par défaut).
- **API** : complet (requêtes HTTP ; celles qui écrivent sont validées par toi).
- **Mobile** : non. L'agent mobile est proposé mais marqué « hors interface » : lance
  `/tester` dans Claude Code avec un émulateur pour cette mission.
- **Logiciel de bureau** : non, l'interface ne clique pas dans les fenêtres d'un logiciel.
- Sans Playwright, l'interface lit les pages en simple HTTP, sans clic ni saisie.
- Les petits modèles gratuits suivent moins bien les consignes : la matrice montre où ils ont échoué.

## Réglages utiles

- Plafond de coût par test (0,50 $ par défaut) : le test s'arrête s'il est atteint.
- Modèle par agent : « Automatique » prend le moins cher de sa gamme parmi tes fournisseurs ;
  après deux échecs, une tâche repart avec la gamme au-dessus.
- Consignes en plus par agent, domaines de recette et de production, cartes de paiement de test.

## Pour les développeurs

- `serveur.mjs` : serveur HTTP local (127.0.0.1 seulement, requêtes d'autres sites refusées).
- `lib/moteur.js` : les 4 étapes. `lib/agents.js` relit `.claude/agents/*.md` et la méthode
  commune : les agents de l'interface et ceux de Claude Code ont les mêmes consignes.
- `lib/fournisseurs.js`, `lib/catalogue.js` (prix datés), `lib/garde-fous.js`, `lib/outils.js`,
  `lib/navigateur.js`.
- Tests : `npm test` (faux LLM, aucun appel payant ; l'essai de bout en bout utilise un vrai
  navigateur si Playwright est installé).
