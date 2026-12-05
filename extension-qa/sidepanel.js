// Panneau latéral : demande, plan à valider, suivi, rapport, réglages et coûts.

import { appelerModele } from './lib/fournisseurs.js';
import { MODELES, FOURNISSEURS, DATE_PRIX, trouverModele, moinsCher, calculerCout } from './lib/catalogue.js';
import { AGENTS } from './lib/agents.js';
import { Campagne, modelePourAgent, parametresAgent, formaterCout } from './lib/campagne.js';
import { executerOutil, OUTILS } from './lib/outils.js';
import { etatOnglet } from './lib/garde-fous.js';
import { markdownVersHtml } from './lib/markdown.js';
import {
  lireReglages, ecrireReglages, lirePaquetCles, enregistrerCles, dechiffrer,
  lireProfil, ecrireProfil, texteProfil, lireHistorique, ajouterHistorique,
} from './lib/stockage.js';

const $ = (id) => document.getElementById(id);
const etat = {
  reglages: null,
  paquet: null,
  cles: {},
  verrouille: false,
  onglet: null,
  campagne: null,
  plan: null,
  profil: null,
  donnees: [],
  demande: '',
  enCours: false,
  rapport: '',
};

// ---------- Onglets du panneau ----------

document.querySelectorAll('.onglet').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.onglet').forEach((x) => x.classList.toggle('actif', x === b));
  document.querySelectorAll('.vue').forEach((v) => v.classList.toggle('cache', v.id !== `vue-${b.dataset.vue}`));
  if (b.dataset.vue === 'historique') afficherHistorique();
}));

// ---------- Compteur de coût ----------

function afficherCout(cout) {
  const plafond = Number(etat.reglages.plafondTest) || 0.5;
  $('cout-total').textContent = formaterCout(cout.total);
  $('cout-plafond').textContent = formaterCout(plafond);
  const part = Math.min(1, cout.total / plafond);
  $('jauge-barre').style.width = `${Math.round(part * 100)}%`;
  $('jauge-barre').style.background = part > 0.8 ? 'var(--alerte)' : part > 0.5 ? 'var(--attention)' : 'var(--ok)';
  $('cout-detail').textContent = `${cout.appels} appel${cout.appels > 1 ? 's' : ''} · ${cout.jetonsEntree.toLocaleString('fr-FR')} jetons lus · ${cout.jetonsSortie.toLocaleString('fr-FR')} écrits`;
}

// ---------- État de l'onglet et alerte production ----------

async function ongletActif() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab;
}

async function aLaPermission(url) {
  try { return await chrome.permissions.contains({ origins: [`${new URL(url).origin}/*`] }); } catch { return false; }
}

async function majOnglet() {
  if (etat.enCours) return;
  const tab = await ongletActif();
  etat.onglet = tab;
  const { etat: e, hote } = etatOnglet(tab?.url || '', etat.reglages);
  const b = $('bandeau');
  b.className = `bandeau ${e}`;
  const permission = e !== 'interdit' && await aLaPermission(tab.url);
  let html = '';
  if (e === 'recette') html = `Site de recette : <strong>${hote}</strong>`;
  if (e === 'prod') {
    html = `ATTENTION : ${hote} est la PRODUCTION (ou y ressemble).<br>Les agents y seront en lecture seule : aucune saisie, aucun paiement, aucune suppression.
      <label class="case"><input type="checkbox" id="confirmer-prod"> Je confirme vouloir lancer un test sur la production</label>`;
  }
  if (e === 'inconnu') html = `${hote} n'est pas dans tes domaines de recette.<br><button id="btn-ajouter-domaine">Ajouter ${hote} en recette</button>`;
  if (e === 'interdit') html = 'Ouvre ton site de recette dans cet onglet.';
  if (e !== 'interdit' && !permission) html += `<br><button id="btn-permission">Autoriser l'extension sur ${hote}</button>`;
  b.innerHTML = html;

  $('btn-ajouter-domaine')?.addEventListener('click', async () => {
    const ok = await chrome.permissions.request({ origins: [`${new URL(tab.url).origin}/*`] });
    if (!ok) return;
    etat.reglages.domainesRecette = [...new Set([...etat.reglages.domainesRecette, hote])];
    await ecrireReglages(etat.reglages);
    remplirReglages();
    majOnglet();
  });
  $('btn-permission')?.addEventListener('click', async () => {
    await chrome.permissions.request({ origins: [`${new URL(tab.url).origin}/*`] });
    majOnglet();
  });
  $('confirmer-prod')?.addEventListener('change', majBoutonPlan);
  etat.etatOnglet = { etat: e, hote, permission };
  await afficherProfil(e === 'interdit' ? '' : hote);
  majBoutonPlan();
}

