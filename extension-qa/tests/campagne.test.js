import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campagne, allegerHistorique, modelePourAgent } from '../lib/campagne.js';
import { markdownVersHtml } from '../lib/markdown.js';

const reglages = { modeCout: 'moins-cher', modeles: {}, plafondTest: 0.5, captures: false, maxTours: 6, prixPerso: {} };
const cles = { anthropic: 'k', openai: '', gemini: '' };
const usage = { entree: 1000, sortie: 100, cacheEcriture: 0, cacheLecture: 0 };
const rep = (texte, appels = []) => ({ texte, appels, usage, brut: { fournisseur: 'anthropic', data: [] } });

// Faux modèle : répond selon l'agent (reconnu par ses consignes système).
function fauxModele({ invalideUneFois = false } = {}) {
  let controles = 0;
  const journal = [];
  const appeler = async ({ systeme, messages, modele }) => {
    journal.push(modele);
    const dernier = messages.at(-1).contenu.at(-1);
    if (systeme.startsWith("Tu es l'explorateur")) {
      if (dernier.type === 'texte') return rep('', [{ id: 'e1', nom: 'lire_page', args: {} }]);
      return rep('', [{ id: 'e2', nom: 'terminer', args: { resultat: 'RÉUSSI', attendu_reformule: '-', donnee_utilisee: '-', details: 'OÙ TROUVER QUOI : Mes commandes, filtre statut', anomalies: 'aucune' } }]);
    }
    if (systeme.startsWith("Tu es l'orchestrateur")) {
      const t = messages[0].contenu[0].texte;
      if (t.startsWith('DEMANDE')) {
        return rep(`Voici : {"comprehension":"commande Livré","fiches":[{"id":"F1","titre":"Repasser une commande","agent":"testeur-e2e-web","attendu":"commande Livré recommandée","donnees_requises":"commande Livré","donnees_exclues":"En cours, Annulée","critere":"panier rempli"},{"id":"F2","titre":"Inconnu","agent":"agent-imaginaire","attendu":"","donnees_requises":"","donnees_exclues":"","critere":""}]}`);
      }
      controles += 1;
      const valide = !(invalideUneFois && controles === 1);
      return rep(`{"controles":[{"id":"F1","valide":${valide},"remarque":"commande En cours utilisée"}]}`);
    }
    if (systeme.startsWith('Tu es le testeur de bout en bout')) {
      if (dernier.type === 'texte') return rep('Je lis la page', [{ id: 'w1', nom: 'lire_page', args: {} }]);
      return rep('', [{ id: 'w2', nom: 'terminer', args: { resultat: 'RÉUSSI', attendu_reformule: 'commande Livré', donnee_utilisee: 'commande #1042 Livré', details: 'ok', anomalies: 'aucune' } }]);
    }
    if (systeme.startsWith('Tu es le rapporteur')) return rep('# Rapport\n\n| Fiche | Résultat |\n| --- | --- |\n| F1 | RÉUSSI |');
    throw new Error(`agent inattendu : ${systeme.slice(0, 40)}`);
  };
  appeler.journal = journal;
  return appeler;
}

const executer = async (nom) => ({ texte: nom === 'lire_page' ? '[1] bouton « Mes commandes »' : 'ok' });

