// Catalogue des modèles proposés et leurs prix publics (USD par million de jetons).
// Prix relevés le 2026-12-05 sur les pages officielles :
//   https://platform.claude.com/docs/en/about-claude/pricing
//   https://developers.openai.com/api/docs/pricing
//   https://ai.google.dev/gemini-api/docs/pricing (Gemini mis à jour le 2026-12-07 : 2.5 Flash fermé,
//   3.5 Flash abandonné ; prix repris de benchlm.ai/google/api-pricing)
//   https://docs.mistral.ai/inference/pricing (Mistral, relevé le 2026-12-05)
//   Groq : pas de prix publics sur groq.com/pricing ; repris de morphllm.com/groq-pricing (13 octobre 2026)
//   Ollama : modèles exécutés sur l'ordinateur, gratuits ; la qualité dépend du modèle installé.
// Les prix changent : ils sont modifiables dans les réglages (onglet Coûts).

export const DATE_PRIX = '2026-12-05';

// gamme : 'eco' = rapide et économique, 'raisonnement' = tâches longues ou délicates.
// vision : le modèle accepte des captures d'écran.
export const MODELES = [
  // Claude (Anthropic)
  { fournisseur: 'anthropic', id: 'claude-haiku-5-5', nom: 'Claude Haiku 5.5', gamme: 'eco', vision: true, entree: 0.10, sortie: 0.50, cacheLecture: 0.01 },
  { fournisseur: 'anthropic', id: 'claude-sonnet-5-5', nom: 'Claude Sonnet 5.5', gamme: 'raisonnement', vision: true, entree: 2.00, sortie: 10.00, cacheLecture: 0.10 },
  { fournisseur: 'anthropic', id: 'claude-opus-5-5', nom: 'Claude Opus 5.5', gamme: 'expert', vision: true, entree: 4.00, sortie: 20.00, cacheLecture: 0.20 },
  // OpenAI
  { fournisseur: 'openai', id: 'gpt-5-nano', nom: 'GPT-5 nano', gamme: 'eco', vision: true, entree: 0.05, sortie: 0.40 },
  { fournisseur: 'openai', id: 'gpt-6-luna', nom: 'GPT-6 Luna', gamme: 'eco', vision: true, entree: 0.10, sortie: 0.50 },
  { fournisseur: 'openai', id: 'gpt-5-mini', nom: 'GPT-5 mini', gamme: 'eco', vision: true, entree: 0.25, sortie: 2.00 },
  { fournisseur: 'openai', id: 'gpt-6.1-terra', nom: 'GPT-6.1 Terra', gamme: 'raisonnement', vision: true, entree: 1.00, sortie: 5.00 },
  { fournisseur: 'openai', id: 'gpt-6.2-sol', nom: 'GPT-6.2 Sol', gamme: 'expert', vision: true, entree: 2.00, sortie: 10.00 },
  // Gemini (Google)
  { fournisseur: 'gemini', id: 'gemini-2.5-flash-lite', nom: 'Gemini 2.5 Flash-Lite', gamme: 'eco', vision: true, entree: 0.10, sortie: 0.40 },
  { fournisseur: 'gemini', id: 'gemini-3.1-flash-lite', nom: 'Gemini 3.1 Flash-Lite', gamme: 'eco', vision: true, entree: 0.25, sortie: 1.50 },
  // Gemini 3.8 Flash : tarif de lancement jusqu'au 2026-12-31, puis 1,50 / 7,50.
  { fournisseur: 'gemini', id: 'gemini-3.8-flash', nom: 'Gemini 3.8 Flash', gamme: 'raisonnement', vision: true, entree: 0.75, sortie: 3.75 },
  { fournisseur: 'gemini', id: 'gemini-4-hydrogen', nom: 'Gemini 4 Hydrogen', gamme: 'expert', vision: true, entree: 1.50, sortie: 7.50 },
  // Mistral (alias « latest » de l'API)
  { fournisseur: 'mistral', id: 'ministral-8b-latest', nom: 'Ministral 8B', gamme: 'eco', vision: false, entree: 0.15, sortie: 0.15 },
  { fournisseur: 'mistral', id: 'mistral-small-latest', nom: 'Mistral Small', gamme: 'eco', vision: true, entree: 0.15, sortie: 0.60 },
  { fournisseur: 'mistral', id: 'mistral-large-latest', nom: 'Mistral Large', gamme: 'raisonnement', vision: true, entree: 0.70, sortie: 2.10 },
  // Groq
  { fournisseur: 'groq', id: 'openai/gpt-oss-20b', nom: 'GPT-OSS 20B (Groq)', gamme: 'eco', vision: false, entree: 0.075, sortie: 0.30 },
  { fournisseur: 'groq', id: 'openai/gpt-oss-120b', nom: 'GPT-OSS 120B (Groq)', gamme: 'raisonnement', vision: false, entree: 0.15, sortie: 0.60 },
  // Ollama (local, gratuit) : le nom doit correspondre à un modèle installé avec « ollama pull ».
  { fournisseur: 'ollama', id: 'qwen3:8b', nom: 'Qwen3 8B (local)', gamme: 'eco', vision: false, entree: 0, sortie: 0, local: true },
];