function majBoutonPlan() {
  const o = etat.etatOnglet || {};
  const prodConfirmee = o.etat === 'prod' && $('confirmer-prod')?.checked;
  const cles = Object.values(etat.cles).some(Boolean);
  $('btn-plan').disabled = etat.enCours || !cles || !o.permission || !(o.etat === 'recette' || prodConfirmee);
  $('btn-plan').title = !cles ? 'Ajoute une clé API dans les réglages' : '';
  majModelesUtilises();
}

function majModelesUtilises() {
  const dispo = Object.keys(etat.cles).filter((f) => etat.cles[f]);
  if (!dispo.length) { $('modeles-utilises').textContent = 'Aucune clé API : ajoute-en une dans les réglages.'; return; }
  try {
    const noms = Object.keys(AGENTS).filter((id) => parametresAgent(id, etat.reglages).actif)
      .map((id) => `${AGENTS[id].nom} : ${modelePourAgent(id, etat.reglages, etat.cles).nom}`);
    $('modeles-utilises').textContent = `Modèles : ${noms.join(' · ')}`;
  } catch (e) {
    $('modeles-utilises').textContent = e.message;
  }
}

chrome.tabs.onActivated.addListener(majOnglet);
chrome.tabs.onUpdated.addListener((id, info) => { if (info.url || info.status === 'complete') majOnglet(); });

// ---------- Déverrouillage des clés ----------

$('btn-deverrouiller').addEventListener('click', async () => {
  try {
    etat.cles = await dechiffrer(etat.paquet, $('mdp-ouvrir').value);
    etat.verrouille = false;
    $('deverrouiller').classList.add('cache');
    $('mdp-ouvrir').value = '';
    remplirReglages();
    majBoutonPlan();
  } catch (e) {
    $('mdp-erreur').textContent = e.message;
  }
});

// ---------- Profil de l'application ouverte ----------

async function afficherProfil(hote) {
  if (hote === etat.profilHote) return;
  etat.profilHote = hote;
  etat.profil = hote ? await lireProfil(hote) : null;
  $('profil-hote').textContent = hote || 'aucune';
  $('profil-comptes').value = etat.profil?.comptes || '';
  $('profil-texte').value = etat.profil?.profil || '';
  const recettes = etat.profil?.recettes || [];
  $('profil-recettes').textContent = recettes.length
    ? `Appris lors des tests précédents : ${recettes.join(' · ')}`
    : '';
  $('profil-comptes').disabled = !hote;
  $('profil-texte').disabled = !hote;
}

// ---------- Journal ----------

function journal(qui, texte) {
  const li = document.createElement('li');
  const span = document.createElement('span');
  span.className = 'qui';
  span.textContent = `${qui} : `;
  li.append(span, document.createTextNode(texte));
  $('journal').prepend(li);
}

const ETAPES = {
  exploration: "L'explorateur construit le profil de l'application…",
  plan: "L'orchestrateur découpe la demande en fiches…",
  controle: "L'orchestrateur contrôle les données utilisées…",
  rapport: 'Le rapporteur écrit le rapport…',
  nettoyage: "Nettoyage des données créées par l'équipe…",
};

function surEvenement(ev) {
  if (ev.type === 'cout') afficherCout(ev.cout);
  if (ev.type === 'etape') $('etape').textContent = ETAPES[ev.etape] || '';
  if (ev.type === 'journal') journal(ev.agent, ev.texte.slice(0, 300));
  if (ev.type === 'donnees' && ev.donnees.length) journal('Données créées', ev.donnees.join(' ; '));
  if (ev.type === 'fiche') {
    const el = document.querySelector(`[data-statut="${ev.id}"]`);
    if (el) { el.textContent = ev.statut; el.className = `statut ${ev.statut.split(' ')[0]}`; }
    if (ev.resultat) journal(`Fiche ${ev.id}`, `${ev.resultat.resultat} · ${ev.resultat.donnee_utilisee || ev.resultat.details || ''}`.slice(0, 300));
  }
}

