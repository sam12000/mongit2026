#!/usr/bin/env node
// Serveur local de l'orchestre : sert l'interface web et fait les appels aux LLM et à l'outil testé.
// N'écoute que cet ordinateur (127.0.0.1). Les clés API restent dans interface/.env.
// Lancement : node serveur.mjs   puis ouvrir http://localhost:4317

import { createServer } from 'node:http';
import { readFileSync, writeFileSync, existsSync, mkdirSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appelerModele } from './lib/fournisseurs.js';
import { MODELES, FOURNISSEURS, DATE_PRIX } from './lib/catalogue.js';
import { AGENTS, VERIFICATIONS } from './lib/agents.js';
import { etatOnglet, hoteDe } from './lib/garde-fous.js';
import { creerNavigateur } from './lib/navigateur.js';
import { Campagne, REGLAGES_DEFAUT, rapportMarkdown, fournisseursDisponibles } from './lib/moteur.js';

const ICI = dirname(fileURLToPath(import.meta.url));
const FICHIER_ENV = process.env.ORCHESTRE_ENV || join(ICI, '.env');
const FICHIER_REGLAGES = process.env.ORCHESTRE_REGLAGES || join(ICI, 'reglages.json');
const SORTIES = process.env.ORCHESTRE_SORTIES || join(ICI, '..', 'qa-output', 'interface');
const PORT = Number(process.env.PORT || 4317);

// ---------- Clés (.env) et réglages ----------

