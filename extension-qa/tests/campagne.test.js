import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campagne, allegerHistorique, modelePourAgent, parametresAgent } from '../lib/campagne.js';
import { consignesSysteme } from '../lib/agents.js';
import { markdownVersHtml } from '../lib/markdown.js';

const reglages = { agents: {}, plafondTest: 0.5, captures: false, maxTours: 6, prixPerso: {} };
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
        return rep(`Voici : {"comprehension":"commande Livré","fiches":[{"id":"F1","titre":"Repasser une commande","agent":"testeur-fonctionnel","attendu":"commande Livré recommandée","donnees_requises":"commande Livré","donnees_exclues":"En cours, Annulée","critere":"panier rempli"},{"id":"F2","titre":"Inconnu","agent":"agent-imaginaire","attendu":"","donnees_requises":"","donnees_exclues":"","critere":""}]}`);
      }
      controles += 1;
      const valide = !(invalideUneFois && controles === 1);
      return rep(`{"controles":[{"id":"F1","valide":${valide},"remarque":"commande En cours utilisée"}]}`);
    }
    if (systeme.startsWith('Tu es le testeur fonctionnel')) {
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
  const { resultats, rapport } = await c.executerPlan({ plan, profil: carte, demande: 'repasser', hote: 'recette.boutique.fr' });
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
  const { resultats } = await c.executerPlan({ plan, profil: 'carte', demande: 'repasser', hote: 'h' });
  assert.equal(consignes.length, 2);
  assert.match(consignes[1], /REMARQUE DE L'ORCHESTRATEUR.*commande En cours utilisée/);
  assert.match(resultats.F1.controle, /relancée/);
});

