// Moteur de campagne : explorer → planifier → (validation humaine) → exécuter → contrôler → rapporter.
// Sans API Chrome directe : les accès à l'onglet passent par deps.executer, ce qui permet de le tester.

import { AGENTS, consignesSysteme, promptPlan, promptControle, promptRapport, texteFiche, lireJsonReponse } from './agents.js';
import { outilsPour } from './outils.js';
import { messageAssistant } from './fournisseurs.js';
import { moinsCher, trouverModele, calculerCout } from './catalogue.js';

export class PlafondAtteint extends Error {}

export function formaterCout(usd) {
  if (usd > 0 && usd < 0.01) return `${usd.toFixed(4).replace('.', ',')} $`;
  return `${usd.toFixed(3).replace('.', ',')} $`;
}

// Choisit fournisseur + modèle pour un agent selon les réglages.
export function modelePourAgent(idAgent, reglages, cles) {
  const dispo = Object.keys(cles).filter((f) => cles[f]);
  const prixPerso = reglages.prixPerso || {};
  const agent = AGENTS[idAgent];
  const vision = reglages.captures && agent.outils.includes('capture');
  if (reglages.modeCout !== 'manuel') {
    const m = moinsCher(agent.gamme, dispo, { vision, prixPerso });
    if (!m) throw new Error('Aucune clé API enregistrée : ajoute au moins une clé dans les réglages.');
    return m;
  }
  const choix = reglages.modeles?.[idAgent];
  if (choix && cles[choix.fournisseur]) return trouverModele(choix.fournisseur, choix.modele, prixPerso);
  const m = moinsCher(agent.gamme, dispo, { vision, prixPerso });
  if (!m) throw new Error('Aucune clé API enregistrée : ajoute au moins une clé dans les réglages.');
  return m;
}

export class Campagne {
  // deps : { appeler, executer, lirePage, confirmer, evenement }
  constructor({ reglages, cles, deps }) {
    this.reglages = reglages;
    this.cles = cles;
    this.deps = deps;
    this.plafond = Number(reglages.plafondTest) || 0.5;
    this.cout = { total: 0, appels: 0, jetonsEntree: 0, jetonsSortie: 0, parAgent: {}, parFiche: {} };
    this.preuves = [];
    this.arretDemande = false;
  }

  emettre(type, donnees = {}) { this.deps.evenement?.({ type, ...donnees }); }

  arreter() { this.arretDemande = true; }

  async appelerAgent(idAgent, { messages, outils = [], ficheId = null, maxSortie = 1500 }) {
    if (this.arretDemande) throw new PlafondAtteint('Arrêt demandé.');
    if (this.cout.total >= this.plafond) throw new PlafondAtteint(`Plafond de coût atteint (${formaterCout(this.plafond)}).`);
    const modele = modelePourAgent(idAgent, this.reglages, this.cles);
    const rep = await this.deps.appeler({
      fournisseur: modele.fournisseur,
      modele: modele.id,
      cle: this.cles[modele.fournisseur],
      baseUrl: modele.fournisseur === 'openai' ? this.reglages.openaiBaseUrl : undefined,
      systeme: consignesSysteme(idAgent),
      messages,
      outils,
      maxSortie,
    });
    const usd = calculerCout(modele, rep.usage);
    const c = this.cout;
    c.total += usd;
    c.appels += 1;
    c.jetonsEntree += rep.usage.entree + (rep.usage.cacheLecture || 0) + (rep.usage.cacheEcriture || 0);
    c.jetonsSortie += rep.usage.sortie;
    c.parAgent[idAgent] = (c.parAgent[idAgent] || 0) + usd;
    if (ficheId) c.parFiche[ficheId] = (c.parFiche[ficheId] || 0) + usd;
    this.emettre('cout', { cout: { ...c }, dernier: { agent: idAgent, modele: modele.nom, usd } });
    return rep;
  }