// cleEnv : variable du fichier .env qui porte la clé.
export const FOURNISSEURS = {
  anthropic: { nom: 'Claude (Anthropic)', cleEnv: 'ANTHROPIC_API_KEY' },
  openai: { nom: 'OpenAI', cleEnv: 'OPENAI_API_KEY' },
  gemini: { nom: 'Gemini (Google)', cleEnv: 'GEMINI_API_KEY' },
  mistral: { nom: 'Mistral', cleEnv: 'MISTRAL_API_KEY' },
  groq: { nom: 'Groq', cleEnv: 'GROQ_API_KEY' },
  ollama: { nom: 'Ollama (local, gratuit)', cleEnv: 'OLLAMA_ACTIF', sansCle: true },
};

export const ORDRE_GAMMES = ['eco', 'raisonnement', 'expert'];

export function gammeAuDessus(gamme) {
  return ORDRE_GAMMES[Math.min(ORDRE_GAMMES.indexOf(gamme) + 1, ORDRE_GAMMES.length - 1)];
}


// Coût de référence d'un appel typique d'agent : 4 jetons lus pour 1 écrit.
export function coutReference(m) {
  return 4 * m.entree + m.sortie;
}

export function trouverModele(fournisseur, id, prixPerso = {}) {
  const base = MODELES.find((m) => m.fournisseur === fournisseur && m.id === id)
    || { fournisseur, id, nom: id, gamme: 'eco', vision: false, entree: 0, sortie: 0, inconnu: true };
  const perso = prixPerso[`${fournisseur}:${id}`];
  return perso ? { ...base, ...perso } : base;
}

// Choisit le modèle le moins cher parmi les fournisseurs qui ont une clé,
// dans la gamme demandée ou au-dessus (jamais en dessous).
// Les modèles locaux gratuits ne sont choisis automatiquement que si la personne l'autorise
// (localAuto), car leur qualité est souvent plus faible.
export function moinsCher(gammeMin, fournisseursDispo, { vision = false, prixPerso = {}, localAuto = false } = {}) {
  const rangMin = ORDRE_GAMMES.indexOf(gammeMin);
  const candidats = MODELES
    .filter((m) => localAuto || !m.local)
    .map((m) => trouverModele(m.fournisseur, m.id, prixPerso))
    .filter((m) => fournisseursDispo.includes(m.fournisseur))
    .filter((m) => ORDRE_GAMMES.indexOf(m.gamme) >= rangMin)
    .filter((m) => !vision || m.vision)
    .sort((a, b) => coutReference(a) - coutReference(b));
  return candidats[0] || null;
}

// Coût en USD d'un appel à partir de l'usage normalisé renvoyé par un adaptateur.
export function calculerCout(modele, usage) {
  const parJeton = (prix) => (prix || 0) / 1e6;
  const lectureCache = modele.cacheLecture ?? modele.entree * 0.1;
  return usage.entree * parJeton(modele.entree)
    + (usage.cacheEcriture || 0) * parJeton(modele.entree * 1.25)
    + (usage.cacheLecture || 0) * parJeton(lectureCache)
    + usage.sortie * parJeton(modele.sortie);
}
