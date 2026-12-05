// Essai de bout en bout : serveur de l'orchestre + vrai navigateur (si Playwright est installé)
// sur une petite page locale, avec un faux LLM (aucun appel réseau payant).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fauxLLM, fauxNavigateur } from './faux.js';

const dossier = mkdtempSync(join(tmpdir(), 'orchestre-'));
process.env.ORCHESTRE_ENV = join(dossier, '.env');
process.env.ORCHESTRE_REGLAGES = join(dossier, 'reglages.json');
process.env.ORCHESTRE_SORTIES = join(dossier, 'sorties');
const { demarrer } = await import('../serveur.mjs');

let navigateur;
try {
  const { NavigateurPlaywright } = await import('../lib/navigateur.js');
  await import('playwright');
  navigateur = new NavigateurPlaywright({ visible: false });
} catch { navigateur = fauxNavigateur(); }

const PAGE = `<!DOCTYPE html><html lang="fr"><head><title>Inscription</title></head><body><h1>Inscription</h1>
<button id="b" onclick="document.getElementById('m').textContent='Merci'">Envoyer</button><p id="m"></p>
<form><label for="e">E-mail</label><input id="e" name="e" required></form></body></html>`;
let site;
let serveur;
let base;

before(async () => {
  site = createServer((req, res) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); res.end(PAGE); });
  await new Promise((ok) => site.listen(0, '127.0.0.1', ok));
  serveur = await demarrer({ appeler: fauxLLM(), navigateur }, 0);
  base = `http://localhost:${serveur.address().port}`;
});

after(async () => { await navigateur.fermer(); serveur.close(); site.close(); });

async function api(chemin, corps) {
  const rep = await fetch(base + chemin, corps === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
  return { statut: rep.status, data: await rep.json().catch(() => ({})) };
}

async function attendre(condition, max = 60000) {
  const debut = Date.now();
  for (;;) {
    const c = (await api('/api/campagne')).data;
    if (condition(c)) return c;
    if (Date.now() - debut > max) throw new Error(`Délai dépassé, état ${c.etat} ${c.erreur || ''} ${JSON.stringify((c.journal || []).slice(-8).map((j) => j.texte))} ${JSON.stringify(c.enAttente)}`);
    await new Promise((r) => setTimeout(r, 100));
  }
}

test('refuse les requêtes qui ne viennent pas de cet ordinateur', async () => {
  const statut = await new Promise((ok) => {
    const req = request({ host: '127.0.0.1', port: serveur.address().port, path: '/api/etat', headers: { host: 'attaquant.exemple' } }, (res) => { res.resume(); ok(res.statusCode); });
    req.end();
  });
  assert.equal(statut, 403);
  const r = await fetch(`${base}/api/reglages`, { method: 'POST', headers: { origin: 'https://attaquant.exemple', 'content-type': 'application/json' }, body: '{}' });
  assert.equal(r.status, 403);
});

test('sert la page et refuse un test sans fournisseur', async () => {
  const html = await (await fetch(base)).text();
  assert.match(html, /Quel outil veux-tu tester/);
  const r = await api('/api/campagnes', { cible: `http://localhost:${site.address().port}/` });
  assert.equal(r.statut, 400);
  assert.match(r.data.erreur, /fournisseur/);
});

test('une adresse qui ressemble à la production demande confirmation', async () => {
  await api('/api/cles', { fournisseur: 'anthropic', cle: 'cle-secrete' });
  const r = await api('/api/campagnes', { cible: 'https://www.exemple.fr/' });
  assert.equal(r.statut, 409);
  assert.equal(r.data.prodProbable, true);
});

test('les clés restent dans le fichier .env et ne sont jamais renvoyées', async () => {
  const etat = (await api('/api/etat')).data;
  assert.equal(etat.fournisseurs.find((f) => f.id === 'anthropic').configure, true);
  assert.ok(!JSON.stringify(etat).includes('cle-secrete'));
  assert.match(readFileSync(process.env.ORCHESTRE_ENV, 'utf8'), /ANTHROPIC_API_KEY=cle-secrete/);
});

test('parcours complet : analyse, validation de l\'orchestre, actions validées, rapport', async () => {
  const r = await api('/api/campagnes', { cible: `http://localhost:${site.address().port}/`, attendu: 'tout tester', recetteConfirmee: true });
  assert.equal(r.statut, 201);
  const prop = await attendre((c) => ['proposition', 'erreur'].includes(c.etat));
  assert.equal(prop.etat, 'proposition', prop.erreur);
  const aj = await api('/api/campagne/ajuster', { modifs: [{ agent: 'testeur-limites', actif: false }] });
  assert.equal(aj.data.proposition.orchestre.find((e) => e.agent === 'testeur-limites').actif, false);
  assert.equal((await api('/api/campagne/valider', {})).statut, 200);
  let validees = 0;
  const fin = await attendre((c) => {
    for (const a of c.enAttente || []) {
      if (a.type === 'action_a_valider') { validees += 1; api(`/api/actions/${a.id}`, { decision: 'valider' }); }
    }
    return ['termine', 'erreur', 'arrete'].includes(c.etat);
  });
  assert.equal(fin.etat, 'termine', fin.erreur);
  assert.ok(validees > 0);
  assert.ok(fin.matrice.taux > 0);
  const json = await fetch(`${base}/api/rapport.json`);
  assert.match(json.headers.get('content-disposition'), /attachment/);
  const rapport = await json.json();
  assert.equal(rapport.format, 'orchestre-qa-rapport/1');
  assert.ok(existsSync(join(process.env.ORCHESTRE_SORTIES, fin.id, 'rapport.md')));
});
