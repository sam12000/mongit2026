# Extension Chrome « Équipe QA »

L'équipe d'agents de test e-commerce de ce dépôt (`.claude/agents/`), dans un panneau latéral de Chrome.
Tu écris une demande, l'orchestrateur la découpe en fiches que tu valides, puis les agents testent
le site de recette ouvert dans l'onglet et rendent un rapport en français.

Fournisseurs au choix : **Claude**, **OpenAI** et **Gemini**, avec un modèle par agent.

## Installer

1. Ouvre `chrome://extensions` et active le **mode développeur** (en haut à droite).
2. Clique sur **Charger l'extension non empaquetée** et choisis le dossier `extension-qa/`.
3. Épingle l'icône « Équipe QA » puis clique dessus : le panneau latéral s'ouvre.

Chrome 116 ou plus récent.

## Régler

Onglet **Réglages** du panneau :

- **Site de recette** : un domaine par ligne (ex. `recette.monsite.fr`, sous-domaines compris).
  Chrome demande l'autorisation d'accéder à chaque domaine ajouté.
- **Domaines de production** : ils déclenchent l'alerte rouge.
- **Clés API** : une par fournisseur, au moins une. Bouton **Tester** pour vérifier chaque clé.
  Option : chiffrer les clés avec un mot de passe demandé à chaque ouverture.
- **Modèles et coût** : « le moins cher automatiquement » (par défaut) ou un modèle choisi par agent.
- **Plafond de coût par test** (0,50 $ par défaut), captures d'écran (désactivées par défaut, car plus chères),
  cartes de paiement de test.
- **Prix des modèles** : relevés le 5 décembre 2026, modifiables si un fournisseur change ses prix.

## Lancer un test

1. Ouvre ton site de recette dans l'onglet actif. Le bandeau doit indiquer « Site de recette ».
2. Écris la demande (ex. « vérifier qu'un client peut repasser une commande déjà livrée »).
3. **Préparer le plan** : l'explorateur cartographie le site (une seule fois par site, la carte est
   réutilisée ensuite sans coût), puis l'orchestrateur propose les fiches avec une estimation du coût.
4. Décoche les fiches inutiles, puis **Lancer les fiches cochées**.
5. Valide ou refuse les actions sensibles quand le panneau le demande.
6. Lis le rapport et exporte-le en Markdown ou en HTML (captures incluses).

## Coût : mesuré, affiché, le plus bas possible

- **Mesuré** : chaque appel est compté à partir des jetons renvoyés par le fournisseur
  (cache et jetons de réflexion compris) et multiplié par le prix du modèle.
- **Affiché** : compteur en haut du panneau (coût, plafond, jauge, appels, jetons), estimation avant
  lancement, coût par agent et par fiche, onglet **Coûts** avec l'historique et le total du mois.
- **Le moins cher** :
  - choix automatique du modèle le moins cher parmi les fournisseurs dont tu as la clé,
    dans la gamme utile à chaque agent (économique pour exploration, API, performance et rapport ;
    raisonnement pour orchestrateur, e2e web et sécurité) ;
  - page lue sous forme de liste compacte d'éléments numérotés plutôt qu'en capture ;
  - seules les 2 dernières lectures de page restent dans l'historique envoyé au modèle ;
  - carte du site réutilisée d'un test à l'autre ;
  - contrôle de toutes les fiches en un seul appel ;
  - cache des consignes chez Claude ;
  - plafond par test : au-delà, l'équipe s'arrête et rend un rapport court sans nouvel appel.

Prix au 5 décembre 2026 (USD par million de jetons, entrée / sortie) des modèles par défaut :

| Fournisseur | Économique | Raisonnement |
| --- | --- | --- |
| Claude | Haiku 5.5 : 0,10 / 0,50 | Sonnet 5.5 : 2 / 10 |
| OpenAI | GPT-5 nano : 0,05 / 0,40 | GPT-6.1 Terra : 1 / 5 |
| Gemini | 2.5 Flash-Lite : 0,10 / 0,40 | 2.5 Flash : 0,30 / 2,50 |

