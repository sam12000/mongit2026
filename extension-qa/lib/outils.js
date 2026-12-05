// Outils que les agents peuvent appeler, et leur exécution dans l'onglet de recette.
// Chaque action passe par les garde-fous avant d'être exécutée.

import {
  instantanePage, decrireRef, cliquerRef, saisirRef, choisirRef, defiler, mesuresPerf, requeteDepuisPage,
  surligner, auditAccessibilite,
} from './page-actions.js';
import { verifierAction, verifierRequete, etatOnglet, hoteDe } from './garde-fous.js';

const ref = { type: 'integer', description: "Numéro [n] de l'élément dans la dernière lecture de la page." };
const raison = { type: 'string', description: "Pourquoi cette action, en une phrase, avec l'étape de la méthode. Montré à la personne qui valide." };

export const OUTILS = {
  lire_page: { description: "Lit la page actuelle : URL, titres, messages, éléments utilisables numérotés [n], début du texte. À refaire après chaque action qui change la page.", schema: { type: 'object', properties: {} } },
  cliquer: { description: 'Clique sur un élément numéroté (validé par la personne).', schema: { type: 'object', properties: { ref, raison }, required: ['ref', 'raison'] } },
  saisir: {
    description: 'Saisit du texte dans un champ ou coche une case (validé par la personne). valider=true soumet le formulaire.',
    schema: { type: 'object', properties: { ref, texte: { type: 'string' }, valider: { type: 'boolean' }, raison }, required: ['ref', 'texte', 'raison'] },
  },
  choisir: { description: 'Choisit une option dans une liste déroulante (validé par la personne).', schema: { type: 'object', properties: { ref, valeur: { type: 'string' }, raison }, required: ['ref', 'valeur', 'raison'] } },
  defiler: { description: 'Fait défiler la page.', schema: { type: 'object', properties: { sens: { type: 'string', enum: ['haut', 'bas'] } }, required: ['sens'] } },
  naviguer: { description: "Ouvre une URL de l'application de recette (validé par la personne).", schema: { type: 'object', properties: { url: { type: 'string' }, raison }, required: ['url', 'raison'] } },
  capture: { description: "Capture d'écran de la partie visible, comme preuve. Coûte des jetons : avec parcimonie.", schema: { type: 'object', properties: {} } },
  mesures_perf: { description: 'Mesures de performance de la page chargée (TTFB, LCP, ressources lentes).', schema: { type: 'object', properties: {} } },
  audit_accessibilite: { description: "Contrôles d'accessibilité automatiques de la page (alt, libellés, noms, titres, contrastes, langue).", schema: { type: 'object', properties: {} } },
  requete_api: {
    description: "Requête HTTP vers l'API de recette, avec la session du navigateur (validée par la personne).",
    schema: {
      type: 'object',
      properties: { methode: { type: 'string', enum: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] }, url: { type: 'string' }, corps: { type: 'string', description: 'Corps JSON en texte, facultatif.' }, raison },
      required: ['methode', 'url', 'raison'],
    },
  },
  entetes_securite: { description: 'En-têtes de sécurité de la page (CSP, HSTS…) et attributs des cookies (Secure, HttpOnly, SameSite).', schema: { type: 'object', properties: {} } },
  demander: {
    description: "En dernier recours seulement, après plusieurs pistes sans succès : pose une question précise à la personne.",
    schema: {
      type: 'object',
      properties: { question: { type: 'string' }, essais: { type: 'string', description: 'Les pistes déjà essayées.' }, proposition: { type: 'string', description: 'Ce que tu proposes de faire.' } },
      required: ['question', 'essais'],
    },
  },
  terminer: {
    description: 'Termine la fiche et rend le résultat au format de la méthode commune.',
    schema: {
      type: 'object',
      properties: {
        resultat: { type: 'string', enum: ['RÉUSSI', 'ÉCHEC', 'NON VALIDE', 'BLOQUÉ'] },
        attendu_reformule: { type: 'string' },
        donnee_utilisee: { type: 'string', description: 'Donnée utilisée, trouvée ou fabriquée, et preuve.' },
        details: { type: 'string', description: 'Étapes et pistes essayées, observé contre attendu.' },
        anomalies: { type: 'string', description: 'Gravité (bloquante / majeure / mineure) et reproduction, ou « aucune ».' },
        donnees_creees: { type: 'array', items: { type: 'string' }, description: 'Données QA-AUTO- créées pendant la fiche, avec où les trouver.' },
        recette_creation: { type: 'string', description: "Comment la donnée a été créée, pour le profil de l'application." },
      },
      required: ['resultat', 'attendu_reformule', 'donnee_utilisee', 'details', 'anomalies'],
    },
  },
};

// Outils dont chaque appel est montré à la personne pour validation.
export const OUTILS_VALIDES = ['cliquer', 'saisir', 'choisir', 'naviguer', 'requete_api'];

export class ArretFiche extends Error {}

