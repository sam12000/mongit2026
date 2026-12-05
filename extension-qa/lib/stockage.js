// Stockage local de l'extension (chrome.storage.local : jamais synchronisé avec le compte Google).
// Les clés API peuvent être chiffrées avec un mot de passe (AES-GCM, clé dérivée par PBKDF2).

export const REGLAGES_DEFAUT = {
  domainesRecette: [],
  domainesProd: [],
  agents: {}, // réglages propres à chaque agent (voir parametresAgent dans campagne.js)
  plafondTest: 0.5, // USD
  captures: false, // les captures d'écran coûtent des jetons : désactivées par défaut
  maxTours: 15,
  maxElements: 120,
  cartesTest: ['4242 4242 4242 4242', '4000 0000 0000 0002', '5555 5555 5555 4444'],
  prixPerso: {},
  openaiBaseUrl: '',
};

export async function lireReglages() {
  const { reglages } = await chrome.storage.local.get('reglages');
  return { ...REGLAGES_DEFAUT, ...(reglages || {}) };
}

export async function ecrireReglages(reglages) {
  await chrome.storage.local.set({ reglages });
}

// ---------- Clés API ----------

const enc = new TextEncoder();
const dec = new TextDecoder();
const versB64 = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf)));
const deB64 = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));

async function deriverCle(motDePasse, sel) {
  const base = await crypto.subtle.importKey('raw', enc.encode(motDePasse), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'PBKDF2', salt: sel, iterations: 250000, hash: 'SHA-256' },
    base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

export async function chiffrer(objet, motDePasse) {
  const sel = crypto.getRandomValues(new Uint8Array(16));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cle = await deriverCle(motDePasse, sel);
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, cle, enc.encode(JSON.stringify(objet)));
  return { chiffre: true, sel: versB64(sel), iv: versB64(iv), data: versB64(data) };
}

export async function dechiffrer(paquet, motDePasse) {
  const cle = await deriverCle(motDePasse, deB64(paquet.sel));
  try {
    const clair = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: deB64(paquet.iv) }, cle, deB64(paquet.data));
    return JSON.parse(dec.decode(clair));
  } catch {
    throw new Error('Mot de passe incorrect.');
  }
}

export async function lirePaquetCles() {
  const { cles } = await chrome.storage.local.get('cles');
  return cles || { chiffre: false, anthropic: '', openai: '', gemini: '' };
}

export async function enregistrerCles(cles, motDePasse) {
  const propres = { anthropic: cles.anthropic || '', openai: cles.openai || '', gemini: cles.gemini || '' };
  const paquet = motDePasse ? await chiffrer(propres, motDePasse) : { chiffre: false, ...propres };
  await chrome.storage.local.set({ cles: paquet });
}

// ---------- Profil de chaque application (réutilisé pour ne pas réexplorer à chaque test) ----------
// { profil: texte de l'explorateur, comptes: comptes de test déclarés, recettes: [comment créer une donnée], date }

export async function lireProfil(hote) {
  const { profils = {} } = await chrome.storage.local.get('profils');
  return profils[hote] || null;
}

export async function ecrireProfil(hote, maj) {
  const { profils = {} } = await chrome.storage.local.get('profils');
  profils[hote] = { profil: '', comptes: '', recettes: [], ...(profils[hote] || {}), ...maj, date: new Date().toISOString() };
  await chrome.storage.local.set({ profils });
  return profils[hote];
}

// Texte complet transmis aux agents.
export function texteProfil(p) {
  if (!p) return '';
  return [
    p.profil,
    p.comptes ? `COMPTES DE TEST DÉCLARÉS :\n${p.comptes}` : '',
    p.recettes?.length ? `COMMENT CRÉER (appris lors des tests précédents) :\n- ${p.recettes.join('\n- ')}` : '',
  ].filter(Boolean).join('\n\n');
}

// ---------- Historique des coûts ----------

export async function lireHistorique() {
  const { historique = [] } = await chrome.storage.local.get('historique');
  return historique;
}

export async function ajouterHistorique(entree) {
  const historique = await lireHistorique();
  historique.unshift(entree);
  await chrome.storage.local.set({ historique: historique.slice(0, 30) });
}
