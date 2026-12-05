import { test } from 'node:test';
import assert from 'node:assert/strict';
import { executerOutil, ArretFiche } from '../lib/outils.js';

// Faux Chrome : la page contient un champ [1] « Motif » et un bouton [2] « Supprimer la demande ».
function fauxChrome() {
  const faits = [];
  const elements = { 1: { libelle: 'Motif', tag: 'input' }, 2: { libelle: 'Supprimer la demande', tag: 'button' }, 3: { libelle: 'Envoyer', tag: 'button' } };
  globalThis.chrome = {
    tabs: { get: async () => ({ id: 7, url: 'https://recette.rh.fr/conges', status: 'complete', windowId: 1 }) },
    scripting: {
      executeScript: async ({ func, args }) => {
        faits.push([func.name, ...args]);
        if (func.name === 'decrireRef') return [{ result: elements[args[0]] || null }];
        if (func.name === 'cliquerRef') return [{ result: { message: `Clic sur ${args[0]}` } }];
        if (func.name === 'saisirRef') return [{ result: { message: `Saisi « ${args[1]} »` } }];
        if (func.name === 'instantanePage') return [{ result: '[1] champ Motif' }];
        return [{ result: null }];
      },
    },
  };
  return faits;
}

const ctx = (valider, extra = {}) => ({ tabId: 7, reglages: { domainesRecette: ['recette.rh.fr'], domainesProd: [], cartesTest: [] }, prod: false, agent: 'Préparateur', ficheId: 'F1', preuves: [], valider, ...extra });

test('chaque action est soumise à la personne, l’élément est surligné, puis exécutée si validée', async () => {
  const faits = fauxChrome();
  const cartes = [];
  const r = await executerOutil('saisir', { ref: 1, texte: 'QA-AUTO-congé', raison: 'Étape 5, fabriquer' }, ctx(async (c) => { cartes.push(c); return { decision: 'valider' }; }));
  assert.equal(cartes.length, 1);
  assert.match(cartes[0].description, /Saisir « QA-AUTO-congé » dans « Motif »/);
  assert.equal(cartes[0].raison, 'Étape 5, fabriquer');
  assert.deepEqual(cartes[0].modifiables, { texte: 'QA-AUTO-congé' });
  assert.ok(faits.some(([f, ref]) => f === 'surligner' && ref === 1));
  assert.ok(faits.some(([f, ref]) => f === 'surligner' && ref === null));
  assert.match(r.texte, /Saisi « QA-AUTO-congé »/);
});

test('refus : rien n’est fait et l’agent doit chercher une autre piste', async () => {
  const faits = fauxChrome();
  const r = await executerOutil('cliquer', { ref: 3, raison: 'r' }, ctx(async () => ({ decision: 'refuser', commentaire: 'pas ce bouton' })));
  assert.ok(!faits.some(([f]) => f === 'cliquerRef'));
  assert.match(r.texte, /REFUSÉ PAR LA PERSONNE.*autre piste.*pas ce bouton/);
});

test('modification : la valeur corrigée par la personne est utilisée', async () => {
  fauxChrome();
  const r = await executerOutil('saisir', { ref: 1, texte: 'vacances', raison: 'r' }, ctx(async () => ({ decision: 'modifier', args: { texte: 'QA-AUTO-vacances' } })));
  assert.match(r.texte, /Saisi « QA-AUTO-vacances ».*modifiée par la personne/);
});

test('arrêt : la fiche s’arrête', async () => {
  fauxChrome();
  await assert.rejects(executerOutil('cliquer', { ref: 3, raison: 'r' }, ctx(async () => ({ decision: 'arreter' }))), ArretFiche);
});

test('action sensible : carte en niveau risque ; production : refus sans même demander', async () => {
  fauxChrome();
  let carte;
  await executerOutil('cliquer', { ref: 2, raison: 'r' }, ctx(async (c) => { carte = c; return { decision: 'refuser' }; }));
  assert.equal(carte.niveau, 'risque');
  let demande = false;
  const r = await executerOutil('saisir', { ref: 1, texte: 'x', raison: 'r' }, ctx(async () => { demande = true; return { decision: 'valider' }; }, { prod: true }));
  assert.equal(demande, false);
  assert.match(r.texte, /REFUSÉ PAR LES GARDE-FOUS/);
});

test('la lecture de page ne demande pas de validation', async () => {
  fauxChrome();
  let demande = false;
  const r = await executerOutil('lire_page', {}, ctx(async () => { demande = true; return { decision: 'valider' }; }));
  assert.equal(demande, false);
  assert.match(r.texte, /champ Motif/);
});