export function outilsPour(noms, { captures }) {
  return noms
    .filter((n) => OUTILS[n] && (captures || n !== 'capture'))
    .map((nom) => ({ nom, description: OUTILS[nom].description, schema: OUTILS[nom].schema }));
}

// ---------- Exécution (API Chrome) ----------

async function injecter(tabId, func, args = []) {
  const [res] = await chrome.scripting.executeScript({ target: { tabId }, func, args });
  return res?.result;
}

async function attendreChargement(tabId, delaiMax = 8000) {
  const debut = Date.now();
  await new Promise((r) => setTimeout(r, 400));
  while (Date.now() - debut < delaiMax) {
    const onglet = await chrome.tabs.get(tabId);
    if (onglet.status === 'complete') return onglet;
    await new Promise((r) => setTimeout(r, 250));
  }
  return chrome.tabs.get(tabId);
}

const RANG = { normal: 0, risque: 1, refuser: 2 };
const pire = (a, b) => (RANG[b.niveau] > RANG[a.niveau] ? b : a);

// Décrit l'action en clair pour la carte de validation, et calcule son niveau.
async function preparerAction(nom, args, ctx, urlOnglet) {
  const garde = { prod: ctx.prod, cartesTest: ctx.reglages.cartesTest || [] };
  if (nom === 'naviguer') {
    const cible = new URL(args.url, urlOnglet).href;
    if (hoteDe(cible) !== hoteDe(urlOnglet) && etatOnglet(cible, ctx.reglages).etat !== 'recette') {
      return { verdict: { niveau: 'refuser', raison: `${hoteDe(cible)} n'est pas un domaine de recette autorisé.` } };
    }
    return { description: `Ouvrir ${cible}`, verdict: verifierAction({ type: 'naviguer' }, garde) };
  }
  if (nom === 'requete_api') {
    const url = new URL(args.url, urlOnglet).href;
    return {
      description: `Requête ${args.methode} ${url}${args.corps ? ` avec ${String(args.corps).slice(0, 200)}` : ''}`,
      verdict: verifierRequete({ methode: args.methode, url }, ctx.reglages, urlOnglet),
    };
  }
  const desc = await injecter(ctx.tabId, decrireRef, [args.ref]);
  if (!desc) return { introuvable: true };
  let verdict = verifierAction({ type: nom, libelle: desc.libelle, texte: args.texte || '' }, garde);
  let description;
  if (nom === 'cliquer') description = `Cliquer sur ${desc.tag === 'a' ? 'le lien' : 'le bouton'} « ${desc.libelle} »`;
  if (nom === 'choisir') description = `Choisir « ${args.valeur} » dans la liste « ${desc.libelle} »`;
  if (nom === 'saisir') {
    description = `Saisir « ${args.texte} » dans « ${desc.libelle || `champ ${args.ref}`} »`;
    if (args.valider) {
      description += ` puis envoyer le formulaire${desc.libelleEnvoi ? ` (« ${desc.libelleEnvoi} »)` : ''}`;
      verdict = pire(verdict, verifierAction({ type: 'cliquer', libelle: desc.libelleEnvoi || 'envoyer le formulaire' }, garde));
    }
  }
  return { description, verdict };
}

// Champs que la personne peut modifier sur la carte, selon l'outil.
const MODIFIABLES = { saisir: ['texte'], choisir: ['valeur'], naviguer: ['url'], requete_api: ['url', 'corps'] };