// ---------- Validation de chaque action (non désactivable) ----------

let validationEnCours = null; // fonction qui clôt la carte affichée

function demanderValidation(carte) {
  const zone = $('validation');
  zone.classList.toggle('risque', carte.niveau === 'risque');
  $('val-qui').textContent = `${carte.agent}${carte.ficheId ? ` · fiche ${carte.ficheId}` : ''}`;
  $('val-description').textContent = carte.description;
  $('val-raison').textContent = carte.raison;
  $('val-avertissement').textContent = carte.niveau === 'risque' ? `Action sensible : ${carte.avertissement}` : '';
  $('val-avertissement').classList.toggle('cache', carte.niveau !== 'risque');
  $('val-surligne').classList.toggle('cache', !/élément|\[\d+\]/i.test(carte.description));
  $('val-commentaire').value = '';
  const champs = $('val-champs');
  champs.innerHTML = '';
  for (const [nom, valeur] of Object.entries(carte.modifiables || {})) {
    const label = document.createElement('label');
    label.textContent = `Modifier « ${nom} » avant de valider (facultatif)`;
    const input = document.createElement(nom === 'corps' ? 'textarea' : 'input');
    input.dataset.champ = nom;
    input.value = valeur;
    input.dataset.initial = valeur;
    champs.append(label, input);
  }
  zone.classList.remove('cache');
  zone.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  $('btn-valider').focus();

  return new Promise((resolve) => {
    const fin = (choix) => {
      zone.classList.add('cache');
      validationEnCours = null;
      ['btn-valider', 'btn-refuser', 'btn-arreter-fiche'].forEach((id) => { $(id).onclick = null; });
      const libelles = { valider: 'validé', modifier: 'validé après modification', refuser: 'refusé', arreter: 'fiche arrêtée' };
      journal('Toi', `${libelles[choix.decision]} : ${carte.description}`);
      resolve(choix);
    };
    validationEnCours = fin;
    $('btn-valider').onclick = () => {
      const modifs = {};
      champs.querySelectorAll('[data-champ]').forEach((i) => { if (i.value !== i.dataset.initial) modifs[i.dataset.champ] = i.value; });
      fin(Object.keys(modifs).length ? { decision: 'modifier', args: modifs } : { decision: 'valider' });
    };
    $('btn-refuser').onclick = () => fin({ decision: 'refuser', commentaire: $('val-commentaire').value.trim() });
    $('btn-arreter-fiche').onclick = () => fin({ decision: 'arreter' });
  });
}

// ---------- Question d'un agent (en dernier recours) ----------

function demanderReponse(q) {
  const zone = $('question');
  $('q-qui').textContent = `${q.agent} · fiche ${q.ficheId}`;
  $('q-texte').textContent = q.question;
  $('q-essais').textContent = q.essais || 'non précisées';
  $('q-proposition').textContent = q.proposition ? `Ce que l'agent propose : ${q.proposition}` : '';
  $('q-reponse').value = '';
  zone.classList.remove('cache');
  zone.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  $('q-reponse').focus();
  return new Promise((resolve) => {
    const fin = (reponse) => {
      zone.classList.add('cache');
      $('btn-repondre').onclick = null;
      $('btn-passer').onclick = null;
      journal('Toi', reponse ? `réponse à ${q.agent} : ${reponse}` : `question passée, fiche ${q.ficheId} bloquée`);
      resolve(reponse);
    };
    $('btn-repondre').onclick = () => { const r = $('q-reponse').value.trim(); if (r) fin(r); else $('q-reponse').focus(); };
    $('btn-passer').onclick = () => fin(null);
  });
}

// ---------- Campagne ----------

function nouvelleCampagne() {
  const tab = etat.onglet;
  const prod = etat.etatOnglet.etat === 'prod';
  const ctxOnglet = ({ preuves = [], agent = '', ficheId = null } = {}) => ({
    tabId: tab.id, reglages: etat.reglages, prod, preuves, agent, ficheId,
    valider: demanderValidation,
    alerte: (t) => journal('Garde-fous', t),
  });
  return new Campagne({
    reglages: etat.reglages,
    cles: etat.cles,
    deps: {
      appeler: appelerModele,
      executer: (nom, args, infos) => executerOutil(nom, args, ctxOnglet(infos)),
      lirePage: async () => (await executerOutil('lire_page', {}, ctxOnglet())).texte,
      demander: demanderReponse,
      evenement: surEvenement,
    },
  });
}

