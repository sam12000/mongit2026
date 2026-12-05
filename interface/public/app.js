// Interface de l'orchestre : parle uniquement au serveur local (jamais directement aux LLM).
{
const $ = (s) => document.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const usd = (n) => `${(n || 0).toFixed(n > 0 && n < 0.01 ? 4 : 3).replace('.', ',')} $`;
const NOMS_VERIF = { nominal: 'Nominal', erreurs: 'Erreurs', limites: 'Limites', droits: 'Droits', accessibilite: 'Accessibilité', performance: 'Performance', securite: 'Sécurité', mobile: 'Mobile' };
const CASES = { reussi: '✓ réussi', anomalie: '✗ anomalie', bloque: '⚠ bloqué', non_couvert: '— non couvert', na: 'n/a' };
const ETATS = { exploration: 'Exploration de l\'outil…', orchestration: 'Préparation de l\'orchestre…', proposition: 'Orchestre proposé : à valider', execution: 'Missions en cours…', assemblage: 'Assemblage de la couverture…', rapport: 'Rédaction du rapport…', termine: 'Test terminé', arrete: 'Test arrêté', erreur: 'Erreur' };

let etat = null; // /api/etat
let camp = null; // /api/campagne
let vue = 'outil';

async function api(chemin, corps) {
  const rep = await fetch(chemin, corps === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(corps) });
  const data = await rep.json().catch(() => ({}));
  return { ok: rep.ok, statut: rep.status, data };
}

function montrer(v) {
  vue = v;
  for (const s of document.querySelectorAll('.vue')) s.hidden = s.id !== `v-${v}`;
  for (const b of document.querySelectorAll('.etape')) b.classList.toggle('active', b.dataset.vue === v);
  try { localStorage.setItem('vue', v); } catch { /* facultatif */ }
  rendre();
}

async function charger() {
  etat = (await api('/api/etat')).data;
  camp = etat.campagne;
  rendre();
}

let attenteRafraichir = null;
function rafraichir() {
  clearTimeout(attenteRafraichir);
  attenteRafraichir = setTimeout(async () => { camp = (await api('/api/campagne')).data; if (!camp.id) camp = null; rendre(); }, 150);
}

function rendre() {
  $('#cout').textContent = usd(camp?.cout?.total);
  const b = $('#bandeau');
  if (camp) {
    b.hidden = false;
    b.className = `bandeau${camp.etat === 'erreur' ? ' err' : ''}`;
    b.textContent = `${ETATS[camp.etat] || camp.etat} · ${camp.cible}${camp.prod ? ' · lecture seule' : ''}${camp.erreur ? ` · ${camp.erreur}` : ''}`;
  } else b.hidden = true;
  rendreAttente();
  $('#vide-cles').hidden = !etat || etat.fournisseurs.some((f) => f.configure);
  if (vue === 'orchestre') rendreOrchestre();
  if (vue === 'missions') rendreMissions();
  if (vue === 'couverture') rendreCouverture();
  if (vue === 'reglages') rendreReglages();
}

// ---------- Actions à valider et questions ----------

function rendreAttente() {
  const liste = camp?.enAttente || [];
  const zone = $('#attente');
  zone.hidden = !liste.length;
  zone.innerHTML = liste.map((a) => a.type === 'question' ? `
    <div class="carte" data-id="${esc(a.id)}">
      <h3>Question de ${esc(a.agent)}${a.tache ? ` (${esc(a.tache)})` : ''}</h3>
      <p>${esc(a.question)}</p><p class="aide">Essayé : ${esc(a.essaye)}<br>Proposition : ${esc(a.proposition)}</p>
      <textarea rows="2" class="rep" aria-label="Ta réponse"></textarea>
      <div class="boutons"><button class="principal" data-q="repondre">Répondre</button></div>
    </div>` : `
    <div class="carte ${a.niveau === 'risque' ? 'risque' : ''}" data-id="${esc(a.id)}">
      <h3>Action à valider : ${esc(a.agent)}${a.tache ? ` · ${esc(a.tache)}` : ''}</h3>
      <p><b>${esc({ cliquer: 'Cliquer sur', saisir: 'Saisir dans', choisir: 'Choisir dans', requete_http: 'Requête' }[a.action] || a.action)}</b> « ${esc(a.libelle || 'élément sans nom')} »</p>
      ${a.raison ? `<p class="aide">${esc(a.raison)}</p>` : ''}
      ${a.avertissement ? `<p class="msg err">${esc(a.avertissement)}</p>` : ''}
      ${a.action === 'saisir' || a.action === 'choisir' || (a.action === 'requete_http' && a.valeur) ? `<label>Valeur (modifiable)</label><textarea rows="2" class="val">${esc(a.valeur)}</textarea>` : ''}
      <div class="boutons">
        <button class="principal" data-a="valider">Valider</button>
        <button data-a="refuser">Refuser</button>
        <button class="danger" data-a="arreter">Arrêter la tâche</button>
      </div>
    </div>`).join('');
}

