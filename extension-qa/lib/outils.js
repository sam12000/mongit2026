// Outils que les agents peuvent appeler, et leur exécution dans l'onglet de recette.
// Chaque action passe par les garde-fous avant d'être exécutée.

import {
  instantanePage, decrireRef, cliquerRef, saisirRef, choisirRef, defiler, mesuresPerf, requeteDepuisPage,
} from './page-actions.js';
import { verifierAction, verifierRequete, etatOnglet, hoteDe } from './garde-fous.js';

const ref = { type: 'integer', description: "Numéro [n] de l'élément dans la dernière lecture de la page." };

export const OUTILS = {
  lire_page: { description: "Lit la page actuelle : URL, titres, messages, éléments utilisables numérotés [n], début du texte. À refaire après chaque action qui change la page.", schema: { type: 'object', properties: {} } },
  cliquer: { description: 'Clique sur un élément numéroté.', schema: { type: 'object', properties: { ref }, required: ['ref'] } },
  saisir: {
    description: 'Saisit du texte dans un champ (ou coche une case). valider=true soumet le formulaire.',
    schema: { type: 'object', properties: { ref, texte: { type: 'string' }, valider: { type: 'boolean' } }, required: ['ref', 'texte'] },
  },
  choisir: { description: "Choisit une option dans une liste déroulante.", schema: { type: 'object', properties: { ref, valeur: { type: 'string' } }, required: ['ref', 'valeur'] } },
  defiler: { description: 'Fait défiler la page.', schema: { type: 'object', properties: { sens: { type: 'string', enum: ['haut', 'bas'] } }, required: ['sens'] } },
  naviguer: { description: 'Ouvre une URL du site de recette (même domaine uniquement).', schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } },
  capture: { description: "Capture d'écran de la partie visible, comme preuve ou pour voir la mise en page. Coûte des jetons : à utiliser avec parcimonie.", schema: { type: 'object', properties: {} } },
  mesures_perf: { description: 'Mesures de performance de la page chargée (TTFB, LCP, ressources lentes).', schema: { type: 'object', properties: {} } },
  requete_api: {
    description: "Requête HTTP vers l'API du site de recette, avec la session du navigateur. GET libre ; POST, PUT, PATCH, DELETE demandent la validation de la personne.",
    schema: {
      type: 'object',
      properties: { methode: { type: 'string', enum: ['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'] }, url: { type: 'string' }, corps: { type: 'string', description: 'Corps JSON en texte, facultatif.' } },
      required: ['methode', 'url'],
    },
  },
  entetes_securite: { description: 'En-têtes de sécurité de la page (CSP, HSTS…) et attributs des cookies (Secure, HttpOnly, SameSite).', schema: { type: 'object', properties: {} } },
  terminer: {
    description: 'Termine la fiche et rend le résultat au format de la méthode commune.',
    schema: {
      type: 'object',
      properties: {
        resultat: { type: 'string', enum: ['RÉUSSI', 'ÉCHEC', 'NON VALIDE', 'BLOQUÉ'] },
        attendu_reformule: { type: 'string' },
        donnee_utilisee: { type: 'string', description: 'Donnée choisie et preuve, ou DONNÉE INTROUVABLE : …' },
        details: { type: 'string', description: 'Étapes, observé contre attendu.' },
        anomalies: { type: 'string', description: 'Gravité (bloquante / majeure / mineure) et reproduction, ou « aucune ».' },
      },
      required: ['resultat', 'attendu_reformule', 'donnee_utilisee', 'details', 'anomalies'],
    },
  },
};