function verrouillerUi(enCours) {
  etat.enCours = enCours;
  $('btn-plan').disabled = enCours;
  $('btn-lancer').disabled = enCours;
  $('btn-nettoyer').disabled = enCours;
  $('demande').disabled = enCours;
}

$('btn-plan').addEventListener('click', async () => {
  etat.demande = $('demande').value.trim();
  if (!etat.demande) { $('demande').focus(); return; }
  verrouillerUi(true);
  ['zone-plan', 'zone-rapport', 'zone-nettoyage'].forEach((id) => $(id).classList.add('cache'));
  $('zone-suivi').classList.remove('cache');
  $('journal').innerHTML = '';
  const hote = etat.etatOnglet.hote;
  etat.campagne = nouvelleCampagne();
  afficherCout(etat.campagne.cout);
  try {
    let p = await lireProfil(hote);
    if (p?.profil && !$('reexplorer').checked) {
      journal('Explorateur', `profil de l'application réutilisé (fait le ${new Date(p.date).toLocaleDateString('fr-FR')}) : aucun coût.`);
    } else {
      const texte = await etat.campagne.explorer(hote, etat.demande);
      p = await ecrireProfil(hote, { profil: texte });
    }
    etat.profil = p;
    etat.profilHote = null;
    await afficherProfil(hote);
    etat.plan = await etat.campagne.planifier(etat.demande, texteProfil(p));
    afficherPlan();
  } catch (e) {
    journal('Erreur', e.message);
  } finally {
    $('etape').textContent = '';
    verrouillerUi(false);
  }
});

function afficherPlan() {
  $('comprehension').textContent = etat.plan.comprehension || '';
  const zone = $('fiches');
  zone.innerHTML = '';
  for (const f of etat.plan.fiches) {
    const div = document.createElement('div');
    div.className = 'fiche';
    const modele = modelePourAgent(f.agent, etat.reglages, etat.cles);
    div.innerHTML = `<label class="fiche-titre"><input type="checkbox" checked data-fiche="${f.id}"> <span></span><span class="statut" data-statut="${f.id}">à lancer</span></label>
      <div class="fiche-detail discret"></div>`;
    div.querySelector('.fiche-titre span').textContent = `${f.id} · ${f.titre}`;
    const prep = f.preparation && parametresAgent('preparateur-donnees', etat.reglages).actif
      ? ' — Le préparateur rend d\'abord la donnée disponible (recherche, puis création QA-AUTO- si besoin).' : '';
    div.querySelector('.fiche-detail').textContent = `${AGENTS[f.agent].nom} (${modele.nom}) — Attendu : ${f.attendu} — Données : ${f.donnees_requises} — Exclues : ${f.donnees_exclues}${prep}`;
    zone.append(div);
  }
  zone.querySelectorAll('input').forEach((c) => c.addEventListener('change', afficherEstimation));
  afficherEstimation();
  $('zone-plan').classList.remove('cache');
}

// Estimation avant lancement : 8 actions par fiche en moyenne, contexte compact.
function estimer(fiches) {
  const parFiche = (id) => calculerCout(modelePourAgent(id, etat.reglages, etat.cles), { entree: 8 * 4500, sortie: 8 * 250 });
  const avecPrep = parametresAgent('preparateur-donnees', etat.reglages).actif;
  let total = fiches.reduce((s, f) => s + parFiche(f.agent) + (f.preparation && avecPrep ? parFiche('preparateur-donnees') : 0), 0);
  total += calculerCout(modelePourAgent('qa-orchestrateur', etat.reglages, etat.cles), { entree: 4000, sortie: 600 });
  total += calculerCout(modelePourAgent('rapporteur-qa', etat.reglages, etat.cles), { entree: 5000, sortie: 1500 });
  return total;
}

function fichesCochees() {
  const ids = [...document.querySelectorAll('[data-fiche]:checked')].map((c) => c.dataset.fiche);
  return etat.plan.fiches.filter((f) => ids.includes(f.id));
}