$('#attente').addEventListener('click', async (ev) => {
  const bouton = ev.target.closest('button');
  const carte = ev.target.closest('[data-id]');
  if (!bouton || !carte) return;
  const id = carte.dataset.id;
  bouton.disabled = true;
  if (bouton.dataset.q) await api(`/api/questions/${id}`, { reponse: carte.querySelector('.rep').value });
  if (bouton.dataset.a) {
    const val = carte.querySelector('.val');
    await api(`/api/actions/${id}`, { decision: bouton.dataset.a, valeur: val ? val.value : undefined });
  }
  rafraichir();
});

// ---------- Étape 1 ----------

let derniereDemande = null;
async function lancer(extra = {}) {
  const msg = $('#msg-outil');
  msg.className = 'msg';
  msg.textContent = 'Analyse en cours…';
  const r = await api('/api/campagnes', { ...derniereDemande, ...extra });
  if (r.statut === 409 && r.data.confirmation) {
    $('#confirmer').hidden = false;
    $('#confirmer-texte').textContent = r.data.prodProbable
      ? `« ${r.data.hote} » ressemble à un site de production. Les agents ne doivent rien y modifier. Confirme que c'est une recette, ou teste en lecture seule (aucun clic qui modifie, aucune saisie, aucune écriture d'API).`
      : `« ${r.data.hote} » n'est pas encore dans tes domaines de recette. Confirme-le pour autoriser les agents à agir dessus.`;
    msg.textContent = '';
    return;
  }
  if (!r.ok) { msg.className = 'msg err'; msg.textContent = r.data.erreur || 'Erreur'; return; }
  $('#confirmer').hidden = true;
  msg.textContent = '';
  await charger();
  montrer('orchestre');
}

$('#f-outil').addEventListener('submit', (ev) => {
  ev.preventDefault();
  derniereDemande = { cible: $('#cible').value.trim(), attendu: $('#attendu').value.trim() };
  try { localStorage.setItem('demande', JSON.stringify(derniereDemande)); } catch { /* facultatif */ }
  lancer();
});
$('#b-recette').addEventListener('click', () => lancer({ recetteConfirmee: true }));
$('#b-lecture').addEventListener('click', () => lancer({ lectureSeule: true }));
$('#b-annuler').addEventListener('click', () => { $('#confirmer').hidden = true; });

// ---------- Étape 2 ----------

function optionsModeles(choisi) {
  const dispo = new Set((etat?.fournisseurs || []).filter((f) => f.configure).map((f) => f.id));
  const opts = etat.modeles.filter((m) => dispo.has(m.fournisseur)).map((m) => {
    const v = `${m.fournisseur}:${m.id}`;
    return `<option value="${esc(v)}" ${v === choisi ? 'selected' : ''}>${esc(m.nom)} · ${esc(m.gamme)}${m.local ? ' · gratuit' : ` · ${m.entree}/${m.sortie} $`}</option>`;
  });
  return opts.join('');
}

