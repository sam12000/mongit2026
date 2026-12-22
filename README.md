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

Pour utiliser Ollama comme moteur de Claude Code lui-même, voir le
[guide Ollama](#guide--utiliser-claude-code-avec-ollama-modèle-local).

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

## Guide : utiliser Claude Code avec Ollama (modèle local)

Deux usages d'Ollama sont possibles et ne sont **pas** à confondre :

| Usage | Rôle d'Ollama | Où c'est configuré |
|-------|---------------|--------------------|
| **A. Outil délégué** | Claude reste le modèle principal, Ollama répond à `ask_free_llm` | `FREE_LLM_PROVIDER=ollama` (voir plus haut) |
| **B. Moteur de Claude Code** | Un modèle local remplace Claude : tout tourne sur votre machine | `ANTHROPIC_BASE_URL` (ce guide) |

Ce guide décrit l'usage **B**. Dans ce cas, aucune donnée ne quitte votre
ordinateur et il n'y a pas de quota, mais les modèles locaux sont nettement
moins performants que Claude : prévoyez des tâches simples à moyennes.

### Prérequis

- **Ollama 0.14 ou plus récent** (`ollama --version`), installé depuis ollama.com.
- **Claude Code** installé (`curl -fsSL https://claude.ai/install.sh | bash` sous
  macOS, Linux ou WSL ; `irm https://claude.ai/install.ps1 | iex` sous PowerShell).
- **De la mémoire** : c'est la contrainte principale (voir le tableau ci-dessous).
  Un modèle qui ne tient pas en mémoire vive ou en mémoire GPU devient très lent.
- Un modèle gérant les **appels d'outils** et un **contexte d'au moins 32 000 jetons**
  (Claude Code envoie de longues instructions : un petit contexte donne des
  réponses incohérentes).

### Choisir son modèle selon sa mémoire

Les tailles sont approximatives et varient selon la quantification. Vérifiez
la taille réelle sur la page du modèle dans la bibliothèque Ollama.

| Mémoire disponible (RAM ou GPU) | Modèle conseillé | Remarque |
|---------------------------------|------------------|----------|
| 32 Go ou plus | `qwen3-coder` (30B) | Recommandé par Ollama pour le code ; téléchargement d'environ 19 Go |
| 16 à 24 Go | `gpt-oss:20b` | Bon compromis, gère les outils |
| 8 à 16 Go | `qwen3:8b` ou `qwen2.5-coder:7b` | Plus léger, qualité réduite sur les gros projets |
| Moins de 8 Go | modèle **cloud** Ollama (ex. `glm-4.7:cloud`) | Tourne chez Ollama, pas en local ; compte Ollama requis |

### Étapes

1. **Télécharger le modèle**
   ```bash
   ollama pull qwen3-coder
   ```
2. **Vérifier que le serveur tourne** (sous macOS et Windows, l'application
   Ollama le lance déjà ; sinon `ollama serve` dans un autre terminal)
   ```bash
   curl http://localhost:11434
   # doit répondre : Ollama is running
   ```
3. **Augmenter le contexte** avant de lancer le serveur (la valeur par défaut est
   trop basse pour Claude Code)
   ```bash
   OLLAMA_CONTEXT_LENGTH=32768 ollama serve
   ```
   Avec l'application de bureau, réglez plutôt « Context length » dans ses paramètres.
4. **Pointer Claude Code vers Ollama** dans le terminal où vous le lancez
   ```bash
   export ANTHROPIC_BASE_URL=http://localhost:11434
   export ANTHROPIC_AUTH_TOKEN=ollama
   export ANTHROPIC_API_KEY=""
   ```
   `ANTHROPIC_AUTH_TOKEN` doit être renseigné mais Ollama l'ignore : n'importe
   quelle valeur convient. Il n'y a ni clé à créer, ni secret à protéger.
5. **Lancer Claude Code avec le modèle**
   ```bash
   claude --model qwen3-coder
   ```
   Pour ne pas retaper les variables, mettez-les dans un script ou un alias
   (par exemple `alias claude-local='ANTHROPIC_BASE_URL=http://localhost:11434 ANTHROPIC_AUTH_TOKEN=ollama ANTHROPIC_API_KEY="" claude --model qwen3-coder'`).
   Votre `claude` habituel reste ainsi connecté à Claude.

### Limites à connaître

- L'API compatible d'Ollama ne gère pas tout : `tool_choice`, le comptage de
  jetons exact, le cache de prompt et les PDF ne sont pas pris en charge.
- Les réponses sont plus lentes et moins fiables que celles de Claude,
  surtout avec un modèle de 7 à 8 milliards de paramètres.
- Le serveur MCP `free-llm` de ce dépôt reste utilisable en parallèle, mais
  déléguer à Ollama alors qu'Ollama est déjà le moteur n'apporte rien.

### Dépannage spécifique à Ollama

- **`connection refused` ou `Unable to connect`** : le serveur Ollama n'est pas
  lancé, ou `ANTHROPIC_BASE_URL` est faux. Testez `curl http://localhost:11434`.
- **`model not found`** : le nom passé à `--model` doit correspondre exactement à
  `ollama list`. Lancez d'abord `ollama pull <modèle>`.
- **Claude Code demande de se connecter** : les variables ne sont pas exportées
  dans ce terminal. Vérifiez avec `echo $ANTHROPIC_BASE_URL`.
- **Très lent, ou le disque et la RAM saturent** : le modèle est trop gros pour
  votre mémoire. Passez au palier inférieur du tableau ci-dessus.
- **Réponses qui se répètent, oublient les consignes ou ignorent les outils** :
  contexte trop court (reprenez l'étape 3) ou modèle trop petit.
- **Erreur liée à un nom de modèle `claude-…`** : copiez votre modèle sous ce nom
  avec `ollama cp qwen3-coder claude-sonnet-4-5`, puis relancez.
- **Vérifier ce qui est chargé** : `ollama ps` indique le modèle, sa taille et
  s'il tourne sur le GPU ou sur le processeur.

Sources : [Ollama et Claude Code](https://ollama.com/blog/claude) et
[compatibilité API Anthropic](https://github.com/ollama/ollama/blob/main/docs/api/anthropic-compatibility.mdx).

## Dépannage

- **« Clé manquante »** : la variable de clé du fournisseur n'est pas définie
  dans le terminal d'où vous lancez `claude`.
- **Erreur 429** : quota gratuit atteint. Attendez, ou changez de fournisseur.
- **Modèle introuvable** : définissez `FREE_LLM_MODEL` avec un modèle actuel.
- **Ollama (outil délégué)** : lancez `ollama serve` et `ollama pull llama3.2` avant.
  Pour utiliser Ollama comme moteur de Claude Code, voir le guide ci-dessus.

## Sécurité

- Les clés ne sont lues que depuis les variables d'environnement.
- `.env` est ignoré par git ; `.env.example` sert de modèle sans clé.
- Ce que vous envoyez au LLM gratuit part chez ce fournisseur : n'y mettez
  pas de données sensibles (les offres gratuites peuvent servir à
  l'entraînement de leurs modèles).