// ctx : { tabId, reglages, prod, agent, ficheId, valider(carte) -> Promise<{decision, args?}>, preuves: [], alerte? }
export async function executerOutil(nom, argsAgent, ctx) {
  const avant = await chrome.tabs.get(ctx.tabId);
  let args = { ...argsAgent };

  if (OUTILS_VALIDES.includes(nom)) {
    let prep = await preparerAction(nom, args, ctx, avant.url);
    if (prep.introuvable) return { texte: `Élément ${args.ref} introuvable : appelle lire_page.` };
    if (prep.verdict.niveau === 'refuser') return { texte: `REFUSÉ PAR LES GARDE-FOUS : ${prep.verdict.raison}` };
    if (args.ref != null) await injecter(ctx.tabId, surligner, [args.ref]);
    const choix = await ctx.valider({
      agent: ctx.agent, ficheId: ctx.ficheId, outil: nom, description: prep.description,
      raison: args.raison || '(raison non donnée)', niveau: prep.verdict.niveau, avertissement: prep.verdict.raison || '',
      modifiables: Object.fromEntries((MODIFIABLES[nom] || []).map((k) => [k, args[k] ?? ''])),
    });
    if (args.ref != null) await injecter(ctx.tabId, surligner, [null]).catch(() => {});
    if (choix.decision === 'arreter') throw new ArretFiche('Fiche arrêtée par la personne.');
    if (choix.decision === 'refuser') {
      return { texte: `REFUSÉ PAR LA PERSONNE : « ${prep.description} ». Ne refais pas cette action : cherche une autre piste.${choix.commentaire ? ` Commentaire : ${choix.commentaire}` : ''}` };
    }
    if (choix.decision === 'modifier') {
      args = { ...args, ...choix.args };
      prep = await preparerAction(nom, args, ctx, avant.url);
      if (prep.introuvable) return { texte: `Élément ${args.ref} introuvable : appelle lire_page.` };
      if (prep.verdict.niveau === 'refuser') return { texte: `REFUSÉ PAR LES GARDE-FOUS : ${prep.verdict.raison}` };
    }
    const modif = choix.decision === 'modifier' ? ` (modifiée par la personne : ${JSON.stringify(choix.args)})` : '';
    const res = await executerValide(nom, args, ctx, avant);
    return { texte: `${res}${modif}` };
  }

  switch (nom) {
    case 'lire_page':
      return { texte: await injecter(ctx.tabId, instantanePage, [ctx.reglages.maxElements || 120]) };
    case 'defiler':
      return { texte: (await injecter(ctx.tabId, defiler, [args.sens])).message };
    case 'capture': {
      const dataUrl = await chrome.tabs.captureVisibleTab(avant.windowId, { format: 'jpeg', quality: 55 });
      ctx.preuves.push({ type: 'capture', dataUrl, url: avant.url, date: new Date().toISOString() });
      return { texte: `Capture enregistrée comme preuve n° ${ctx.preuves.length}.`, image: { mime: 'image/jpeg', base64: dataUrl.split(',')[1] } };
    }
    case 'mesures_perf':
      return { texte: await injecter(ctx.tabId, mesuresPerf) };
    case 'audit_accessibilite':
      return { texte: await injecter(ctx.tabId, auditAccessibilite) };
    case 'entetes_securite':
      return { texte: await entetesSecurite(avant.url) };
    default:
      return { texte: `Outil inconnu : ${nom}` };
  }
}

async function executerValide(nom, args, ctx, avant) {
  if (nom === 'naviguer') {
    const cible = new URL(args.url, avant.url).href;
    await chrome.tabs.update(ctx.tabId, { url: cible });
    const apres = await attendreChargement(ctx.tabId, 15000);
    return `Page ouverte : ${apres.url}${await controlerDomaine(avant.url, apres.url, ctx)}`;
  }
  if (nom === 'requete_api') {
    const url = new URL(args.url, avant.url).href;
    const texte = await injecter(ctx.tabId, requeteDepuisPage, [args.methode, url, args.corps || null, null]);
    ctx.preuves.push({ type: 'requete', texte: `${args.methode} ${url}\n${texte.slice(0, 1500)}`, date: new Date().toISOString() });
    return texte;
  }
  let res;
  if (nom === 'cliquer') res = await injecter(ctx.tabId, cliquerRef, [args.ref]);
  else if (nom === 'choisir') res = await injecter(ctx.tabId, choisirRef, [args.ref, args.valeur]);
  else res = await injecter(ctx.tabId, saisirRef, [args.ref, args.texte, !!args.valider]);
  const apres = await attendreChargement(ctx.tabId);
  return `${res.message}${await controlerDomaine(avant.url, apres.url, ctx)}`;
}

async function controlerDomaine(urlAvant, urlApres, ctx) {
  if (hoteDe(urlAvant) === hoteDe(urlApres)) return '';
  const { etat, hote } = etatOnglet(urlApres, ctx.reglages);
  if (etat === 'recette') return `\nLa page a changé de domaine : ${hote} (recette autorisée).`;
  // Page de paiement tierce ou sortie du site : on revient en arrière et on prévient.
  await chrome.tabs.goBack(ctx.tabId).catch(() => {});
  ctx.alerte?.(`Sortie du domaine de recette vers ${hote} : retour à la page précédente.`);
  return `\nATTENTION : la page est partie vers ${hote}, domaine non autorisé. Retour en arrière effectué. Si c'est un paiement tiers, signale-le comme BLOQUÉ.`;
}

async function entetesSecurite(url) {
  const lignes = [];
  try {
    const rep = await fetch(url, { method: 'GET', credentials: 'omit', redirect: 'manual' });
    const cles = ['content-security-policy', 'strict-transport-security', 'x-frame-options', 'x-content-type-options', 'referrer-policy', 'permissions-policy'];
    lignes.push(`Statut : ${rep.status}`);
    for (const k of cles) lignes.push(`${k} : ${rep.headers.get(k) || 'ABSENT'}`);
  } catch (e) {
    lignes.push(`En-têtes illisibles : ${e.message}`);
  }
  try {
    const cookies = await chrome.cookies.getAll({ url });
    lignes.push(`Cookies (${cookies.length}) :`);
    for (const c of cookies) {
      lignes.push(`- ${c.name} : Secure=${c.secure} HttpOnly=${c.httpOnly} SameSite=${c.sameSite}`);
    }
  } catch (e) {
    lignes.push(`Cookies illisibles : ${e.message}`);
  }
  lignes.push(`Page en HTTPS : ${url.startsWith('https:')}`);
  return lignes.join('\n');
}