function rendreOrchestre() {
  const zone = $('#orchestre');
  if (!camp) { zone.innerHTML = '<p class="vide">Renseigne d\'abord l\'outil à tester.</p>'; return; }
  if (['exploration', 'orchestration'].includes(camp.etat)) { zone.innerHTML = `<p class="vide">${esc(ETATS[camp.etat])} Les agents lisent l'outil sans rien modifier.</p>`; return; }
  const p = camp.proposition;
  if (!p) { zone.innerHTML = `<p class="vide">${esc(camp.erreur || 'Pas de proposition.')}</p>`; return; }
  const modifiable = camp.etat === 'proposition';
  const composants = camp.profil?.composants || [];
  zone.innerHTML = `
    <p class="aide">Nature de l'outil : ${esc(camp.profil?.nature)} · ${composants.length} composant(s) fonctionnel(s).${p.remarques ? ` ${esc(p.remarques)}` : ''}</p>
    <details class="carte"><summary><b>Carte des composants</b></summary>
      <div class="scroll"><table><thead><tr><th>Composant</th><th>Où</th><th>Règles visibles</th></tr></thead><tbody>
      ${composants.map((c) => `<tr><td><b>${esc(c.id)}</b><br>${esc(c.nom)}</td><td>${esc(c.ou)}</td><td>${esc(c.regles)}</td></tr>`).join('')}
      </tbody></table></div></details>
    <div class="grille">${p.orchestre.map((e) => `
      <div class="carte agent ${e.actif ? '' : 'inactif'}">
        <div class="ligne"><h3>${esc(e.nom)}</h3>${e.horsInterface ? '<span class="etat e-bloque">hors interface</span>' : `<label class="ligne"><input type="checkbox" data-actif="${esc(e.agent)}" ${e.actif ? 'checked' : ''} ${modifiable ? '' : 'disabled'}> actif</label>`}</div>
        <p>${esc(e.mission)}</p>
        ${e.horsInterface ? `<p class="msg">${esc(e.horsInterface)}</p>` : ''}
        <div class="puces">${e.verifications.map((v) => `<span class="puce v">${esc(NOMS_VERIF[v] || v)}</span>`).join('')}</div>
        <div class="puces">${e.composants.map((c) => `<span class="puce">${esc(c)}</span>`).join('')}</div>
        <label>Modèle</label>
        <select data-modele="${esc(e.agent)}" ${modifiable && !e.horsInterface ? '' : 'disabled'}>${optionsModeles(e.modele)}</select>
        <div class="ligne aide"><span>${e.taches} petites tâches au plus</span><span>≈ ${usd(e.coutEstime)}</span></div>
      </div>`).join('')}</div>
    <div class="carte ligne">
      <div><span class="aide">Coût estimé du test</span><div class="total ${p.coutEstime > p.plafond ? 'trop' : ''}">${usd(p.coutEstime)} <span class="aide">pour un plafond de ${usd(p.plafond)}</span></div>
      ${p.coutEstime > p.plafond ? '<p class="msg err">L\'estimation dépasse le plafond : le test s\'arrêtera au plafond. Désactive un agent ou choisis des modèles moins chers.</p>' : ''}</div>
      ${modifiable ? '<div class="boutons"><button id="b-valider" class="principal">Valider et lancer</button></div>' : '<button data-vue="missions" class="principal">Voir les missions</button>'}
    </div>`;
}

$('#orchestre').addEventListener('change', async (ev) => {
  const t = ev.target;
  const modif = t.dataset.actif ? { agent: t.dataset.actif, actif: t.checked } : t.dataset.modele ? { agent: t.dataset.modele, modele: t.value } : null;
  if (!modif) return;
  const r = await api('/api/campagne/ajuster', { modifs: [modif] });
  if (r.ok) { camp.proposition = r.data.proposition; rendreOrchestre(); }
});
$('#orchestre').addEventListener('click', async (ev) => {
  if (ev.target.id !== 'b-valider') return;
  ev.target.disabled = true;
  await api('/api/campagne/valider', {});
  await charger();
  montrer('missions');
});

// ---------- Étape 3 ----------

function rendreMissions() {
  const zone = $('#missions');
  if (!camp?.taches?.length) { zone.innerHTML = `<p class="vide">${camp ? 'Les agents découpent leurs missions…' : 'Aucun test en cours.'}</p>`; }
  else {
    const parAgent = {};
    for (const t of camp.taches) (parAgent[t.agent] ||= []).push(t);
    zone.innerHTML = Object.entries(parAgent).map(([agent, taches]) => {
      const nom = etat.agents.find((a) => a.id === agent)?.nom || agent;
      return `<div class="carte"><h3>${esc(nom)}</h3>${taches.map((t) => `
        <div class="tache" data-tache="${esc(t.id)}" tabindex="0" role="button">
          <div><b>${esc(t.composant)}</b> · ${esc(NOMS_VERIF[t.verification] || t.verification)}${t.relance ? ' · relance' : ''}<br><span class="aide">${esc(t.attendu)}</span></div>
          <span class="etat ${classeEtat(t.etat)}">${esc(t.etat)}</span>
        </div>`).join('')}</div>`;
    }).join('');
  }
  const actif = ['exploration', 'orchestration', 'execution', 'assemblage', 'rapport'].includes(camp?.etat);
  zone.insertAdjacentHTML('afterbegin', actif ? '<div class="boutons" style="margin-top:0"><button id="b-arreter" class="danger">Arrêter le test</button></div>' : '');
  $('#journal').innerHTML = (camp?.journal || []).slice(-150).reverse().map((j) => `<li><b>${esc(j.agent)}</b> ${esc(j.texte)}</li>`).join('');
}

