// Garde-fous : domaines autorisés, détection de la production, actions destructives.
// Module pur (sans API Chrome) pour pouvoir être testé avec node --test.

const MARQUEURS_RECETTE = [
  'recette', 'staging', 'stage', 'preprod', 'pre-prod', 'test', 'qa', 'dev', 'uat',
  'sandbox', 'demo', 'integration', 'int', 'local', 'localhost',
];

export function hoteDe(url) {
  try { return new URL(url).hostname.toLowerCase(); } catch { return ''; }
}

function correspond(hote, domaine) {
  const d = domaine.trim().toLowerCase().replace(/^\*\./, '').replace(/^https?:\/\//, '').replace(/\/.*$/, '');
  return d && (hote === d || hote.endsWith(`.${d}`));
}

export function estDomaineRecette(hote, reglages) {
  return (reglages.domainesRecette || []).some((d) => correspond(hote, d));
}

export function estDomaineProdDeclare(hote, reglages) {
  return (reglages.domainesProd || []).some((d) => correspond(hote, d));
}

// Vrai si l'hôte ressemble à de la production : déclaré comme tel,
// ou sans aucun marqueur de recette dans son nom et non listé en recette.
export function ressembleProd(hote, reglages) {
  if (!hote) return false;
  if (estDomaineProdDeclare(hote, reglages)) return true;
  if (estDomaineRecette(hote, reglages)) return false;
  if (/^(\d+\.){3}\d+$/.test(hote)) return false;
  const morceaux = hote.split(/[.-]/);
  // « recette2 » ou « qa » comptent, « intermarche » ou « devis » non.
  return !morceaux.some((p) => MARQUEURS_RECETTE.includes(p.replace(/\d+$/, '')));
}

// État de l'onglet vu par l'extension.
//   'recette'   : domaine autorisé, tests possibles
//   'prod'      : production (déclarée ou supposée) : alerte rouge, lecture seule après confirmation
//   'inconnu'   : domaine non autorisé : il faut l'ajouter dans les réglages
//   'interdit'  : page non testable (chrome://, extension, fichier…)
export function etatOnglet(url, reglages) {
  if (!/^https?:/.test(url || '')) return { etat: 'interdit', hote: '' };
  const hote = hoteDe(url);
  if (estDomaineProdDeclare(hote, reglages)) return { etat: 'prod', hote };
  if (estDomaineRecette(hote, reglages)) return { etat: 'recette', hote };
  return { etat: ressembleProd(hote, reglages) ? 'prod' : 'inconnu', hote };
}

const MOTS_DESTRUCTIFS = /\b(supprimer|suppression|effacer|delete|remove|retirer|vider|clear|purger|r[ée]silier|d[ée]sinscri\w*|unsubscribe|d[ée]sactiver|fermer (mon|le) compte|annuler (la|ma|cette) (commande|demande|r[ée]servation|inscription)|cancel( order)?|rembourser|refund)\b/i;
const MOTS_PAIEMENT = /\b(payer|paiement|pay( now)?|acheter|buy|commander|valider (la|ma) commande|confirmer (la|ma) commande|confirmer (le )?paiement|place order|checkout)\b/i;
const MOTS_MASSE_ENVOI = /\b(tout s[ée]lectionner|pour tous|en masse|bulk|select all|envoyer (un |l'|le |les )?(e-?mail|mail|sms|message|newsletter|notification)s?|send (email|sms)|exporter|export)\b/i;

// Niveau d'une action avant de la montrer à la personne (qui valide TOUTES les actions).
// Retourne { niveau: 'normal' | 'risque' | 'refuser', raison }
//   normal  : carte de validation ordinaire
//   risque  : carte rouge avec avertissement (suppression, paiement, masse, envoi réel)
//   refuser : interdit même si la personne valide (carte non test, écriture en production)
export function verifierAction({ type, libelle = '', texte = '' }, { prod = false, cartesTest = [] } = {}) {
  const lecture = ['lire_page', 'capture', 'defiler', 'mesures_perf', 'entetes_securite', 'audit_accessibilite'].includes(type);
  if (lecture) return { niveau: 'normal' };

  if (type === 'saisir') {
    const chiffres = texte.replace(/[\s-]/g, '');
    if (/^\d{13,19}$/.test(chiffres) && !cartesTest.map((c) => c.replace(/[\s-]/g, '')).includes(chiffres)) {
      return { niveau: 'refuser', raison: 'Numéro de carte qui ne fait pas partie des cartes de test déclarées.' };
    }
  }

  const sensible = MOTS_DESTRUCTIFS.test(libelle) || MOTS_PAIEMENT.test(libelle) || MOTS_MASSE_ENVOI.test(libelle);
  if (prod) {
    if (type === 'naviguer') return { niveau: 'normal' };
    if (type === 'cliquer' && !sensible) return { niveau: 'normal' };
    return { niveau: 'refuser', raison: 'Production : seules la lecture, la navigation et les clics sans effet sont permis.' };
  }

  if (type === 'cliquer' || type === 'choisir') {
    if (MOTS_DESTRUCTIFS.test(libelle)) return { niveau: 'risque', raison: `Peut supprimer ou annuler des données : « ${libelle} ».` };
    if (MOTS_PAIEMENT.test(libelle)) return { niveau: 'risque', raison: `Paiement ou commande : « ${libelle} ». Seules les cartes de test sont acceptées.` };
    if (MOTS_MASSE_ENVOI.test(libelle)) return { niveau: 'risque', raison: `Action en masse, envoi réel ou export : « ${libelle} ».` };
  }
  return { niveau: 'normal' };
}

// Requêtes API : uniquement vers la recette ; DELETE signalé comme risqué ; lecture seule en production.
export function verifierRequete({ methode = 'GET', url }, reglages, urlOnglet) {
  const hote = hoteDe(url);
  const m = methode.toUpperCase();
  if (!hote || (hote !== hoteDe(urlOnglet) && !estDomaineRecette(hote, reglages))) {
    return { niveau: 'refuser', raison: `Domaine non autorisé : ${hote || url}` };
  }
  if (etatOnglet(url, reglages).etat === 'prod') {
    return ['GET', 'HEAD'].includes(m) ? { niveau: 'normal' } : { niveau: 'refuser', raison: 'Production : requêtes en lecture seule.' };
  }
  if (m === 'DELETE') return { niveau: 'risque', raison: `Requête DELETE : suppression de données (${url}).` };
  return { niveau: 'normal' };
}
