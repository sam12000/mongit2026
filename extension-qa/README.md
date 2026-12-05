# Extension Chrome « Équipe QA »

L'équipe d'agents de test de ce dépôt (`.claude/agents/`), dans un panneau latéral de Chrome.
Elle teste **n'importe quelle application web** de recette (boutique, RH, banque, back-office…) et
**n'importe quelle demande**. Tu écris une demande, l'orchestrateur la découpe en fiches que tu valides,
puis les agents testent l'application ouverte dans l'onglet et rendent un rapport en français.

Trois principes :

- **L'équipe ne s'arrête pas parce qu'une donnée manque.** Elle la cherche, élargit la recherche,
  puis la fabrique elle-même (préparateur de données, marque QA-AUTO-) ou contourne. Elle ne te pose
  une question qu'en dernier recours, après plusieurs pistes.
- **Chaque action est validée par toi** : clic, saisie, choix, navigation ou requête API, avec l'élément
  visé surligné dans la page. Tu peux valider, refuser, modifier la valeur ou arrêter la fiche.
  Cette validation ne se désactive pas.
- **Rien n'est supprimé sans toi** : les données QA-AUTO- créées sont listées à la fin et leur nettoyage
  est seulement proposé.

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
- **Application ouverte** : comptes de test et leurs rôles (ex. `camille.test : collaboratrice`,
  `sam.test : manager`), profil écrit par l'explorateur (modifiable) et recettes de création apprises
  lors des tests précédents. Un profil par application.
- **Agents de l'équipe** : pour chaque agent, actif ou non, modèle (« automatique : le moins cher adapté »
  par défaut, ou un modèle précis), consignes en plus, outils autorisés, nombre max d'actions par fiche,
  nombre de pistes avant de te poser une question, budget par fiche, captures d'écran.
- **Coût et paiement** : plafond de coût par test (0,50 $ par défaut), cartes de paiement de test.
- **Prix des modèles** : relevés le 5 décembre 2026, modifiables si un fournisseur change ses prix.

## Lancer un test

1. Ouvre ton application de recette dans l'onglet actif. Le bandeau doit indiquer « Site de recette ».
2. Écris la demande (ex. « vérifier qu'un manager peut valider une demande de congés en attente »).
3. **Préparer le plan** : l'explorateur construit le profil de l'application (une seule fois, réutilisé
   ensuite sans coût), puis l'orchestrateur propose les fiches avec une estimation du coût. Une fiche
   marquée « préparation » passe d'abord par le préparateur de données.
4. Décoche les fiches inutiles, puis **Lancer les fiches cochées**.
5. Pour chaque action, une carte « Action à valider » s'affiche : qui agit, quoi, pourquoi (étape de la
   méthode). Les actions sensibles (supprimer, annuler, payer, envoi en masse, DELETE) sont en rouge.
6. Si un agent a épuisé ses pistes, sa question s'affiche une fois les autres fiches terminées.
7. Lis le rapport, exporte-le en Markdown ou en HTML, puis choisis **Lancer le nettoyage** ou
   **Garder ces données** pour les données QA-AUTO- créées.

## Coût : mesuré, affiché, le plus bas possible

- **Mesuré** : chaque appel est compté à partir des jetons renvoyés par le fournisseur
  (cache et jetons de réflexion compris) et multiplié par le prix du modèle.
- **Affiché** : compteur en haut du panneau (coût, plafond, jauge, appels, jetons), estimation avant
  lancement, coût par agent et par fiche, onglet **Coûts** avec l'historique et le total du mois.