function afficherEstimation() {
  const est = estimer(fichesCochees());
  const deja = etat.campagne.cout.total;
  const plafond = Number(etat.reglages.plafondTest);
  $('estimation').textContent = `Estimation : environ ${formaterCout(est)} (déjà dépensé : ${formaterCout(deja)}, plafond ${formaterCout(plafond)}). Chaque action te sera soumise avant d'être faite.`;
  $('estimation').classList.toggle('erreur', est + deja > plafond);
}

$('btn-annuler').addEventListener('click', () => { $('zone-plan').classList.add('cache'); etat.plan = null; });

function afficherDonnees(donnees) {
  etat.donnees = donnees;
  const ul = $('liste-donnees');
  ul.innerHTML = '';
  for (const d of donnees) { const li = document.createElement('li'); li.textContent = d; ul.append(li); }
  $('zone-nettoyage').classList.toggle('cache', !donnees.length);
}

$('btn-lancer').addEventListener('click', async () => {
  const fiches = fichesCochees();
  if (!fiches.length) return;
  document.querySelectorAll('[data-fiche]').forEach((c) => { c.disabled = true; });
  verrouillerUi(true);
  const hote = etat.etatOnglet.hote;
  try {
    const { resultats, rapport, donneesCreees } = await etat.campagne.executerPlan({
      plan: { ...etat.plan, fiches }, profil: texteProfil(etat.profil), demande: etat.demande, hote,
    });
    etat.rapport = rapport;
    $('rapport').innerHTML = markdownVersHtml(rapport);
    $('zone-rapport').classList.remove('cache');
    // Ce que le préparateur a appris est gardé pour les prochains tests sur cette application.
    if (etat.campagne.recettes.length) {
      const deja = etat.profil?.recettes || [];
      etat.profil = await ecrireProfil(hote, { recettes: [...new Set([...deja, ...etat.campagne.recettes])].slice(-20) });
      etat.profilHote = null;
      await afficherProfil(hote);
    }
    afficherDonnees(donneesCreees);
    const bilan = {};
    Object.values(resultats).forEach((r) => { bilan[r.resultat] = (bilan[r.resultat] || 0) + 1; });
    await ajouterHistorique({
      date: new Date().toISOString(), hote, demande: etat.demande, cout: etat.campagne.cout.total,
      appels: etat.campagne.cout.appels, parAgent: etat.campagne.cout.parAgent, bilan, donneesCreees,
    });
  } catch (e) {
    journal('Erreur', e.message);
  } finally {
    $('etape').textContent = '';
    verrouillerUi(false);
  }
});

$('btn-arreter').addEventListener('click', () => {
  etat.campagne?.arreter();
  validationEnCours?.({ decision: 'arreter' });
  journal('Toi', 'arrêt demandé : plus aucune action ne sera faite.');
});

// ---------- Nettoyage proposé (jamais automatique) ----------

$('btn-garder').addEventListener('click', () => {
  journal('Toi', `données gardées : ${etat.donnees.join(' ; ')}`);
  $('zone-nettoyage').classList.add('cache');
});

$('btn-nettoyer').addEventListener('click', async () => {
  if (!etat.donnees.length) return;
  verrouillerUi(true);
  // Le nettoyage a son propre petit budget : il ne doit pas être empêché par le plafond du test.
  etat.campagne.plafond = etat.campagne.cout.total + Math.max(0.05, Number(etat.reglages.plafondTest) * 0.2);
  etat.campagne.arretDemande = false;
  try {
    const r = await etat.campagne.nettoyer(etat.donnees, texteProfil(etat.profil));
    journal('Nettoyage', `${r.resultat} · ${r.details || ''}`.slice(0, 300));
    const ajout = `\n\n## Nettoyage\n\nRésultat : ${r.resultat}. ${r.details || ''}\n`;
    etat.rapport += ajout;
    $('rapport').innerHTML = markdownVersHtml(etat.rapport);
    if (r.resultat === 'RÉUSSI') afficherDonnees([]);
  } catch (e) {
    journal('Erreur', e.message);
  } finally {
    $('etape').textContent = '';
    verrouillerUi(false);
  }
});

// ---------- Export du rapport ----------

function telecharger(nom, contenu, type) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(new Blob([contenu], { type }));
  a.download = nom;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

const nomFichier = (ext) => `rapport-qa-${etat.etatOnglet.hote}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.${ext}`;

