// Moteur de campagne : explorer → planifier → (validation du plan) → préparer les données → tester
// → contrôler → rapporter → proposer le nettoyage.
// Sans API Chrome directe : l'onglet est piloté par deps.executer, ce qui permet de le tester.

import { AGENTS, consignesSysteme, promptPlan, promptControle, promptRapport, texteFiche, lireJsonReponse } from './agents.js';
import { outilsPour, ArretFiche } from './outils.js';
import { messageAssistant } from './fournisseurs.js';
import { moinsCher, trouverModele, calculerCout } from './catalogue.js';

export class PlafondAtteint extends Error {}
export class BudgetFicheAtteint extends Error {}

export function formaterCout(usd) {
  if (usd > 0 && usd < 0.01) return `${usd.toFixed(4).replace('.', ',')} $`;
  return `${usd.toFixed(3).replace('.', ',')} $`;
}

// Réglages d'un agent : valeurs par défaut + ce que la personne a changé.
export function parametresAgent(idAgent, reglages = {}) {
  const defaut = {
    actif: true,
    modele: 'auto', // 'auto' = le moins cher de sa gamme, sinon { fournisseur, modele }
    consignes: '',
    outils: [...AGENTS[idAgent].outils],
    maxActions: Number(reglages.maxTours) || 15,
    maxStrategies: 3,
    budgetFiche: 0.10,
    captures: !!reglages.captures,
  };
  const p = { ...defaut, ...(reglages.agents?.[idAgent] || {}) };
  // L'outil terminer reste toujours disponible pour un agent outillé.
  if (AGENTS[idAgent].outils.includes('terminer') && !p.outils.includes('terminer')) p.outils = [...p.outils, 'terminer'];
  return p;
}

export function modelePourAgent(idAgent, reglages, cles) {
  const dispo = Object.keys(cles).filter((f) => cles[f]);
  const prixPerso = reglages.prixPerso || {};
  const p = parametresAgent(idAgent, reglages);
  if (p.modele && p.modele !== 'auto' && cles[p.modele.fournisseur]) return trouverModele(p.modele.fournisseur, p.modele.modele, prixPerso);
  const m = moinsCher(AGENTS[idAgent].gamme, dispo, { vision: p.captures && p.outils.includes('capture'), prixPerso });
  if (!m) throw new Error('Aucune clé API enregistrée : ajoute au moins une clé dans les réglages.');
  return m;
}

const resultatBloque = (details) => ({ resultat: 'BLOQUÉ', attendu_reformule: '', donnee_utilisee: '', details, anomalies: 'aucune' });

export class Campagne {
  // deps : { appeler, executer, lirePage, demander?, evenement? }
  constructor({ reglages, cles, deps }) {
    this.reglages = reglages;
    this.cles = cles;
    this.deps = deps;
    this.plafond = Number(reglages.plafondTest) || 0.5;
    this.cout = { total: 0, appels: 0, jetonsEntree: 0, jetonsSortie: 0, parAgent: {}, parFiche: {} };
    this.preuves = [];
    this.donneesCreees = [];
    this.recettes = [];
    this.arretDemande = false;
  }

  emettre(type, donnees = {}) { this.deps.evenement?.({ type, ...donnees }); }

  arreter() { this.arretDemande = true; }

  agentsActifs() { return Object.keys(AGENTS).filter((id) => parametresAgent(id, this.reglages).actif); }