function classeEtat(e) {
  return { 'RÉUSSI': 'e-reussi', 'ÉCHEC': 'e-anomalie', 'BLOQUÉ': 'e-bloque', 'NON VALIDE': 'e-bloque' }[e] || 'e-na';
}

function ouvrirTache(id) {
  const t = camp.taches.find((x) => x.id === id);
  const r = camp.resultats.filter((x) => x.tache === id);
  $('#detail-corps').innerHTML = `<h2>${esc(id)}</h2><p><b>${esc(t.composant)}</b> · ${esc(NOMS_VERIF[t.verification])}</p><p>Attendu : ${esc(t.attendu)}</p>
    ${r.map((x) => `<p><span class="etat ${classeEtat(x.resultat)}">${esc(x.resultat)}</span></p><p><b>Donnée utilisée :</b> ${esc(x.donnee_utilisee || '—')}</p><p><b>Détails :</b> ${esc(x.details)}</p>${x.anomalie ? `<p class="msg err">Anomalie ${esc(x.anomalie.gravite)} : ${esc(x.anomalie.description)}</p>` : ''}<p class="aide">Données créées : ${esc(x.donnees_creees)}</p>`).join('') || '<p class="aide">Pas encore de résultat.</p>'}`;
  $('#detail').showModal();
}

$('#missions').addEventListener('click', async (ev) => {
  if (ev.target.id === 'b-arreter') { ev.target.disabled = true; await api('/api/campagne/arreter', {}); rafraichir(); return; }
  const ligne = ev.target.closest('[data-tache]');
  if (ligne) ouvrirTache(ligne.dataset.tache);
});
$('#missions').addEventListener('keydown', (ev) => { const l = ev.target.closest('[data-tache]'); if (l && (ev.key === 'Enter' || ev.key === ' ')) { ev.preventDefault(); ouvrirTache(l.dataset.tache); } });

// ---------- Étape 4 ----------