  // Boucle d'un agent outillé jusqu'à l'appel de « terminer ».
  async boucleAgent(idAgent, consigne, ficheId) {
    const agent = AGENTS[idAgent];
    const outils = outilsPour(agent.outils, { captures: this.reglages.captures });
    const messages = [{ role: 'user', contenu: [{ type: 'texte', texte: consigne }] }];
    const maxTours = Number(this.reglages.maxTours) || 15;
    let echecsConsecutifs = 0;
    let relance = false;

    for (let tour = 1; tour <= maxTours; tour++) {
      allegerHistorique(messages);
      const rep = await this.appelerAgent(idAgent, { messages, outils, ficheId });
      messages.push(messageAssistant(rep));
      if (rep.texte) this.emettre('journal', { agent: agent.nom, ficheId, texte: rep.texte });

      if (!rep.appels.length) {
        if (relance) break;
        relance = true;
        messages.push({ role: 'user', contenu: [{ type: 'texte', texte: "Utilise un outil, ou termine la fiche avec l'outil terminer." }] });
        continue;
      }

      const resultats = [];
      for (const appel of rep.appels) {
        if (appel.nom === 'terminer') return appel.args;
        this.emettre('action', { agent: agent.nom, ficheId, outil: appel.nom, args: appel.args });
        let sortie;
        try {
          sortie = await this.deps.executer(appel.nom, appel.args, { preuves: this.preuves });
        } catch (e) {
          sortie = { texte: `Échec de l'action : ${e.message}` };
        }
        const echec = /^(REFUSÉ|Échec|Élément \d+ introuvable|Liste \d+ introuvable)/.test(sortie.texte);
        echecsConsecutifs = echec ? echecsConsecutifs + 1 : 0;
        resultats.push({ type: 'resultat', idAppel: appel.id, nom: appel.nom, texte: sortie.texte, image: sortie.image });
      }
      if (echecsConsecutifs >= 2) {
        resultats.push({ type: 'texte', texte: "Deux échecs de suite : termine maintenant avec le résultat BLOQUÉ et explique ce qui bloque." });
        echecsConsecutifs = 0;
      }
      if (tour === maxTours - 1) {
        resultats.push({ type: 'texte', texte: 'Dernier tour : appelle terminer maintenant avec ce que tu as constaté.' });
      }
      messages.push({ role: 'user', contenu: resultats });
    }
    return {
      resultat: 'BLOQUÉ', attendu_reformule: '', donnee_utilisee: '',
      details: `L'agent n'a pas terminé en ${maxTours} tours.`, anomalies: 'aucune',
    };
  }

  async explorer(hote, demande) {
    this.emettre('etape', { etape: 'exploration' });
    const r = await this.boucleAgent('explorateur-app',
      `Cartographie le site ${hote} ouvert dans l'onglet, en te concentrant sur ce qui sert à cette demande : « ${demande} ». Commence par lire_page.`,
      'exploration');
    return r.details || '';
  }

  async planifier(demande, carte) {
    this.emettre('etape', { etape: 'plan' });
    const page = await this.deps.lirePage();
    const rep = await this.appelerAgent('qa-orchestrateur', {
      messages: [{ role: 'user', contenu: [{ type: 'texte', texte: promptPlan(demande, carte, page.slice(0, 2500)) }] }],
      maxSortie: 2500,
    });
    const plan = lireJsonReponse(rep.texte);
    if (!Array.isArray(plan.fiches) || !plan.fiches.length) throw new Error("L'orchestrateur n'a proposé aucune fiche.");
    plan.fiches = plan.fiches.filter((f) => AGENTS[f.agent]).slice(0, 8);
    return plan;
  }

