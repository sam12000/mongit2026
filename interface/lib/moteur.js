// Moteur des 4 étapes de l'orchestre :
//   1. l'outil à tester est renseigné ;
//   2. exploration + proposition de l'orchestre (agents, missions, modèles, coût estimé), validée par la personne ;
//   3. chaque agent découpe sa mission en petites tâches et les exécute ;
//   4. assemblage de la matrice de couverture, relance des trous, rapport.
// Sans dépendance au serveur : navigateur, appels LLM et validations arrivent par deps (testable).

import { AGENTS, TESTEURS, VERIFICATIONS, consignesSysteme, lireJsonReponse } from './agents.js';
import { outilsPour, executerOutil, ArretTache } from './outils.js';
import { messageAssistant } from './fournisseurs.js';
import { MODELES, FOURNISSEURS, ORDRE_GAMMES, moinsCher, trouverModele, calculerCout, coutReference, gammeAuDessus } from './catalogue.js';

export class ArretCampagne extends Error {}

export const REGLAGES_DEFAUT = {
  plafondTest: 0.5, // USD par test
  maxTaches: 8, // petites tâches par mission
  maxTours: 12, // actions par petite tâche
  maxComposants: 12,
  localAuto: false, // autoriser le choix automatique d'un modèle local gratuit
  captures: false, // envoyer les captures au modèle (plus cher)
  domainesRecette: [],
  domainesProd: [],
  cartesTest: ['4242424242424242', '4000000000000002'],
  agents: {}, // { idAgent: { actif, modele: 'fournisseur:id', consignes } }
  prixPerso: {},
};

export function fournisseursDisponibles(cles) {
  return Object.keys(FOURNISSEURS).filter((f) => cles[f]);
}

// Modèle d'un agent : celui choisi par la personne, sinon le moins cher de sa gamme.
// gamme : niveau minimal demandé (pour l'escalade après deux échecs).
export function modelePour(idAgent, reglages, cles, gamme = AGENTS[idAgent].gamme) {
  const dispo = fournisseursDisponibles(cles);
  if (!dispo.length) throw new Error('Aucun fournisseur configuré : ajoute au moins une clé dans les réglages.');
  const prixPerso = reglages.prixPerso || {};
  const choix = reglages.agents?.[idAgent]?.modele;
  if (choix && choix !== 'auto') {
    const [fournisseur, ...reste] = choix.split(':');
    const id = reste.join(':');
    if (dispo.includes(fournisseur)) {
      const m = trouverModele(fournisseur, id, prixPerso);
      if (ORDRE_GAMMES.indexOf(m.gamme) >= ORDRE_GAMMES.indexOf(gamme) || m.inconnu) return m;
      // Escalade chez le même fournisseur.
      return moinsCher(gamme, [fournisseur], { prixPerso, localAuto: true }) || m;
    }
  }
  const vision = reglages.captures && AGENTS[idAgent].outils.includes('capture');
  for (let r = ORDRE_GAMMES.indexOf(gamme); r >= 0; r--) {
    const m = moinsCher(ORDRE_GAMMES[r], dispo, { vision, prixPerso, localAuto: reglages.localAuto })
      || moinsCher(ORDRE_GAMMES[r], dispo, { prixPerso, localAuto: true });
    if (m) return m;
  }
  throw new Error('Aucun modèle disponible pour les fournisseurs configurés.');
}

const ETATS = { 'RÉUSSI': 'RÉUSSI', REUSSI: 'RÉUSSI', 'ÉCHEC': 'ÉCHEC', ECHEC: 'ÉCHEC', 'NON VALIDE': 'NON VALIDE', 'BLOQUÉ': 'BLOQUÉ', BLOQUE: 'BLOQUÉ' };
export function normaliserResultat(r) {
  const cle = String(r || '').toUpperCase().trim();
  return ETATS[cle] || ETATS[cle.normalize('NFD').replace(/[̀-ͯ]/g, '')] || 'BLOQUÉ';
}

