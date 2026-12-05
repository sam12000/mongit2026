// Panneau latéral : demande, plan à valider, suivi, rapport, réglages et coûts.

import { appelerModele } from './lib/fournisseurs.js';
import { MODELES, FOURNISSEURS, DATE_PRIX, trouverModele, moinsCher, calculerCout } from './lib/catalogue.js';
import { AGENTS } from './lib/agents.js';
import { Campagne, modelePourAgent, formaterCout } from './lib/campagne.js';
import { executerOutil } from './lib/outils.js';
import { etatOnglet } from './lib/garde-fous.js';
import { markdownVersHtml } from './lib/markdown.js';
import {
  lireReglages, ecrireReglages, lirePaquetCles, enregistrerCles, dechiffrer,
  lireCarte, ecrireCarte, lireHistorique, ajouterHistorique,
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
  carte: '',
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
    const noms = Object.keys(AGENTS).map((id) => `${AGENTS[id].nom} : ${modelePourAgent(id, etat.reglages, etat.cles).nom}`);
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

// ---------- Campagne ----------

function journal(qui, texte) {
  const li = document.createElement('li');
  const span = document.createElement('span');
  span.className = 'qui';
  span.textContent = `${qui} : `;
  li.append(span, document.createTextNode(texte));
  $('journal').prepend(li);
}

const ETAPES = { exploration: "L'explorateur cartographie le site…", plan: "L'orchestrateur découpe la demande en fiches…", controle: "L'orchestrateur contrôle les données utilisées…", rapport: 'Le rapporteur écrit le rapport…' };

function surEvenement(ev) {
  if (ev.type === 'cout') afficherCout(ev.cout);
  if (ev.type === 'etape') $('etape').textContent = ETAPES[ev.etape] || '';
  if (ev.type === 'journal') journal(ev.agent, ev.texte.slice(0, 300));
  if (ev.type === 'action') journal(ev.agent, `${ev.outil} ${JSON.stringify(ev.args).slice(0, 120)}`);
  if (ev.type === 'fiche') {
    const el = document.querySelector(`[data-statut="${ev.id}"]`);
    if (el) { el.textContent = ev.statut; el.className = `statut ${ev.statut.split(' ')[0]}`; }
    if (ev.resultat) journal(`Fiche ${ev.id}`, `${ev.resultat.resultat} · ${ev.resultat.donnee_utilisee || ''}`.slice(0, 300));
  }
}

function demanderConfirmation(raison) {
  $('confirmation-texte').textContent = raison;
  $('confirmation').classList.remove('cache');
  $('confirmation').scrollIntoView({ behavior: 'smooth' });
  return new Promise((resolve) => {
    const fin = (ok) => {
      $('confirmation').classList.add('cache');
      $('btn-autoriser').onclick = null;
      $('btn-refuser').onclick = null;
      journal('Toi', ok ? `autorisé : ${raison}` : `refusé : ${raison}`);
      resolve(ok);
    };
    $('btn-autoriser').onclick = () => fin(true);
    $('btn-refuser').onclick = () => fin(false);
  });
}

function nouvelleCampagne() {
  const tab = etat.onglet;
  const prod = etat.etatOnglet.etat === 'prod';
  const ctxOnglet = (preuves) => ({
    tabId: tab.id, reglages: etat.reglages, prod, preuves, confirmer: demanderConfirmation,
    alerte: (t) => journal('Garde-fous', t),
  });
  return new Campagne({
    reglages: etat.reglages,
    cles: etat.cles,
    deps: {
      appeler: appelerModele,
      executer: (nom, args, { preuves }) => executerOutil(nom, args, ctxOnglet(preuves)),
      lirePage: async () => (await executerOutil('lire_page', {}, ctxOnglet([]))).texte,
      evenement: surEvenement,
    },
  });
}

function verrouillerUi(enCours) {
  etat.enCours = enCours;
  $('btn-plan').disabled = enCours;
  $('btn-lancer').disabled = enCours;
  $('demande').disabled = enCours;
}

$('btn-plan').addEventListener('click', async () => {
  etat.demande = $('demande').value.trim();
  if (!etat.demande) { $('demande').focus(); return; }
  verrouillerUi(true);
  $('zone-plan').classList.add('cache');
  $('zone-rapport').classList.add('cache');
  $('zone-suivi').classList.remove('cache');
  $('journal').innerHTML = '';
  const hote = etat.etatOnglet.hote;
  etat.campagne = nouvelleCampagne();
  afficherCout(etat.campagne.cout);
  try {
    const existante = $('reexplorer').checked ? null : await lireCarte(hote);
    if (existante) {
      etat.carte = existante.carte;
      journal('Explorateur', `carte du site réutilisée (faite le ${new Date(existante.date).toLocaleDateString('fr-FR')}) : aucun coût.`);
    } else {
      etat.carte = await etat.campagne.explorer(hote, etat.demande);
      await ecrireCarte(hote, etat.carte);
    }
    etat.plan = await etat.campagne.planifier(etat.demande, etat.carte);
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
    div.querySelector('.fiche-detail').textContent = `${AGENTS[f.agent].nom} (${modele.nom}) — Attendu : ${f.attendu} — Données : ${f.donnees_requises} — Exclues : ${f.donnees_exclues}`;
    zone.append(div);
  }
  zone.querySelectorAll('input').forEach((c) => c.addEventListener('change', afficherEstimation));
  afficherEstimation();
  $('zone-plan').classList.remove('cache');
}

// Estimation avant lancement : 8 actions par fiche en moyenne, contexte compact.
function estimer(fiches) {
  const parFiche = (m) => calculerCout(m, { entree: 8 * 4500, sortie: 8 * 250 });
  let total = fiches.reduce((s, f) => s + parFiche(modelePourAgent(f.agent, etat.reglages, etat.cles)), 0);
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
  $('estimation').textContent = `Estimation : environ ${formaterCout(est)} (déjà dépensé : ${formaterCout(deja)}, plafond ${formaterCout(plafond)})`;
  $('estimation').classList.toggle('erreur', est + deja > plafond);
}

$('btn-annuler').addEventListener('click', () => { $('zone-plan').classList.add('cache'); etat.plan = null; });

$('btn-lancer').addEventListener('click', async () => {
  const fiches = fichesCochees();
  if (!fiches.length) return;
  document.querySelectorAll('[data-fiche]').forEach((c) => { c.disabled = true; });
  verrouillerUi(true);
  const hote = etat.etatOnglet.hote;
  try {
    const { resultats, rapport } = await etat.campagne.executerPlan({ plan: { ...etat.plan, fiches }, carte: etat.carte, demande: etat.demande, hote });
    etat.rapport = rapport;
    $('rapport').innerHTML = markdownVersHtml(rapport);
    $('zone-rapport').classList.remove('cache');
    const bilan = {};
    Object.values(resultats).forEach((r) => { bilan[r.resultat] = (bilan[r.resultat] || 0) + 1; });
    await ajouterHistorique({
      date: new Date().toISOString(), hote, demande: etat.demande, cout: etat.campagne.cout.total,
      appels: etat.campagne.cout.appels, parAgent: etat.campagne.cout.parAgent, bilan,
    });
  } catch (e) {
    journal('Erreur', e.message);
  } finally {
    $('etape').textContent = '';
    verrouillerUi(false);
  }
});

$('btn-arreter').addEventListener('click', () => { etat.campagne?.arreter(); journal('Toi', 'arrêt demandé : la fiche en cours se termine au prochain appel.'); });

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

function optionsModeles(selection) {
  return Object.entries(FOURNISSEURS).map(([f, nom]) => `<optgroup label="${nom}">${
    MODELES.filter((m) => m.fournisseur === f).map((m) => {
      const p = trouverModele(f, m.id, etat.reglages.prixPerso);
      const val = `${f}:${m.id}`;
      return `<option value="${val}" ${val === selection ? 'selected' : ''}>${m.nom} (${p.entree} / ${p.sortie} $)</option>`;
    }).join('')}</optgroup>`).join('');
}

function remplirTableAgents() {
  const manuel = document.querySelector('[name=mode-cout]:checked').value === 'manuel';
  const dispo = Object.keys(etat.cles).filter((f) => etat.cles[f]);
  const rows = Object.entries(AGENTS).map(([id, a]) => {
    let cellule;
    if (manuel) {
      const c = etat.reglages.modeles[id];
      cellule = `<select data-agent="${id}">${optionsModeles(c ? `${c.fournisseur}:${c.modele}` : '')}</select>`;
    } else {
      const m = moinsCher(a.gamme, dispo, { vision: etat.reglages.captures && a.outils.includes('capture'), prixPerso: etat.reglages.prixPerso });
      cellule = m ? `${m.nom} <span class="discret">(${m.entree} / ${m.sortie} $)</span>` : '<span class="discret">aucune clé</span>';
    }
    return `<tr><td>${a.nom}<br><span class="discret">${a.gamme === 'eco' ? 'économique' : 'raisonnement'}</span></td><td>${cellule}</td></tr>`;
  });
  $('table-agents').innerHTML = `<tr><th>Agent</th><th>Modèle</th></tr>${rows.join('')}`;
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
  document.querySelector(`[name=mode-cout][value="${r.modeCout}"]`).checked = true;
  $('plafond').value = r.plafondTest;
  $('captures').checked = r.captures;
  $('max-tours').value = r.maxTours;
  $('cartes-test').value = r.cartesTest.join('\n');
  $('date-prix').textContent = new Date(DATE_PRIX).toLocaleDateString('fr-FR');
  $('table-prix').innerHTML = `<tr><th>Modèle</th><th>Entrée</th><th>Sortie</th></tr>${MODELES.map((m) => {
    const p = trouverModele(m.fournisseur, m.id, r.prixPerso);
    return `<tr><td>${m.nom}</td><td><input type="number" step="0.01" min="0" data-prix="${m.fournisseur}:${m.id}:entree" value="${p.entree}"></td><td><input type="number" step="0.01" min="0" data-prix="${m.fournisseur}:${m.id}:sortie" value="${p.sortie}"></td></tr>`;
  }).join('')}`;
  remplirTableAgents();
  afficherCout(etat.campagne?.cout || { total: 0, appels: 0, jetonsEntree: 0, jetonsSortie: 0 });
}

document.querySelectorAll('[name=mode-cout]').forEach((r) => r.addEventListener('change', remplirTableAgents));
$('chiffrer').addEventListener('change', () => $('mdp-chiffrer').classList.toggle('cache', !$('chiffrer').checked));

$('btn-enregistrer').addEventListener('click', async () => {
  const recette = lignes($('domaines-recette').value);
  // Demande l'accès aux nouveaux domaines de recette (doit suivre directement le clic).
  const origines = recette.flatMap((d) => [`https://${d.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}/*`, `http://${d.replace(/^https?:\/\//, '').replace(/\/.*$/, '')}/*`]);
  if (origines.length) await chrome.permissions.request({ origins: origines }).catch(() => false);

  const r = etat.reglages;
  r.domainesRecette = recette;
  r.domainesProd = lignes($('domaines-prod').value);
  r.modeCout = document.querySelector('[name=mode-cout]:checked').value;
  r.modeles = {};
  document.querySelectorAll('[data-agent]').forEach((s) => {
    const [fournisseur, ...reste] = s.value.split(':');
    r.modeles[s.dataset.agent] = { fournisseur, modele: reste.join(':') };
  });
  r.plafondTest = Math.max(0.01, Number($('plafond').value) || 0.5);
  r.captures = $('captures').checked;
  r.maxTours = Math.min(40, Math.max(5, Number($('max-tours').value) || 15));
  r.cartesTest = lignes($('cartes-test').value);
  r.prixPerso = {};
  document.querySelectorAll('[data-prix]').forEach((i) => {
    const [f, id, champ] = i.dataset.prix.split(':');
    const base = MODELES.find((m) => m.fournisseur === f && m.id === id);
    const v = Number(i.value);
    if (base && v !== base[champ]) r.prixPerso[`${f}:${id}`] = { ...(r.prixPerso[`${f}:${id}`] || {}), [champ]: v };
  });
  await ecrireReglages(r);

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
  remplirTableAgents();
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