  async executerFiches(fiches, carte, resultats = {}, remarques = {}) {
    for (const f of fiches) {
      this.emettre('fiche', { id: f.id, statut: 'en cours' });
      const consigne = `${texteFiche(f)}${remarques[f.id] ? `\n\nREMARQUE DE L'ORCHESTRATEUR (relance) : ${remarques[f.id]}` : ''}

CARTE DU SITE :
${carte.slice(0, 4000)}

Commence par lire_page.`;
      try {
        resultats[f.id] = await this.boucleAgent(f.agent, consigne, f.id);
      } catch (e) {
        if (e instanceof PlafondAtteint) {
          resultats[f.id] = { resultat: 'BLOQUÉ', attendu_reformule: '', donnee_utilisee: '', details: e.message, anomalies: 'aucune' };
          this.emettre('fiche', { id: f.id, statut: 'BLOQUÉ', resultat: resultats[f.id] });
          break;
        }
        resultats[f.id] = { resultat: 'BLOQUÉ', attendu_reformule: '', donnee_utilisee: '', details: `Erreur : ${e.message}`, anomalies: 'aucune' };
      }
      this.emettre('fiche', { id: f.id, statut: resultats[f.id].resultat, resultat: resultats[f.id] });
    }
    return resultats;
  }

  // Un seul appel pour contrôler toutes les fiches (moins cher qu'un appel par fiche).
  async controler(fiches, resultats) {
    this.emettre('etape', { etape: 'controle' });
    const rep = await this.appelerAgent('qa-orchestrateur', {
      messages: [{ role: 'user', contenu: [{ type: 'texte', texte: promptControle(fiches, resultats) }] }],
      maxSortie: 1200,
    });
    const { controles = [] } = lireJsonReponse(rep.texte);
    const aRelancer = {};
    for (const c of controles) {
      if (!resultats[c.id]) continue;
      resultats[c.id].controle = c.valide ? 'valide' : `NON VALIDE : ${c.remarque}`;
      if (!c.valide) aRelancer[c.id] = c.remarque;
    }
    return aRelancer;
  }

  async rapporter(infos) {
    this.emettre('etape', { etape: 'rapport' });
    const rep = await this.appelerAgent('rapporteur-qa', {
      messages: [{ role: 'user', contenu: [{ type: 'texte', texte: promptRapport({ ...infos, cout: formaterCout(this.cout.total) }) }] }],
      maxSortie: 3000,
    });
    return rep.texte;
  }

  // Exécute un plan validé par la personne : fiches, contrôle, une relance des non valides, rapport.
  async executerPlan({ plan, carte, demande, hote }) {
    const resultats = await this.executerFiches(plan.fiches, carte);
    let aRelancer = {};
    try {
      aRelancer = await this.controler(plan.fiches, resultats);
    } catch (e) {
      if (!(e instanceof PlafondAtteint)) this.emettre('journal', { agent: 'Orchestrateur', texte: `Contrôle impossible : ${e.message}` });
    }
    const ficheARelancer = plan.fiches.filter((f) => aRelancer[f.id]);
    if (ficheARelancer.length && this.cout.total < this.plafond) {
      await this.executerFiches(ficheARelancer, carte, resultats, aRelancer);
      for (const f of ficheARelancer) resultats[f.id].controle = `relancée après : ${aRelancer[f.id]}`;
    }
    let rapport;
    const date = new Date().toLocaleString('fr-FR');
    try {
      rapport = await this.rapporter({ demande, hote, date, fiches: plan.fiches, resultats });
    } catch (e) {
      rapport = rapportDeSecours({ demande, hote, date, fiches: plan.fiches, resultats, raison: e.message });
    }
    return { resultats, rapport };
  }
}

// Garde seulement les 2 dernières lectures de page en entier : le reste coûterait des jetons pour rien.
export function allegerHistorique(messages, garder = 2) {
  const lectures = [];
  messages.forEach((m) => m.role === 'user' && m.contenu.forEach((c) => {
    if (c.type === 'resultat' && (c.nom === 'lire_page' || c.image)) lectures.push(c);
  }));
  for (const c of lectures.slice(0, Math.max(0, lectures.length - garder))) {
    if (c.nom === 'lire_page' && !c.allege) { c.texte = '[ancienne lecture de page retirée pour économiser]'; c.allege = true; }
    if (c.image) { delete c.image; c.texte += ' [image retirée]'; }
  }
}

// Rapport fabriqué sans modèle si le plafond est atteint avant le rapporteur.
export function rapportDeSecours({ demande, hote, date, fiches, resultats, raison }) {
  const lignes = fiches.map((f) => {
    const r = resultats[f.id] || {};
    return `| ${f.id} ${f.titre} | ${f.agent} | ${(r.donnee_utilisee || '').replace(/\|/g, '/')} | ${r.resultat || 'non exécutée'} |`;
  });
  return `# Rapport de test (version courte)

Cible : ${hote} · ${date} · demande : « ${demande} »
Rapport détaillé non généré : ${raison}

| Fiche | Agent | Donnée utilisée | Résultat |
| --- | --- | --- | --- |
${lignes.join('\n')}
`;
}