const FIN_EXPLORATION = {
  nom: 'terminer_exploration',
  description: "Termine l'exploration avec le profil de l'outil.",
  schema: {
    type: 'object',
    properties: {
      nature: { type: 'string', description: 'web, api, mobile, logiciel (ou plusieurs)' },
      composants: {
        type: 'array',
        items: { type: 'object', properties: { id: { type: 'string', description: 'C01-nom-court' }, nom: { type: 'string' }, ou: { type: 'string', description: 'écran, adresse ou endpoint' }, regles: { type: 'string', description: 'règles visibles, champs obligatoires, rôles' } }, required: ['id', 'nom', 'ou'] },
      },
      parcours: { type: 'array', items: { type: 'string' } },
      roles: { type: 'string' },
      ou_trouver: { type: 'string', description: 'où trouver ou créer chaque type de donnée' },
    },
    required: ['nature', 'composants'],
  },
};

const FIN_PREPARATION = {
  nom: 'terminer_preparation',
  description: 'Termine la préparation de la donnée.',
  schema: { type: 'object', properties: { donnee: { type: 'string' }, comment: { type: 'string', description: 'trouvée ou fabriquée, et comment' }, donnees_creees: { type: 'string', description: 'QA-AUTO-... ou aucune' }, recette: { type: 'string', description: 'recette de création en une ligne' } }, required: ['donnee', 'comment'] },
};

const FIN_TACHE = {
  nom: 'terminer_tache',
  description: 'Termine la petite tâche avec son résultat.',
  schema: {
    type: 'object',
    properties: {
      resultat: { type: 'string', description: 'RÉUSSI, ÉCHEC, NON VALIDE ou BLOQUÉ' },
      attendu: { type: 'string', description: 'attendu reformulé' },
      donnee_utilisee: { type: 'string', description: 'donnée utilisée et preuve' },
      donnees_creees: { type: 'string', description: 'QA-AUTO-... ou aucune' },
      details: { type: 'string', description: 'étapes, observé contre attendu' },
      anomalie_gravite: { type: 'string', description: 'aucune, bloquante, majeure ou mineure' },
      anomalie_description: { type: 'string', description: 'reproduction et preuve, si anomalie' },
    },
    required: ['resultat', 'attendu', 'details'],
  },
};

// Allège l'historique : ne garde le texte complet que des 3 derniers résultats d'outil.
function allegerHistorique(messages) {
  let vus = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i];
    if (m.role !== 'user') continue;
    for (const c of m.contenu) {
      if (c.type !== 'resultat') continue;
      vus += 1;
      if (vus > 3 && c.texte.length > 400) { c.texte = `${c.texte.slice(0, 300)}… (raccourci)`; delete c.image; }
    }
  }
}

export class Campagne {
  // deps : { appeler, navigateur, valider(action), questionner(q), evenement(e), fetchFn }
  constructor({ cible, attendu = 'tout tester', prod = false, reglages = {}, cles = {}, deps }) {
    this.id = `test-${Date.now()}`;
    this.cible = cible;
    this.attendu = attendu;
    this.prod = prod;
    this.reglages = { ...REGLAGES_DEFAUT, ...reglages, agents: { ...(reglages.agents || {}) } };
    this.cles = cles;
    this.deps = deps;
    this.etat = 'nouveau';
    this.debut = new Date().toISOString();
    this.cout = { total: 0, appels: 0, parAgent: {} };
    this.profil = null;
    this.proposition = null;
    this.taches = [];
    this.resultats = [];
    this.matrice = null;
    this.preuves = [];
    this.donneesCreees = new Set();
    this.recettes = [];
    this.rapport = null;
    this.arret = false;
  }

  emettre(type, donnees = {}) { this.deps.evenement?.({ type, campagne: this.id, ...donnees }); }

  journal(agent, texte) { this.emettre('journal', { agent: AGENTS[agent]?.nom || agent, texte, heure: new Date().toISOString() }); }

  changerEtat(etat) { this.etat = etat; this.emettre('etat', { etat }); }

  arreter() { this.arret = true; }