  async appelerAgent(idAgent, { messages, outils = [], ficheId = null, maxSortie = 1500 }) {
    if (this.arretDemande) throw new PlafondAtteint('Arrêt demandé.');
    if (this.cout.total >= this.plafond) throw new PlafondAtteint(`Plafond de coût atteint (${formaterCout(this.plafond)}).`);
    const p = parametresAgent(idAgent, this.reglages);
    if (ficheId && (this.cout.parFiche[ficheId] || 0) >= p.budgetFiche) {
      throw new BudgetFicheAtteint(`Budget de la fiche atteint (${formaterCout(p.budgetFiche)} pour ${AGENTS[idAgent].nom}).`);
    }
    const modele = modelePourAgent(idAgent, this.reglages, this.cles);
    const rep = await this.deps.appeler({
      fournisseur: modele.fournisseur,
      modele: modele.id,
      cle: this.cles[modele.fournisseur],
      baseUrl: modele.fournisseur === 'openai' ? this.reglages.openaiBaseUrl : undefined,
      systeme: consignesSysteme(idAgent, p),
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

  // Boucle d'un agent outillé jusqu'à « terminer ».
  // Retourne le résultat, ou { suspendu } si l'agent a posé une question (outil demander).
  async boucleAgent(idAgent, consigne, ficheId, reprise = null) {
    const agent = AGENTS[idAgent];
    const p = parametresAgent(idAgent, this.reglages);
    const outils = outilsPour(p.outils, { captures: p.captures });
    let messages;
    let tour = 1;
    if (reprise) {
      // Un seul message répond à tous les appels du tour où la question a été posée.
      messages = reprise.messages;
      tour = reprise.tour;
      messages.push({
        role: 'user',
        contenu: [
          ...reprise.resultatsFaits,
          ...reprise.appelsRestants.map((a) => ({
            type: 'resultat', idAppel: a.id, nom: a.nom,
            texte: a.id === reprise.idDemande ? `RÉPONSE DE LA PERSONNE : ${reprise.reponse}` : 'Action non exécutée (en attente de la réponse) : relance-la si elle est encore utile.',
          })),
        ],
      });
    } else {
      messages = [{ role: 'user', contenu: [{ type: 'texte', texte: consigne }] }];
    }
    let echecsConsecutifs = 0;
    let relance = false;

    for (; tour <= p.maxActions; tour++) {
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
      for (const [i, appel] of rep.appels.entries()) {
        if (appel.nom === 'terminer') return appel.args;
        if (appel.nom === 'demander') {
          return {
            suspendu: {
              agent: idAgent, ficheId, question: appel.args.question, essais: appel.args.essais || '', proposition: appel.args.proposition || '',
              messages, resultatsFaits: resultats, appelsRestants: rep.appels.slice(i), idDemande: appel.id, tour: tour + 1,
            },
          };
        }
        this.emettre('action', { agent: agent.nom, ficheId, outil: appel.nom, args: appel.args });
        let sortie;
        try {
          sortie = await this.deps.executer(appel.nom, appel.args, { preuves: this.preuves, agent: agent.nom, ficheId });
        } catch (e) {
          if (e instanceof ArretFiche) throw e;
          sortie = { texte: `Échec de l'action : ${e.message}` };
        }
        const echec = /^(REFUSÉ PAR LES GARDE-FOUS|Échec|Élément \d+ introuvable|Liste \d+ introuvable)/.test(sortie.texte);
        echecsConsecutifs = echec ? echecsConsecutifs + 1 : 0;
        resultats.push({ type: 'resultat', idAppel: appel.id, nom: appel.nom, texte: sortie.texte, image: sortie.image });
      }
      if (echecsConsecutifs >= 2) {
        resultats.push({ type: 'texte', texte: 'Deux échecs techniques de suite sur la même étape : change de piste (étapes 3 à 6), ou utilise demander si tu as épuisé tes pistes.' });
        echecsConsecutifs = 0;
      }
      if (tour === p.maxActions - 1) {
        resultats.push({ type: 'texte', texte: 'Dernier tour : appelle terminer maintenant avec ce que tu as constaté.' });
      }
      messages.push({ role: 'user', contenu: resultats });
    }
    return resultatBloque(`L'agent n'a pas terminé en ${p.maxActions} actions.`);
  }

  async explorer(hote, demande) {
    this.emettre('etape', { etape: 'exploration' });
    const r = await this.boucleAgent('explorateur-app',
      `Construis le profil de l'application ${hote} ouverte dans l'onglet, en te concentrant sur ce qui sert à cette demande : « ${demande} ». Commence par lire_page.`,
      'exploration');
    return r.details || '';
  }

  async planifier(demande, profil) {
    this.emettre('etape', { etape: 'plan' });
    const page = await this.deps.lirePage();
    const actifs = this.agentsActifs();
    const rep = await this.appelerAgent('qa-orchestrateur', {
      messages: [{ role: 'user', contenu: [{ type: 'texte', texte: promptPlan(demande, profil, page.slice(0, 2500), actifs) }] }],
      maxSortie: 2500,
    });
    const plan = lireJsonReponse(rep.texte);
    if (!Array.isArray(plan.fiches) || !plan.fiches.length) throw new Error("L'orchestrateur n'a proposé aucune fiche.");
    plan.fiches = plan.fiches.filter((f) => AGENTS[f.agent] && actifs.includes(f.agent)).slice(0, 8);
    return plan;
  }

  consigneTest(f, profil, prep, remarque) {
    const donnee = prep
      ? `\n\nDONNÉE PRÉPARÉE PAR LE PRÉPARATEUR (${prep.resultat}) : ${prep.donnee_utilisee}${prep.resultat !== 'RÉUSSI' ? `\nDifficulté rencontrée : ${prep.details}` : ''}`
      : '';
    return `${texteFiche(f)}${donnee}${remarque ? `\n\nREMARQUE DE L'ORCHESTRATEUR (relance) : ${remarque}` : ''}

PROFIL DE L'APPLICATION :
${(profil || '').slice(0, 4000)}

Commence par lire_page.`;
  }

  noterDonnees(r) {
    for (const d of r?.donnees_creees || []) if (d && !this.donneesCreees.includes(d)) this.donneesCreees.push(d);
    if (r?.recette_creation) this.recettes.push(r.recette_creation);
    this.emettre('donnees', { donnees: [...this.donneesCreees] });
  }

  // Exécute une fiche : préparation de la donnée si besoin, puis test. Peut reprendre après une question.
  async executerUneFiche(f, profil, remarque, reprise = null) {
    let prep = reprise?.prep ?? null;
    const avecPrep = f.preparation && parametresAgent('preparateur-donnees', this.reglages).actif;
    if (avecPrep && !prep) {
      this.emettre('fiche', { id: f.id, statut: 'préparation' });
      const r = await this.boucleAgent('preparateur-donnees',
        `${texteFiche(f)}\n\nRends disponible la donnée exacte de cette fiche, dans le bon état.\n\nPROFIL DE L'APPLICATION :\n${(profil || '').slice(0, 4000)}\n\nCommence par lire_page.`,
        f.id, reprise?.etape === 'prep' ? reprise.boucle : null);
      if (r.suspendu) return { suspendu: { ...r.suspendu, etape: 'prep', fiche: f } };
      prep = r;
      this.noterDonnees(prep);
    }
    this.emettre('fiche', { id: f.id, statut: 'en cours' });
    const r = await this.boucleAgent(f.agent, this.consigneTest(f, profil, prep, remarque), f.id, reprise?.etape === 'test' ? reprise.boucle : null);
    if (r.suspendu) return { suspendu: { ...r.suspendu, etape: 'test', fiche: f, prep } };
    this.noterDonnees(r);
    if (prep) r.preparation = `${prep.resultat} : ${prep.donnee_utilisee}`;
    return r;
  }

  async executerFiches(fiches, profil, resultats = {}, remarques = {}) {
    const enAttente = [];
    const lancer = async (f, reprise) => {
      try {
        const r = await this.executerUneFiche(f, profil, remarques[f.id], reprise);
        if (r.suspendu) {
          enAttente.push(r.suspendu);
          this.emettre('fiche', { id: f.id, statut: 'question' });
          return;
        }
        resultats[f.id] = r;
      } catch (e) {
        if (e instanceof PlafondAtteint) throw e;
        resultats[f.id] = resultatBloque(e instanceof ArretFiche || e instanceof BudgetFicheAtteint ? e.message : `Erreur : ${e.message}`);
      }
      this.emettre('fiche', { id: f.id, statut: resultats[f.id].resultat, resultat: resultats[f.id] });
    };
    try {
      for (const f of fiches) await lancer(f, null);
      // Les questions sont posées une fois les autres fiches terminées, puis la fiche reprend.
      while (enAttente.length) {
        const s = enAttente.shift();
        const reponse = this.deps.demander
          ? await this.deps.demander({ agent: AGENTS[s.agent].nom, ficheId: s.ficheId, question: s.question, essais: s.essais, proposition: s.proposition })
          : null;
        if (!reponse) {
          resultats[s.ficheId] = resultatBloque(`Question restée sans réponse : ${s.question} (pistes essayées : ${s.essais})`);
          this.emettre('fiche', { id: s.ficheId, statut: 'BLOQUÉ', resultat: resultats[s.ficheId] });
          continue;
        }
        await lancer(s.fiche, { etape: s.etape, prep: s.prep, boucle: { ...s, reponse } });
      }
    } catch (e) {
      if (!(e instanceof PlafondAtteint)) throw e;
      for (const f of fiches) {
        if (!resultats[f.id]) {
          resultats[f.id] = resultatBloque(e.message);
          this.emettre('fiche', { id: f.id, statut: 'BLOQUÉ', resultat: resultats[f.id] });
        }
      }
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
      messages: [{ role: 'user', contenu: [{ type: 'texte', texte: promptRapport({ ...infos, cout: formaterCout(this.cout.total), donneesCreees: this.donneesCreees }) }] }],
      maxSortie: 3000,
    });
    return rep.texte;
  }

