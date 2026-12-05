# free-llm : donner à Claude un LLM gratuit comme outil

Claude reste le modèle principal. Ce petit serveur MCP lui ajoute un outil
`ask_free_llm` pour **déléguer des tâches simples** (résumer, traduire,
reformuler, classer, deuxième avis) à un LLM **gratuit**.

> Analogie : Claude est le chef de projet ; le LLM gratuit est un assistant
> à qui il confie les tâches répétitives.

## Fournisseurs pris en charge

| `FREE_LLM_PROVIDER` | Clé à définir        | Modèle par défaut                         | Où obtenir la clé          |
|---------------------|----------------------|-------------------------------------------|----------------------------|
| `groq` (défaut)     | `GROQ_API_KEY`       | `llama-3.3-70b-versatile`                 | console.groq.com           |
| `gemini`            | `GEMINI_API_KEY`     | `gemini-2.5-flash`                        | aistudio.google.com        |
| `openrouter`        | `OPENROUTER_API_KEY` | `meta-llama/llama-3.3-70b-instruct:free`  | openrouter.ai              |
| `mistral`           | `MISTRAL_API_KEY`    | `mistral-small-latest`                    | console.mistral.ai         |
| `ollama` (local)    | aucune               | `llama3.2`                                | ollama.com                 |

Les modèles gratuits et les quotas changent souvent. Si un modèle n'existe
plus, changez-le avec `FREE_LLM_MODEL`.

## Installation (étape par étape)

1. **Cloner le dépôt et installer les dépendances**
   ```bash
   git clone https://github.com/sam12000/mongit2026.git
   cd mongit2026
   pip install -r requirements.txt
   ```

2. **Créer une clé gratuite** chez un fournisseur (par exemple Groq).

3. **Exporter la clé dans votre terminal** (ne jamais l'écrire dans un fichier commité)
   ```bash
   export FREE_LLM_PROVIDER=groq
   export GROQ_API_KEY="votre_cle"
   ```
   Pour la rendre permanente, ajoutez ces lignes à `~/.bashrc` ou `~/.zshrc`.

4. **Lancer Claude Code depuis le dossier du dépôt**
   ```bash
   claude
   ```
   Le fichier `.mcp.json` déclare le serveur `free-llm`. Claude Code vous
   demande de l'approuver la première fois. Vérifiez avec `/mcp`.

### Variante : l'ajouter pour tous vos projets

```bash
claude mcp add free-llm --scope user \
  -e FREE_LLM_PROVIDER=groq -e GROQ_API_KEY="votre_cle" \
  -- python3 /chemin/vers/mongit2026/free_llm_mcp.py
```

## Utilisation : exemples de demandes à Claude

- « Demande à `ask_free_llm` de résumer ce fichier en 5 points. »
- « Utilise le LLM gratuit pour traduire ce README en anglais. »
- « Demande un deuxième avis au LLM gratuit sur cette fonction. »
- « Quel LLM gratuit est configuré ? » (appelle `free_llm_info`)

## Outils exposés

| Outil           | Paramètres                                                    | Rôle                               |
|-----------------|---------------------------------------------------------------|------------------------------------|
| `ask_free_llm`  | `prompt`, `system`, `model`, `temperature`, `max_tokens`      | Envoie la demande, renvoie le texte |
| `free_llm_info` | aucun                                                         | Affiche fournisseur et modèle       |

## Dépannage

- **« Clé manquante »** : la variable de clé du fournisseur n'est pas définie
  dans le terminal d'où vous lancez `claude`.
- **Erreur 429** : quota gratuit atteint. Attendez, ou changez de fournisseur.
- **Modèle introuvable** : définissez `FREE_LLM_MODEL` avec un modèle actuel.
- **Ollama** : lancez `ollama serve` et `ollama pull llama3.2` avant.

## Sécurité

- Les clés ne sont lues que depuis les variables d'environnement.
- `.env` est ignoré par git ; `.env.example` sert de modèle sans clé.
- Ce que vous envoyez au LLM gratuit part chez ce fournisseur : n'y mettez
  pas de données sensibles (les offres gratuites peuvent servir à
  l'entraînement de leurs modèles).

## Orchestre d'agents de test (toute solution informatique)

Une équipe d'agents Claude Code qui teste de bout en bout n'importe quelle solution
informatique (site web, application mobile, API, logiciel), sans être liée à un métier.

1. Vous renseignez l'outil à tester.
2. L'orchestrateur l'analyse, dresse la carte de ses composants fonctionnels et vous propose
   l'orchestre : agents utiles, mission de chacun, modèle, coût estimé. Vous validez.
3. Chaque agent découpe sa mission en petites tâches : une vérification ciblée sur un composant.
4. L'orchestrateur assemble les résultats dans une matrice de couverture, relance ce qui
   manque et remet le rapport.

| Agent | Rôle | Modèle |
|---|---|---|
| qa-orchestrateur | analyse, propose l'orchestre, assemble la couverture | Sonnet |
| explorateur-app | carte des composants, où trouver chaque donnée | Sonnet |
| preparateur-donnees | trouve ou fabrique la donnée exacte (QA-AUTO-) | Sonnet |
| testeur-fonctionnel | cas nominaux, erreurs, droits, parcours de bout en bout | Sonnet |
| testeur-api | endpoints, codes retour, schémas, droits | Sonnet |
| testeur-mobile | parcours et situations mobiles | Sonnet |
| testeur-limites | valeurs extrêmes, doubles clics, coupures | Haiku |
| testeur-accessibilite | RGAA / WCAG AA, clavier | Haiku |
| testeur-perf | temps de réponse, charge légère | Haiku |
| auditeur-securite | contrôles sécurité non destructifs | Sonnet |
| rapporteur-qa | rapport final et matrice | Haiku |

L'orchestrateur n'appelle que les agents utiles à l'outil testé.

Utilisation, dans Claude Code à la racine du dépôt :

```
/tester https://recette.exemple.fr tout tester
/tester https://api.recette.exemple.fr/openapi.json vérifier les droits par rôle
```

Tous les agents suivent `.claude/qa/methode-commune.md`.

### Interface web avec d'autres LLM que Claude

Le dossier `interface/` donne la même équipe dans une page web locale, avec le choix du LLM
pour chaque agent (Claude, OpenAI, Gemini, Mistral, Groq, Ollama). Mode d'emploi :
[interface/README.md](interface/README.md).
