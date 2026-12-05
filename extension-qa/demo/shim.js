// Démo autonome : remplace les API Chrome et les fournisseurs LLM par des simulations.
// Rien ne quitte la page : aucun appel réseau, aucune vraie clé.
(() => {
  window.__DEMO = true;
  const URLS = {
    recette: 'https://recette.maison-lumen.fr/compte/commandes',
    prod: 'https://www.maison-lumen.fr/compte/commandes',
  };
  const onglet = { id: 1, windowId: 1, status: 'complete', url: URLS.recette };
  const evenement = () => {
    const ecouteurs = [];
    return { addListener: (f) => ecouteurs.push(f), emettre: (...a) => ecouteurs.forEach((f) => f(...a)) };
  };
  const stockage = {
    reglages: { domainesRecette: ['recette.maison-lumen.fr'], domainesProd: ['www.maison-lumen.fr'] },
    cles: { chiffre: false, anthropic: 'cle-de-demo', openai: 'cle-de-demo', gemini: 'cle-de-demo' },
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
      update: async (id, { url }) => { onglet.url = url; return { ...onglet }; },
      goBack: async () => {},
      captureVisibleTab: async () => { throw new Error("pas de capture d'écran dans la démo"); },
      onActivated: evenement(),
      onUpdated,
    },
    permissions: { contains: async () => true, request: async () => true },
    cookies: {
      getAll: async () => [
        { name: 'session_id', secure: true, httpOnly: false, sameSite: 'lax' },
        { name: 'panier', secure: true, httpOnly: false, sameSite: 'lax' },
      ],
    },
    scripting: {
      // Les fonctions de page-actions.js sont chargées dans le cadre de la boutique.
      executeScript: async ({ func, args = [] }) => {
        let result = await cadre().contentWindow.__actions[func.name](...args);
        if (typeof result === 'string') result = result.replaceAll('about:srcdoc', onglet.url);
        return [{ result }];
      },
    },
  };

  // Barre d'adresse de la démo : passer de la recette à la production.
  window.__changerSite = (cle) => {
    onglet.url = URLS[cle];
    document.getElementById('adresse').textContent = onglet.url;
    onUpdated.emettre(1, { url: onglet.url }, { ...onglet });
  };

  // ---------- Faux modèle : un scénario « repasser une commande livrée » ----------

  const appel = (nom, args) => ({ nom, args });
  const fin = (resultat, donnee, details, anomalies = 'aucune', attendu = '') => appel('terminer', {
    resultat, attendu_reformule: attendu, donnee_utilisee: donnee, details, anomalies,
  });
  const ref = (texte, re) => Number((texte.match(re) || [])[1]);

  function cerveau({ systeme, premier, tour, resultats }) {
    if (systeme.startsWith("Tu es l'explorateur")) {
      if (tour === 0) return { texte: 'Je lis la page Mes commandes.', appels: [appel('lire_page', {})] };
      return { appels: [fin('RÉUSSI', '-', `Parcours : Mes commandes (/compte/commandes), Panier, Paiement.
OÙ TROUVER QUOI : client de test connecté (test-01) ; liste « Statut » pour filtrer les commandes (Toutes, Livré, En cours, Annulée) ; bouton « Repasser la commande » sur chaque commande ; paiement par carte de test.`)] };
    }
    if (systeme.startsWith("Tu es l'orchestrateur")) {
      if (premier.startsWith('DEMANDE')) {
        return { texte: JSON.stringify({
          comprehension: "« Repasser une commande » suppose une commande existante au statut Livré du client connecté, jamais une commande En cours ou Annulée.",
          fiches: [
            { id: 'F1', titre: 'Repasser une commande livrée', agent: 'testeur-e2e-web', attendu: 'Le panier contient les articles de la commande livrée choisie', donnees_requises: 'Commande au statut Livré du client test-01', donnees_exclues: 'Commandes En cours, Annulées', critere: 'Message « articles ajoutés au panier » et aucun paiement sans validation' },
            { id: 'F2', titre: 'Temps de chargement de Mes commandes', agent: 'testeur-perf', attendu: 'Page utilisable rapidement', donnees_requises: 'Page Mes commandes de test-01', donnees_exclues: 'Aucune', critere: 'LCP < 2,5 s et TTFB < 800 ms' },
            { id: 'F3', titre: 'Cookies de session', agent: 'auditeur-securite', attendu: 'Le cookie de session est protégé', donnees_requises: 'Session du client test-01', donnees_exclues: "Comptes réels", critere: 'Secure, HttpOnly et SameSite présents' },
          ],
        }) };
      }
      const ids = [...premier.matchAll(/FICHE (F\d+)/g)].map((m) => m[1]);
      return { texte: JSON.stringify({ controles: ids.map((id) => ({ id, valide: true, remarque: 'donnée conforme à la fiche' })) }) };
    }
    if (systeme.startsWith('Tu es le testeur de bout en bout')) {
      if (/REFUSÉ PAR LES GARDE-FOUS : Production/.test(resultats)) {
        return { appels: [fin('BLOQUÉ', 'aucune', 'Site en production : saisies et commandes interdites, test arrêté.', 'aucune')] };
      }
      switch (tour) {
        case 0: return { texte: 'Préparer la donnée : je cherche une commande au statut Livré.', appels: [appel('lire_page', {})] };
        case 1: return { texte: 'La liste affiche des commandes En cours : je filtre sur Livré.', appels: [appel('choisir', { ref: ref(resultats, /\[(\d+)\] liste « Statut »/), valeur: 'Livré' })] };
        case 2: return { appels: [appel('lire_page', {})] };
        case 3: return { texte: 'Commande #1042 au statut Livré trouvée : je la repasse.', appels: [appel('cliquer', { ref: ref(resultats, /\[(\d+)\] bouton « Repasser la commande #1042 »/) })] };
        case 4: return { appels: [appel('lire_page', {})] };
        case 5: return { texte: 'Panier rempli. Je vérifie que le paiement demande une validation.', appels: [appel('cliquer', { ref: ref(resultats, /\[(\d+)\] bouton « Payer/) })] };
        default: {
          const refuse = /REFUSÉ/.test(resultats);
          return { appels: [fin('RÉUSSI', 'Commande #1042, statut Livré le 28/11, client test-01 (lue après le filtre Statut = Livré)',
            `Filtre Livré, clic sur « Repasser la commande #1042 », message « 2 articles ajoutés au panier ». Paiement ${refuse ? 'refusé par la personne : aucun débit' : 'validé par la personne avec la carte de test'}.`,
            'aucune', 'Commande existante au statut Livré du client test-01, avec articles en stock')] };
        }
      }
    }
    if (systeme.startsWith('Tu es le testeur performance')) {
      if (tour === 0) return { appels: [appel('mesures_perf', {})] };
      return { appels: [fin('RÉUSSI', 'Page Mes commandes de test-01', `Mesures relevées :\n${resultats.slice(0, 400)}`, 'aucune', 'LCP < 2,5 s et TTFB < 800 ms')] };
    }
    if (systeme.startsWith("Tu es l'auditeur sécurité")) {
      if (tour === 0) return { appels: [appel('entetes_securite', {})] };
      return { appels: [fin('ÉCHEC', 'Session du client test-01 (cookie session_id)', `Contrôle des en-têtes et cookies :\n${resultats.slice(0, 500)}`,
        "Majeure : le cookie session_id n'a pas HttpOnly, il est lisible par un script de la page (risque de vol de session par XSS). Majeure : en-tête Content-Security-Policy absent. Reproduction : ouvrir Mes commandes et lire les cookies.",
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
    const anomalies = blocs.filter((b) => b.anomalies && b.anomalies !== 'aucune');
    return `# Rapport de test : Maison Lumen (recette)

## Synthèse
- Cible : recette.maison-lumen.fr, client de test test-01
- Fiches : ${compte('RÉUSSI')} réussie(s), ${compte('ÉCHEC')} en échec, ${compte('BLOQUÉ')} bloquée(s)
- Coût total : ${cout}

## Fiches
| Fiche | Agent | Donnée utilisée | Résultat |
| --- | --- | --- | --- |
${blocs.map((b) => `| ${b.id} ${b.titre} | ${b.agent} | ${(b.donnee || '').replace(/\|/g, '/')} | ${b.resultat} |`).join('\n')}

## Anomalies
${anomalies.length ? anomalies.map((b) => `- **${b.id}** : ${b.anomalies}`).join('\n') : '- Aucune anomalie.'}

## Données introuvables
- Aucune : la commande Livré #1042 existait pour test-01.

## Recommandations
${anomalies.length ? '1. Ajouter HttpOnly au cookie session_id.\n2. Définir une Content-Security-Policy.' : '1. Rien à corriger sur ce périmètre.'}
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
    if (url.includes('maison-lumen.fr')) {
      return new Response('<html></html>', { status: 200, headers: { 'strict-transport-security': 'max-age=31536000', 'x-content-type-options': 'nosniff', 'x-frame-options': 'SAMEORIGIN' } });
    }
    if (!/anthropic|openai|googleapis/.test(url)) return vraiFetch(url, init);
    const req = lireRequete(url, JSON.parse(init.body));
    await new Promise((r) => setTimeout(r, 500 + Math.random() * 500));
    const sortie = cerveau(req);
    const entree = Math.round(JSON.stringify(init.body).length / 3.5);
    const ecrits = Math.round(60 + (sortie.texte || '').length / 3.5 + JSON.stringify(sortie.appels || []).length / 3.5);
    return new Response(JSON.stringify(ecrireReponse(req.f, sortie, entree, ecrits)), { status: 200, headers: { 'content-type': 'application/json' } });
  };
})();