Sources : [Claude](https://platform.claude.com/docs/en/about-claude/pricing),
[OpenAI](https://developers.openai.com/api/docs/pricing), [Gemini](https://ai.google.dev/gemini-api/docs/pricing).

## Sécurité

- **Clés API** : stockées dans `chrome.storage.local` (jamais synchronisé), chiffrables (AES-GCM),
  envoyées uniquement à l'API du fournisseur concerné, jamais à la page testée ni dans les rapports.
- **Domaines** : l'extension n'agit que sur les domaines de recette autorisés. Si un clic emmène
  ailleurs (paiement tiers par exemple), elle revient en arrière et le signale.
- **Alerte production** : bandeau rouge et badge **PROD** sur l'icône quand le site est déclaré en
  production, ou que son nom ne contient aucun mot de recette (recette, staging, preprod, test, qa, dev…).
  Il faut cocher une confirmation pour lancer, et les agents y sont en **lecture seule**.
- **Actions sensibles** : supprimer, annuler une commande, vider, résilier, payer, commander,
  et toute requête API qui écrit (POST, PUT, PATCH, DELETE) attendent ta validation dans le panneau.
- **Cartes** : seuls les numéros de carte déclarés comme cartes de test peuvent être saisis.
- **Méthode commune** : chaque agent cherche la donnée exacte (ex. commande au statut Livré) ou s'arrête
  avec « DONNÉE INTROUVABLE ». Deux échecs de suite sur la même étape arrêtent l'agent.
- Le texte des pages testées est traité comme une donnée, jamais comme une consigne pour les agents.
- Aucun code n'est téléchargé : tout le code est dans ce dossier.

## Limites

- Les agents se relaient sur un seul onglet, fiche par fiche.
- Pas de test mobile : le testeur mobile reste dans Claude Code (`/test-ecommerce`).
- Performance mesurée côté navigateur (TTFB, LCP, ressources), sans test de charge.
- Captcha, double authentification ou iframe de paiement tierce peuvent bloquer un agent, qui le signale.
- Les noms et prix des modèles évoluent : mets-les à jour dans les réglages si un appel échoue.

## Tests

```bash
cd extension-qa
node --test tests/*.test.js
```

23 tests : garde-fous (domaines, production, actions, cartes, requêtes), adaptateurs Claude / OpenAI /
Gemini (format des requêtes, outils, usage et coût), choix du modèle le moins cher, moteur de campagne
(plan, contrôle, relance, plafond, échecs répétés) et rendu sûr du rapport.

## Organisation du code

| Fichier | Rôle |
| --- | --- |
| `manifest.json`, `background.js` | Extension Manifest V3, ouverture du panneau, badge PROD |
| `sidepanel.*` | Interface : demande, plan, validation, suivi, rapport, réglages, coûts |
| `lib/fournisseurs.js` | Couche LLM interchangeable : Claude, OpenAI, Gemini |
| `lib/catalogue.js` | Modèles, prix, choix du moins cher, calcul du coût |
| `lib/agents.js` | Consignes des agents et méthode commune |
| `lib/campagne.js` | Orchestration : explorer, planifier, exécuter, contrôler, rapporter |
| `lib/outils.js`, `lib/page-actions.js` | Outils des agents et actions dans la page |
| `lib/garde-fous.js` | Domaines, production, actions sensibles, cartes |
| `lib/stockage.js` | Réglages, clés chiffrées, cartes du site, historique des coûts |

## Version démo en une page HTML

`demo/equipe-qa-demo.html` : le panneau complet dans une seule page, sur une boutique fictive
(Maison Lumen) avec de faux modèles Claude, OpenAI et Gemini. Aucun appel réseau, aucune clé.
Un sélecteur « Site » passe de la recette à la production pour voir l'alerte rouge.
Pour la régénérer après une modification : `node demo/construire.mjs`.