$('btn-export-md').addEventListener('click', () => telecharger(nomFichier('md'), etat.rapport, 'text/markdown'));
$('btn-export-html').addEventListener('click', () => {
  const captures = (etat.campagne?.preuves || []).filter((p) => p.type === 'capture')
    .map((p, i) => `<figure><img src="${p.dataUrl}" alt="Capture ${i + 1}" style="max-width:100%"><figcaption>Capture ${i + 1} · ${p.url.replace(/[<>"]/g, '')}</figcaption></figure>`).join('');
  const html = `<!DOCTYPE html><html lang="fr"><head><meta charset="utf-8"><title>Rapport QA</title>
<style>body{font:14px/1.5 system-ui,sans-serif;max-width:900px;margin:24px auto;padding:0 16px}table{border-collapse:collapse;width:100%}th,td{border:1px solid #ccc;padding:4px 6px;text-align:left;vertical-align:top}</style>
</head><body>${markdownVersHtml(etat.rapport)}${captures ? `<h2>Captures</h2>${captures}` : ''}</body></html>`;
  telecharger(nomFichier('html'), html, 'text/html');
});

// ---------- Réglages ----------

const lignes = (t) => t.split('\n').map((x) => x.trim()).filter(Boolean);
const echapperHtml = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const OBLIGATOIRES = ['qa-orchestrateur', 'rapporteur-qa']; // sans eux, pas de plan ni de rapport

function optionsModeles(selection) {
  const auto = `<option value="auto" ${selection === 'auto' ? 'selected' : ''}>Automatique : le moins cher adapté</option>`;
  return auto + Object.entries(FOURNISSEURS).map(([f, nom]) => `<optgroup label="${nom}">${
    MODELES.filter((m) => m.fournisseur === f).map((m) => {
      const p = trouverModele(f, m.id, etat.reglages.prixPerso);
      const val = `${f}:${m.id}`;
      return `<option value="${val}" ${val === selection ? 'selected' : ''}>${m.nom} (${p.entree} / ${p.sortie} $)</option>`;
    }).join('')}</optgroup>`).join('');
}

function resumeModele(id) {
  try { return modelePourAgent(id, etat.reglages, etat.cles).nom; } catch { return 'aucune clé'; }
}

function remplirAgents() {
  const zone = $('agents-reglages');
  zone.innerHTML = '';
  for (const [id, a] of Object.entries(AGENTS)) {
    const p = parametresAgent(id, etat.reglages);
    const sel = p.modele === 'auto' ? 'auto' : `${p.modele.fournisseur}:${p.modele.modele}`;
    const outille = a.outils.length > 0;
    const d = document.createElement('details');
    d.className = 'agent';
    d.dataset.agentId = id;
    d.innerHTML = `<summary><span>${echapperHtml(a.nom)}${p.actif ? '' : ' <em>(désactivé)</em>'}</span><span class="discret">${echapperHtml(resumeModele(id))}</span></summary>
      ${OBLIGATOIRES.includes(id) ? '<p class="discret">Toujours actif.</p>' : `<label class="case"><input type="checkbox" data-p="actif" ${p.actif ? 'checked' : ''}> Actif</label>`}
      <label>Modèle</label>
      <select data-p="modele">${optionsModeles(sel)}</select>
      <label>Consignes en plus (ajoutées à sa méthode)</label>
      <textarea data-p="consignes" rows="2" placeholder="Ex. : toujours tester aussi en anglais">${echapperHtml(p.consignes)}</textarea>
      ${outille ? `<label>Outils autorisés</label>
      <div class="outils">${a.outils.map((o) => `<label class="case"><input type="checkbox" data-outil="${o}" ${p.outils.includes(o) ? 'checked' : ''} ${o === 'terminer' ? 'disabled' : ''}> ${o}${OUTILS[o] && ['cliquer', 'saisir', 'choisir', 'naviguer', 'requete_api'].includes(o) ? ' ✋' : ''}</label>`).join('')}</div>
      <p class="discret">✋ : action soumise à ta validation à chaque fois.</p>
      <div class="deux">
        <div><label>Actions max par fiche</label><input type="number" data-p="maxActions" min="3" max="60" value="${p.maxActions}"></div>
        <div><label>Pistes avant de te demander</label><input type="number" data-p="maxStrategies" min="1" max="10" value="${p.maxStrategies}"></div>
      </div>
      <div class="deux">
        <div><label>Budget par fiche (USD)</label><input type="number" data-p="budgetFiche" min="0.01" step="0.01" value="${p.budgetFiche}"></div>
        <div>${a.outils.includes('capture') ? `<label class="case"><input type="checkbox" data-p="captures" ${p.captures ? 'checked' : ''}> Captures d'écran (plus cher)</label>` : ''}</div>
      </div>` : ''}`;
    zone.append(d);
  }
}

