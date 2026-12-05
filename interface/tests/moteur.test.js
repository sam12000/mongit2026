import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Campagne, modelePour, normaliserResultat, rapportMarkdown } from '../lib/moteur.js';
import { lireJsonReponse, consignesSysteme } from '../lib/agents.js';
import { fauxLLM, fauxNavigateur } from './faux.js';

function campagne(opts = {}, reglages = {}) {
  const valides = [];
  const evenements = [];
  const nav = fauxNavigateur();
  const c = new Campagne({
    cible: 'http://localhost:9999/', attendu: 'tout tester', reglages: { plafondTest: 5, ...reglages },
    cles: { anthropic: 'cle-test' },
    deps: { appeler: fauxLLM(opts), navigateur: nav, valider: async (a) => { valides.push(a); return { decision: 'valider' }; }, questionner: async () => 'oui', evenement: (e) => evenements.push(e) },
  });
  return { c, valides, evenements, nav };
}

test('les 4 étapes : proposition, petites tâches, matrice, trous comblés, rapport', async () => {
  const { c, valides, nav } = campagne({ echecSur: 'C02-comp2' });
  const p = await c.analyser();
  assert.equal(c.etat, 'proposition');
  assert.deepEqual(p.orchestre.map((e) => e.agent), ['testeur-fonctionnel', 'testeur-limites', 'testeur-mobile']);
  assert.equal(p.orchestre.find((e) => e.agent === 'testeur-mobile').actif, false);
  assert.ok(p.coutEstime > 0);
  const r = await c.executer();
  assert.equal(c.etat, 'termine');
  // Chaque clic est passé par la validation de la personne.
  assert.equal(valides.length, nav.actions.filter((a) => a[0] === 'cliquer').length);
  assert.ok(valides.length >= 4);
  // La case C02 × erreurs n'avait pas de tâche : elle a été relancée.
  assert.ok(c.taches.some((t) => t.relance && t.composant === 'C02-comp2' && t.verification === 'erreurs'));
  const ligne2 = r.couverture.lignes.find((l) => l.composant === 'C02-comp2');
  assert.equal(ligne2.cases.nominal.etat, 'anomalie');
  assert.equal(ligne2.cases.limites.etat, 'na');
  const ligne1 = r.couverture.lignes.find((l) => l.composant === 'C01-comp1');
  assert.equal(ligne1.cases.mobile.etat, 'bloque');
  assert.equal(r.anomalies.length, 2);
  assert.ok(r.donnees_creees.includes('QA-AUTO-1'));
  assert.ok(r.couverture.taux > 0 && r.couverture.taux < 100);
  assert.match(rapportMarkdown(r), /Matrice de couverture/);
});

test('escalade : une tâche sans conclusion repart avec un modèle plus fort', async () => {
  const { c } = campagne({ sansConclusion: ['testeur-limites-1'] });
  await c.analyser();
  await c.executer();
  const r = c.resultats.find((x) => x.tache === 'testeur-limites-1');
  assert.equal(r.resultat, 'RÉUSSI');
});

test('le plafond de coût arrête le test et produit quand même un rapport', async () => {
  const { c } = campagne({}, { plafondTest: 0.004 });
  await c.analyser();
  if (c.etat === 'proposition') await c.executer();
  assert.equal(c.etat, 'arrete');
});

test('arrêt demandé par la personne', async () => {
  const { c } = campagne();
  await c.analyser();
  c.arreter();
  await c.executer();
  assert.equal(c.etat, 'arrete');
});

test('choix du modèle : le moins cher de la gamme, ou celui choisi par la personne', () => {
  const cles = { anthropic: 'x', groq: 'y' };
  assert.equal(modelePour('testeur-limites', {}, cles).id, 'openai/gpt-oss-20b');
  assert.equal(modelePour('testeur-fonctionnel', {}, cles).id, 'openai/gpt-oss-120b');
  assert.equal(modelePour('testeur-limites', { agents: { 'testeur-limites': { modele: 'anthropic:claude-haiku-5-5' } } }, cles).id, 'claude-haiku-5-5');
  // Escalade chez le même fournisseur.
  assert.equal(modelePour('testeur-limites', { agents: { 'testeur-limites': { modele: 'anthropic:claude-haiku-5-5' } } }, cles, 'raisonnement').id, 'claude-sonnet-5-5');
  // Gamme expert absente chez Groq : on redescend au mieux disponible.
  assert.equal(modelePour('testeur-limites', {}, { groq: 'y' }, 'expert').id, 'openai/gpt-oss-120b');
  assert.throws(() => modelePour('testeur-limites', {}, {}), /Aucun fournisseur/);
  // Ollama n'est choisi automatiquement que si on l'autorise.
  assert.equal(modelePour('testeur-limites', { localAuto: true }, { ollama: '1', groq: 'y' }).id, 'qwen3:8b');
});

test('outils utilitaires', () => {
  assert.equal(normaliserResultat('reussi'), 'RÉUSSI');
  assert.equal(normaliserResultat('Échec'), 'ÉCHEC');
  assert.equal(normaliserResultat('???'), 'BLOQUÉ');
  assert.deepEqual(lireJsonReponse('voici ```json\n{"a":{"b":"}"}}\n```'), { a: { b: '}' } });
  assert.equal(lireJsonReponse('rien'), null);
  const s = consignesSysteme('testeur-limites', { consignesPerso: 'Teste aussi le russe.' });
  assert.match(s, /Méthode commune/);
  assert.match(s, /testeur des limites/);
  assert.match(s, /Teste aussi le russe/);
});
