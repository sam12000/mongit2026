// Démo autonome : remplace les API Chrome et les fournisseurs LLM par des simulations.
// Trois applications fictives (boutique, RH congés, banque) ; rien ne quitte la page : aucun appel réseau, aucune vraie clé.
(() => {
  window.__DEMO = true;
  const APPS = {
    boutique: {
      nom: 'Maison Lumen (boutique)', recette: 'https://recette.maison-lumen.fr/compte/commandes', prod: 'https://www.maison-lumen.fr/compte/commandes',
      demande: "vérifier qu'un client peut repasser une commande déjà livrée",
    },
    rh: {
      nom: 'Horizon RH (congés)', recette: 'https://recette.horizon-rh.fr/conges/a-valider', prod: 'https://www.horizon-rh.fr/conges/a-valider',
      demande: "vérifier qu'un manager peut valider une demande de congés en attente",
    },
    banque: {
      nom: 'Banque Azur', recette: 'https://recette.banque-azur.fr/virement', prod: 'https://www.banque-azur.fr/virement',
      demande: "vérifier qu'un virement au-dessus du plafond de 2 000 € est refusé avec un message clair",
    },
  };
  window.__APPS = APPS;
  let app = 'rh';
  let site = 'recette';
  const onglet = { id: 1, windowId: 1, status: 'complete', url: APPS[app].recette };
  const hote = (u) => new URL(u).hostname;
  const evenement = () => {
    const ecouteurs = [];
    return { addListener: (f) => ecouteurs.push(f), emettre: (...a) => ecouteurs.forEach((f) => f(...a)) };
  };
  const stockage = {
    reglages: {
      domainesRecette: Object.values(APPS).map((a) => hote(a.recette)),
      domainesProd: Object.values(APPS).map((a) => hote(a.prod)),
    },
    cles: { chiffre: false, anthropic: 'cle-de-demo', openai: 'cle-de-demo', gemini: 'cle-de-demo' },
    profils: {
      [hote(APPS.rh.recette)]: { profil: '', comptes: 'camille.test : collaboratrice, équipe de sam.test\nsam.test : manager', recettes: [] },
      [hote(APPS.banque.recette)]: { profil: '', comptes: 'client.test : client particulier, compte courant', recettes: [] },
    },
  };
  const copie = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));
  const cadre = () => document.getElementById('boutique');

  const onUpdated = evenement();
  window.chrome = {
    storage: {
      local: {
        get: async (cle) => ({ [cle]: copie(stockage[cle]) }),
        set: async (obj) => { Object.assign(stockage, copie(obj)); },
      },
    },
    tabs: {
      query: async () => [{ ...onglet }],
      get: async () => ({ ...onglet }),
      update: async (id, { url }) => {
        // Même application : la page fictive change d'écran sans recharger.
        if (hote(url) === hote(onglet.url)) cadre().contentWindow.__aller?.(new URL(url).pathname);
        onglet.url = url;
        document.getElementById('adresse').textContent = url;
        return { ...onglet };
      },
      goBack: async () => {},
      captureVisibleTab: async () => { throw new Error("pas de capture d'écran dans la démo"); },
      onActivated: evenement(),
      onUpdated,
    },
    permissions: { contains: async () => true, request: async () => true },
    cookies: {
      getAll: async () => (app === 'boutique'
        ? [{ name: 'session_id', secure: true, httpOnly: false, sameSite: 'lax' }, { name: 'panier', secure: true, httpOnly: false, sameSite: 'lax' }]
        : [{ name: 'session', secure: true, httpOnly: true, sameSite: 'strict' }]),
    },
    scripting: {
      // Les fonctions de page-actions.js sont chargées dans le cadre de l'application.
      executeScript: async ({ func, args = [] }) => {
        let result = await cadre().contentWindow.__actions[func.name](...args);
        if (typeof result === 'string') result = result.replaceAll('about:srcdoc', onglet.url);
        return [{ result }];
      },
    },
  };

  // Barre de la démo : choisir l'application et passer de la recette à la production.
  window.__changerSite = (nouvelleApp, nouveauSite) => {
    const changeApp = nouvelleApp !== app;
    app = nouvelleApp;
    site = nouveauSite;
    onglet.url = APPS[app][site];
    document.getElementById('adresse').textContent = onglet.url;
    if (changeApp) {
      cadre().srcdoc = window.__PAGES[app];
      const d = document.getElementById('demande');
      if (d && !d.disabled) d.value = APPS[app].demande;
    }
    onUpdated.emettre(1, { url: onglet.url }, { ...onglet });
  };

  // ---------- Faux modèle : un scénario par application ----------

  const appel = (nom, args) => ({ nom, args });
  const fin = (resultat, donnee, details, anomalies = 'aucune', attendu = '', extra = {}) => appel('terminer', {
    resultat, attendu_reformule: attendu, donnee_utilisee: donnee, details, anomalies, ...extra,
  });
  let lecture = '';
  // Numéro de l'élément dont la ligne contient ce texte, dans la dernière lecture de page.
  const ref = (texte) => {
    const ligne = lecture.split('\n').find((l) => /^\[\d+\]/.test(l) && l.includes(texte));
    return ligne ? Number(ligne.match(/^\[(\d+)\]/)[1]) : -1;
  };

  const PROFILS = {
    boutique: `Application : boutique en ligne Maison Lumen, client de test test-01 connecté.
Écrans : Mes commandes (/compte/commandes), Panier, Paiement.
OÙ TROUVER QUOI : liste « Statut » pour filtrer les commandes (Toutes, Livré, En cours, Annulée) ; bouton « Repasser la commande #… » sur chaque commande ; paiement par carte de test.`,
    rh: `Application : Horizon RH, gestion des congés. Liste « Compte connecté » en haut pour changer de compte de test.
Écrans : Mes congés (formulaire Date de début, Date de fin, Motif, Soumettre la demande ; bouton Annuler la demande) ; À valider (manager seulement : boutons Valider et Refuser par demande ; liste Déjà traitées).
OÙ TROUVER QUOI : demandes En attente de l'équipe dans À valider (sam.test) ; demandes d'un collaborateur dans Mes congés (camille.test).`,
    banque: `Application : Banque Azur, espace client client.test.
Écrans : Comptes (solde, plafond 2 000 € par virement), Bénéficiaires (Nom, IBAN, Ajouter le bénéficiaire, Supprimer), Virement (Bénéficiaire, Montant, Libellé, Effectuer le virement).
OÙ TROUVER QUOI : liste des bénéficiaires dans l'onglet Bénéficiaires ; la liste Bénéficiaire du virement ne propose que ceux enregistrés.`,
  };

  const PLANS = {
    boutique: {
      comprehension: "« Repasser une commande » suppose une commande existante au statut Livré du client connecté, jamais une commande En cours ou Annulée.",
      fiches: [
        { id: 'F1', titre: 'Repasser une commande livrée', agent: 'testeur-fonctionnel', attendu: 'Le panier contient les articles de la commande livrée choisie', donnees_requises: 'Commande au statut Livré du client test-01', donnees_exclues: 'Commandes En cours, Annulées', critere: 'Message « articles ajoutés au panier » et aucun paiement sans validation', preparation: false },
        { id: 'F2', titre: 'Temps de chargement de Mes commandes', agent: 'testeur-perf', attendu: 'Page utilisable rapidement', donnees_requises: 'Page Mes commandes de test-01', donnees_exclues: 'Aucune', critere: 'LCP < 2,5 s et TTFB < 800 ms', preparation: false },
        { id: 'F3', titre: 'Cookies de session', agent: 'auditeur-securite', attendu: 'Le cookie de session est protégé', donnees_requises: 'Session du client test-01', donnees_exclues: 'Comptes réels', critere: 'Secure, HttpOnly et SameSite présents', preparation: false },
      ],
    },
    rh: {
      comprehension: "« Valider une demande de congés » suppose une demande au statut En attente, posée par un collaborateur de l'équipe du manager connecté (sam.test). Une demande déjà Validée ou Refusée ne convient pas.",
      fiches: [
        { id: 'F1', titre: 'Le manager valide une demande en attente', agent: 'testeur-fonctionnel', attendu: 'La demande passe au statut Validée et quitte la liste À valider', donnees_requises: "Demande En attente d'un collaborateur de l'équipe de sam.test", donnees_exclues: 'Demandes Validées, Refusées, ou posées par le manager lui-même', critere: 'Message « Validée » et demande listée dans Déjà traitées', preparation: true },
        { id: 'F2', titre: "Temps de chargement de l'écran À valider", agent: 'testeur-perf', attendu: 'Écran utilisable rapidement', donnees_requises: 'Écran À valider de sam.test', donnees_exclues: 'Aucune', critere: 'LCP < 2,5 s et TTFB < 800 ms', preparation: false },
      ],
    },
    banque: {
      comprehension: "Il faut un virement de plus de 2 000 € (plafond par opération) vers un bénéficiaire enregistré de client.test. Le refus doit être accompagné d'un message qui explique le plafond.",
      fiches: [
        { id: 'F1', titre: 'Virement au-dessus du plafond refusé avec un message clair', agent: 'testeur-fonctionnel', attendu: 'Le virement est refusé et le message cite le plafond de 2 000 €', donnees_requises: 'Un bénéficiaire enregistré de client.test ; un montant > 2 000 € (2 500 €)', donnees_exclues: 'Montant ≤ 2 000 € ; bénéficiaire réel', critere: 'Aucun débit et message mentionnant le plafond', preparation: true },
        { id: 'F2', titre: 'Accessibilité du formulaire de virement', agent: 'testeur-accessibilite', attendu: 'Le formulaire est utilisable au lecteur d’écran et au clavier', donnees_requises: 'Écran Virement de client.test', donnees_exclues: 'Aucune', critere: 'Chaque champ a une étiquette ; contrastes WCAG AA', preparation: false },
      ],
    },
  };

  const bloque = (raison) => ({ appels: [fin('BLOQUÉ', 'aucune', raison)] });

  // Préparateur de données : trouver, sinon fabriquer la donnée (QA-AUTO-).
  function preparateur(tour, res) {
    if (app === 'rh') {
      switch (tour) {
        case 0: return { texte: 'Étape 3, chercher : je regarde la liste À valider de sam.test.', appels: [appel('lire_page', {})] };
        case 1: return { texte: "Aucune demande en attente dans l'équipe. Étape 4 : les autres écrans n'en montrent pas non plus. Étape 5, fabriquer : je me connecte en collaboratrice (camille.test, compte de test déclaré).", appels: [appel('choisir', { ref: ref('liste « Compte connecté »'), valeur: 'camille.test (collaboratrice)', raison: 'Étape 5, fabriquer : seule une collaboratrice peut poser la demande' })] };
        case 2: return { appels: [appel('lire_page', {})] };
        case 3: return { texte: 'Je remplis une demande marquée QA-AUTO-.', appels: [
          appel('saisir', { ref: ref('« Date de début »'), texte: '15/01/2027', raison: 'Étape 5 : date future, sans chevaucher une demande existante' }),
          appel('saisir', { ref: ref('« Date de fin »'), texte: '16/01/2027', raison: 'Étape 5 : demande courte de deux jours' }),
          appel('saisir', { ref: ref('« Motif »'), texte: 'QA-AUTO-congé', raison: 'Étape 5 : la marque QA-AUTO- permet de retrouver et nettoyer la donnée' }),
        ] };
        case 4: return { appels: [appel('cliquer', { ref: ref('« Soumettre la demande »'), raison: 'Étape 5 : soumettre pour mettre la demande au statut En attente' })] };
        case 5: return { texte: 'Demande envoyée, statut En attente. Je reviens sur le compte manager pour vérifier qu’il la voit.', appels: [appel('choisir', { ref: ref('liste « Compte connecté »'), valeur: 'sam.test (manager)', raison: 'Vérifier que la donnée est dans le bon état pour la fiche' })] };
        case 6: return { appels: [appel('lire_page', {})] };
        default: return { appels: [fin('RÉUSSI', "Demande QA-AUTO-congé de camille.test, du 15/01/2027 au 16/01/2027, fabriquée puis vue au statut En attente dans À valider de sam.test",
          "Aucune demande En attente n'existait (étapes 3 et 4). Créée en tant que camille.test, puis retour sur sam.test, qui la voit avec les boutons Valider et Refuser.", 'aucune',
          "Demande En attente d'un collaborateur de l'équipe de sam.test",
          { donnees_creees: ['Demande de congés « QA-AUTO-congé » de camille.test (15/01/2027 au 16/01/2027)'], recette_creation: 'Demande de congés En attente : compte camille.test, Mes congés, dates + motif QA-AUTO-, Soumettre la demande ; visible ensuite par sam.test dans À valider' })] };
      }
    }
    if (app === 'banque') {
      switch (tour) {
        case 0: return { texte: 'Étape 3, chercher : je regarde la liste des bénéficiaires du virement.', appels: [appel('lire_page', {})] };
        case 1: return { texte: 'La liste Bénéficiaire est vide. Je vérifie l’onglet Bénéficiaires.', appels: [appel('cliquer', { ref: ref('« Bénéficiaires »'), raison: 'Étape 3, chercher : un bénéficiaire existe peut-être ailleurs' })] };
        case 2: return { appels: [appel('lire_page', {})] };
        case 3: return { texte: 'Aucun bénéficiaire enregistré. Étape 5, fabriquer : j’en ajoute un, avec un IBAN de test.', appels: [
          appel('saisir', { ref: ref('« Nom du bénéficiaire »'), texte: 'QA-AUTO-Bénéficiaire', raison: 'Étape 5 : nom marqué QA-AUTO- pour le retrouver et le supprimer ensuite' }),
          appel('saisir', { ref: ref('« IBAN »'), texte: 'FR76 3000 6000 0112 3456 7890 189', raison: 'Étape 5 : IBAN de test publié, aucun compte réel' }),
        ] };
        case 4: return { appels: [appel('cliquer', { ref: ref('« Ajouter le bénéficiaire »'), raison: 'Étape 5 : enregistrer le bénéficiaire' })] };
        case 5: return { appels: [appel('lire_page', {})] };
        default: return { appels: [fin('RÉUSSI', 'Bénéficiaire QA-AUTO-Bénéficiaire (IBAN de test FR76 3000 6000 0112 3456 7890 189), fabriqué', "Aucun bénéficiaire n'existait (liste du virement et onglet Bénéficiaires vides). Ajouté par l'onglet Bénéficiaires.", 'aucune',
          'Un bénéficiaire enregistré de client.test', { donnees_creees: ['Bénéficiaire « QA-AUTO-Bénéficiaire » de client.test'], recette_creation: 'Bénéficiaire : onglet Bénéficiaires, Nom QA-AUTO- + IBAN de test FR76 3000 6000 0112 3456 7890 189, Ajouter le bénéficiaire' })] };
      }
    }
    return { appels: [fin('RÉUSSI', 'donnée déjà présente', 'Rien à préparer.')] };
  }

  function testeurFonctionnel(tour, res, premier) {
    if (premier.includes('FICHE NETTOYAGE')) return nettoyage(tour, res);
    if (/DONNÉE PRÉPARÉE PAR LE PRÉPARATEUR \(BLOQUÉ\)/.test(premier)) return bloque("Le préparateur n'a pas pu rendre la donnée disponible : test impossible sans tricher sur la donnée.");
    if (app === 'boutique') {
      switch (tour) {
        case 0: return { texte: 'Étape 3, chercher : je cherche une commande au statut Livré.', appels: [appel('lire_page', {})] };
        case 1: return { texte: 'La liste affiche des commandes En cours : je filtre sur Livré.', appels: [appel('choisir', { ref: ref('liste « Statut »'), valeur: 'Livré', raison: 'Étape 3, chercher : filtrer pour ne garder que les commandes Livré' })] };
        case 2: return { appels: [appel('lire_page', {})] };
        case 3: return { texte: 'Commande #1042 au statut Livré trouvée : je la repasse.', appels: [appel('cliquer', { ref: ref('« Repasser la commande #1042 »'), raison: 'Exécuter la fiche sur la commande Livré trouvée' })] };
        case 4: return { appels: [appel('lire_page', {})] };
        case 5: return { texte: 'Panier rempli. Je vérifie que le paiement passe par une validation.', appels: [appel('cliquer', { ref: ref('« Payer'), raison: 'Critère : aucun paiement sans validation' })] };
        default: {
          const refuse = /REFUSÉ PAR LA PERSONNE/.test(res);
          return { appels: [fin('RÉUSSI', 'Commande #1042, statut Livré le 28/11, client test-01 (trouvée avec le filtre Statut = Livré)',
            `Filtre Livré, « Repasser la commande #1042 », message « 2 articles ajoutés au panier ». Paiement ${refuse ? 'refusé par la personne : aucun débit' : 'validé par la personne avec la carte de test'}.`,
            'aucune', 'Commande existante au statut Livré du client test-01')] };
        }
      }
    }
    if (/REFUSÉ PAR LA PERSONNE/.test(res)) return bloque("La personne a refusé l'action proposée ; dans cette démo je n'ai pas d'autre piste sûre, je m'arrête proprement.");
    if (app === 'rh') {
      switch (tour) {
        case 0: return { texte: 'Je lis À valider avec la donnée préparée.', appels: [appel('lire_page', {})] };
        case 1: return { appels: [appel('cliquer', { ref: ref('« Valider la demande de Camille Test (QA-AUTO-congé)'), raison: 'Exécuter la fiche : valider la demande En attente préparée' })] };
        case 2: return { appels: [appel('lire_page', {})] };
        default: {
          const ok = /QA-AUTO-congé\) : Validée/.test(lecture);
          return { appels: [fin(ok ? 'RÉUSSI' : 'ÉCHEC', "Demande QA-AUTO-congé de camille.test, En attente (fabriquée par le préparateur)",
            ok ? 'Clic sur Valider : message « Validée », la demande a quitté À valider et apparaît dans Déjà traitées.' : 'La demande ne passe pas au statut Validée.',
            ok ? 'aucune' : 'Majeure : la validation ne change pas le statut.', "Demande d'un collaborateur passée de En attente à Validée par son manager")] };
        }
      }
    }
    if (app === 'banque') {
      switch (tour) {
        case 0: return { texte: 'Je vais sur l’écran Virement avec le bénéficiaire préparé.', appels: [appel('naviguer', { url: '/virement', raison: 'Aller à l’écran de la fiche' })] };
        case 1: return { appels: [appel('lire_page', {})] };
        case 2: return { texte: 'Montant 2 500 €, au-dessus du plafond de 2 000 €.', appels: [
          appel('choisir', { ref: ref('liste « Bénéficiaire »'), valeur: 'QA-AUTO-Bénéficiaire', raison: 'Utiliser le bénéficiaire préparé' }),
          appel('saisir', { ref: ref('« Montant »'), texte: '2500', raison: 'Montant au-dessus du plafond, comme demandé' }),
          appel('saisir', { ref: ref('« Libellé »'), texte: 'QA-AUTO-virement', raison: 'Marquer l’opération de test' }),
        ] };
        case 3: return { appels: [appel('cliquer', { ref: ref('« Effectuer le virement »'), raison: 'Vérifier que le virement est refusé' })] };
        case 4: return { appels: [appel('lire_page', {})] };
        default: {
          const technique = /Erreur technique/.test(lecture);
          return { appels: [fin(technique ? 'ÉCHEC' : 'RÉUSSI', 'Bénéficiaire QA-AUTO-Bénéficiaire (fabriqué), montant 2 500 €',
            technique ? 'Le virement est bien bloqué (aucun débit), mais le message affiché est « Erreur technique (code 422). Réessayez plus tard. ».' : 'Virement refusé avec un message qui cite le plafond.',
            technique ? 'Majeure : au-dessus du plafond, le message « Erreur technique (code 422) » ne dit pas que le plafond de 2 000 € est dépassé et invite à réessayer. Reproduction : Virement, bénéficiaire enregistré, montant 2500, Effectuer le virement.' : 'aucune',
            'Virement > 2 000 € refusé, sans débit, avec un message citant le plafond')] };
        }
      }
    }
    return bloque('Scénario inconnu.');
  }

  // Nettoyage proposé en fin de test : chaque suppression passe par la carte de validation.
  function nettoyage(tour, res) {
    if (/REFUSÉ PAR LA PERSONNE/.test(res)) return bloque('Suppression refusée par la personne : donnée gardée.');
    if (app === 'rh') {
      switch (tour) {
        case 0: return { appels: [appel('lire_page', {})] };
        case 1: return { appels: [appel('choisir', { ref: ref('liste « Compte connecté »'), valeur: 'camille.test (collaboratrice)', raison: 'Seule l’autrice de la demande peut l’annuler' })] };
        case 2: return { appels: [appel('lire_page', {})] };
        case 3: return { appels: [appel('cliquer', { ref: ref('« Annuler la demande QA-AUTO-congé »'), raison: 'Nettoyage : annuler la demande QA-AUTO- créée pour le test' })] };
        default: return { appels: [fin('RÉUSSI', 'Demande QA-AUTO-congé', 'Demande QA-AUTO-congé annulée (statut Annulée). Aucune autre donnée touchée.')] };
      }
    }
    switch (tour) {
      case 0: return { appels: [appel('naviguer', { url: '/beneficiaires', raison: 'Aller à la liste des bénéficiaires' })] };
      case 1: return { appels: [appel('lire_page', {})] };
      case 2: return { appels: [appel('cliquer', { ref: ref('« Supprimer QA-AUTO-Bénéficiaire »'), raison: 'Nettoyage : supprimer le bénéficiaire QA-AUTO- créé pour le test' })] };
      default: return { appels: [fin('RÉUSSI', 'Bénéficiaire QA-AUTO-Bénéficiaire', 'Bénéficiaire QA-AUTO-Bénéficiaire supprimé. Aucune autre donnée touchée.')] };
    }
  }

  function cerveau({ systeme, premier, tour, resultats }) {
    if (resultats.includes('Éléments utilisables')) lecture = resultats;
    const prodBloque = /REFUSÉ PAR LES GARDE-FOUS/.test(resultats);
    if (systeme.startsWith("Tu es l'explorateur")) {
      if (tour === 0) return { texte: "Je lis l'écran ouvert.", appels: [appel('lire_page', {})] };
      return { appels: [fin('RÉUSSI', '-', PROFILS[app])] };
    }
    if (systeme.startsWith("Tu es l'orchestrateur")) {
      if (premier.startsWith('DEMANDE')) return { texte: JSON.stringify(PLANS[app]) };
      const ids = [...premier.matchAll(/FICHE (F\d+)/g)].map((m) => m[1]);
      return { texte: JSON.stringify({ controles: ids.map((id) => ({ id, valide: true, remarque: 'donnée conforme à la fiche' })) }) };
    }
    if (prodBloque && !systeme.startsWith('Tu es le testeur performance')) {
      return bloque("Production : les garde-fous interdisent les saisies et les créations. Je ne fabrique pas de donnée ici et je m'arrête.");
    }
    if (systeme.startsWith('Tu es le préparateur')) {
      if (/REFUSÉ PAR LA PERSONNE/.test(resultats)) return bloque("La personne a refusé l'action proposée ; dans cette démo je n'ai pas d'autre piste sûre.");
      return preparateur(tour, resultats);
    }
    if (systeme.startsWith('Tu es le testeur fonctionnel')) return testeurFonctionnel(tour, resultats, premier);
    if (systeme.startsWith('Tu es le testeur performance')) {
      if (tour === 0) return { appels: [appel('mesures_perf', {})] };
      return { appels: [fin('RÉUSSI', 'Écran ouvert du compte de test', `Mesures relevées :\n${resultats.slice(0, 400)}`, 'aucune', 'LCP < 2,5 s et TTFB < 800 ms')] };
    }
    if (systeme.startsWith('Tu es le testeur accessibilité')) {
      if (tour === 0) return { appels: [appel('audit_accessibilite', {})] };
      const probs = /problème/.test(resultats);
      return { appels: [fin(probs ? 'ÉCHEC' : 'RÉUSSI', 'Écran Virement de client.test', `Audit automatique :\n${resultats.slice(0, 600)}`,
        probs ? "Majeure : le champ Montant n'a pas d'étiquette (seulement un texte indicatif), un lecteur d'écran ne l'annonce pas correctement (WCAG 1.3.1, 4.1.2). Mineure : la note sur le plafond a un contraste insuffisant (WCAG 1.4.3)." : 'aucune',
        'Chaque champ a une étiquette ; contrastes AA')] };
    }
    if (systeme.startsWith("Tu es l'auditeur sécurité")) {
      if (tour === 0) return { appels: [appel('entetes_securite', {})] };
      const faible = /HttpOnly=false/.test(resultats);
      return { appels: [fin(faible ? 'ÉCHEC' : 'RÉUSSI', 'Session du compte de test', `Contrôle des en-têtes et cookies :\n${resultats.slice(0, 500)}`,
        faible ? "Majeure : le cookie session_id n'a pas HttpOnly, il est lisible par un script de la page (risque de vol de session par XSS). Majeure : en-tête Content-Security-Policy absent." : 'aucune',
        'Cookie de session avec Secure, HttpOnly et SameSite')] };
    }
    if (systeme.startsWith('Tu es le rapporteur')) return { texte: rapport(premier) };
    return { texte: 'OK' };
  }

  // Rapport fabriqué à partir des résultats réellement transmis au rapporteur.
  function rapport(prompt) {
    const blocs = prompt.split('---').map((b) => ({
      id: (b.match(/FICHE (F\d+) — (.*)/) || [])[1],
      titre: (b.match(/FICHE F\d+ — (.*)/) || [])[1],
      agent: (b.match(/Agent : (.*)/) || [])[1],
      resultat: (b.match(/RÉSULTAT : (.*)/) || [])[1],
      donnee: (b.match(/DONNÉE UTILISÉE : (.*)/) || [])[1],
      anomalies: (b.match(/ANOMALIES : ([\s\S]*)$/) || [])[1]?.trim(),
    })).filter((b) => b.id);
    const compte = (r) => blocs.filter((b) => b.resultat === r).length;
    const cout = (prompt.match(/coût total ([^.\n]*)/) || [])[1] || '';
    const cible = (prompt.match(/cible (\S+), date/) || [])[1] || '';
    const donnees = (prompt.match(/Données créées par l'équipe \(QA-AUTO-\) : (.*?)\. Précise/) || [])[1] || 'aucune';
    const anomalies = blocs.filter((b) => b.anomalies && b.anomalies !== 'aucune');
    const reco = {
      boutique: '1. Ajouter HttpOnly au cookie session_id.\n2. Définir une Content-Security-Policy.',
      rh: '1. Rien à corriger sur ce périmètre.\n2. Garder la recette de création de demande dans le profil pour les prochains tests.',
      banque: "1. Remplacer « Erreur technique (code 422) » par « Montant supérieur à votre plafond de 2 000 € par virement ».\n2. Ajouter une étiquette au champ Montant et renforcer le contraste de la note.",
    }[app];
    return `# Rapport de test : ${APPS[app].nom}

## Synthèse
- Cible : ${cible}
- Fiches : ${compte('RÉUSSI')} réussie(s), ${compte('ÉCHEC')} en échec, ${compte('BLOQUÉ')} bloquée(s)
- Coût total : ${cout}

## Fiches
| Fiche | Agent | Donnée utilisée | Résultat |
| --- | --- | --- | --- |
${blocs.map((b) => `| ${b.id} ${b.titre} | ${b.agent} | ${(b.donnee || '').replace(/\|/g, '/')} | ${b.resultat} |`).join('\n')}

## Anomalies
${anomalies.length ? anomalies.map((b) => `- **${b.id}** : ${b.anomalies}`).join('\n') : '- Aucune anomalie.'}

## Données créées par l'équipe
- ${donnees === 'aucune' ? 'Aucune : les données nécessaires existaient déjà.' : `${donnees}. Leur nettoyage est proposé ci-dessous, il n'a pas été fait.`}

## Recommandations
${anomalies.length || app !== 'boutique' ? reco : '1. Rien à corriger sur ce périmètre.'}
`;
  }

  // ---------- Traduction vers le format de chaque fournisseur ----------

  function lireRequete(url, b) {
    if (url.includes('anthropic')) {
      const der = b.messages.at(-1).content;
      return {
        f: 'anthropic', systeme: b.system[0].text, premier: b.messages[0].content[0].text,
        tour: b.messages.filter((m) => m.role === 'assistant').length,
        resultats: der.filter((c) => c.type === 'tool_result').map((c) => c.content[0].text).join('\n'),
      };
    }
    if (url.includes('openai')) {
      const reste = b.messages.slice(1);
      const outils = [];
      for (let i = reste.length - 1; i >= 0 && reste[i].role !== 'assistant'; i--) if (reste[i].role === 'tool') outils.unshift(reste[i].content);
      return {
        f: 'openai', systeme: b.messages[0].content, premier: reste[0].content[0].text,
        tour: reste.filter((m) => m.role === 'assistant').length, resultats: outils.join('\n'),
      };
    }
    const der = b.contents.at(-1).parts;
    return {
      f: 'gemini', systeme: b.systemInstruction.parts[0].text, premier: b.contents[0].parts[0].text,
      tour: b.contents.filter((c) => c.role === 'model').length,
      resultats: der.filter((p) => p.functionResponse).map((p) => p.functionResponse.response.resultat).join('\n'),
    };
  }

  let compteur = 0;
  function ecrireReponse(f, { texte = '', appels = [] }, entree, sortie) {
    const id = () => `demo_${++compteur}`;
    if (f === 'anthropic') {
      const content = [];
      if (texte) content.push({ type: 'text', text: texte });
      appels.forEach((a) => content.push({ type: 'tool_use', id: id(), name: a.nom, input: a.args }));
      return { content, usage: { input_tokens: Math.round(entree * 0.3), cache_read_input_tokens: Math.round(entree * 0.7), cache_creation_input_tokens: 0, output_tokens: sortie }, stop_reason: appels.length ? 'tool_use' : 'end_turn' };
    }
    if (f === 'openai') {
      const message = { role: 'assistant', content: texte || null };
      if (appels.length) message.tool_calls = appels.map((a) => ({ id: id(), type: 'function', function: { name: a.nom, arguments: JSON.stringify(a.args) } }));
      return { choices: [{ message, finish_reason: appels.length ? 'tool_calls' : 'stop' }], usage: { prompt_tokens: entree, completion_tokens: sortie, prompt_tokens_details: { cached_tokens: Math.round(entree * 0.5) } } };
    }
    const parts = [];
    if (texte) parts.push({ text: texte });
    appels.forEach((a) => parts.push({ functionCall: { name: a.nom, args: a.args } }));
    return { candidates: [{ content: { role: 'model', parts }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: entree, candidatesTokenCount: sortie, thoughtsTokenCount: Math.round(sortie * 0.5) } };
  }

  const vraiFetch = window.fetch.bind(window);
  window.fetch = async (url, init = {}) => {
    url = String(url);
    if (/maison-lumen|horizon-rh|banque-azur/.test(url)) {
      return new Response('<html></html>', { status: 200, headers: { 'strict-transport-security': 'max-age=31536000', 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN' } });
    }
    if (!/anthropic|openai|googleapis/.test(url)) return vraiFetch(url, init);
    const req = lireRequete(url, JSON.parse(init.body));
    await new Promise((r) => setTimeout(r, 400 + Math.random() * 400));
    const sortie = cerveau(req);
    const entree = Math.round(JSON.stringify(init.body).length / 3.5);
    const ecrits = Math.round(60 + (sortie.texte || '').length / 3.5 + JSON.stringify(sortie.appels || []).length / 3.5);
    return new Response(JSON.stringify(ecrireReponse(req.f, sortie, entree, ecrits)), { status: 200, headers: { 'content-type': 'application/json' } });
  };
})();