export function lireEnv(chemin = FICHIER_ENV) {
  const env = {};
  if (!existsSync(chemin)) return env;
  for (const ligne of readFileSync(chemin, 'utf8').split('\n')) {
    const m = ligne.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return env;
}

function ecrireEnv(env, chemin = FICHIER_ENV) {
  const lignes = ['# Clés API de l\'orchestre. Fichier ignoré par git : ne le partage pas.', ...Object.entries(env).filter(([, v]) => v).map(([k, v]) => `${k}=${v}`)];
  writeFileSync(chemin, `${lignes.join('\n')}\n`, { mode: 0o600 });
}

function cles() {
  const env = { ...lireEnv() };
  const sortie = {};
  for (const [id, f] of Object.entries(FOURNISSEURS)) sortie[id] = process.env[f.cleEnv] || env[f.cleEnv] || '';
  return sortie;
}

function lireReglages() {
  try { return { ...REGLAGES_DEFAUT, ...JSON.parse(readFileSync(FICHIER_REGLAGES, 'utf8')) }; } catch { return { ...REGLAGES_DEFAUT }; }
}

function ecrireReglages(r) { writeFileSync(FICHIER_REGLAGES, JSON.stringify(r, null, 2)); }

// ---------- État partagé ----------

let campagne = null;
let navigateur = null;
const clients = new Set();
const enAttente = new Map(); // id → { type, donnees, resoudre }
let compteur = 0;
let dernierEvenements = [];

function diffuser(evt) {
  if (evt.type === 'journal') { dernierEvenements.push(evt); dernierEvenements = dernierEvenements.slice(-300); }
  const ligne = `data: ${JSON.stringify(evt)}\n\n`;
  for (const c of clients) c.write(ligne);
}

// « action » garde le genre d'action (cliquer, saisir…) ; « type » dit ce qu'attend la personne.
function publierAttente(id, { type, donnees }) {
  const { verif, ...reste } = donnees;
  return { ...reste, action: donnees.type, id, type: type === 'action' ? 'action_a_valider' : 'question' };
}

function attendrePersonne(type, donnees) {
  const id = String(++compteur);
  return new Promise((resoudre) => {
    enAttente.set(id, { type, donnees, resoudre });
    diffuser(publierAttente(id, { type, donnees }));
  });
}

function resumeCampagne() {
  if (!campagne) return null;
  return {
    id: campagne.id, cible: campagne.cible, attendu: campagne.attendu, prod: campagne.prod, etat: campagne.etat, erreur: campagne.erreur || '',
    profil: campagne.profil, proposition: campagne.proposition, taches: campagne.taches, resultats: campagne.resultats,
    matrice: campagne.matrice, cout: campagne.cout, rapport: campagne.rapport, journal: dernierEvenements,
    enAttente: [...enAttente.entries()].map(([id, a]) => publierAttente(id, a)),
  };
}

function sauverRapport() {
  if (!campagne?.rapport) return;
  const dossier = join(SORTIES, campagne.id);
  mkdirSync(dossier, { recursive: true });
  writeFileSync(join(dossier, 'rapport.json'), JSON.stringify(campagne.rapport, null, 2));
  writeFileSync(join(dossier, 'rapport.md'), rapportMarkdown(campagne.rapport));
}

// ---------- HTTP ----------

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml' };

function envoyer(res, statut, corps, type = 'application/json; charset=utf-8', entetes = {}) {
  res.writeHead(statut, { 'content-type': type, 'cache-control': 'no-store', ...entetes });
  res.end(typeof corps === 'string' || Buffer.isBuffer(corps) ? corps : JSON.stringify(corps));
}

async function lireCorps(req) {
  let brut = '';
  for await (const morceau of req) { brut += morceau; if (brut.length > 1e6) throw new Error('Requête trop grande'); }
  return brut ? JSON.parse(brut) : {};
}

// Refuse les requêtes venues d'un autre site (protection contre le rebinding DNS et le CSRF).
function origineLocale(req) {
  const hote = (req.headers.host || '').split(':')[0];
  if (!['localhost', '127.0.0.1', '[::1]'].includes(hote)) return false;
  const origine = req.headers.origin;
  return !origine || ['localhost', '127.0.0.1', '[::1]'].includes(hoteDe(origine));
}

export async function routeur(req, res, deps = {}) {
  const url = new URL(req.url, 'http://localhost');
  const chemin = url.pathname;
  if (!origineLocale(req)) return envoyer(res, 403, { erreur: 'Accès réservé à cet ordinateur.' });

  try {
    if (req.method === 'GET' && chemin === '/api/evenements') {
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store', connection: 'keep-alive' });
      res.write(': connecté\n\n');
      clients.add(res);
      req.on('close', () => clients.delete(res));
      return;
    }
    if (req.method === 'GET' && chemin === '/api/etat') {
      const c = cles();
      let playwright = false;
      try { await import('playwright'); playwright = true; } catch { /* lecture seule */ }
      return envoyer(res, 200, {
        fournisseurs: Object.entries(FOURNISSEURS).map(([id, f]) => ({ id, nom: f.nom, cleEnv: f.cleEnv, sansCle: !!f.sansCle, configure: !!c[id] })),
        modeles: MODELES, datePrix: DATE_PRIX, verifications: VERIFICATIONS,
        agents: Object.entries(AGENTS).map(([id, a]) => ({ id, nom: a.nom, gamme: a.gamme, verifications: a.verifications, horsInterface: a.horsInterface || '' })),
        reglages: lireReglages(), playwright, campagne: resumeCampagne(),
      });
    }
    if (req.method === 'POST' && chemin === '/api/cles') {
      const { fournisseur, cle } = await lireCorps(req);
      const f = FOURNISSEURS[fournisseur];
      if (!f) return envoyer(res, 400, { erreur: 'Fournisseur inconnu' });
      const env = lireEnv();
      env[f.cleEnv] = f.sansCle ? (cle ? '1' : '') : String(cle || '').trim();
      ecrireEnv(env);
      return envoyer(res, 200, { ok: true, configure: !!env[f.cleEnv] });
    }
    if (req.method === 'POST' && chemin === '/api/reglages') {
      const r = { ...lireReglages(), ...(await lireCorps(req)) };
      r.plafondTest = Math.max(0.01, Number(r.plafondTest) || REGLAGES_DEFAUT.plafondTest);
      ecrireReglages(r);
      return envoyer(res, 200, { ok: true, reglages: r });
    }
    if (req.method === 'POST' && chemin === '/api/campagnes') {
      if (campagne && ['exploration', 'orchestration', 'execution', 'assemblage', 'rapport'].includes(campagne.etat)) return envoyer(res, 409, { erreur: 'Un test est déjà en cours : arrête-le d\'abord.' });
      const { cible, attendu, recetteConfirmee, lectureSeule } = await lireCorps(req);
      if (!/^https?:\/\//i.test(cible || '')) return envoyer(res, 400, { erreur: "Indique l'adresse de l'outil à tester (http:// ou https://)." });
      const c = cles();
      if (!fournisseursDisponibles(c).length) return envoyer(res, 400, { erreur: 'Aucun fournisseur de LLM configuré : ajoute une clé dans Réglages.' });
      const reglages = lireReglages();
      const etat = etatOnglet(cible, reglages);
      if (etat.etat !== 'recette' && !recetteConfirmee && !lectureSeule) return envoyer(res, 409, { confirmation: true, prodProbable: etat.etat === 'prod', hote: etat.hote });
      if (recetteConfirmee && etat.etat !== 'recette') {
        reglages.domainesRecette = [...new Set([...(reglages.domainesRecette || []), etat.hote])];
        ecrireReglages(reglages);
      }
      await navigateur?.fermer();
      navigateur = deps.navigateur || await creerNavigateur({ visible: reglages.navigateurVisible !== false });
      dernierEvenements = [];
      enAttente.clear();
      campagne = new Campagne({
        cible, attendu: attendu || 'tout tester', prod: !!lectureSeule, reglages, cles: c,
        deps: {
          appeler: deps.appeler || appelerModele,
          navigateur,
          fetchFn: deps.fetchFn,
          valider: (action) => attendrePersonne('action', action),
          questionner: (q) => attendrePersonne('question', q),
          evenement: (e) => { diffuser(e); if (e.type === 'rapport') sauverRapport(); },
        },
      });
      campagne.analyser();
      return envoyer(res, 201, { ok: true, id: campagne.id });
    }
    if (req.method === 'GET' && chemin === '/api/campagne') return envoyer(res, 200, resumeCampagne() || {});
    if (req.method === 'POST' && chemin === '/api/campagne/ajuster') {
      if (campagne?.etat !== 'proposition') return envoyer(res, 409, { erreur: 'Aucune proposition à ajuster.' });
      const { modifs } = await lireCorps(req);
      return envoyer(res, 200, { proposition: campagne.ajuster(modifs || []) });
    }
    if (req.method === 'POST' && chemin === '/api/campagne/valider') {
      if (campagne?.etat !== 'proposition') return envoyer(res, 409, { erreur: 'Aucune proposition à valider.' });
      campagne.executer();
      return envoyer(res, 200, { ok: true });
    }
    if (req.method === 'POST' && chemin === '/api/campagne/arreter') {
      if (!campagne) return envoyer(res, 409, { erreur: 'Aucun test.' });
      campagne.arreter();
      for (const [id, a] of enAttente) { a.resoudre(a.type === 'action' ? { decision: 'arreter' } : 'Test arrêté.'); enAttente.delete(id); }
      return envoyer(res, 200, { ok: true });
    }
    const action = chemin.match(/^\/api\/(actions|questions)\/(\d+)$/);
    if (req.method === 'POST' && action) {
      const a = enAttente.get(action[2]);
      if (!a) return envoyer(res, 404, { erreur: 'Déjà traité.' });
      const corps = await lireCorps(req);
      enAttente.delete(action[2]);
      a.resoudre(a.type === 'action' ? { decision: corps.decision, valeur: corps.valeur, commentaire: corps.commentaire } : String(corps.reponse || ''));
      diffuser({ type: 'traite', id: action[2] });
      return envoyer(res, 200, { ok: true });
    }
    if (req.method === 'GET' && (chemin === '/api/rapport.json' || chemin === '/api/rapport.md')) {
      if (!campagne?.rapport) return envoyer(res, 404, { erreur: 'Pas encore de rapport.' });
      const md = chemin.endsWith('.md');
      return envoyer(res, 200, md ? rapportMarkdown(campagne.rapport) : JSON.stringify(campagne.rapport, null, 2), md ? 'text/markdown; charset=utf-8' : 'application/json; charset=utf-8', { 'content-disposition': `attachment; filename="rapport-${campagne.id}.${md ? 'md' : 'json'}"` });
    }
    const preuve = chemin.match(/^\/api\/preuves\/(\d+)\.jpg$/);
    if (req.method === 'GET' && preuve) {
      const p = campagne?.preuves[Number(preuve[1])];
      if (!p?.image) return envoyer(res, 404, { erreur: 'Introuvable' });
      return envoyer(res, 200, Buffer.from(p.image.base64, 'base64'), p.image.mime);
    }
    if (req.method === 'GET' && !chemin.startsWith('/api/')) {
      const fichier = chemin === '/' ? 'index.html' : chemin.slice(1);
      if (fichier.includes('..') || !TYPES[extname(fichier)]) return envoyer(res, 404, 'Introuvable', 'text/plain; charset=utf-8');
      const complet = join(ICI, 'public', fichier);
      if (!existsSync(complet)) return envoyer(res, 404, 'Introuvable', 'text/plain; charset=utf-8');
      return envoyer(res, 200, readFileSync(complet), TYPES[extname(fichier)]);
    }
    return envoyer(res, 404, { erreur: 'Route inconnue' });
  } catch (e) {
    return envoyer(res, 500, { erreur: e.message });
  }
}

export function demarrer(deps = {}, port = PORT) {
  const serveur = createServer((req, res) => routeur(req, res, deps));
  return new Promise((ok) => serveur.listen(port, '127.0.0.1', () => ok(serveur)));
}

export function reinitialiser() { campagne = null; enAttente.clear(); dernierEvenements = []; }

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  demarrer().then(() => {
    console.log(`Orchestre de test prêt : http://localhost:${PORT}`);
    console.log('Ctrl+C pour arrêter.');
  });
}