  async appel(idAgent, { messages, outils = [], maxSortie = 2000, gamme }) {
    if (this.arret) throw new ArretCampagne('Test arrêté par la personne.');
    if (this.cout.total >= this.reglages.plafondTest) throw new ArretCampagne(`Plafond de coût atteint (${this.reglages.plafondTest} $).`);
    const modele = modelePour(idAgent, this.reglages, this.cles, gamme);
    const rep = await this.deps.appeler({
      fournisseur: modele.fournisseur,
      modele: modele.id,
      cle: this.cles[modele.fournisseur],
      baseUrl: this.reglages.baseUrls?.[modele.fournisseur],
      systeme: consignesSysteme(idAgent, { consignesPerso: this.reglages.agents[idAgent]?.consignes || '' }),
      messages,
      outils,
      maxSortie,
    });
    const usd = calculerCout(modele, rep.usage);
    this.cout.total += usd;
    this.cout.appels += 1;
    this.cout.parAgent[idAgent] = (this.cout.parAgent[idAgent] || 0) + usd;
    this.emettre('cout', { cout: this.cout, dernier: { agent: AGENTS[idAgent].nom, modele: modele.nom, usd } });
    return { rep, modele };
  }

  contexteOutils(idAgent, tache) {
    return {
      navigateur: this.deps.navigateur,
      fetchFn: this.deps.fetchFn,
      cible: this.cible,
      reglages: this.reglages,
      prod: this.prod,
      vision: this.reglages.captures,
      valider: (action) => this.deps.valider({ ...action, agent: AGENTS[idAgent].nom, tache: tache?.id || null }),
      questionner: (q) => this.deps.questionner({ ...q, agent: AGENTS[idAgent].nom, tache: tache?.id || null }),
      preuve: (p) => { const preuve = { ...p, tache: tache?.id || null, agent: idAgent }; this.preuves.push(preuve); this.emettre('preuve', { preuve: { ...preuve, image: undefined, aImage: !!p.image } }); },
      donneeCreee: (d) => { this.donneesCreees.add(d); },
    };
  }

  // Boucle d'un agent outillé jusqu'à son outil de fin. Retourne ses arguments, ou null.
  async boucle(idAgent, { consigne, outilFin, tache = null, gamme, maxTours = this.reglages.maxTours }) {
    const outils = outilsPour(AGENTS[idAgent].outils, outilFin);
    const messages = [{ role: 'user', contenu: [{ type: 'texte', texte: consigne }] }];
    const ctx = this.contexteOutils(idAgent, tache);
    let relance = false;
    for (let tour = 1; tour <= maxTours; tour++) {
      allegerHistorique(messages);
      if (tour === maxTours) messages.at(-1).contenu.push({ type: 'texte', texte: `Dernier tour : appelle maintenant ${outilFin.nom} avec ce que tu sais.` });
      const { rep } = await this.appel(idAgent, { messages, outils, gamme });
      messages.push(messageAssistant(rep));
      if (rep.texte) this.journal(idAgent, rep.texte.slice(0, 600));
      if (!rep.appels.length) {
        const json = lireJsonReponse(rep.texte);
        if (json && relance) return json;
        relance = true;
        messages.push({ role: 'user', contenu: [{ type: 'texte', texte: `Utilise un outil, ou termine avec ${outilFin.nom}.` }] });
        continue;
      }
      const resultats = [];
      for (const appel of rep.appels) {
        if (appel.nom === outilFin.nom) return appel.args;
        this.journal(idAgent, `→ ${appel.nom} ${JSON.stringify(appel.args).slice(0, 160)}`);
        let sortie;
        try {
          sortie = await executerOutil(appel.nom, appel.args, ctx);
        } catch (e) {
          if (e instanceof ArretTache || e instanceof ArretCampagne) throw e;
          sortie = { texte: `ERREUR : ${e.message}` };
        }
        resultats.push({ type: 'resultat', idAppel: appel.id, nom: appel.nom, texte: sortie.texte, image: sortie.image });
      }
      messages.push({ role: 'user', contenu: resultats });
    }
    return null;
  }

  // ---------- Étape 2 : analyser et proposer ----------

