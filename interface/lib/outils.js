// Outils donnés aux agents et leur exécution, avec garde-fous et validation par la personne.

import { verifierAction, verifierRequete, hoteDe, estDomaineRecette } from './garde-fous.js';

export class ArretTache extends Error {}

const ref = { type: 'integer', description: 'Numéro [ref] de l\'élément, lu avec lire_page' };
const raison = { type: 'string', description: 'Pourquoi cette action, en une phrase (montré à la personne)' };

export const DEFINITIONS = {
  naviguer: { description: "Ouvre une adresse de l'outil testé (même domaine ou domaine de recette déclaré).", schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } },
  lire_page: { description: 'Lit la page courante : titre, texte et éléments interactifs numérotés [ref].', schema: { type: 'object', properties: {} } },
  capture: { description: "Capture d'écran de la page courante (preuve).", schema: { type: 'object', properties: {} } },
  cliquer: { description: 'Clique sur un élément. Validé par la personne avant exécution.', schema: { type: 'object', properties: { ref, raison }, required: ['ref', 'raison'] } },
  saisir: { description: 'Remplit un champ. Validé par la personne avant exécution. Marque QA-AUTO- sur toute donnée créée.', schema: { type: 'object', properties: { ref, texte: { type: 'string' }, raison }, required: ['ref', 'texte', 'raison'] } },
  choisir: { description: "Choisit une option d'une liste déroulante. Validé par la personne.", schema: { type: 'object', properties: { ref, valeur: { type: 'string' }, raison }, required: ['ref', 'valeur', 'raison'] } },
  requete_http: {
    description: "Envoie une requête HTTP à l'outil testé. Les requêtes qui écrivent (POST, PUT, PATCH, DELETE) sont validées par la personne.",
    schema: { type: 'object', properties: { methode: { type: 'string', description: 'GET, POST, PUT, PATCH, DELETE ou HEAD' }, url: { type: 'string' }, entetes_json: { type: 'string', description: 'En-têtes en JSON, facultatif' }, corps: { type: 'string', description: 'Corps de la requête, facultatif' }, raison }, required: ['methode', 'url'] },
  },
  audit_accessibilite: { description: 'Audit automatique de la page courante (langue, titre, alternatives, étiquettes, noms accessibles, titres).', schema: { type: 'object', properties: {} } },
  mesures_perf: { description: 'Temps de chargement de la page courante (TTFB, DOM prêt, chargement, poids).', schema: { type: 'object', properties: {} } },
  entetes_securite: { description: "En-têtes de sécurité et attributs des cookies d'une adresse.", schema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] } },
  demander: { description: 'Pose une question à la personne, en dernier recours après 3 pistes.', schema: { type: 'object', properties: { question: { type: 'string' }, essaye: { type: 'string' }, proposition: { type: 'string' } }, required: ['question', 'essaye', 'proposition'] } },
};

export function outilsPour(noms, outilFin) {
  const liste = noms.filter((n) => DEFINITIONS[n]).map((n) => ({ nom: n, ...DEFINITIONS[n] }));
  if (outilFin) liste.push(outilFin);
  return liste;
}

const ENTETES_SECURITE = ['strict-transport-security', 'content-security-policy', 'x-content-type-options', 'x-frame-options', 'referrer-policy', 'permissions-policy'];

function domaineAutorise(url, ctx) {
  const hote = hoteDe(url);
  return hote && (hote === hoteDe(ctx.cible) || estDomaineRecette(hote, ctx.reglages));
}