test('campagne complète : exploration, plan, fiche, contrôle, rapport, coût mesuré', async () => {
  const evenements = [];
  const appeler = fauxModele();
  const c = new Campagne({ reglages, cles, deps: { appeler, executer, lirePage: async () => 'page', evenement: (e) => evenements.push(e) } });
  const carte = await c.explorer('recette.boutique.fr', 'repasser une commande');
  assert.match(carte, /OÙ TROUVER QUOI/);
  const plan = await c.planifier('repasser une commande', carte);
  assert.equal(plan.fiches.length, 1, "la fiche confiée à un agent inconnu est écartée");
  const { resultats, rapport } = await c.executerPlan({ plan, carte, demande: 'repasser', hote: 'recette.boutique.fr' });
  assert.equal(resultats.F1.resultat, 'RÉUSSI');
  assert.equal(resultats.F1.controle, 'valide');
  assert.match(rapport, /# Rapport/);
  assert.ok(c.cout.total > 0);
  assert.equal(c.cout.appels, 7); // 2 exploration + 1 plan + 2 fiche + 1 contrôle + 1 rapport
  assert.ok(evenements.some((e) => e.type === 'cout'));
  // Mode le moins cher avec seulement Claude : Haiku pour l'exploration, Sonnet pour l'orchestrateur.
  assert.equal(appeler.journal[0], 'claude-haiku-5-5');
  assert.equal(appeler.journal[2], 'claude-sonnet-5-5');
});

test('une fiche non valide est relancée une fois avec la remarque', async () => {
  const appeler = fauxModele({ invalideUneFois: true });
  const consignes = [];
  const espion = async (args) => { if (args.systeme.startsWith('Tu es le testeur') && args.messages.length === 1) consignes.push(args.messages[0].contenu[0].texte); return appeler(args); };
  const c = new Campagne({ reglages, cles, deps: { appeler: espion, executer, lirePage: async () => 'page' } });
  const plan = await c.planifier('repasser', 'carte');
  const { resultats } = await c.executerPlan({ plan, carte: 'carte', demande: 'repasser', hote: 'h' });
  assert.equal(consignes.length, 2);
  assert.match(consignes[1], /REMARQUE DE L'ORCHESTRATEUR.*commande En cours utilisée/);
  assert.match(resultats.F1.controle, /relancée/);
});

test('plafond de coût : arrêt et rapport de secours sans nouvel appel', async () => {
  const appeler = fauxModele();
  const c = new Campagne({ reglages: { ...reglages, plafondTest: 0.000001 }, cles, deps: { appeler, executer, lirePage: async () => 'page' } });
  const plan = { fiches: [{ id: 'F1', titre: 'T', agent: 'testeur-e2e-web', attendu: '', donnees_requises: '', donnees_exclues: '', critere: '' }] };
  c.cout.total = 1; // déjà au-dessus du plafond
  const { resultats, rapport } = await c.executerPlan({ plan, carte: '', demande: 'd', hote: 'h' });
  assert.equal(resultats.F1.resultat, 'BLOQUÉ');
  assert.match(resultats.F1.details, /Plafond/);
  assert.match(rapport, /version courte/);
  assert.equal(appeler.journal.length, 0);
});

test('deux échecs de suite : consigne de terminer BLOQUÉ', async () => {
  let vu = false;
  const appeler = async ({ messages }) => {
    const textes = messages.at(-1).contenu.filter((x) => x.type === 'texte').map((x) => x.texte).join(' ');
    if (textes.includes('Deux échecs')) { vu = true; return rep('', [{ id: 'z', nom: 'terminer', args: { resultat: 'BLOQUÉ', attendu_reformule: '', donnee_utilisee: '', details: 'bloqué', anomalies: '' } }]); }
    return rep('', [{ id: `c${messages.length}`, nom: 'cliquer', args: { ref: 99 } }]);
  };
  const exec = async () => ({ texte: 'Élément 99 introuvable : appelle lire_page.' });
  const c = new Campagne({ reglages, cles, deps: { appeler, executer: exec, lirePage: async () => '' } });
  const r = await c.boucleAgent('testeur-e2e-web', 'fiche', 'F1');
  assert.ok(vu);
  assert.equal(r.resultat, 'BLOQUÉ');
});

test('historique allégé : seules les 2 dernières lectures de page restent entières', () => {
  const lecture = (i) => ({ role: 'user', contenu: [{ type: 'resultat', idAppel: `l${i}`, nom: 'lire_page', texte: `page ${i}` }] });
  const msgs = [lecture(1), lecture(2), lecture(3)];
  allegerHistorique(msgs);
  assert.match(msgs[0].contenu[0].texte, /retirée/);
  assert.equal(msgs[2].contenu[0].texte, 'page 3');
});

test('mode manuel : le modèle choisi est utilisé, avec repli si sa clé manque', () => {
  const r = { ...reglages, modeCout: 'manuel', modeles: { 'rapporteur-qa': { fournisseur: 'openai', modele: 'gpt-5-mini' }, 'testeur-api': { fournisseur: 'anthropic', modele: 'claude-opus-5-5' } } };
  assert.equal(modelePourAgent('testeur-api', r, cles).id, 'claude-opus-5-5');
  assert.equal(modelePourAgent('rapporteur-qa', r, cles).id, 'claude-haiku-5-5');
  assert.throws(() => modelePourAgent('testeur-api', reglages, { anthropic: '' }), /Aucune clé/);
});

test('le rapport échappe le HTML venu du site testé', () => {
  const html = markdownVersHtml('# Titre\n\n| A | B |\n| --- | --- |\n| <script>x</script> | **gras** |\n\n- point');
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<strong>gras<\/strong>/);
  assert.match(html, /<table>/);
  assert.match(html, /<li>point<\/li>/);
});