  async analyser() {
    try {
      this.changerEtat('exploration');
      if (/^https?:/i.test(this.cible)) {
        try { await this.deps.navigateur.ouvrir(this.cible); } catch (e) { this.journal('explorateur-app', `Ouverture impossible : ${e.message}`); }
      }
      const profil = await this.boucle('explorateur-app', {
        consigne: `Outil à tester : ${this.cible}\nAttendu de la personne : ${this.attendu}\n\nExplore l'outil en lecture seule (n'envoie aucun formulaire) et dresse la carte de ses composants fonctionnels, ${this.reglages.maxComposants} au plus, utiles à l'attendu. Pour une API, lis sa documentation (OpenAPI) avec requete_http en GET. Termine avec terminer_exploration.`,
        outilFin: FIN_EXPLORATION,
        maxTours: Math.max(this.reglages.maxTours, 10),
      });
      this.profil = this.normaliserProfil(profil);
      this.emettre('profil', { profil: this.profil });
      this.changerEtat('orchestration');
      this.proposition = await this.orchestrer();
      this.changerEtat('proposition');
      this.emettre('proposition', { proposition: this.proposition });
      return this.proposition;
    } catch (e) {
      this.echec(e);
      return null;
    }
  }

  normaliserProfil(p) {
    const composants = (p?.composants || []).slice(0, this.reglages.maxComposants).map((c, i) => {
      const num = String(i + 1).padStart(2, '0');
      const nomCourt = String(c.nom || c.id || `composant-${num}`);
      const id = /^C\d+/.test(c.id || '') ? String(c.id) : `C${num}-${nomCourt.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 24)}`;
      return { id, nom: nomCourt, ou: c.ou || '', regles: c.regles || '' };
    });
    if (!composants.length) composants.push({ id: 'C01-outil', nom: "L'outil dans son ensemble", ou: this.cible, regles: '' });
    return { nature: p?.nature || 'inconnue', composants, parcours: p?.parcours || [], roles: p?.roles || '', ou_trouver: p?.ou_trouver || '' };
  }

  async orchestrer() {
    const testeurs = TESTEURS.map((id) => `- ${id} : vérifications ${AGENTS[id].verifications.join(', ')}${AGENTS[id].horsInterface ? ' (non exécutable dans l\'interface web)' : ''}`).join('\n');
    const consigne = `Outil : ${this.cible}\nAttendu : ${this.attendu}\nProfil de l'outil (JSON) :\n${JSON.stringify(this.profil)}\n\nAgents testeurs disponibles :\n${testeurs}\n\nTypes de vérification : ${VERIFICATIONS.join(', ')}.\n\nPropose l'orchestre : seulement les agents utiles à CET outil et à l'attendu. Pour chacun, sa mission : les composants (identifiants du profil) et les types de vérification qu'il couvre. Réponds uniquement par un objet JSON :\n{"verifications":["nominal",...],"orchestre":[{"agent":"testeur-fonctionnel","composants":["C01-..."],"verifications":["nominal","erreurs"],"mission":"une phrase"}],"preparateur":true,"remarques":"une ou deux phrases"}`;
    const { rep } = await this.appel('qa-orchestrateur', { messages: [{ role: 'user', contenu: [{ type: 'texte', texte: consigne }] }], maxSortie: 2500 });
    const brut = lireJsonReponse(rep.texte) || {};
    return this.normaliserProposition(brut);
  }

  normaliserProposition(brut) {
    const ids = this.profil.composants.map((c) => c.id);
    const orchestre = [];
    for (const e of brut.orchestre || []) {
      if (!TESTEURS.includes(e.agent) || orchestre.some((o) => o.agent === e.agent)) continue;
      const verifs = (e.verifications || []).filter((v) => AGENTS[e.agent].verifications.includes(v));
      const comps = (e.composants || []).filter((c) => ids.includes(c));
      if (!verifs.length) continue;
      orchestre.push({ agent: e.agent, nom: AGENTS[e.agent].nom, composants: comps.length ? comps : ids, verifications: verifs, mission: e.mission || '', actif: !AGENTS[e.agent].horsInterface, horsInterface: AGENTS[e.agent].horsInterface || '' });
    }
    if (!orchestre.length) {
      orchestre.push({ agent: 'testeur-fonctionnel', nom: AGENTS['testeur-fonctionnel'].nom, composants: ids, verifications: ['nominal', 'erreurs'], mission: 'Vérifier les cas nominaux et les erreurs de chaque composant.', actif: true, horsInterface: '' });
      orchestre.push({ agent: 'testeur-limites', nom: AGENTS['testeur-limites'].nom, composants: ids, verifications: ['limites'], mission: 'Pousser chaque composant dans ses limites.', actif: true, horsInterface: '' });
    }
    const proposition = { orchestre, preparateur: brut.preparateur !== false, remarques: brut.remarques || '' };
    return this.estimer(proposition);
  }