function rendreCouverture() {
  const zone = $('#couverture');
  const m = camp?.matrice;
  if (!m) { zone.innerHTML = '<p class="vide">La matrice apparaît dès les premiers résultats.</p>'; return; }
  const r = camp.rapport;
  const anomalies = r?.anomalies || camp.resultats.filter((x) => x.anomalie).map((x) => ({ ...x, gravite: x.anomalie.gravite, description: x.anomalie.description }));
  zone.innerHTML = `
    <div class="chiffres"><div class="grand">${m.taux} %</div>
      <div><span>Cases couvertes</span><strong>${m.couvertes} / ${m.attendues}</strong></div>
      <div><span>Anomalies</span><strong>${anomalies.length}</strong></div>
      <div><span>Coût réel</span><strong>${usd(camp.cout.total)}</strong></div>
      ${camp.proposition ? `<div><span>Estimé</span><strong>${usd(camp.proposition.coutEstime)}</strong></div>` : ''}</div>
    <div class="scroll"><table class="mx"><thead><tr><th>Composant</th>${m.verifications.map((v) => `<th>${esc(NOMS_VERIF[v] || v)}</th>`).join('')}</tr></thead><tbody>
      ${m.lignes.map((l) => `<tr><td><b>${esc(l.composant)}</b><br><span class="aide">${esc(l.nom)}</span></td>${m.verifications.map((v) => { const c = l.cases[v]; return `<td class="e-${esc(c.etat)}">${esc(CASES[c.etat])}${c.anomalies > 1 ? ` (${c.anomalies})` : ''}</td>`; }).join('')}</tr>`).join('')}
    </tbody></table></div>
    ${r?.synthese ? `<h2>Synthèse</h2><p style="white-space:pre-wrap">${esc(r.synthese)}</p>` : ''}
    <h2>Anomalies</h2>
    ${anomalies.length ? `<div class="scroll"><table><thead><tr><th>Gravité</th><th>Composant</th><th>Vérification</th><th>Description</th></tr></thead><tbody>${anomalies.map((a) => `<tr><td class="e-anomalie">${esc(a.gravite)}</td><td>${esc(a.composant)}</td><td>${esc(NOMS_VERIF[a.verification] || a.verification)}</td><td>${esc(a.description)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="aide">Aucune pour l\'instant.</p>'}
    <h2>Données créées (QA-AUTO-)</h2>
    ${r?.donnees_creees?.length ? `<ul>${r.donnees_creees.map((d) => `<li>${esc(d)}</li>`).join('')}</ul><p class="aide">Leur suppression est seulement proposée : rien n'a été supprimé.</p>` : '<p class="aide">Aucune.</p>'}
    ${r ? `<div class="boutons"><a href="/api/rapport.json"><button class="principal" type="button">Télécharger le rapport (JSON)</button></a><a href="/api/rapport.md"><button type="button">Télécharger en Markdown</button></a></div>
    <p class="aide">Le fichier JSON s'ouvre aussi dans la page en ligne <a href="https://claude.ai/artifact/2Lf4D69bvExF9FxS8kzaUr" target="_blank" rel="noopener">Lecteur de rapports de test</a>. Une copie est enregistrée dans qa-output/interface/.</p>` : ''}`;
}

// ---------- Réglages ----------

function rendreReglages() {
  const r = etat.reglages;
  const zone = $('#reglages');
  zone.innerHTML = `
    <h2>Fournisseurs de LLM</h2>
    <p class="aide">Les clés sont enregistrées dans interface/.env sur cet ordinateur, jamais affichées ni envoyées ailleurs qu'au fournisseur. Prix relevés le ${esc(etat.datePrix)}.</p>
    ${etat.fournisseurs.map((f) => `<div class="fourn">
      <div><b>${esc(f.nom)}</b><br><span class="${f.configure ? 'ok' : 'aide'}">${f.configure ? (f.sansCle ? 'activé' : 'clé enregistrée') : 'non configuré'}</span></div>
      ${f.sansCle ? '<span class="aide">Modèle local : lance « ollama serve » et installe le modèle.</span>' : `<input type="password" autocomplete="off" placeholder="${esc(f.cleEnv)}" data-cle="${esc(f.id)}" aria-label="Clé ${esc(f.nom)}">`}
      <div class="boutons" style="margin:0">${f.sansCle ? `<button data-activer="${esc(f.id)}">${f.configure ? 'Désactiver' : 'Activer'}</button>` : `<button data-enreg="${esc(f.id)}">Enregistrer</button>${f.configure ? `<button class="lien" data-effacer="${esc(f.id)}">Effacer</button>` : ''}`}</div>
    </div>`).join('')}
    <h2>Limites et sécurité</h2>
    <form id="f-reglages" class="colonne">
      <label>Plafond de coût par test (USD)</label><input name="plafondTest" type="number" step="0.01" min="0.01" value="${esc(r.plafondTest)}">
      <label>Petites tâches au plus par mission</label><input name="maxTaches" type="number" min="1" max="30" value="${esc(r.maxTaches)}">
      <label>Actions au plus par petite tâche</label><input name="maxTours" type="number" min="3" max="40" value="${esc(r.maxTours)}">
      <label>Domaines de recette (un par ligne)</label><textarea name="domainesRecette" rows="3">${esc((r.domainesRecette || []).join('\n'))}</textarea>
      <label>Domaines de production (lecture seule, un par ligne)</label><textarea name="domainesProd" rows="2">${esc((r.domainesProd || []).join('\n'))}</textarea>
      <label>Cartes de paiement de test autorisées (une par ligne)</label><textarea name="cartesTest" rows="2">${esc((r.cartesTest || []).join('\n'))}</textarea>
      <label class="ligne" style="justify-content:flex-start"><input type="checkbox" name="localAuto" ${r.localAuto ? 'checked' : ''}> Autoriser le choix automatique d'un modèle local gratuit</label>
      <label class="ligne" style="justify-content:flex-start"><input type="checkbox" name="captures" ${r.captures ? 'checked' : ''}> Envoyer les captures d'écran aux modèles (plus cher)</label>
      <label class="ligne" style="justify-content:flex-start"><input type="checkbox" name="navigateurVisible" ${r.navigateurVisible !== false ? 'checked' : ''}> Montrer la fenêtre du navigateur pendant le test</label>
      ${etat.playwright ? '' : '<p class="msg err">Playwright n\'est pas installé : lance « npm install » dans le dossier interface pour que les agents puissent cliquer et saisir. Sans lui, seules la lecture des pages et les requêtes HTTP fonctionnent.</p>'}
      <h2>Agents</h2>
      <p class="aide">« Automatique » choisit le modèle le moins cher de la gamme de l'agent parmi tes fournisseurs.</p>
      ${etat.agents.map((a) => `<div class="carte"><h3>${esc(a.nom)} <span class="aide">· gamme ${esc(a.gamme)}</span></h3>
        ${a.horsInterface ? `<p class="aide">${esc(a.horsInterface)}</p>` : `<label>Modèle</label><select name="modele:${esc(a.id)}"><option value="auto">Automatique (le moins cher adapté)</option>${optionsModeles(r.agents?.[a.id]?.modele)}</select>
        <label>Consignes en plus</label><textarea name="consignes:${esc(a.id)}" rows="2">${esc(r.agents?.[a.id]?.consignes || '')}</textarea>`}</div>`).join('')}
      <div class="boutons"><button class="principal" type="submit">Enregistrer les réglages</button></div>
      <p id="msg-reglages" class="msg" role="status"></p>
    </form>`;
}

$('#reglages').addEventListener('click', async (ev) => {
  const b = ev.target.closest('button');
  if (!b) return;
  if (b.dataset.enreg) { const champ = document.querySelector(`[data-cle="${b.dataset.enreg}"]`); if (!champ.value.trim()) return; await api('/api/cles', { fournisseur: b.dataset.enreg, cle: champ.value }); }
  else if (b.dataset.effacer) await api('/api/cles', { fournisseur: b.dataset.effacer, cle: '' });
  else if (b.dataset.activer) await api('/api/cles', { fournisseur: b.dataset.activer, cle: etat.fournisseurs.find((f) => f.id === b.dataset.activer).configure ? '' : '1' });
  else return;
  await charger();
});

$('#reglages').addEventListener('submit', async (ev) => {
  ev.preventDefault();
  const f = new FormData(ev.target);
  const lignes = (n) => String(f.get(n) || '').split('\n').map((x) => x.trim()).filter(Boolean);
  const agents = {};
  for (const [k, v] of f.entries()) {
    const [type, id] = k.split(':');
    if (!id) continue;
    agents[id] ||= {};
    agents[id][type] = v;
  }
  const r = await api('/api/reglages', {
    plafondTest: Number(f.get('plafondTest')), maxTaches: Number(f.get('maxTaches')), maxTours: Number(f.get('maxTours')),
    domainesRecette: lignes('domainesRecette'), domainesProd: lignes('domainesProd'), cartesTest: lignes('cartesTest'),
    localAuto: f.get('localAuto') === 'on', captures: f.get('captures') === 'on', navigateurVisible: f.get('navigateurVisible') === 'on', agents,
  });
  $('#msg-reglages').textContent = r.ok ? 'Réglages enregistrés. Ils s\'appliquent au prochain test.' : (r.data.erreur || 'Erreur');
  if (r.ok) etat.reglages = r.data.reglages;
});

// ---------- Navigation et événements en direct ----------

document.addEventListener('click', (ev) => { const b = ev.target.closest('[data-vue]'); if (b && !b.dataset.tache) montrer(b.dataset.vue); });

const flux = new EventSource('/api/evenements');
flux.onmessage = (m) => {
  const e = JSON.parse(m.data);
  if (e.type === 'journal' && camp) { camp.journal = [...(camp.journal || []), e].slice(-300); if (vue === 'missions') rendreMissions(); return; }
  if (e.type === 'cout' && camp) { camp.cout = e.cout; $('#cout').textContent = usd(e.cout.total); return; }
  if (e.type === 'action_a_valider' || e.type === 'question') { window.focus(); }
  if (e.type === 'etat' && e.etat === 'proposition') montrer('orchestre');
  rafraichir();
};

try {
  const d = JSON.parse(localStorage.getItem('demande') || 'null');
  if (d) { $('#cible').value = d.cible || ''; $('#attendu').value = d.attendu || ''; }
  vue = localStorage.getItem('vue') || 'outil';
} catch { /* facultatif */ }
charger().then(() => montrer(vue));
}
