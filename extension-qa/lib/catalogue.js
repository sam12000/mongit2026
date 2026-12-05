// Catalogue des modèles proposés et leurs prix publics (USD par million de jetons).
// Prix relevés le 2026-12-05 sur les pages officielles :
//   https://platform.claude.com/docs/en/about-claude/pricing
//   https://developers.openai.com/api/docs/pricing
//   https://ai.google.dev/gemini-api/docs/pricing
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
  { fournisseur: 'gemini', id: 'gemini-2.5-flash', nom: 'Gemini 2.5 Flash', gamme: 'raisonnement', vision: true, entree: 0.30, sortie: 2.50 },
  { fournisseur: 'gemini', id: 'gemini-3.5-flash', nom: 'Gemini 3.5 Flash', gamme: 'expert', vision: true, entree: 1.50, sortie: 9.00 },
];

export const FOURNISSEURS = {
  anthropic: 'Claude (Anthropic)',
  openai: 'OpenAI',
  gemini: 'Gemini (Google)',
};

const ORDRE_GAMMES = ['eco', 'raisonnement', 'expert'];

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
export function moinsCher(gammeMin, fournisseursDispo, { vision = false, prixPerso = {} } = {}) {
  const rangMin = ORDRE_GAMMES.indexOf(gammeMin);
  const candidats = MODELES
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