  // Coût estimé : nombre de petites tâches × tours moyens × appel type (6 000 jetons lus, 400 écrits).
  estimer(proposition) {
    const appelType = (m) => (6000 * m.entree + 400 * m.sortie) / 1e6;
    let total = this.cout.total;
    for (const e of proposition.orchestre) {
      e.taches = Math.min(this.reglages.maxTaches, e.composants.length * e.verifications.length);
      try {
        const m = modelePour(e.agent, this.reglages, this.cles);
        e.modele = `${m.fournisseur}:${m.id}`;
        e.modeleNom = m.nom;
        e.coutEstime = e.actif ? (1 + e.taches * Math.ceil(this.reglages.maxTours / 2)) * appelType(m) : 0;
      } catch {
        e.modele = '';
        e.modeleNom = 'aucun';
        e.coutEstime = 0;
      }
      total += e.coutEstime;
    }
    proposition.coutEstime = total;
    proposition.plafond = this.reglages.plafondTest;
    return proposition;
  }

  // La personne peut changer actif, modèle ou mission avant de valider.
  ajuster(modifs = []) {
    for (const m of modifs) {
      const e = this.proposition.orchestre.find((o) => o.agent === m.agent);
      if (!e) continue;
      if (typeof m.actif === 'boolean' && !e.horsInterface) e.actif = m.actif;
      if (m.modele) this.reglages.agents[e.agent] = { ...(this.reglages.agents[e.agent] || {}), modele: m.modele };
    }
    return this.estimer(this.proposition);
  }

  // ---------- Étapes 3 et 4 ----------

  async executer() {
    try {
      this.changerEtat('execution');
      for (const e of this.proposition.orchestre) {
        if (this.arret) break;
        if (e.horsInterface) {
          for (const c of e.composants) for (const v of e.verifications) this.ajouterResultat({ id: `${e.agent}-${c}-${v}`, agent: e.agent, composant: c, verification: v, attendu: '' }, { resultat: 'BLOQUÉ', details: e.horsInterface });
          continue;
        }
        if (!e.actif) continue;
        const taches = await this.decouper(e);
        for (const t of taches) {
          if (this.arret) break;
          await this.executerTache(e, t);
        }
      }
      this.changerEtat('assemblage');
      this.calculerMatrice();
      await this.comblerTrous();
      this.calculerMatrice();
      this.changerEtat('rapport');
      await this.rediger();
      this.changerEtat(this.arret ? 'arrete' : 'termine');
    } catch (e) {
      this.calculerMatrice();
      await this.rediger().catch(() => {});
      this.echec(e);
    }
    return this.rapport;
  }

  async decouper(e) {
    const comps = this.profil.composants.filter((c) => e.composants.includes(c.id));
    const consigne = `Ta mission : ${e.mission}\nComposants : ${JSON.stringify(comps)}\nTypes de vérification : ${e.verifications.join(', ')}\nOù trouver les données : ${this.profil.ou_trouver || 'non précisé'}\n\nDécoupe ta mission en ${this.reglages.maxTaches} petites tâches au plus : une tâche = un composant + un type de vérification + un attendu vérifiable. Réponds uniquement par un objet JSON :\n{"taches":[{"composant":"C01-...","verification":"nominal","attendu":"...","donnee_requise":"...","donnee_a_exclure":"...","preparation":false}]}`;
    let brut = null;
    try {
      const { rep } = await this.appel(e.agent, { messages: [{ role: 'user', contenu: [{ type: 'texte', texte: consigne }] }], maxSortie: 2500 });
      brut = lireJsonReponse(rep.texte);
    } catch (err) {
      if (err instanceof ArretCampagne) throw err;
    }
    let liste = (brut?.taches || []).filter((t) => e.composants.includes(t.composant) && e.verifications.includes(t.verification));
    if (!liste.length) liste = comps.flatMap((c) => e.verifications.map((v) => ({ composant: c.id, verification: v, attendu: `Vérification ${v} du composant ${c.nom}` })));
    const taches = liste.slice(0, this.reglages.maxTaches).map((t, i) => ({
      id: `${e.agent}-${i + 1}`, agent: e.agent, composant: t.composant, verification: t.verification,
      attendu: t.attendu || '', donnee_requise: t.donnee_requise || '', donnee_a_exclure: t.donnee_a_exclure || '',
      preparation: !!t.preparation, etat: 'à faire',
    }));
    this.taches.push(...taches);
    this.emettre('taches', { agent: e.agent, taches });
    return taches;
  }