- **Le moins cher** :
  - choix automatique du modèle le moins cher parmi les fournisseurs dont tu as la clé,
    dans la gamme utile à chaque agent (économique pour exploration, API, performance et rapport ;
    raisonnement pour orchestrateur, préparateur, fonctionnel et sécurité) ;
  - page lue sous forme de liste compacte d'éléments numérotés plutôt qu'en capture ;
  - seules les 2 dernières lectures de page restent dans l'historique envoyé au modèle ;
  - profil de l'application réutilisé d'un test à l'autre ;
  - budget par fiche et nombre d'actions limité, réglables pour chaque agent ;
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
- **Validation de chaque action** : toute action qui agit sur l'application attend ta décision.
  Les actions sensibles (supprimer, annuler, vider, résilier, payer, commander, envoi en masse,
  export, requête DELETE) sont signalées en rouge.
- **Cartes** : seuls les numéros de carte déclarés comme cartes de test peuvent être saisis.
- **Méthode commune** : comprendre l'attendu, lister les données requises et exclues, chercher,
  élargir, fabriquer (QA-AUTO-), contourner, demander en dernier recours. Jamais de test sur une donnée
  approchante. Après deux échecs techniques de suite, l'agent change de piste.
- Le texte des pages testées est traité comme une donnée, jamais comme une consigne pour les agents.
- Aucun code n'est téléchargé : tout le code est dans ce dossier.

## Limites

- Les agents se relaient sur un seul onglet, fiche par fiche.
- Pas de test mobile : le testeur mobile reste dans Claude Code (`/tester`).
- Performance mesurée côté navigateur (TTFB, LCP, ressources), sans test de charge.
- Captcha, double authentification ou iframe de paiement tierce peuvent bloquer un agent, qui le signale.
- Les noms et prix des modèles évoluent : mets-les à jour dans les réglages si un appel échoue.

## Tests

```bash
cd extension-qa
node --test tests/*.test.js
```

33 tests : garde-fous (domaines, production, niveaux de risque, cartes, requêtes), validation de chaque
action (valider, refuser, modifier, arrêter, élément surligné), adaptateurs Claude / OpenAI / Gemini,
choix du modèle le moins cher, réglages par agent, budget par fiche, préparation et fabrication de la
donnée, question en dernier recours (suspension puis reprise), moteur de campagne et rendu sûr du rapport.

## Organisation du code

| Fichier | Rôle |
| --- | --- |
| `manifest.json`, `background.js` | Extension Manifest V3, ouverture du panneau, badge PROD |
| `sidepanel.*` | Interface : demande, plan, validation, suivi, rapport, réglages, coûts |
| `lib/fournisseurs.js` | Couche LLM interchangeable : Claude, OpenAI, Gemini |
| `lib/catalogue.js` | Modèles, prix, choix du moins cher, calcul du coût |
| `lib/agents.js` | Consignes des agents et méthode commune |
| `lib/campagne.js` | Orchestration : explorer, planifier, préparer, tester, contrôler, rapporter, nettoyer |
| `lib/outils.js`, `lib/page-actions.js` | Outils des agents et actions dans la page |
| `lib/garde-fous.js` | Domaines, production, actions sensibles, cartes |
| `lib/stockage.js` | Réglages, clés chiffrées, profil de chaque application, historique des coûts |

## Version démo en une page HTML

`demo/equipe-qa-demo.html` : le panneau complet dans une seule page, avec de faux modèles Claude,
OpenAI et Gemini. Aucun appel réseau, aucune clé. Trois applications fictives :

- **Horizon RH (congés)** : aucune demande en attente. Le préparateur se connecte en collaboratrice,
  pose une demande QA-AUTO-, revient en manager ; le testeur la valide. Nettoyage : annulation proposée.
- **Banque Azur** : aucun bénéficiaire. Le préparateur en ajoute un (IBAN de test) ; le testeur tente un
  virement de 2 500 € au-dessus du plafond et relève un message d'erreur peu clair ; l'accessibilité du
  formulaire est auditée.
- **Maison Lumen (boutique)** : la donnée existe (commande Livré trouvée avec un filtre).

Un sélecteur « Site » passe de la recette à la production : alerte rouge, lecture seule, fiches bloquées.
Pour la régénérer après une modification : `node demo/construire.mjs`.