// ctx : { navigateur, cible, reglages, prod, agent, tache, valider(action), questionner(q), fetchFn, preuve(p) }
export async function executerOutil(nom, args, ctx) {
  const nav = ctx.navigateur;
  const fetchFn = ctx.fetchFn || globalThis.fetch;
  const json = (o) => ({ texte: JSON.stringify(o, null, 1).slice(0, 8000) });

  const valider = async (action) => {
    const v = action.verif;
    if (v.niveau === 'refuser') return { refus: `REFUSÉ par les garde-fous : ${v.raison}` };
    const d = await ctx.valider({ ...action, niveau: v.niveau, avertissement: v.raison || '' });
    if (d.decision === 'arreter') throw new ArretTache('Tâche arrêtée par la personne.');
    if (d.decision === 'refuser') return { refus: `REFUSÉ par la personne${d.commentaire ? ` : ${d.commentaire}` : ''}. Ne répète pas cette action.` };
    return { ok: true, valeurModifiee: d.valeur };
  };

  switch (nom) {
    case 'naviguer': {
      if (!domaineAutorise(args.url, ctx)) return { texte: `REFUSÉ : domaine hors de l'outil testé (${hoteDe(args.url) || args.url}).` };
      return json(await nav.ouvrir(args.url));
    }
    case 'lire_page': {
      const p = await nav.lirePage();
      const elements = p.elements.map((e) => `[${e.ref}] ${e.type} « ${e.libelle} »${e.href ? ` → ${e.href}` : ''}${e.options ? ` options: ${e.options.join(' | ')}` : ''}${e.obligatoire ? ' (obligatoire)' : ''}`).join('\n');
      return { texte: `TITRE : ${p.titre}\nURL : ${p.url}\n${p.remarque ? `${p.remarque}\n` : ''}ÉLÉMENTS :\n${elements}\nTEXTE :\n${p.texte}` };
    }
    case 'capture': {
      const image = await nav.capture();
      ctx.preuve?.({ type: 'capture', url: nav.url(), image });
      return { texte: 'Capture prise.', image: ctx.vision ? image : undefined };
    }
    case 'cliquer':
    case 'saisir':
    case 'choisir': {
      const libelle = nav.libelle(args.ref);
      const texte = nom === 'saisir' ? String(args.texte ?? '') : String(args.valeur ?? '');
      const verif = verifierAction({ type: nom, libelle, texte }, { prod: ctx.prod, cartesTest: ctx.reglages.cartesTest || [] });
      const v = await valider({ type: nom, libelle, valeur: texte, raison: args.raison || '', url: nav.url(), verif });
      if (v.refus) return { texte: v.refus };
      const valeur = v.valeurModifiee ?? texte;
      if (nom === 'cliquer') return json(await nav.cliquer(args.ref));
      if (nom === 'saisir') {
        if (/QA-AUTO-/.test(valeur)) ctx.donneeCreee?.(valeur);
        return json({ ...(await nav.saisir(args.ref, valeur)), valeur });
      }
      return json(await nav.choisir(args.ref, valeur));
    }
    case 'requete_http': {
      const methode = String(args.methode || 'GET').toUpperCase();
      const verif = verifierRequete({ methode, url: args.url }, ctx.reglages, ctx.cible);
      if (verif.niveau === 'refuser') return { texte: `REFUSÉ par les garde-fous : ${verif.raison}` };
      let corps = args.corps;
      if (!['GET', 'HEAD'].includes(methode)) {
        const v = await valider({ type: 'requete_http', libelle: `${methode} ${args.url}`, valeur: corps || '', raison: args.raison || '', url: args.url, verif });
        if (v.refus) return { texte: v.refus };
        corps = v.valeurModifiee ?? corps;
        if (/QA-AUTO-/.test(corps || '')) ctx.donneeCreee?.(`${methode} ${args.url}`);
      }
      let entetes = {};
      try { entetes = args.entetes_json ? JSON.parse(args.entetes_json) : {}; } catch { return { texte: 'entetes_json invalide.' }; }
      const debut = Date.now();
      const rep = await fetchFn(args.url, { method: methode, headers: { 'content-type': 'application/json', ...entetes }, body: ['GET', 'HEAD'].includes(methode) ? undefined : corps });
      const texte = methode === 'HEAD' ? '' : (await rep.text()).slice(0, 5000);
      const resultat = { statut: rep.status, duree_ms: Date.now() - debut, type: rep.headers.get('content-type'), corps: texte };
      ctx.preuve?.({ type: 'http', requete: `${methode} ${args.url}`, statut: rep.status, extrait: texte.slice(0, 500) });
      return json(resultat);
    }
    case 'audit_accessibilite': return json(await nav.auditAccessibilite());
    case 'mesures_perf': return json(await nav.mesuresPerf());
    case 'entetes_securite': {
      if (!domaineAutorise(args.url, ctx)) return { texte: 'REFUSÉ : domaine hors de l\'outil testé.' };
      const rep = await fetchFn(args.url, { method: 'GET', redirect: 'manual' });
      const entetes = Object.fromEntries(ENTETES_SECURITE.map((h) => [h, rep.headers.get(h) || 'ABSENT']));
      const cookies = (rep.headers.getSetCookie?.() || []).map((c) => ({
        nom: c.split('=')[0], secure: /;\s*secure/i.test(c), httponly: /;\s*httponly/i.test(c), samesite: c.match(/samesite=(\w+)/i)?.[1] || 'ABSENT',
      }));
      return json({ statut: rep.status, entetes, cookies });
    }
    case 'demander': {
      const reponse = await ctx.questionner({ question: args.question, essaye: args.essaye, proposition: args.proposition });
      return { texte: `RÉPONSE DE LA PERSONNE : ${reponse}` };
    }
    default: return { texte: `Outil inconnu : ${nom}` };
  }
}