function lireAgents() {
  const agents = {};
  document.querySelectorAll('details.agent').forEach((d) => {
    const id = d.dataset.agentId;
    const p = parametresAgent(id, etat.reglages);
    const champ = (n) => d.querySelector(`[data-p="${n}"]`);
    if (champ('actif')) p.actif = champ('actif').checked;
    const m = champ('modele').value;
    if (m === 'auto') p.modele = 'auto';
    else { const [fournisseur, ...reste] = m.split(':'); p.modele = { fournisseur, modele: reste.join(':') }; }
    p.consignes = champ('consignes').value.trim();
    if (d.querySelector('[data-outil]')) p.outils = [...d.querySelectorAll('[data-outil]')].filter((c) => c.checked).map((c) => c.dataset.outil);
    if (champ('maxActions')) p.maxActions = Math.min(60, Math.max(3, Number(champ('maxActions').value) || 15));
    if (champ('maxStrategies')) p.maxStrategies = Math.min(10, Math.max(1, Number(champ('maxStrategies').value) || 3));
    if (champ('budgetFiche')) p.budgetFiche = Math.max(0.01, Number(champ('budgetFiche').value) || 0.1);
    if (champ('captures')) p.captures = champ('captures').checked;
    agents[id] = p;
  });
  return agents;
}

function remplirReglages() {
  const r = etat.reglages;
  $('domaines-recette').value = r.domainesRecette.join('\n');
  $('domaines-prod').value = r.domainesProd.join('\n');
  for (const f of Object.keys(FOURNISSEURS)) {
    $(`cle-${f}`).value = etat.cles[f] || '';
    $(`cle-${f}`).placeholder = etat.verrouille ? 'verrouillée' : 'non renseignée';
  }
  $('chiffrer').checked = !!etat.paquet?.chiffre;
  $('mdp-chiffrer').classList.toggle('cache', !$('chiffrer').checked);
  $('plafond').value = r.plafondTest;
  $('cartes-test').value = r.cartesTest.join('\n');
  $('date-prix').textContent = new Date(DATE_PRIX).toLocaleDateString('fr-FR');
  $('table-prix').innerHTML = `<tr><th>Modèle</th><th>Entrée</th><th>Sortie</th></tr>${MODELES.map((m) => {
    const p = trouverModele(m.fournisseur, m.id, r.prixPerso);
    return `<tr><td>${m.nom}</td><td><input type="number" step="0.01" min="0" data-prix="${m.fournisseur}:${m.id}:entree" value="${p.entree}"></td><td><input type="number" step="0.01" min="0" data-prix="${m.fournisseur}:${m.id}:sortie" value="${p.sortie}"></td></tr>`;
  }).join('')}`;
  remplirAgents();
  afficherCout(etat.campagne?.cout || { total: 0, appels: 0, jetonsEntree: 0, jetonsSortie: 0 });
}

$('chiffrer').addEventListener('change', () => $('mdp-chiffrer').classList.toggle('cache', !$('chiffrer').checked));