test('plafond de coût : arrêt et rapport de secours sans nouvel appel', async () => {
  const appeler = fauxModele();
  const c = new Campagne({ reglages: { ...reglages, plafondTest: 0.000001 }, cles, deps: { appeler, executer, lirePage: async () => 'page' } });
  const plan = { fiches: [{ id: 'F1', titre: 'T', agent: 'testeur-fonctionnel', attendu: '', donnees_requises: '', donnees_exclues: '', critere: '' }] };
  c.cout.total = 1; // déjà au-dessus du plafond
  const { resultats, rapport } = await c.executerPlan({ plan, profil: '', demande: 'd', hote: 'h' });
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
  const r = await c.boucleAgent('testeur-fonctionnel', 'fiche', 'F1');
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

test('réglages par agent : modèle choisi (repli si sa clé manque), consignes, outils, désactivation', () => {
  const r = { ...reglages, agents: {
    'rapporteur-qa': { modele: { fournisseur: 'openai', modele: 'gpt-5-mini' } },
    'testeur-api': { modele: { fournisseur: 'anthropic', modele: 'claude-opus-5-5' }, consignes: 'Teste aussi en anglais', outils: ['requete_api'] },
    'testeur-perf': { actif: false },
  } };
  assert.equal(modelePourAgent('testeur-api', r, cles).id, 'claude-opus-5-5');
  assert.equal(modelePourAgent('rapporteur-qa', r, cles).id, 'claude-haiku-5-5');
  assert.throws(() => modelePourAgent('testeur-api', reglages, { anthropic: '' }), /Aucune clé/);
  const p = parametresAgent('testeur-api', r);
  assert.deepEqual(p.outils, ['requete_api', 'terminer'], 'terminer reste toujours disponible');
  assert.match(consignesSysteme('testeur-api', p), /CONSIGNES DE LA PERSONNE POUR CET AGENT :\nTeste aussi en anglais/);
  const c = new Campagne({ reglages: r, cles, deps: {} });
  assert.ok(!c.agentsActifs().includes('testeur-perf'));
});

test('budget par fiche : la fiche s’arrête en BLOQUÉ quand son budget est atteint', async () => {
  const r = { ...reglages, agents: { 'testeur-fonctionnel': { budgetFiche: 0.0001 } } };
  const appeler = async () => rep('', [{ id: `x${Math.random()}`, nom: 'lire_page', args: {} }]);
  const c = new Campagne({ reglages: r, cles, deps: { appeler, executer, lirePage: async () => '' } });
  const f = { id: 'F1', titre: 'T', agent: 'testeur-fonctionnel', attendu: '', donnees_requises: '', donnees_exclues: '', critere: '' };
  const res = await c.executerFiches([f], '');
  assert.equal(res.F1.resultat, 'BLOQUÉ');
  assert.match(res.F1.details, /Budget de la fiche/);
});

test('donnée absente : le préparateur la fabrique (QA-AUTO-), le testeur la reçoit, le nettoyage est seulement proposé', async () => {
  const consignesTesteur = [];
  const appeler = async ({ systeme, messages }) => {
    const dernier = messages.at(-1).contenu.at(-1);
    if (systeme.startsWith('Tu es le préparateur')) {
      if (dernier.type === 'texte') return rep('Aucune demande en attente : j’en crée une', [{ id: 'p1', nom: 'saisir', args: { ref: 1, texte: 'QA-AUTO-congé', raison: 'Étape 5' } }]);
      return rep('', [{ id: 'p2', nom: 'terminer', args: { resultat: 'RÉUSSI', attendu_reformule: '', donnee_utilisee: 'demande QA-AUTO-congé fabriquée, En attente', details: '', anomalies: 'aucune', donnees_creees: ['demande de congé QA-AUTO-congé'], recette_creation: 'Demande de congé : Mes congés > Nouvelle demande, motif, Soumettre' } }]);
    }
    if (systeme.startsWith('Tu es le testeur fonctionnel')) {
      if (messages.length === 1) consignesTesteur.push(messages[0].contenu[0].texte);
      return rep('', [{ id: 't1', nom: 'terminer', args: { resultat: 'RÉUSSI', attendu_reformule: '', donnee_utilisee: 'QA-AUTO-congé', details: 'validée', anomalies: 'aucune' } }]);
    }
    if (systeme.startsWith("Tu es l'orchestrateur")) return rep('{"controles":[{"id":"F1","valide":true,"remarque":""}]}');
    if (systeme.startsWith('Tu es le rapporteur')) return rep('# Rapport');
    throw new Error(systeme.slice(0, 30));
  };
  const actions = [];
  const exec = async (nom, args) => { actions.push(nom); return { texte: 'ok' }; };
  const c = new Campagne({ reglages, cles, deps: { appeler, executer: exec, lirePage: async () => '' } });
  const f = { id: 'F1', titre: 'Valider une demande', agent: 'testeur-fonctionnel', attendu: 'demande validée', donnees_requises: 'demande En attente', donnees_exclues: 'Validée', critere: '', preparation: true };
  const { resultats, donneesCreees } = await c.executerPlan({ plan: { fiches: [f] }, profil: 'profil', demande: 'd', hote: 'h' });
  assert.equal(resultats.F1.resultat, 'RÉUSSI');
  assert.match(consignesTesteur[0], /DONNÉE PRÉPARÉE PAR LE PRÉPARATEUR \(RÉUSSI\) : demande QA-AUTO-congé fabriquée/);
  assert.deepEqual(donneesCreees, ['demande de congé QA-AUTO-congé']);
  assert.equal(c.recettes.length, 1);
  assert.match(resultats.F1.preparation, /RÉUSSI/);
  assert.deepEqual(actions, ['saisir'], 'aucune suppression sans que la personne lance le nettoyage');
});

test('question en dernier recours : la fiche est suspendue, la question posée à la fin, puis la fiche reprend', async () => {
  const ordre = [];
  let reponseVue = '';
  const appeler = async ({ systeme, messages }) => {
    const dernier = messages.at(-1).contenu.at(-1);
    const fiche = /FICHE (F\d)/.exec(messages[0].contenu[0].texte)?.[1];
    if (fiche === 'F1') {
      if (messages.length === 1) return rep('', [{ id: 'q1', nom: 'demander', args: { question: 'Quel compte manager ?', essais: 'profil, recherche, création', proposition: 'sam.test' } }]);
      reponseVue = dernier.texte;
      return rep('', [{ id: 'f1', nom: 'terminer', args: { resultat: 'RÉUSSI', attendu_reformule: '', donnee_utilisee: 'compte sam.test', details: '', anomalies: 'aucune' } }]);
    }
    ordre.push(fiche);
    return rep('', [{ id: 'f2', nom: 'terminer', args: { resultat: 'RÉUSSI', attendu_reformule: '', donnee_utilisee: 'x', details: '', anomalies: 'aucune' } }]);
  };
  const questions = [];
  const demander = async (q) => { questions.push(q); ordre.push('question'); return 'utilise sam.test'; };
  const c = new Campagne({ reglages, cles, deps: { appeler, executer, lirePage: async () => '', demander } });
  const fiche = (id) => ({ id, titre: id, agent: 'testeur-fonctionnel', attendu: '', donnees_requises: '', donnees_exclues: '', critere: '' });
  const res = await c.executerFiches([fiche('F1'), fiche('F2')], '');
  assert.deepEqual(ordre, ['F2', 'question'], 'la question attend la fin des autres fiches');
  assert.equal(questions[0].question, 'Quel compte manager ?');
  assert.equal(questions[0].proposition, 'sam.test');
  assert.match(reponseVue, /RÉPONSE DE LA PERSONNE : utilise sam.test/);
  assert.equal(res.F1.resultat, 'RÉUSSI');
});

test('question sans réponse : fiche BLOQUÉ avec les pistes essayées', async () => {
  const appeler = async () => rep('', [{ id: 'q', nom: 'demander', args: { question: 'Q ?', essais: 'A, B, C' } }]);
  const c = new Campagne({ reglages, cles, deps: { appeler, executer, lirePage: async () => '', demander: async () => null } });
  const res = await c.executerFiches([{ id: 'F1', titre: 'T', agent: 'testeur-fonctionnel', attendu: '', donnees_requises: '', donnees_exclues: '', critere: '' }], '');
  assert.equal(res.F1.resultat, 'BLOQUÉ');
  assert.match(res.F1.details, /sans réponse.*A, B, C/);
});

test('le rapport échappe le HTML venu du site testé', () => {
  const html = markdownVersHtml('# Titre\n\n| A | B |\n| --- | --- |\n| <script>x</script> | **gras** |\n\n- point');
  assert.ok(!html.includes('<script>'));
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /<strong>gras<\/strong>/);
  assert.match(html, /<table>/);
  assert.match(html, /<li>point<\/li>/);
});