export function outilsPour(noms, { captures }) {
  return noms
    .filter((n) => captures || n !== 'capture')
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

// ctx : { tabId, reglages, prod, confirmer(raison) -> Promise<bool>, preuves: [] }
export async function executerOutil(nom, args, ctx) {
  const avant = await chrome.tabs.get(ctx.tabId);
  const garde = { prod: ctx.prod, cartesTest: ctx.reglages.cartesTest || [] };

  const autoriser = async (verdict) => {
    if (verdict.decision === 'ok') return null;
    if (verdict.decision === 'confirmer' && await ctx.confirmer(verdict.raison)) return null;
    return `REFUSÉ PAR LES GARDE-FOUS : ${verdict.raison || 'action non validée par la personne.'}`;
  };

  switch (nom) {
    case 'lire_page':
      return { texte: await injecter(ctx.tabId, instantanePage, [ctx.reglages.maxElements || 120]) };

    case 'cliquer':
    case 'choisir':
    case 'saisir': {
      const desc = await injecter(ctx.tabId, decrireRef, [args.ref]);
      if (!desc) return { texte: `Élément ${args.ref} introuvable : appelle lire_page.` };
      const refus = await autoriser(verifierAction({ type: nom, libelle: desc.libelle, texte: args.texte || '' }, garde));
      if (refus) return { texte: refus };
      if (nom === 'saisir' && args.valider) {
        // Soumettre un formulaire revient à cliquer sur son bouton d'envoi.
        const refusEnvoi = await autoriser(verifierAction({ type: 'cliquer', libelle: desc.libelleEnvoi || 'envoyer le formulaire' }, garde));
        if (refusEnvoi) return { texte: refusEnvoi };
      }
      let res;
      if (nom === 'cliquer') res = await injecter(ctx.tabId, cliquerRef, [args.ref]);
      else if (nom === 'choisir') res = await injecter(ctx.tabId, choisirRef, [args.ref, args.valeur]);
      else res = await injecter(ctx.tabId, saisirRef, [args.ref, args.texte, !!args.valider]);
      const apres = await attendreChargement(ctx.tabId);
      return { texte: `${res.message}${await controlerDomaine(avant.url, apres.url, ctx)}` };
    }

    case 'defiler':
      return { texte: (await injecter(ctx.tabId, defiler, [args.sens])).message };

    case 'naviguer': {
      const cible = new URL(args.url, avant.url).href;
      if (hoteDe(cible) !== hoteDe(avant.url) && etatOnglet(cible, ctx.reglages).etat !== 'recette') {
        return { texte: `REFUSÉ PAR LES GARDE-FOUS : ${hoteDe(cible)} n'est pas un domaine de recette autorisé.` };
      }
      await chrome.tabs.update(ctx.tabId, { url: cible });
      const apres = await attendreChargement(ctx.tabId, 15000);
      return { texte: `Page ouverte : ${apres.url}${await controlerDomaine(avant.url, apres.url, ctx)}` };
    }

    case 'capture': {
      const dataUrl = await chrome.tabs.captureVisibleTab(avant.windowId, { format: 'jpeg', quality: 55 });
      ctx.preuves.push({ type: 'capture', dataUrl, url: avant.url, date: new Date().toISOString() });
      return { texte: `Capture enregistrée comme preuve n° ${ctx.preuves.length}.`, image: { mime: 'image/jpeg', base64: dataUrl.split(',')[1] } };
    }

    case 'mesures_perf':
      return { texte: await injecter(ctx.tabId, mesuresPerf) };

    case 'requete_api': {
      const url = new URL(args.url, avant.url).href;
      const refus = await autoriser(verifierRequete({ methode: args.methode, url }, ctx.reglages, avant.url));
      if (refus) return { texte: refus };
      const texte = await injecter(ctx.tabId, requeteDepuisPage, [args.methode, url, args.corps || null, null]);
      ctx.preuves.push({ type: 'requete', texte: `${args.methode} ${url}\n${texte.slice(0, 1500)}`, date: new Date().toISOString() });
      return { texte };
    }

    case 'entetes_securite':
      return { texte: await entetesSecurite(avant.url) };

    default:
      return { texte: `Outil inconnu : ${nom}` };
  }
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