  texteTache(t, donnee) {
    const comp = this.profil.composants.find((c) => c.id === t.composant) || {};
    return `TÂCHE ${t.id}\nComposant : ${t.composant} (${comp.nom || ''}, ${comp.ou || ''}) ${comp.regles ? `règles : ${comp.regles}` : ''}\nVérification : ${t.verification}\nAttendu : ${t.attendu}\nDonnée requise : ${t.donnee_requise || 'à déterminer'}\nDonnée à exclure : ${t.donnee_a_exclure || 'aucune'}\n${donnee ? `Donnée préparée : ${donnee}\n` : ''}Outil testé : ${this.cible}${this.prod ? ' (PRODUCTION : lecture seule)' : ''}\nOù trouver quoi : ${this.profil.ou_trouver || 'non précisé'}\n\nExécute cette seule vérification, puis termine avec terminer_tache.`;
  }

  async executerTache(e, t, { relance = false } = {}) {
    t.etat = 'en cours';
    this.emettre('tache', { tache: t });
    let donnee = '';
    try {
      if (t.preparation && this.proposition.preparateur) {
        const prep = await this.boucle('preparateur-donnees', { consigne: `${this.texteTache(t)}\n\nTu ne testes pas : rends disponible la donnée exacte, puis termine avec terminer_preparation.`, outilFin: FIN_PREPARATION, tache: t });
        if (prep) {
          donnee = `${prep.donnee} (${prep.comment})`;
          if (prep.recette) this.recettes.push(prep.recette);
          if (prep.donnees_creees && !/^aucune/i.test(prep.donnees_creees)) this.donneesCreees.add(prep.donnees_creees);
        }
      }
      let fin = await this.boucle(e.agent, { consigne: this.texteTache(t, donnee), outilFin: FIN_TACHE, tache: t });
      if (!fin) {
        const gamme = gammeAuDessus(AGENTS[e.agent].gamme);
        this.journal(e.agent, `Pas de conclusion : nouvel essai avec un modèle de gamme « ${gamme} ».`);
        fin = await this.boucle(e.agent, { consigne: this.texteTache(t, donnee), outilFin: FIN_TACHE, tache: t, gamme });
      }
      this.ajouterResultat(t, fin || { resultat: 'BLOQUÉ', details: 'Aucune conclusion après deux essais.' }, { relance });
    } catch (err) {
      if (err instanceof ArretCampagne) { this.ajouterResultat(t, { resultat: 'BLOQUÉ', details: err.message }, { relance }); throw err; }
      this.ajouterResultat(t, { resultat: 'BLOQUÉ', details: err instanceof ArretTache ? err.message : `Erreur : ${err.message}` }, { relance });
    }
  }

