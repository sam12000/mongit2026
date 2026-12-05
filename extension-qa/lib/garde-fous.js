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

const MOTS_DESTRUCTIFS = /\b(supprimer|suppression|effacer|delete|remove|retirer|vider|clear|r[ée]silier|d[ée]sinscri\w*|unsubscribe|d[ée]sactiver|fermer (mon|le) compte|annuler (la|ma|cette) commande|cancel( order)?|rembourser|refund)\b/i;
const MOTS_PAIEMENT = /\b(payer|paiement|pay( now)?|acheter|buy|commander|valider (la|ma) commande|confirmer (la|ma) commande|confirmer (le )?paiement|place order|checkout)\b/i;

// Décide si une action sur la page peut être faite.
// Retourne { decision: 'ok' | 'confirmer' | 'refuser', raison }
export function verifierAction({ type, libelle = '', texte = '' }, { prod = false, cartesTest = [] } = {}) {
  const lecture = ['lire_page', 'capture', 'defiler', 'attendre', 'mesures_perf', 'entetes_securite'].includes(type);
  if (lecture) return { decision: 'ok' };

  if (type === 'saisir') {
    const chiffres = texte.replace(/[\s-]/g, '');
    if (/^\d{13,19}$/.test(chiffres) && !cartesTest.map((c) => c.replace(/[\s-]/g, '')).includes(chiffres)) {
      return { decision: 'refuser', raison: 'Numéro de carte qui ne fait pas partie des cartes de test déclarées.' };
    }
  }

  if (prod) {
    if (type === 'naviguer') return { decision: 'ok' };
    if (type === 'cliquer' && !MOTS_DESTRUCTIFS.test(libelle) && !MOTS_PAIEMENT.test(libelle)) return { decision: 'ok' };
    return { decision: 'refuser', raison: 'Production : seules la lecture, la navigation et les clics sans effet sont permis.' };
  }

  if (type === 'cliquer' || type === 'choisir') {
    if (MOTS_DESTRUCTIFS.test(libelle)) return { decision: 'confirmer', raison: `Action qui peut supprimer ou annuler : « ${libelle} ».` };
    if (MOTS_PAIEMENT.test(libelle)) return { decision: 'confirmer', raison: `Action de paiement ou de commande : « ${libelle} ».` };
  }
  return { decision: 'ok' };
}

// Requêtes API du testeur API : lecture libre, écriture sur confirmation, rien hors recette.
export function verifierRequete({ methode = 'GET', url }, reglages, urlOnglet) {
  const hote = hoteDe(url);
  if (!hote || hote !== hoteDe(urlOnglet) && !estDomaineRecette(hote, reglages)) {
    return { decision: 'refuser', raison: `Domaine non autorisé : ${hote || url}` };
  }
  if (etatOnglet(url, reglages).etat === 'prod') {
    return ['GET', 'HEAD'].includes(methode.toUpperCase())
      ? { decision: 'ok' }
      : { decision: 'refuser', raison: 'Production : requêtes en lecture seule.' };
  }
  if (['GET', 'HEAD', 'OPTIONS'].includes(methode.toUpperCase())) return { decision: 'ok' };
  return { decision: 'confirmer', raison: `Requête ${methode.toUpperCase()} qui peut modifier des données : ${url}` };
}