$('btn-enregistrer').addEventListener('click', async () => {
  const recette = lignes($('domaines-recette').value);
  // Demande l'accès aux nouveaux domaines de recette (doit suivre directement le clic).
  const origines = recette.flatMap((d) => [`https://${d.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}/*`, `http://${d.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}/*`]);
  if (origines.length) await chrome.permissions.request({ origins: origines }).catch(() => false);

  const r = etat.reglages;
  r.domainesRecette = recette;
  r.domainesProd = lignes($('domaines-prod').value);
  r.agents = lireAgents();
  r.plafondTest = Math.max(0.01, Number($('plafond').value) || 0.5);
  r.cartesTest = lignes($('cartes-test').value);
  r.prixPerso = {};
  document.querySelectorAll('[data-prix]').forEach((i) => {
    const [f, id, champ] = i.dataset.prix.split(':');
    const base = MODELES.find((m) => m.fournisseur === f && m.id === id);
    const v = Number(i.value);
    if (base && v !== base[champ]) r.prixPerso[`${f}:${id}`] = { ...(r.prixPerso[`${f}:${id}`] || {}), [champ]: v };
  });
  await ecrireReglages(r);
  if (etat.profilHote) {
    etat.profil = await ecrireProfil(etat.profilHote, { comptes: $('profil-comptes').value.trim(), profil: $('profil-texte').value.trim() });
  }

  let message = 'Réglages enregistrés.';
  if (etat.verrouille) {
    message += ' Clés inchangées : déverrouille-les d\'abord pour les modifier.';
  } else {
    const nouvelles = Object.fromEntries(Object.keys(FOURNISSEURS).map((f) => [f, $(`cle-${f}`).value.trim()]));
    const mdp = $('chiffrer').checked ? $('mdp-chiffrer').value : '';
    if ($('chiffrer').checked && !mdp && !etat.paquet?.chiffre) {
      message = 'Saisis un mot de passe pour chiffrer les clés.';
    } else if ($('chiffrer').checked && !mdp) {
      message += ' Saisis le mot de passe pour réenregistrer les clés chiffrées.';
    } else {
      await enregistrerCles(nouvelles, mdp);
      etat.cles = nouvelles;
      etat.paquet = await lirePaquetCles();
      $('mdp-chiffrer').value = '';
    }
  }
  $('enregistre').textContent = message;
  remplirAgents();
  majOnglet();
});

document.querySelectorAll('[data-tester]').forEach((b) => b.addEventListener('click', async () => {
  const f = b.dataset.tester;
  const cle = $(`cle-${f}`).value.trim();
  const m = moinsCher('eco', [f], { prixPerso: etat.reglages.prixPerso });
  $('test-connexion').textContent = `Test de ${FOURNISSEURS[f]} avec ${m.nom}…`;
  try {
    const rep = await appelerModele({
      fournisseur: f, modele: m.id, cle, systeme: 'Tu réponds en un mot.',
      messages: [{ role: 'user', contenu: [{ type: 'texte', texte: 'Réponds OK.' }] }], maxSortie: 64,
    });
    $('test-connexion').textContent = `${FOURNISSEURS[f]} : connexion réussie avec ${m.nom} (coût ${formaterCout(calculerCout(m, rep.usage))}).`;
  } catch (e) {
    $('test-connexion').textContent = `${FOURNISSEURS[f]} : échec. ${e.message}`;
  }
}));

// ---------- Historique des coûts ----------

async function afficherHistorique() {
  const h = await lireHistorique();
  const mois = new Date().toISOString().slice(0, 7);
  const totalMois = h.filter((x) => x.date.startsWith(mois)).reduce((s, x) => s + x.cout, 0);
  $('total-mois').textContent = `Ce mois-ci : ${formaterCout(totalMois)} pour ${h.filter((x) => x.date.startsWith(mois)).length} test(s)`;
  const t = $('table-historique');
  t.innerHTML = '<tr><th>Date</th><th>Site et demande</th><th>Coût</th><th>Bilan</th></tr>';
  for (const x of h) {
    const tr = document.createElement('tr');
    const cellules = [
      new Date(x.date).toLocaleString('fr-FR', { dateStyle: 'short', timeStyle: 'short' }),
      `${x.hote} · ${x.demande.slice(0, 80)}`,
      `${formaterCout(x.cout)} (${x.appels} appels)`,
      Object.entries(x.bilan || {}).map(([k, v]) => `${v} ${k}`).join(', '),
    ];
    for (const c of cellules) { const td = document.createElement('td'); td.textContent = c; tr.append(td); }
    t.append(tr);
  }
}

// ---------- Démarrage ----------

(async function demarrer() {
  etat.reglages = await lireReglages();
  etat.paquet = await lirePaquetCles();
  if (etat.paquet.chiffre) {
    etat.verrouille = true;
    $('deverrouiller').classList.remove('cache');
  } else {
    etat.cles = { anthropic: etat.paquet.anthropic, openai: etat.paquet.openai, gemini: etat.paquet.gemini };
  }
  remplirReglages();
  await majOnglet();
}());