  ajouterResultat(t, fin, { relance = false } = {}) {
    let resultat = normaliserResultat(fin.resultat);
    // Contrôle : un succès sans donnée ni détail n'est pas une preuve.
    if (resultat === 'RÉUSSI' && !String(fin.donnee_utilisee || '').trim() && !String(fin.details || '').trim()) resultat = 'NON VALIDE';
    const gravite = String(fin.anomalie_gravite || 'aucune').toLowerCase();
    const r = {
      tache: t.id, agent: t.agent, composant: t.composant, verification: t.verification,
      attendu: fin.attendu || t.attendu, donnee_utilisee: fin.donnee_utilisee || '', donnees_creees: fin.donnees_creees || 'aucune',
      resultat, details: fin.details || '', relance,
      anomalie: resultat === 'ÉCHEC' || !/^aucune/.test(gravite) ? { gravite: ['bloquante', 'majeure', 'mineure'].includes(gravite) ? gravite : 'majeure', description: fin.anomalie_description || fin.details || '' } : null,
    };
    if (r.donnees_creees && !/^aucune/i.test(r.donnees_creees)) this.donneesCreees.add(r.donnees_creees);
    this.resultats.push(r);
    t.etat = resultat;
    this.emettre('resultat', { resultat: r });
  }

  calculerMatrice() {
    const verifs = [...new Set((this.proposition?.orchestre || []).flatMap((e) => e.verifications))]
      .sort((a, b) => VERIFICATIONS.indexOf(a) - VERIFICATIONS.indexOf(b));
    const attendues = new Set();
    for (const e of this.proposition?.orchestre || []) if (e.actif || e.horsInterface) for (const c of e.composants) for (const v of e.verifications) attendues.add(`${c}|${v}`);
    const lignes = (this.profil?.composants || []).map((c) => ({
      composant: c.id,
      nom: c.nom,
      cases: Object.fromEntries(verifs.map((v) => {
        const rs = this.resultats.filter((r) => r.composant === c.id && r.verification === v);
        const anomalies = rs.filter((r) => r.anomalie).length;
        let etat;
        if (!attendues.has(`${c.id}|${v}`)) etat = 'na';
        else if (!rs.length) etat = 'non_couvert';
        else if (anomalies || rs.some((r) => r.resultat === 'ÉCHEC')) etat = 'anomalie';
        else if (rs.some((r) => r.resultat === 'RÉUSSI')) etat = 'reussi';
        else etat = 'bloque';
        return [v, { etat, anomalies, taches: rs.map((r) => r.tache) }];
      })),
    }));
    const toutes = lignes.flatMap((l) => Object.values(l.cases)).filter((c) => c.etat !== 'na');
    const couvertes = toutes.filter((c) => ['reussi', 'anomalie'].includes(c.etat)).length;
    this.matrice = { verifications: verifs, lignes, attendues: toutes.length, couvertes, taux: toutes.length ? Math.round((100 * couvertes) / toutes.length) : 0 };
    this.emettre('matrice', { matrice: this.matrice });
    return this.matrice;
  }

  // Une relance par case attendue non couverte.
  async comblerTrous() {
    let n = 0;
    for (const l of this.matrice.lignes) {
      for (const [v, c] of Object.entries(l.cases)) {
        if (this.arret || c.etat !== 'non_couvert') continue;
        const e = this.proposition.orchestre.find((o) => o.actif && o.composants.includes(l.composant) && o.verifications.includes(v));
        if (!e) continue;
        n += 1;
        const t = { id: `${e.agent}-r${n}`, agent: e.agent, composant: l.composant, verification: v, attendu: `Couvrir la vérification ${v} du composant ${l.nom}`, preparation: false, etat: 'à faire', relance: true };
        this.taches.push(t);
        this.emettre('taches', { agent: e.agent, taches: [t] });
        await this.executerTache(e, t, { relance: true });
      }
    }
  }