  async executerPlan({ plan, profil, demande, hote }) {
    const resultats = await this.executerFiches(plan.fiches, profil);
    let aRelancer = {};
    try {
      aRelancer = await this.controler(plan.fiches, resultats);
    } catch (e) {
      if (!(e instanceof PlafondAtteint)) this.emettre('journal', { agent: 'Orchestrateur', texte: `Contrôle impossible : ${e.message}` });
    }
    const aRefaire = plan.fiches.filter((f) => aRelancer[f.id]);
    if (aRefaire.length && this.cout.total < this.plafond) {
      await this.executerFiches(aRefaire, profil, resultats, aRelancer);
      for (const f of aRefaire) resultats[f.id].controle = `relancée après : ${aRelancer[f.id]}`;
    }
    const date = new Date().toLocaleString('fr-FR');
    let rapport;
    try {
      rapport = await this.rapporter({ demande, hote, date, fiches: plan.fiches, resultats });
    } catch (e) {
      rapport = rapportDeSecours({ demande, hote, date, fiches: plan.fiches, resultats, raison: e.message, donneesCreees: this.donneesCreees });
    }
    return { resultats, rapport, donneesCreees: [...this.donneesCreees] };
  }

  // Nettoyage proposé à la fin : lancé seulement par la personne, chaque suppression étant validée.
  async nettoyer(donnees, profil) {
    this.emettre('etape', { etape: 'nettoyage' });
    const f = {
      id: 'NETTOYAGE', titre: "Supprimer les données créées par l'équipe", agent: 'testeur-fonctionnel',
      attendu: `Les données suivantes n'existent plus : ${donnees.join(' ; ')}`,
      donnees_requises: 'Uniquement les données marquées QA-AUTO- listées ici', donnees_exclues: 'Toute donnée sans la marque QA-AUTO-',
      critere: "Chaque donnée listée est supprimée ou annulée, rien d'autre",
    };
    try {
      return await this.boucleAgent('testeur-fonctionnel', this.consigneTest(f, profil, null, null), 'NETTOYAGE');
    } catch (e) {
      return resultatBloque(e.message);
    }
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
export function rapportDeSecours({ demande, hote, date, fiches, resultats, raison, donneesCreees = [] }) {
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

Données créées par l'équipe : ${donneesCreees.length ? donneesCreees.join(' ; ') : 'aucune'}
`;
}