  async rediger() {
    const anomalies = this.resultats.filter((r) => r.anomalie).sort((a, b) => ['bloquante', 'majeure', 'mineure'].indexOf(a.anomalie.gravite) - ['bloquante', 'majeure', 'mineure'].indexOf(b.anomalie.gravite));
    const compte = (etat) => this.resultats.filter((r) => r.resultat === etat).length;
    let synthese = '';
    if (!this.arret && this.cout.total < this.reglages.plafondTest && this.resultats.length) {
      try {
        const resume = { outil: this.cible, attendu: this.attendu, couverture: `${this.matrice?.taux}%`, reussies: compte('RÉUSSI'), echecs: compte('ÉCHEC'), bloquees: compte('BLOQUÉ'), anomalies: anomalies.map((a) => ({ composant: a.composant, gravite: a.anomalie.gravite, description: a.anomalie.description.slice(0, 300) })) };
        const { rep } = await this.appel('rapporteur-qa', { messages: [{ role: 'user', contenu: [{ type: 'texte', texte: `Résultats du test (JSON) :\n${JSON.stringify(resume)}\n\nÉcris en français une synthèse de 3 phrases au plus, puis 3 recommandations courtes en liste. Ne réinterprète pas les résultats. Texte simple, sans titre.` }] }], maxSortie: 800 });
        synthese = rep.texte.trim();
      } catch { synthese = ''; }
    }
    this.rapport = {
      format: 'orchestre-qa-rapport/1',
      outil: this.cible,
      attendu: this.attendu,
      production: this.prod,
      debut: this.debut,
      fin: new Date().toISOString(),
      etat: this.etat,
      profil: this.profil,
      orchestre: this.proposition?.orchestre || [],
      couverture: this.matrice,
      compteurs: { taches: this.resultats.length, reussies: compte('RÉUSSI'), echecs: compte('ÉCHEC'), non_valides: compte('NON VALIDE'), bloquees: compte('BLOQUÉ') },
      resultats: this.resultats,
      anomalies: anomalies.map((a) => ({ tache: a.tache, composant: a.composant, verification: a.verification, gravite: a.anomalie.gravite, description: a.anomalie.description, attendu: a.attendu })),
      donnees_creees: [...this.donneesCreees],
      recettes: this.recettes,
      preuves: this.preuves.map((p) => ({ ...p, image: undefined })),
      cout: { total: this.cout.total, appels: this.cout.appels, parAgent: this.cout.parAgent, estime: this.proposition?.coutEstime ?? null },
      synthese,
    };
    this.emettre('rapport', { rapport: this.rapport });
    return this.rapport;
  }

  echec(e) {
    this.erreur = e.message;
    this.changerEtat(e instanceof ArretCampagne ? 'arrete' : 'erreur');
    this.emettre('erreur', { message: e.message });
  }
}

// Rapport lisible en Markdown, à partir du JSON.
export function rapportMarkdown(r) {
  const cases = { reussi: '✓ réussi', anomalie: '✗ anomalie', bloque: '⚠ bloqué', non_couvert: '— non couvert', na: 'n/a' };
  const lignes = [
    `# Rapport de test : ${r.outil}`,
    '',
    `Attendu : ${r.attendu}. Du ${r.debut} au ${r.fin}. État : ${r.etat}.`,
    '',
    `Couverture : ${r.couverture?.taux ?? 0} % (${r.couverture?.couvertes ?? 0}/${r.couverture?.attendues ?? 0} cases). Tâches : ${r.compteurs.taches}, réussies ${r.compteurs.reussies}, échecs ${r.compteurs.echecs}, non valides ${r.compteurs.non_valides}, bloquées ${r.compteurs.bloquees}. Coût : ${r.cout.total.toFixed(4)} $.`,
    '',
  ];
  if (r.synthese) lignes.push('## Synthèse', '', r.synthese, '');
  if (r.couverture?.lignes?.length) {
    lignes.push('## Matrice de couverture', '', `| Composant | ${r.couverture.verifications.join(' | ')} |`, `|---|${r.couverture.verifications.map(() => '---').join('|')}|`);
    for (const l of r.couverture.lignes) lignes.push(`| ${l.composant} | ${r.couverture.verifications.map((v) => cases[l.cases[v].etat]).join(' | ')} |`);
    lignes.push('');
  }
  lignes.push('## Anomalies', '');
  if (!r.anomalies.length) lignes.push('Aucune.');
  for (const a of r.anomalies) lignes.push(`- **${a.gravite}** · ${a.composant} · ${a.verification} : ${a.description}`);
  lignes.push('', '## Données créées (QA-AUTO-)', '', r.donnees_creees.length ? r.donnees_creees.map((d) => `- ${d}`).join('\n') : 'Aucune.', '', 'Leur suppression est seulement proposée.', '');
  return lignes.join('\n');
}

export { MODELES, FOURNISSEURS, coutReference };
